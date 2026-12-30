/** Counts the clinics, keeps what the admin writes down, and sends one approved email at a time. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import { readBrand } from "./brand";
import {
  NEEDS_PARTNERS_MIGRATION,
  countPartners,
  draftOutreach,
  namesPatient,
  outreachProblem,
  type Found,
  type Kind,
  type Outreach,
  type PartnerStatus,
  type PatientReports,
} from "./clinic-partners";
import { isMissingSchemaError } from "./hospital-profile";
import { PARTNER_HOSPITALS } from "./intake/ai-schemas";
import { countryFromPhone } from "./phone-country";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
/** A crash in the middle of sending must not block the next one for ever. */
const STUCK_MS = 3 * 60_000;

export type Partner = Omit<Found, "kind"> & {
  kind: Kind;
  status: PartnerStatus;
  email: string | null;
  whatsapp: string | null;
  note: string | null;
  sent: { channel: "email" | "whatsapp"; at: string }[];
  draft: Outreach;
};
export type PartnersPage = { isReady: boolean; partners: Partner[] };

const PERSON =
  "first_name, middle_name, last_name, country_of_residence, whatsapp_number, primary_phone";

/** With and without the middle name. */
const namesOf = (person: Row | null | undefined): string[] => {
  const [first, middle, last] = ["first_name", "middle_name", "last_name"].map((n) =>
    text(person?.[n]),
  );
  return [[first, middle, last].filter(Boolean).join(" "), [first, last].filter(Boolean).join(" ")];
};

async function loadReports(admin: SupabaseClient): Promise<PatientReports[]> {
  const found = await allRows((from, to) =>
    admin
      .from("document_extractions")
      .select(
        `id, detected_document_type, extraction, cases!inner ( person_id, is_demo, deleted_at, persons!cases_person_id_fkey ( ${PERSON} ) )`,
      )
      .eq("status", "completed")
      .eq("cases.is_demo", false)
      .is("cases.deleted_at", null)
      .order("id")
      .range(from, to),
  );
  const patients = new Map<string, PatientReports>();
  for (const row of found) {
    const lead = one(row.cases);
    const person = one(lead?.persons);
    const id = text(lead?.person_id);
    if (!id) continue;
    const own = patients.get(id) ?? {
      person: id,
      names: namesOf(person),
      country:
        text(person?.country_of_residence) ??
        countryFromPhone(text(person?.whatsapp_number) ?? text(person?.primary_phone)),
      reports: [],
    };
    own.reports.push({
      type: text(row.detected_document_type) ?? "",
      extraction: row.extraction,
    });
    patients.set(id, own);
  }
  return [...patients.values()];
}

async function loadSaved(
  admin: SupabaseClient,
): Promise<{ clinics: Row[]; messages: Row[] } | null> {
  try {
    const [clinics, messages] = await Promise.all([
      allRows((from, to) => admin.from("clinic_partners").select("*").order("id").range(from, to)),
      allRows((from, to) =>
        admin
          .from("clinic_messages")
          .select("id, clinic_id, channel, status, created_at")
          .eq("status", "sent")
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to),
      ),
    ]);
    return { clinics, messages };
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
}

const loadBrand = async (admin: SupabaseClient) => {
  const { data } = await admin
    .from("app_settings")
    .select("value")
    .eq("key", "brand")
    .maybeSingle();
  return readBrand((data as { value?: unknown } | null)?.value);
};

async function countAll(admin: SupabaseClient): Promise<Found[]> {
  const [reports, hospitals] = await Promise.all([
    loadReports(admin),
    allRows((from, to) => admin.from("hospitals").select("name").order("id").range(from, to)),
  ]);
  return countPartners(reports, [...PARTNER_HOSPITALS, ...hospitals.map((h) => h.name as string)]);
}

export async function loadPartners(admin: SupabaseClient): Promise<PartnersPage> {
  const [counted, saved, brand] = await Promise.all([
    countAll(admin),
    loadSaved(admin),
    loadBrand(admin),
  ]);
  const clinics = saved?.clinics ?? [];
  // A clinic we wrote to stays in the list, also when its patient's case was deleted.
  const gone = clinics
    .filter((c) => !counted.some((f) => f.key === c.key))
    .map((c): Found => ({
      key: c.key as string,
      kind: (c.key as string).split(":")[0] as Kind,
      name: c.name as string,
      clinic: null,
      country: text(c.country),
      city: text(c.city),
      specialty: text(c.specialty),
      patients: 0,
    }));
  return {
    isReady: saved !== null,
    partners: [...counted, ...gone].map((found): Partner => {
      const own = clinics.find((c) => c.key === found.key);
      return {
        ...found,
        status: (own?.status as PartnerStatus | undefined) ?? "new",
        email: text(own?.email),
        whatsapp: text(own?.whatsapp),
        note: text(own?.note),
        sent: own
          ? saved!.messages
              .filter((m) => m.clinic_id === own.id)
              .map((m) => ({
                channel: m.channel as "email" | "whatsapp",
                at: m.created_at as string,
              }))
          : [],
        draft: draftOutreach(found, brand),
      };
    }),
  };
}

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_PARTNERS_MIGRATION);
  throw new Error("That did not work. Try again.");
}

type Details = {
  key: string;
  status: PartnerStatus;
  email: string | null;
  whatsapp: string | null;
  note: string | null;
};

/** Makes the row of a clinic, or changes it. Only clinics that we counted ourselves. */
export async function savePartner(
  admin: SupabaseClient,
  input: Details,
  staffId: string | null,
): Promise<void> {
  const change = {
    status: input.status,
    email: input.email,
    whatsapp: input.whatsapp,
    note: input.note,
    updated_by: staffId,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await admin
    .from("clinic_partners")
    .update(change)
    .eq("key", input.key)
    .select("id");
  if (error) fail(error);
  if (data.length) return;
  const found = (await countAll(admin)).find((f) => f.key === input.key);
  if (!found) throw new Error("This clinic is no longer in the list.");
  const { name, country, city, specialty, key } = found;
  const added = await admin.from("clinic_partners").insert({
    ...change,
    key,
    name,
    country,
    city: city?.slice(0, 100) ?? null,
    specialty: specialty?.slice(0, 200) ?? null,
  });
  if (added.error) fail(added.error);
}

async function checkMessage(admin: SupabaseClient, message: string): Promise<void> {
  const problem = outreachProblem(message);
  if (problem) throw new Error(problem);
  const people = await allRows((from, to) =>
    admin.from("persons").select("first_name, middle_name, last_name").order("id").range(from, to),
  );
  if (namesPatient(message, people.flatMap(namesOf))) {
    throw new Error("This message cannot be sent: a patient's name is in it.");
  }
}

/**
 * The approved message to one clinic. The email is sent from here. A WhatsApp message goes out
 * from the admin's own phone, because the clinic has not written to us: here it is written down.
 */
export async function sendToClinic(
  admin: SupabaseClient,
  input: {
    key: string;
    channel: "email" | "whatsapp";
    subject: string | null;
    body: string;
    staffId: string;
  },
): Promise<string> {
  await checkMessage(admin, `${input.subject ?? ""}\n${input.body}`);
  const { data: clinic, error } = await admin
    .from("clinic_partners")
    .select("id, status, email, whatsapp")
    .eq("key", input.key)
    .maybeSingle();
  if (error) fail(error);
  const row = clinic as Row | null;
  const to = text(input.channel === "email" ? row?.email : row?.whatsapp);
  if (!row || !to) {
    throw new Error(
      input.channel === "email"
        ? "Save the clinic's email address first."
        : "Save the clinic's WhatsApp number first.",
    );
  }
  if (row.status === "not_interested") throw new Error("This clinic is not interested.");
  await admin
    .from("clinic_messages")
    .update({ status: "failed" })
    .eq("status", "sending")
    .lt("created_at", new Date(Date.now() - STUCK_MS).toISOString());
  const { data: message, error: busy } = await admin
    .from("clinic_messages")
    .insert({
      clinic_id: row.id,
      channel: input.channel,
      subject: input.subject,
      body: input.body,
      approved_by: input.staffId,
    })
    .select("id")
    .single();
  if (busy?.code === "23505") {
    throw new Error("Another message is just being sent. One at a time: try again in a moment.");
  }
  if (busy) fail(busy);
  const setStatus = (status: "sent" | "failed") =>
    admin
      .from("clinic_messages")
      .update({ status })
      .eq("id", (message as Row).id);
  if (input.channel === "email") {
    const { emailAccounts } = await import("./finance.server");
    try {
      await emailAccounts({ to, subject: input.subject!, body: input.body });
    } catch (e) {
      await setStatus("failed");
      throw e;
    }
  }
  await setStatus("sent");
  await admin
    .from("clinic_partners")
    .update({ status: "contacted", updated_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("status", "new");
  return input.channel === "email" ? "Email sent." : "Written down as sent.";
}
