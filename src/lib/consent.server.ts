/** Consent to share reports, on the server. Never logs names, numbers or messages. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendPatientWhatsApp } from "./case-journey.server";
import {
  CONSENT_BUTTON,
  mayShareReports,
  saysYes,
  NEEDS_QUALITY_MIGRATION,
  type ConsentStatus,
} from "./consent";
import { CONSENT_YES } from "./first-reply";
import { isMissingSchemaError } from "./hospital-profile";
import { isLastQuestion } from "./last-question.server";
import type { ReplyLanguage } from "./whatsapp-replies";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

/** Undefined before migration 0024; null when nobody asked and nobody agreed. */
async function findConsent(db: SupabaseClient, caseId: string): Promise<Row | null | undefined> {
  const { data, error } = await db
    .from("report_consents")
    .select("*, users!report_consents_recorded_by_fkey ( full_name )")
    .eq("case_id", caseId)
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error)) return undefined;
    throw error;
  }
  return (data as Row | null) ?? null;
}

function readStatus(row: Row | null): Omit<ConsentStatus, "canAsk"> {
  const givenAt = text(row?.given_at);
  const askedAt = text(row?.asked_at);
  return {
    state: givenAt ? "given" : askedAt ? "asked" : "missing",
    isWarningOnly: !givenAt && row?.already_sent === true,
    askedAt,
    givenAt,
    method: (text(row?.method) as ConsentStatus["method"]) ?? null,
    proof: text(row?.words) ?? text(row?.note),
    recordedBy: text(one(row?.users)?.full_name),
  };
}

const approvedQuestion = async (admin: SupabaseClient) => {
  const { loadFirstReply } = await import("./whatsapp/auto-reply.server");
  return (await loadFirstReply(admin))?.consent ?? null;
};

/** Null before migration 0024. */
export async function loadConsent(
  db: SupabaseClient,
  admin: SupabaseClient,
  caseId: string,
): Promise<ConsentStatus | null> {
  const row = await findConsent(db, caseId);
  if (row === undefined) return null;
  return { ...readStatus(row), canAsk: (await approvedQuestion(admin)) !== null };
}

/** Before anything of a patient goes to a hospital. Until migration 0024 nothing is checked. */
export async function requireConsent(admin: SupabaseClient, caseId: string): Promise<void> {
  const row = await findConsent(admin, caseId);
  if (row === undefined || mayShareReports(readStatus(row))) return;
  throw new Error(
    "The patient's consent is missing. Ask for it on WhatsApp or by phone, then send the reports.",
  );
}

/** Whether the "report received" reply should also ask for consent. */
export async function needsConsentQuestion(
  admin: SupabaseClient,
  caseId: string,
): Promise<boolean> {
  const row = await findConsent(admin, caseId);
  return row !== undefined && !text(row?.given_at);
}

export async function noteConsentAsked(
  admin: SupabaseClient,
  asked: { caseId: string; text: string; staffId: string | null },
): Promise<void> {
  const { error } = await admin.rpc("record_consent_asked", {
    p_case_id: asked.caseId,
    p_text: asked.text,
    p_by: asked.staffId,
  });
  if (error) throw error;
}

/** Sends the approved question because a staff member pressed the button. */
export async function askConsent(
  admin: SupabaseClient,
  input: {
    caseId: string;
    staff: { personId: string; person: Row | null | undefined; staffId: string };
  },
): Promise<string> {
  const row = await findConsent(admin, input.caseId);
  if (row === undefined) throw new Error(NEEDS_QUALITY_MIGRATION);
  if (text(row?.given_at)) throw new Error("The patient agreed already.");
  const question = await approvedQuestion(admin);
  if (!question) {
    throw new Error("The admin has to approve the consent text in Settings, Agents first.");
  }
  const { data: state } = await admin
    .from("lead_conversation_state")
    .select("language")
    .eq("lead_id", input.caseId)
    .maybeSingle();
  const language: ReplyLanguage = (state as Row | null)?.language === "en" ? "en" : "ar";
  const message = await sendPatientWhatsApp(admin, {
    caseId: input.caseId,
    ...input.staff,
    text: question[language],
    buttons: [{ id: CONSENT_BUTTON, title: CONSENT_YES[language] }],
  });
  await noteConsentAsked(admin, {
    caseId: input.caseId,
    text: question[language],
    staffId: input.staff.staffId,
  }).catch(() => {
    throw new Error("The question was sent, but it could not be saved. Do not send it again.");
  });
  return message;
}

/** Records the patient's yes with the message as proof. False when it is no clear yes. */
export async function recordConsentReply(
  admin: SupabaseClient,
  message: {
    caseId: string;
    communicationId: string | null;
    text: string | null;
    buttonId: string | null;
    receivedAt: string;
  },
): Promise<boolean> {
  if (!saysYes(message.text, message.buttonId)) return false;
  const row = await findConsent(admin, message.caseId);
  const askedAt = text(row?.asked_at);
  if (!row || !askedAt || text(row.given_at)) return false;
  // The button says itself which question it answers; a bare "yes" does not.
  const isAnswer =
    message.buttonId !== null ||
    (await isLastQuestion(admin, {
      caseId: message.caseId,
      askedAt,
      text: text(row.asked_text),
      answeredAt: message.receivedAt,
    }));
  if (!isAnswer) return false;
  const { data, error } = await admin.rpc("record_consent_reply", {
    p_case_id: message.caseId,
    p_communication_id: message.communicationId,
    p_words: message.text?.trim() || "Yes (button)",
  });
  if (error) throw error;
  return data === true;
}
