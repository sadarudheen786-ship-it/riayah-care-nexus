/**
 * The form of the public second opinion page, on the server. Everyone can reach it, so it
 * takes nothing without Cloudflare Turnstile, and only so often from one visitor. A sent
 * form goes through the one lead intake. Never logs names, numbers, words or files.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { CONSENT_YES, type ConsentTexts } from "./first-reply";
import { isMissingSchemaError } from "./hospital-profile";
import { loadPhotos } from "./quotation-photos";
import { parseHospitalWording } from "./quotation-draft";
import type { Bilingual } from "./quotation";
import {
  FORM_COUNTRIES,
  MAX_FILES,
  MAX_FILE_BYTES,
  OPINION_PATH,
  OPINION_PROVIDER,
  formConsent,
  formMessage,
  fullPhone,
  opinionAttribution,
  opinionFormSchema,
  readTracking,
  reportName,
  reportType,
} from "./opinion";
import { hmacHex, makeSignedKey, readSignedKey } from "./signed-key.server";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const env = (name: string) => process.env[name]?.trim() || null;
const serverSecret = () => env("SUPABASE_SERVICE_ROLE_KEY") ?? "";

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

/* ---------- whether the form is there ---------- */

export type FormState = {
  hasTurnstile: boolean;
  hasConsentText: boolean;
  hasMigration: boolean;
};
export type OpenForm = { siteKey: string; consent: ConsentTexts; consentKey: string };

/** The form only opens when all of its parts are there. The WhatsApp button always works. */
export async function readFormState(
  admin: SupabaseClient,
): Promise<{ state: FormState; form: OpenForm | null }> {
  const siteKey = env("TURNSTILE_SITE_KEY");
  const { loadFirstReply } = await import("./whatsapp/auto-reply.server");
  const [settings, table] = await Promise.all([
    loadFirstReply(admin),
    admin.from("form_hits").select("id").limit(1),
  ]);
  if (table.error && !isMissingSchemaError(table.error)) throw table.error;
  const approved = settings?.consent ?? null;
  const state = {
    hasTurnstile: Boolean(siteKey && env("TURNSTILE_SECRET_KEY")),
    hasConsentText: approved !== null,
    hasMigration: !table.error,
  };
  if (!siteKey || !approved || !state.hasTurnstile || !state.hasMigration) {
    return { state, form: null };
  }
  const consent = { ar: formConsent(approved.ar), en: formConsent(approved.en) };
  const consentKey = hmacHex(`opinion-consent:${consent.ar}\n${consent.en}`, serverSecret());
  return { state, form: { siteKey, consent, consentKey } };
}

/* ---------- the hospitals ---------- */

export type PageHospital = {
  name: Bilingual;
  city: Bilingual | null;
  photo: { url: string; credit: string | null } | null;
};

/** The partner hospitals, those with a photo first. */
export async function loadPageHospitals(admin: SupabaseClient): Promise<PageHospital[]> {
  const { data, error } = await admin
    .from("hospitals")
    .select("*")
    .is("deleted_at", null)
    .eq("is_active", true)
    .order("name");
  if (error) throw error;
  const rows = (data ?? []) as Row[];
  // The names are still useful when the photos cannot be read.
  const photos = await loadPhotos(
    admin,
    rows.map((r) => r.id as string),
  ).catch(() => ({}) as Awaited<ReturnType<typeof loadPhotos>>);
  return rows
    .map((row) => {
      const wording = parseHospitalWording(row.quotation_details);
      const name = row.name as string;
      const city = text(row.city);
      return {
        name: { en: name, ar: text(wording.nameAr) ?? name },
        city: city ? { en: city, ar: text(wording.cityAr) ?? city } : null,
        photo: photos[row.id as string] ?? null,
      };
    })
    .sort((a, b) => Number(Boolean(b.photo)) - Number(Boolean(a.photo)));
}

/* ---------- a sent form ---------- */

/** What went wrong, for the page: it has the words in both languages. */
export type FormProblem =
  "closed" | "invalid" | "phone" | "outdated" | "robot" | "too_often" | "failed";

/** Other websites cannot send this form from their visitors' browsers. */
function isFromOurPage(request: Request): boolean {
  const origin = request.headers.get("origin");
  return Boolean(
    origin && URL.canParse(origin) && new URL(origin).host === new URL(request.url).host,
  );
}

async function passesTurnstile(token: string, ip: string | null): Promise<boolean> {
  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      secret: env("TURNSTILE_SECRET_KEY"),
      response: token,
      ...(ip ? { remoteip: ip } : {}),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const result = (await response.json()) as { success?: unknown };
  return result.success === true;
}

/** Many patients can share one address at a phone company, so that limit is the wide one. */
const LIMITS = {
  phone: { limit: 3, minutes: 24 * 60 },
  address: { limit: 10, minutes: 60 },
  all: { limit: 100, minutes: 60 },
};

async function mayGoOn(admin: SupabaseClient, kind: keyof typeof LIMITS, value: string) {
  const { data, error } = await admin.rpc("take_form_hit", {
    p_key: `${kind}:${hmacHex(`form-hit:${value}`, serverSecret()).slice(0, 40)}`,
    p_limit: LIMITS[kind].limit,
    p_minutes: LIMITS[kind].minutes,
  });
  if (error) throw error;
  return data === true;
}

const FILE_KEY = "opinion-file:v1";
const FILE_KEY_MS = 30 * 60_000;

type Sent = { ok: true; fileKey: string } | { ok: false; problem: FormProblem };

/** Makes the lead. `later` is the AI reading, to run after the answer. */
export async function sendOpinionForm(
  request: Request,
  rawBody: string,
): Promise<{ sent: Sent; later: (() => Promise<unknown>) | null }> {
  const refuse = (problem: FormProblem) => ({ sent: { ok: false as const, problem }, later: null });
  if (!isFromOurPage(request)) return refuse("invalid");
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return refuse("invalid");
  }
  const parsed = opinionFormSchema.safeParse(body);
  if (!parsed.success) return refuse("invalid");
  const form = parsed.data;
  const country = FORM_COUNTRIES.find((c) => c.code === form.country);
  const phone = fullPhone(form.phone, country?.dial ?? "");
  if (!phone) return refuse("phone");

  const admin = await adminDb();
  const open = (await readFormState(admin)).form;
  if (!open) return refuse("closed");
  // The patient must have seen the text that is approved now.
  if (form.consentKey !== open.consentKey) return refuse("outdated");
  const ip = request.headers.get("cf-connecting-ip");
  if (!(await passesTurnstile(form.token, ip))) return refuse("robot");
  if (
    !(await mayGoOn(admin, "address", ip ?? "unknown")) ||
    !(await mayGoOn(admin, "phone", phone)) ||
    !(await mayGoOn(admin, "all", "all"))
  ) {
    return refuse("too_often");
  }

  const tracking = readTracking(new URLSearchParams(form.query));
  const { ingestIntakeEvent } = await import("./intake/pipeline.server");
  const message = formMessage(form);
  const intake = await ingestIntakeEvent({
    channel: "website",
    provider: OPINION_PROVIDER,
    externalEventId: form.id,
    contact: {
      name: form.name,
      phone,
      whatsapp: phone,
      country: country?.dial ? country.en : null,
      language: form.language === "ar" ? "Arabic" : "English",
    },
    message,
    attribution: {
      ...opinionAttribution(tracking),
      landingUrl: `${new URL(request.url).origin}${OPINION_PATH}`,
    },
    deferAi: true,
  });
  const { intakeEventId, caseId } = intake;
  if (!caseId) return refuse("failed");
  const communicationId = await recordCheckbox(admin, {
    caseId,
    intakeEventId,
    asked: open.consent[form.language],
    words: `☑ ${CONSENT_YES[form.language]}`,
  }).catch(() => {
    // The lead is there. Staff see that the consent is missing and ask for it.
    console.error("[opinion] the consent of a form could not be recorded.");
    return null;
  });
  return {
    sent: {
      ok: true,
      fileKey: makeSignedKey(FILE_KEY, intakeEventId, {
        secret: serverSecret(),
        lifetimeMs: FILE_KEY_MS,
      }),
    },
    later:
      intake.status === "duplicate_ignored"
        ? null
        : async () => {
            const { readTextMessageWithAi } = await import("./whatsapp/process.server");
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            await readTextMessageWithAi(supabaseAdmin, {
              intakeEventId,
              caseId,
              communicationId: intake.communicationId ?? communicationId,
              text: message,
            });
          },
  };
}

/**
 * Only for a lead that this form made: nobody checked that the phone number is the sender's
 * own, so a form can never open the reports of a patient who is there already. Staff read
 * in the form's message that the box was ticked, and ask that patient themselves.
 */
async function recordCheckbox(
  admin: SupabaseClient,
  given: { caseId: string; intakeEventId: string; asked: string; words: string },
): Promise<string | null> {
  const [event, first] = await Promise.all([
    admin
      .from("lead_intake_events")
      .select("communication_id")
      .eq("id", given.intakeEventId)
      .maybeSingle(),
    admin
      .from("lead_attribution")
      .select("id")
      .eq("intake_event_id", given.intakeEventId)
      .eq("is_first_touch", true)
      .limit(1),
  ]);
  if (event.error ?? first.error) throw event.error ?? first.error;
  const communicationId = text((event.data as Row | null)?.communication_id);
  if (!first.data?.length) return communicationId;
  const { error } = await admin.rpc("record_form_consent", {
    p_case_id: given.caseId,
    p_communication_id: communicationId,
    p_text: given.asked,
    p_words: given.words,
  });
  if (error) throw error;
  return communicationId;
}

/* ---------- its files, one request for each ---------- */

export type FileProblem = "expired" | "type" | "size" | "failed";

/** Saves one report privately, like a file from WhatsApp. `later` lets the AI read it. */
export async function saveOpinionFile(
  request: Request,
): Promise<
  { ok: true; later: (() => Promise<unknown>) | null } | { ok: false; problem: FileProblem }
> {
  const position = Number(request.headers.get("x-file-number"));
  if (!isFromOurPage(request) || !Number.isInteger(position)) {
    return { ok: false, problem: "failed" };
  }
  if (position < 1 || position > MAX_FILES) return { ok: false, problem: "failed" };
  const eventId = readSignedKey(FILE_KEY, request.headers.get("x-file-key") ?? "", serverSecret());
  if (!eventId) return { ok: false, problem: "expired" };
  if (Number(request.headers.get("content-length") ?? 0) > MAX_FILE_BYTES) {
    return { ok: false, problem: "size" };
  }

  const admin = await adminDb();
  const { data: event, error } = await admin
    .from("lead_intake_events")
    .select("case_id")
    .eq("id", eventId)
    .eq("provider", OPINION_PROVIDER)
    .maybeSingle();
  if (error) throw error;
  const caseId = text((event as Row | null)?.case_id);
  if (!caseId) return { ok: false, problem: "failed" };
  const externalId = `${eventId}:${position}`;
  const { data: saved, error: finding } = await admin
    .from("lead_intake_attachments")
    .select("id")
    .eq("lead_id", caseId)
    .eq("external_id", externalId)
    .limit(1);
  if (finding) throw finding;
  // Sent again after a weak connection: it is there already.
  if (saved?.length) return { ok: true, later: null };

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.byteLength || bytes.byteLength > MAX_FILE_BYTES) return { ok: false, problem: "size" };
  const type = reportType(bytes);
  if (!type) return { ok: false, problem: "type" };
  let name = "";
  try {
    name = decodeURIComponent(request.headers.get("x-file-name") ?? "");
  } catch {
    // Without its name it is called "report-1".
  }
  const { INTAKE_BUCKET } = await import("./whatsapp/attachments.server");
  const path = `cases/${caseId}/website/${eventId}-${position}.${type.ext}`;
  const { error: uploading } = await admin.storage
    .from(INTAKE_BUCKET)
    .upload(path, bytes, { contentType: type.mime, upsert: true });
  if (uploading) return { ok: false, problem: "failed" };
  const { data: row, error: saving } = await admin
    .from("lead_intake_attachments")
    .upsert(
      {
        lead_id: caseId,
        source: "website",
        external_id: externalId,
        attachment_type: "report",
        file_name: reportName(name, position, type.ext),
        mime_type: type.mime,
        size_bytes: bytes.byteLength,
        storage_path: path,
        download_status: "stored",
        ai_status: "pending",
      },
      { onConflict: "storage_path" },
    )
    .select("id")
    .single();
  if (saving) throw saving;
  return {
    ok: true,
    later: async () => {
      const { retryWhatsAppAttachment } = await import("./whatsapp/process.server");
      await retryWhatsAppAttachment((row as Row).id as string);
    },
  };
}
