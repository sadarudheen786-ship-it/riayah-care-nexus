/**
 * The satisfaction pulse on the server. The database makes the draft when a lead reaches
 * the step; staff approve it. A rating of 1 to 3 goes to the owner by email at once and
 * stays in the Command Center until somebody solved it. Never logs names or messages.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { LEAD_COLUMNS, loadLead, readLead } from "./calls.server";
import { sendPatientWhatsApp } from "./case-journey.server";
import { claim, isClosed, release } from "./doctor-calls.server";
import { escapeHtml } from "./email/hospital-email";
import { isMissingSchemaError } from "./hospital-profile";
import { isLastQuestion } from "./last-question.server";
import {
  HOSPITAL_MOMENTS,
  LOW_RATING,
  MOMENT_LABEL,
  PULSE_ACTION,
  average,
  isLow,
  pulseText,
  readRating,
  type PulseEvent,
  type PulseMoment,
} from "./pulse";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

async function logPulse(
  admin: SupabaseClient,
  caseId: string,
  change: { event: PulseEvent; moment: PulseMoment } & Row,
  staffId: string | null,
): Promise<void> {
  const { error } = await admin.from("ai_intake_audit").insert({
    case_id: caseId,
    action: PULSE_ACTION,
    human_change: change,
    changed_by: staffId,
  });
  if (error) console.error("[pulse] a timeline entry could not be saved.");
}

type Staff = { personId: string; person: Row | null | undefined; staffId: string };
type Of = { pulseId: string; caseId: string };

async function loadPulse(admin: SupabaseClient, { pulseId, caseId }: Of): Promise<Row> {
  const [pulse] = await rows(
    admin.from("satisfaction_pulses").select("*").eq("id", pulseId).eq("case_id", caseId),
  );
  if (!pulse) throw new Error("This question is not there any more.");
  return pulse;
}

export async function decidePulse(
  admin: SupabaseClient,
  input: Of & {
    decision: { kind: "send" | "phone"; text: string } | { kind: "skip" };
    staff: Staff;
  },
): Promise<string> {
  const { pulseId, caseId, decision, staff } = input;
  const moment = (await loadPulse(admin, input)).moment as PulseMoment;
  await claim(admin, "satisfaction_pulses", pulseId, ["draft"]);
  let message = decision.kind === "skip" ? "Skipped." : "Written down as sent.";
  if (decision.kind !== "skip") {
    // Before it is sent: the database must know that this message is no follow-up.
    const { error } = await admin
      .from("satisfaction_pulses")
      .update({ text_ar: decision.text })
      .eq("id", pulseId);
    if (error) {
      await release(admin, "satisfaction_pulses", pulseId);
      throw error;
    }
  }
  if (decision.kind === "send") {
    try {
      message = await sendPatientWhatsApp(admin, { caseId, ...staff, text: decision.text });
    } catch (error) {
      await release(admin, "satisfaction_pulses", pulseId);
      throw error;
    }
  }
  const method = decision.kind === "send" ? "whatsapp" : "phone";
  const isSent = decision.kind !== "skip";
  const { error } = await admin
    .from("satisfaction_pulses")
    .update({
      status: isSent ? "sent" : "skipped",
      busy_since: null,
      decided_by: staff.staffId,
      decided_at: new Date().toISOString(),
      ...(isSent ? { method } : {}),
    })
    .eq("id", pulseId);
  if (error) console.error("[pulse] a sent question could not be marked.");
  await logPulse(
    admin,
    caseId,
    { event: isSent ? "sent" : "skipped", moment, ...(isSent ? { method } : {}) },
    staff.staffId,
  );
  return message;
}

/* ---------- the rating ---------- */

/** At once after a low rating; the timed job tries again when the email did not go out. */
async function emailOwner(admin: SupabaseClient, pulse: Row): Promise<void> {
  const { emailSendingConfigured, sendEmail } = await import("./email/resend.server");
  const { appUrl, dailyBriefRecipients } = await import("./daily-brief.server");
  const to = dailyBriefRecipients();
  if (!emailSendingConfigured() || !to.length) return;
  const lead = await loadLead(admin, pulse.case_id as string);
  const link = `${appUrl()}/case-workspace/${encodeURIComponent(lead.leadId)}`;
  const words = text(pulse.words);
  const lines = [
    `Rating: ${String(pulse.rating)} of 5`,
    `${lead.leadId}, ${lead.name}`,
    `Moment: ${MOMENT_LABEL[pulse.moment as PulseMoment]}`,
    ...(words ? [`The patient's words: ${words}`] : []),
    "Please call the patient today.",
  ];
  const result = await sendEmail({
    to,
    subject: `Low rating (${String(pulse.rating)} of 5): ${lead.leadId}`,
    text: [...lines, "", `Open the case: ${link}`].join("\n"),
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6;color:#14332e;">${lines
      .map((l) => `<p dir="auto" style="margin:0 0 8px;">${escapeHtml(l)}</p>`)
      .join(
        "",
      )}<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0e5f56;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;">Open the case</a></p></body></html>`,
  });
  if (!result.ok) throw new Error(result.message);
  const { error } = await admin
    .from("satisfaction_pulses")
    .update({ owner_emailed_at: new Date().toISOString() })
    .eq("id", pulse.id);
  if (error) console.error("[pulse] an email to the owner could not be marked.");
}

async function saveRating(
  admin: SupabaseClient,
  pulse: { id: string; caseId: string; moment: PulseMoment },
  given: { rating: number; words: string | null; communicationId: string | null },
  staffId: string | null,
): Promise<boolean> {
  const words = given.words?.trim().slice(0, 1000) || null;
  const [saved] = await rows(
    admin
      .from("satisfaction_pulses")
      .update({
        rating: given.rating,
        words,
        communication_id: given.communicationId,
        rated_at: new Date().toISOString(),
        rated_by: staffId,
      })
      .eq("id", pulse.id)
      .eq("status", "sent")
      .is("rating", null)
      .select("*"),
  );
  if (!saved) return false;
  await logPulse(
    admin,
    pulse.caseId,
    { event: "rated", moment: pulse.moment, rating: given.rating, ...(words ? { words } : {}) },
    staffId,
  );
  if (isLow(given.rating)) {
    await emailOwner(admin, saved).catch(() =>
      console.error("[pulse] the owner could not be emailed; the timed job tries again."),
    );
  }
  return true;
}

/** Whether the patient's message was the answer to a question for a rating. */
export async function rateFromReply(
  admin: SupabaseClient,
  message: {
    caseId: string;
    communicationId: string | null;
    text: string | null;
    receivedAt: string;
  },
): Promise<boolean> {
  const rating = readRating(message.text);
  if (rating === null) return false;
  let open: Row | undefined;
  try {
    [open] = await rows(
      admin
        .from("satisfaction_pulses")
        .select("id, moment, text_ar, decided_at")
        .eq("case_id", message.caseId)
        .eq("status", "sent")
        .is("rating", null)
        .order("decided_at", { ascending: false })
        .limit(1),
    );
  } catch (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
  if (!open) return false;
  const isAnswer = await isLastQuestion(admin, {
    caseId: message.caseId,
    askedAt: open.decided_at as string,
    text: text(open.text_ar),
    answeredAt: message.receivedAt,
  });
  if (!isAnswer) return false;
  return saveRating(
    admin,
    { id: open.id as string, caseId: message.caseId, moment: open.moment as PulseMoment },
    { rating, words: message.text, communicationId: message.communicationId },
    null,
  );
}

/** Staff write down a rating that was said on the phone or in other words. */
export async function writeRating(
  admin: SupabaseClient,
  input: Of & { rating: number; words: string; staffId: string },
): Promise<string> {
  const pulse = await loadPulse(admin, input);
  const isSaved = await saveRating(
    admin,
    { id: input.pulseId, caseId: input.caseId, moment: pulse.moment as PulseMoment },
    { rating: input.rating, words: input.words, communicationId: null },
    input.staffId,
  );
  if (!isSaved) throw new Error("There is a rating already, or the question was not sent.");
  return isLow(input.rating) ? "Saved. The owner gets an email." : "Rating saved.";
}

export async function handleLowRating(
  admin: SupabaseClient,
  input: Of & { note: string; staffId: string },
): Promise<string> {
  const [done] = await rows(
    admin
      .from("satisfaction_pulses")
      .update({
        handled_by: input.staffId,
        handled_at: new Date().toISOString(),
        handled_note: input.note,
      })
      .eq("id", input.pulseId)
      .eq("case_id", input.caseId)
      .lte("rating", LOW_RATING)
      .is("handled_at", null)
      .select("moment"),
  );
  if (!done) throw new Error("This was solved already.");
  await logPulse(
    admin,
    input.caseId,
    { event: "handled", moment: done.moment as PulseMoment, note: input.note },
    input.staffId,
  );
  return "Marked as solved.";
}

/** Emails to the owner that did not go out at once. */
export async function runPulseJob(admin: SupabaseClient): Promise<number> {
  let waiting: Row[];
  try {
    waiting = await rows(
      admin
        .from("satisfaction_pulses")
        .select("*")
        .lte("rating", LOW_RATING)
        .is("owner_emailed_at", null)
        .is("handled_at", null)
        // Not the one that is being emailed at this moment.
        .lt("rated_at", new Date(Date.now() - 2 * 60_000).toISOString())
        .order("rated_at")
        .limit(5),
    );
  } catch (error) {
    if (isMissingSchemaError(error)) return 0;
    throw error;
  }
  for (const pulse of waiting) await emailOwner(admin, pulse);
  return waiting.length;
}

/* ---------- for the pages ---------- */

export type PulseItem = {
  id: string;
  caseId: string;
  leadId: string;
  name: string;
  moment: PulseMoment;
  status: "draft" | "sent" | "skipped";
  isUnsure: boolean;
  text: { ar: string; en: string };
  sentAt: string | null;
  rating: number | null;
  words: string | null;
  handledAt: string | null;
  handledNote: string | null;
};

/** Everything of one lead, or every draft. Null before migration 0024. */
export async function loadPulses(
  db: SupabaseClient,
  caseId: string | null,
): Promise<PulseItem[] | null> {
  let query = db
    .from("satisfaction_pulses")
    .select(`*, cases!satisfaction_pulses_case_id_fkey ( ${LEAD_COLUMNS}, status )`)
    .order("created_at", { ascending: true })
    .limit(50);
  query = caseId ? query.eq("case_id", caseId) : query.eq("status", "draft");
  const { data, error } = await query;
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  return ((data ?? []) as Row[])
    .filter((row) => one(row.cases) && (caseId || !isClosed(one(row.cases))))
    .map((row) => {
      const lead = readLead(one(row.cases) as Row);
      const busy = text(row.busy_since);
      const moment = row.moment as PulseMoment;
      const asked = pulseText(moment);
      return {
        id: row.id as string,
        caseId: lead.caseId,
        leadId: lead.leadId,
        name: lead.name,
        moment,
        status: row.status as PulseItem["status"],
        isUnsure: Boolean(busy && Date.parse(busy) < Date.now() - 3 * 60_000),
        text: { ...asked, ar: text(row.text_ar) ?? asked.ar },
        sentAt: row.status === "sent" ? text(row.decided_at) : null,
        rating: (row.rating as number | null) ?? null,
        words: text(row.words),
        handledAt: text(row.handled_at),
        handledNote: text(row.handled_note),
      };
    });
}

export type HospitalRating = {
  average: number | null;
  count: number;
  moments: Array<{ moment: PulseMoment; average: number | null; count: number }>;
};

/**
 * What patients of this hospital answered: those with its patient number (UHID), or whose
 * only quoted hospital it is. Null before migration 0024.
 */
export async function loadHospitalRating(
  db: SupabaseClient,
  hospitalId: string,
): Promise<HospitalRating | null> {
  const { allRows } = await import("./all-rows");
  let rated: Row[];
  try {
    rated = await allRows((from, to) =>
      db
        .from("satisfaction_pulses")
        .select("case_id, moment, rating, cases!inner ( is_demo, deleted_at )")
        .not("rating", "is", null)
        .in("moment", [...HOSPITAL_MOMENTS])
        .eq("cases.is_demo", false)
        .is("cases.deleted_at", null)
        .order("id")
        .range(from, to),
    );
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  const caseIds = [...new Set(rated.map((r) => r.case_id as string))];
  const treatedAt = new Map<string, string>();
  for (let i = 0; i < caseIds.length; i += 100) {
    const part = caseIds.slice(i, i + 100);
    const [numbers, quotations] = await Promise.all([
      rows(
        db
          .from("case_hospital_ids")
          .select("case_id, hospital_id")
          .in("case_id", part)
          .order("created_at", { ascending: true }),
      ),
      rows(
        db
          .from("patient_quotations")
          .select("case_id, hospitals:document->hospitals")
          .in("case_id", part)
          .order("updated_at", { ascending: true }),
      ),
    ]);
    for (const q of quotations) {
      const quoted = (q.hospitals ?? []) as Array<{ id: string }>;
      if (quoted.length === 1) treatedAt.set(q.case_id as string, quoted[0].id);
      else treatedAt.delete(q.case_id as string);
    }
    // The newest number counts most: it comes from the hospital itself.
    for (const n of numbers) treatedAt.set(n.case_id as string, n.hospital_id as string);
  }
  const own = rated.filter((r) => treatedAt.get(r.case_id as string) === hospitalId);
  const summary = (list: Row[]) => ({
    average: average(list.map((r) => r.rating as number)),
    count: list.length,
  });
  return {
    ...summary(own),
    moments: HOSPITAL_MOMENTS.map((moment) => ({
      moment,
      ...summary(own.filter((r) => r.moment === moment)),
    })),
  };
}
