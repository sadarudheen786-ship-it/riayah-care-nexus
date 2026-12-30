/**
 * The warning before a bad review, on the server: a low rating, an angry message or strong
 * complaint words go to the Command Center and to the owner's email at once. Never logs
 * names or messages.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { emailAlerts, type AlertEmail } from "./alert-emails.server";
import { complaintWords } from "./complaint-words";
import { complaintWhy, joinComplaints, type ComplaintReason } from "./complaints";
import { escapeHtml } from "./email/hospital-email";
import { isMissingSchemaError } from "./hospital-profile";
import { stageLabel } from "./lead-stages";

type Row = Record<string, unknown>;

export type Complaint = {
  caseId: string;
  key: string;
  at: string;
  reason: ComplaintReason;
  message: string | null;
  words?: string[];
  rating?: number;
  pulseId?: string;
};

/** Safe to call again for the same message. "off" before migration 0026. */
export async function raiseComplaint(
  admin: SupabaseClient,
  complaint: Complaint,
): Promise<"new" | "known" | "off"> {
  const { data, error } = await admin.rpc("raise_complaint", {
    p_case_id: complaint.caseId,
    p_key: complaint.key,
    p_at: complaint.at,
    p_reason: complaint.reason,
    p_words: complaint.words ?? [],
    p_message: complaint.message,
    p_rating: complaint.rating ?? null,
    p_pulse_id: complaint.pulseId ?? null,
  });
  if (error) {
    if (isMissingSchemaError(error)) return "off";
    throw error;
  }
  if (data !== true) return "known";
  // The warning is saved: an email that fails is tried again by the timed job.
  await emailComplaints(admin).catch(() =>
    console.error("[complaints] the owner could not be emailed; the timed job tries again."),
  );
  return "new";
}

/** Looks for strong complaint words in one patient message. */
export async function checkComplaint(
  admin: SupabaseClient,
  message: { caseId: string; key: string; at: string; text: string | null },
): Promise<boolean> {
  const words = complaintWords(message.text);
  if (!words.length) return false;
  const { caseId, key, at } = message;
  const outcome = await raiseComplaint(admin, {
    caseId,
    key,
    at,
    reason: "words",
    words,
    message: message.text,
  });
  return outcome === "new";
}

export const emailComplaints = (admin: SupabaseClient, now = new Date()): Promise<number> =>
  emailAlerts(
    admin,
    "complaint_alerts",
    (alert, lead) =>
      complaintEmail({
        ...lead,
        why: complaintWhy({
          reasons: alert.reasons as string[],
          words: alert.words as string[],
          rating: alert.rating as number | null,
        }),
        message: alert.message as string | null,
      }),
    now,
  );

/** For the owner. The subject has no name: a locked phone shows it. */
export function complaintEmail(input: {
  leadId: string;
  name: string | null;
  why: string;
  message: string | null;
  appUrl: string;
}): AlertEmail {
  const url = `${input.appUrl}/case-workspace/${encodeURIComponent(input.leadId)}`;
  const lines = [
    [input.leadId, input.name].filter(Boolean).join(" "),
    `The patient ${input.why}.`,
    ...(input.message ? [`The patient's words: ${input.message.slice(0, 600)}`] : []),
    "Call the patient today, before they post about it. Then close it in RiayahOS with a short note.",
  ];
  return {
    subject: `Call before they post: ${input.leadId}`,
    text: [...lines, "", `Open the case: ${url}`, "", "Internal only. Do not forward."].join("\n"),
    html: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6;color:#14332e;">${lines
      .map((l) => `<p dir="auto" style="margin:0 0 8px;">${escapeHtml(l)}</p>`)
      .join(
        "",
      )}<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#b91c1c;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;">Open the case</a></p><p style="color:#6b7280;font-size:13px;">Internal only. Do not forward.</p></body></html>`,
  };
}

/* ---------- for the pages ---------- */

export type OpenComplaint = NonNullable<ReturnType<typeof joinComplaints>> & {
  caseId: string;
  why: string;
  stage: string;
};

/** The open warnings, one for each patient. Empty before migration 0026. */
export async function loadComplaints(
  db: SupabaseClient,
  caseId: string | null,
): Promise<OpenComplaint[]> {
  let query = db
    .from("complaint_alerts")
    .select("case_id, message_at, reasons, words, message, rating, cases ( workflow_stage )")
    .is("handled_at", null)
    .order("message_at", { ascending: false })
    .limit(200);
  if (caseId) query = query.eq("case_id", caseId);
  const { data, error } = await query;
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
  const byCase = new Map<string, Row[]>();
  for (const row of (data ?? []) as Row[]) {
    byCase.set(row.case_id as string, [...(byCase.get(row.case_id as string) ?? []), row]);
  }
  return [...byCase].flatMap(([id, found]) => {
    const joined = joinComplaints(
      found.map((row) => ({
        reasons: row.reasons as string[],
        words: row.words as string[],
        rating: row.rating as number | null,
        message: row.message as string | null,
        at: row.message_at as string,
      })),
    );
    const lead = (Array.isArray(found[0].cases) ? found[0].cases[0] : found[0].cases) as Row | null;
    return joined
      ? [
          {
            ...joined,
            caseId: id,
            why: complaintWhy(joined),
            stage: stageLabel(lead?.workflow_stage as string),
          },
        ]
      : [];
  });
}
