/** Reads what migration 0019 adds to a lead, for the Case Workspace. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError } from "./hospital-profile";
import { canManageLeads } from "./auth-access";
import { readPatientId, replyWindowEnd, type Journey } from "./case-journey";
import {
  CHANNEL_LABELS,
  SOCIAL_PROVIDERS,
  replyWindow,
  type PatientChannel,
} from "./social/channels";
import type { EmailAttachment } from "./email/resend.server";
import { whatsappNumber } from "./quotation-link";
import type { HospitalReading } from "./quotation-reply.server";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v ? v : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

export type TravelTick = { item: string; done: boolean; byId: string | null; at: string | null };
export type HospitalPatientId = {
  id: string;
  hospitalId: string;
  hospitalName: string;
  uhid: string;
  ipNumber: string | null;
};
export type CaseQuotation = {
  id: string;
  number: string;
  hospitals: string[];
  isUnchecked: boolean;
  updatedAt: string;
  sentAt: string | null;
  sentAs: "pdf" | "link" | null;
  openedAt: string | null;
};

/** The lead and the staff member, when this person may change leads. */
export async function leadForStaff(context: { supabase: unknown; userId: string }, caseId: string) {
  const db = context.supabase as SupabaseClient;
  const [roles, staff, found] = await Promise.all([
    db.from("user_roles").select("role").eq("user_id", context.userId),
    db.from("users").select("id").eq("auth_user_id", context.userId).maybeSingle(),
    db
      .from("cases")
      .select(
        "id, person_id, persons!cases_person_id_fkey ( primary_phone, whatsapp_number, email )",
      )
      .eq("id", caseId)
      .is("deleted_at", null)
      .maybeSingle(),
  ]);
  if (roles.error) throw roles.error;
  if (!canManageLeads(((roles.data ?? []) as Row[]).map((r) => r.role as string))) {
    throw new Error("Your role cannot change leads.");
  }
  if (found.error) throw found.error;
  if (!found.data) throw new Error("Lead not found.");
  if (!staff.data) throw new Error("Your staff profile is missing. Ask an admin.");
  const row = found.data as Row;
  return {
    personId: row.person_id as string,
    person: one(row.persons),
    staffId: (staff.data as Row).id as string,
  };
}

/**
 * Sends a text that a staff member wrote or approved, within 24 hours of the patient's
 * last message, and saves it in the conversation. It goes to the chat the patient wrote in
 * last: WhatsApp, Instagram or Facebook. The fixed automatic texts only ever go to WhatsApp.
 */
export async function sendPatientWhatsApp(
  admin: SupabaseClient,
  params: {
    caseId: string;
    personId: string;
    person: Row | null | undefined;
    /** Null for the fixed confirmation and reminder of a call. */
    staffId: string | null;
    text: string;
    /** The chat to use, when it is not simply the last one. */
    channel?: PatientChannel;
    /** Somebody typed it in the reply box, so it is not a prepared message. */
    isWrittenByHand?: boolean;
    buttons?: readonly { id: string; title: string }[];
    /** Photos after the text. Without a link, a photo could not be read. */
    images?: readonly { url: string | null; label: string }[];
    /** The same text as an approved template, for when the 24 hours are over. */
    template?: { name: string; language: string; params: readonly string[] };
    /** A PDF with the text under it, from a short-lived link. */
    document?: { url: string; fileName: string };
  },
): Promise<string> {
  const { lastSocialChat, sendPatientSocial } = await import("./social/reply.server");
  const { channel, staffId } = params;
  const [comms, others, social] = await Promise.all([
    admin
      .from("communications")
      .select("occurred_at, from_identifier")
      .eq("case_id", params.caseId)
      // A voice note opens the 24 hours as well.
      .in("channel", ["whatsapp", "voice_note"])
      .or(`provider.is.null,provider.not.in.(${SOCIAL_PROVIDERS.join(",")})`)
      .eq("direction", "incoming")
      .is("deleted_at", null)
      .order("occurred_at", { ascending: false })
      .limit(1),
    admin
      .from("lead_messages")
      .select("received_at")
      .eq("lead_id", params.caseId)
      .eq("source", "whatsapp")
      .eq("direction", "inbound")
      .order("received_at", { ascending: false })
      .limit(1),
    channel === "whatsapp" || staffId === null
      ? null
      : lastSocialChat(admin, params.caseId, channel),
  ]);
  if (comms.error || others.error) throw new Error("The messages could not be read. Try again.");
  const last = ((comms.data ?? []) as Row[])[0];
  const incoming = [last?.occurred_at, ((others.data ?? []) as Row[])[0]?.received_at]
    .filter((at): at is string => typeof at === "string")
    .map((occurredAt) => ({ kind: "whatsapp", direction: "incoming", occurredAt }));
  const isOpen = replyWindowEnd(incoming) !== null;
  if (channel && channel !== "whatsapp" && !social) {
    throw new Error(`The patient did not write on ${CHANNEL_LABELS[channel]}.`);
  }
  if (social && staffId !== null) {
    const isNewest = incoming.every((m) => Date.parse(m.occurredAt) < Date.parse(social.lastAt));
    const isStillOpen = replyWindow(social.channel, social.lastAt, false).until !== null;
    if (channel || (isNewest && isStillOpen)) {
      if (params.document) {
        throw new Error(
          `The patient writes on ${CHANNEL_LABELS[social.channel]}, which takes no PDF from here. Send it by email or from your phone.`,
        );
      }
      return sendPatientSocial(admin, social, {
        ...params,
        staffId,
        isWrittenByHand: params.isWrittenByHand === true,
      });
    }
  }
  if (!isOpen && !params.template) {
    throw new Error(
      "The patient's last message is over 24 hours old, so WhatsApp does not allow a reply from here. Use Open WhatsApp.",
    );
  }
  // The number the patient wrote from is the surest one.
  const to =
    whatsappNumber(text(last?.from_identifier), null) ??
    whatsappNumber(text(params.person?.whatsapp_number), text(params.person?.primary_phone));
  if (!to) throw new Error("This lead has no full WhatsApp number.");

  const { sendWhatsAppDocument, sendWhatsAppImage, sendWhatsAppTemplate, sendWhatsAppText } =
    await import("./whatsapp/send.server");
  const sent = params.document
    ? await sendWhatsAppDocument(to, params.document, params.text)
    : params.template && !isOpen
      ? await sendWhatsAppTemplate(to, params.template)
      : await sendWhatsAppText(to, params.text, params.buttons);
  if (!sent.ok) {
    throw Object.assign(new Error(`Not sent: ${sent.message}`), { isBusy: sent.isBusy === true });
  }
  const save = (body: string, messageId: string | null) =>
    admin.from("communications").insert({
      case_id: params.caseId,
      person_id: params.personId,
      channel: "whatsapp",
      direction: "outgoing",
      body,
      // As the phone's own replies are saved, so one message is never saved twice.
      provider: "meta_whatsapp",
      external_message_id: messageId,
      to_identifier: to,
      created_by: params.staffId,
      occurred_at: new Date().toISOString(),
    });
  const { error } = await save(params.text, sent.messageId);
  const images = params.images ?? [];
  let arrived = 0;
  for (const image of images) {
    const photo = image.url ? await sendWhatsAppImage(to, image.url, image.label) : null;
    if (!photo?.ok) continue;
    arrived += 1;
    await save(`Photo: ${image.label}`, photo.messageId);
  }
  if (error) {
    console.error("[whatsapp] a sent reply could not be saved.");
    return "Sent, but it could not be saved in the conversation. Do not send it again.";
  }
  if (arrived < images.length) {
    return `Sent, but only ${arrived} of ${images.length} photos went out. Send the others from your phone.`;
  }
  return "Sent.";
}

/** Emails a text that a staff member approved to the patient, and saves it in the conversation. */
export async function sendPatientEmail(
  admin: SupabaseClient,
  params: Parameters<typeof sendPatientWhatsApp>[1] & { attachments?: EmailAttachment[] },
): Promise<string> {
  const { PATIENT_EMAIL_PROVIDER, buildPatientEmail, patientEmail } =
    await import("./email/patient-email");
  const { sendEmail, senderMailbox } = await import("./email/resend.server");
  const to = patientEmail(params.person?.email);
  if (!to) throw new Error("This patient has no email address.");
  const email = buildPatientEmail(params.text);
  const sent = await sendEmail({ to: [to], ...email, attachments: params.attachments });
  if (!sent.ok) throw new Error(sent.message);
  const { error } = await admin.from("communications").insert({
    case_id: params.caseId,
    person_id: params.personId,
    channel: "email",
    direction: "outgoing",
    subject: email.subject,
    body: params.text,
    provider: PATIENT_EMAIL_PROVIDER,
    external_message_id: sent.id,
    from_identifier: senderMailbox(),
    to_identifier: to,
    created_by: params.staffId,
    occurred_at: new Date().toISOString(),
  });
  if (error) {
    console.error("[email] a sent message could not be saved.");
    return "Email sent, but it could not be saved in the conversation. Do not send it again.";
  }
  return "Email sent.";
}

/** A table that may not be there yet counts as empty. */
async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error && !isMissingSchemaError(error)) throw error;
  return error ? [] : ((data ?? []) as Row[]);
}

export async function loadCaseJourney(db: SupabaseClient, caseId: string) {
  const [journey, travel, ids, proposals, quotations, sends, views, yes, otherYes] =
    await Promise.all([
      db.rpc("get_case_journey", { p_case_id: caseId }),
      rows(
        db.from("travel_checklist").select("item, done, done_by, done_at").eq("case_id", caseId),
      ),
      rows(
        db
          .from("case_hospital_ids")
          .select("id, hospital_id, uhid, ip_number, hospitals ( name )")
          .eq("case_id", caseId)
          .order("created_at"),
      ),
      rows(
        db
          .from("case_hospital_id_proposals")
          .select("id, hospital_id, uhid, ip_number, hospitals ( name )")
          .eq("case_id", caseId)
          .eq("status", "waiting"),
      ),
      rows(
        db
          .from("patient_quotations")
          .select("id, quotation_number, document, updated_at")
          .eq("case_id", caseId)
          .order("updated_at", { ascending: false }),
      ),
      rows(
        db
          .from("patient_quotation_sends")
          .select("quotation_id, method, sent_at")
          .eq("case_id", caseId)
          .order("sent_at", { ascending: false }),
      ),
      rows(
        db
          .from("patient_quotation_views")
          .select("quotation_id, first_opened_at, patient_quotations!inner ( case_id )")
          .eq("patient_quotations.case_id", caseId),
      ),
      rows(
        db.from("communications").select("id").eq("case_id", caseId).is("is_confirmation", true),
      ),
      rows(db.from("lead_messages").select("id").eq("lead_id", caseId).is("is_confirmation", true)),
    ]);
  if (journey.error && !isMissingSchemaError(journey.error)) throw journey.error;

  const hospitalId = (row: Row): HospitalPatientId => ({
    id: row.id as string,
    hospitalId: row.hospital_id as string,
    hospitalName: text(one(row.hospitals)?.name) ?? "Hospital",
    uhid: row.uhid as string,
    ipNumber: text(row.ip_number),
  });
  return {
    journey: journey.error ? null : (journey.data as Journey | null),
    travel: travel.map((row): TravelTick => ({
      item: row.item as string,
      done: row.done === true,
      byId: text(row.done_by),
      at: text(row.done_at),
    })),
    confirmations: new Set([...yes, ...otherYes].map((row) => row.id as string)),
    hospitalIds: ids.map(hospitalId),
    proposedIds: proposals.map(hospitalId),
    quotations: quotations.map((row): CaseQuotation => {
      const document = row.document as {
        hospitals?: Array<{ name?: { en?: string } }>;
        review?: { needed?: boolean };
      };
      const sent = sends.find((s) => s.quotation_id === row.id);
      return {
        id: row.id as string,
        number: row.quotation_number as string,
        hospitals: (document.hospitals ?? []).map((h) => h.name?.en ?? "").filter(Boolean),
        isUnchecked: document.review?.needed === true,
        updatedAt: row.updated_at as string,
        sentAt: text(sent?.sent_at),
        sentAs: (text(sent?.method) as CaseQuotation["sentAs"]) ?? null,
        openedAt: text(views.find((v) => v.quotation_id === row.id)?.first_opened_at),
      };
    }),
  };
}

/** Keeps a hospital's patient number that the AI read, for staff to confirm. */
export async function proposeHospitalId(
  admin: SupabaseClient,
  params: { caseId: string; hospitalId: string; reading: HospitalReading },
): Promise<void> {
  const { reply, source, hasFiles } = params.reading;
  // A number that is in no file must be in the email itself.
  const read = (value: string | null) => {
    const id = readPatientId(value);
    return id && (hasFiles || source.includes(id)) ? id : null;
  };
  const uhid = read(reply.patient_uhid);
  if (!uhid) return;
  try {
    const { data: known, error } = await admin
      .from("case_hospital_ids")
      .select("uhid")
      .eq("case_id", params.caseId)
      .eq("hospital_id", params.hospitalId)
      .maybeSingle();
    if (error) throw error;
    if ((known as { uhid: string } | null)?.uhid === uhid) return;
    // A number that staff dismissed stays dismissed.
    const { error: failed } = await admin.from("case_hospital_id_proposals").upsert(
      {
        case_id: params.caseId,
        hospital_id: params.hospitalId,
        uhid,
        ip_number: read(reply.ip_number),
      },
      { onConflict: "case_id,hospital_id,uhid", ignoreDuplicates: true },
    );
    if (failed) throw failed;
  } catch (e) {
    // The reply itself matters more than this number.
    if (!isMissingSchemaError(e)) console.error("[journey] a UHID could not be proposed.");
  }
}

/** The hospital's quotation that staff uploaded is proof of its plan. Kept once. */
export async function keepEstimate(
  admin: SupabaseClient,
  params: {
    caseId: string;
    personId: string;
    staffId: string;
    hospitalName: string;
    bytes: Uint8Array;
    mimeType: string;
  },
): Promise<void> {
  const title = `Estimate from ${params.hospitalName}`;
  const { data, error } = await admin
    .from("documents")
    .select("id")
    .eq("case_id", params.caseId)
    .eq("title", title)
    .eq("file_size_bytes", params.bytes.byteLength)
    .is("deleted_at", null)
    .limit(1);
  if (error) throw error;
  if (!data?.length) {
    await storeCaseDocument(admin, { ...params, type: "hospital_opinion", title });
  }
}

/** Stores a file in the private bucket and adds it to the lead's documents. Returns its path. */
export async function storeCaseDocument(
  admin: SupabaseClient,
  params: {
    caseId: string;
    personId: string;
    staffId: string | null;
    type: string;
    title: string;
    bytes: Uint8Array;
    mimeType: string;
    documentDate?: string | null;
  },
): Promise<string> {
  const extension = params.mimeType.split("/")[1].replace("jpeg", "jpg");
  const path = `cases/${params.caseId}/${params.type}/${crypto.randomUUID()}.${extension}`;
  const storage = admin.storage.from("patient-intake");
  const { error: uploadError } = await storage.upload(path, params.bytes, {
    contentType: params.mimeType,
  });
  if (uploadError) throw new Error("The file could not be stored. Try again.");
  const { error } = await admin.from("documents").insert({
    case_id: params.caseId,
    person_id: params.personId,
    document_type: params.type,
    title: params.title,
    storage_path: path,
    file_size_bytes: params.bytes.byteLength,
    mime_type: params.mimeType,
    uploaded_by: params.staffId,
    document_date: params.documentDate ?? null,
  });
  if (error) {
    await storage.remove([path]);
    throw error;
  }
  return path;
}
