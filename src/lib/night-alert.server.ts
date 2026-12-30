/**
 * The emergency alert at night on the server: starts with an urgent message, rings the owner
 * up to three times until "I'm on it", and sends the patient the approved fixed text once.
 * Never logs names, numbers or messages.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadLead, type CallLead } from "./calls.server";
import { findCaseHospital, type CaseHospital } from "./case-hospital.server";
import { escapeHtml } from "./email/hospital-email";
import { isMissingSchemaError } from "./hospital-profile";
import {
  NIGHT_ACTION,
  QUIET_AFTER_ACK_MS,
  isInIndia,
  isNight,
  isRingDue,
  isRungOut,
  nightMessage,
  readEmergencyText,
  spokenAlert,
} from "./night-alert";
import { callOwner, ownerPhone } from "./phone-call.server";
import { formatPhoneInternational } from "./phone-country";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const OPEN = "id, case_id, words, attempts, last_attempt_at, patient_text_at, created_at";

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

const ringState = (row: Row) => ({
  attempts: Number(row.attempts),
  lastAttemptAt: text(row.last_attempt_at),
});

async function logNight(
  admin: SupabaseClient,
  caseId: string,
  change: { event: "rang" | "on_it"; attempt?: number; detail?: string },
  staffId: string | null = null,
): Promise<void> {
  const { error } = await admin.from("ai_intake_audit").insert({
    case_id: caseId,
    action: NIGHT_ACTION,
    human_change: change,
    changed_by: staffId,
  });
  if (error) console.error("[night-alert] a timeline entry could not be saved.");
}

/** After an urgent message. Does nothing in the daytime or before the patient is in India. */
export async function startNightAlert(
  admin: SupabaseClient,
  alert: { caseId: string; words: readonly string[]; at: Date },
  now = new Date(),
): Promise<boolean> {
  if (!isNight(alert.at)) return false;
  const [lead] = await rows(
    admin
      .from("cases")
      .select("workflow_stage, is_demo")
      .eq("id", alert.caseId)
      .is("deleted_at", null),
  );
  if (!lead || lead.is_demo === true || !isInIndia(text(lead.workflow_stage))) return false;
  const { data, error } = await admin
    .from("night_alerts")
    .select(`${OPEN}, acked_at, closed_at`)
    .eq("case_id", alert.caseId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
  const last = ((data ?? []) as Row[])[0];
  if (last) {
    // Everything is measured at the moment of the message: the job looks at the same one
    // again for half an hour. This one started the alert already.
    if (Date.parse(last.created_at as string) >= alert.at.getTime()) return false;
    const acked = text(last.acked_at);
    if (acked && alert.at.getTime() - Date.parse(acked) < QUIET_AFTER_ACK_MS) return false;
    if (!acked && !last.closed_at) {
      if (!isRungOut(ringState(last), alert.at)) {
        const words = [...new Set([...(last.words as string[]), ...alert.words])];
        if (words.length > (last.words as string[]).length) {
          await rows(admin.from("night_alerts").update({ words }).eq("id", last.id).select("id"));
        }
        return false;
      }
      await rows(
        admin
          .from("night_alerts")
          .update({ closed_at: now.toISOString() })
          .eq("id", last.id)
          .is("acked_at", null)
          .select("id"),
      );
    }
  }
  const { data: made, error: failed } = await admin
    .from("night_alerts")
    .insert({ case_id: alert.caseId, words: alert.words })
    .select(OPEN);
  // 23505: another run started it a moment ago.
  if (failed && (failed as { code?: string }).code !== "23505") throw failed;
  if (!made?.length) return false;
  await ring(admin, made[0] as Row, now);
  return true;
}

/** One round: the patient's text if it is still missing, and the owner. */
async function ring(admin: SupabaseClient, row: Row, now: Date): Promise<boolean> {
  const id = row.id as string;
  const caseId = row.case_id as string;
  const attempt = Number(row.attempts) + 1;
  // Counted first, so that two runs at the same time never ring twice.
  const claimed = await rows(
    admin
      .from("night_alerts")
      .update({ attempts: attempt, last_attempt_at: now.toISOString() })
      .eq("id", id)
      .eq("attempts", row.attempts)
      .is("acked_at", null)
      .is("closed_at", null)
      .select("id"),
  );
  if (!claimed.length) return false;
  const lead = await loadLead(admin, caseId);
  const [owner, patient] = await Promise.all([
    alertOwner(admin, { lead, words: row.words as string[], attempt }),
    row.patient_text_at ? null : textPatient(admin, id, lead),
  ]);
  const result = [owner, patient].filter(Boolean).join(" ");
  await rows(admin.from("night_alerts").update({ last_result: result }).eq("id", id).select("id"));
  await logNight(admin, caseId, { event: "rang", attempt, detail: result });
  return true;
}

async function hospitalOf(admin: SupabaseClient, caseId: string): Promise<CaseHospital | null> {
  const [plan] = await rows(
    admin.from("arrival_plans").select("hospital_id").eq("case_id", caseId),
  );
  return (await findCaseHospital(admin, caseId, text(plan?.hospital_id))).hospital;
}

/** Calls; without a provider, or when it refuses, WhatsApp and email. In words what went out. */
async function alertOwner(
  admin: SupabaseClient,
  input: { lead: CallLead; words: readonly string[]; attempt: number },
): Promise<string> {
  const { lead, attempt } = input;
  const isCalled = await callOwner(spokenAlert(lead.leadId));
  // The first email always goes: it has the hospital's number.
  if (isCalled && attempt > 1) return "Phone call made.";
  const { appUrl } = await import("./daily-brief.server");
  const hospital = await hospitalOf(admin, lead.caseId).catch(() => null);
  const message = nightMessage({
    leadId: lead.leadId,
    name: lead.name,
    phone: lead.phone ? (formatPhoneInternational(lead.phone) ?? `+${lead.phone}`) : null,
    words: input.words,
    hospital,
    attempt,
    url: `${appUrl()}/command-center`,
  });
  const ways = await writeToOwner(message, !isCalled);
  if (isCalled) return ways.length ? "Phone call made. Email sent." : "Phone call made.";
  return ways.length ? `${ways.join(" and ")} sent.` : "Nothing could be sent to the owner.";
}

/** The ways that worked: "WhatsApp", "Email". */
async function writeToOwner(
  message: { subject: string; text: string },
  withWhatsApp: boolean,
): Promise<string[]> {
  const { sendWhatsAppText } = await import("./whatsapp/send.server");
  const { emailSendingConfigured, sendEmail } = await import("./email/resend.server");
  const { dailyBriefRecipients } = await import("./daily-brief.server");
  const phone = ownerPhone();
  const to = dailyBriefRecipients();
  const [whatsapp, email] = await Promise.all([
    withWhatsApp && phone ? sendWhatsAppText(phone, message.text) : null,
    emailSendingConfigured() && to.length
      ? sendEmail({
          to,
          subject: message.subject,
          text: message.text,
          html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1f2937;max-width:560px;border-left:4px solid #b91c1c;padding-left:14px">${message.text
            .split("\n\n")
            .map(
              (p) =>
                `<p dir="auto">${escapeHtml(p)
                  .replace(/\n/g, "<br>")
                  .replace(/(https?:\/\/\S+)/, '<a href="$1">$1</a>')}</p>`,
            )
            .join("")}</div>`,
        })
      : null,
  ]);
  return [whatsapp?.ok ? "WhatsApp" : null, email?.ok ? "Email" : null].filter(
    (way): way is string => way !== null,
  );
}

async function textPatient(admin: SupabaseClient, id: string, lead: CallLead): Promise<string> {
  const [setting] = await rows(admin.from("app_settings").select("value").eq("key", "emergency"));
  const words = readEmergencyText(setting?.value);
  if (!words) return "The patient got no text: it is not approved yet.";
  const { sendPatientWhatsApp } = await import("./case-journey.server");
  try {
    // Saved before the message, so that it never counts as the follow-up after a discharge.
    await rows(
      admin.from("night_alerts").update({ patient_text: words }).eq("id", id).select("id"),
    );
    await sendPatientWhatsApp(admin, { ...lead, staffId: null, text: words });
    await rows(
      admin
        .from("night_alerts")
        .update({ patient_text_at: new Date().toISOString() })
        .eq("id", id)
        .select("id"),
    );
    return "The patient got the emergency text.";
  } catch {
    return "The emergency text did not reach the patient.";
  }
}

/** Every minute at night: rings again, and starts what the webhook could not. */
export async function runNightAlertJob(
  admin: SupabaseClient,
  now = new Date(),
): Promise<{ rang: number }> {
  const { data, error } = await admin
    .from("night_alerts")
    .select(OPEN)
    .is("acked_at", null)
    .is("closed_at", null)
    .lt("attempts", 3)
    .order("created_at")
    .limit(20);
  if (error) {
    if (isMissingSchemaError(error)) return { rang: 0 };
    throw error;
  }
  let rang = 0;
  const failed: unknown[] = [];
  const attempt = async (run: () => Promise<boolean>) => {
    try {
      if (await run()) rang += 1;
    } catch (e) {
      failed.push(e);
    }
  };
  for (const row of (data ?? []) as Row[]) {
    if (isRingDue(ringState(row), now)) await attempt(() => ring(admin, row, now));
  }
  const missed = await rows(
    admin
      .from("urgent_alerts")
      .select("case_id, words, created_at")
      .is("handled_at", null)
      .gte("created_at", new Date(now.getTime() - 30 * 60_000).toISOString())
      .order("created_at")
      .limit(20),
  );
  for (const row of missed) {
    await attempt(() =>
      startNightAlert(
        admin,
        {
          caseId: row.case_id as string,
          words: row.words as string[],
          at: new Date(row.created_at as string),
        },
        now,
      ),
    );
  }
  if (failed.length) throw new Error("A night alert could not ring.");
  return { rang };
}

/* ---------- in the app ---------- */

export type NightAlert = {
  id: string;
  caseId: string;
  leadId: string;
  name: string;
  phone: string | null;
  words: string[];
  attempts: number;
  createdAt: string;
  lastResult: string | null;
  hospital: { name: string; emergencyPhone: string | null; phone: string | null } | null;
};

/** The alerts that nobody took, newest first; [] before migration 0027. */
export async function loadNightAlerts(
  db: SupabaseClient,
  admin: SupabaseClient,
  caseId: string | null,
): Promise<NightAlert[]> {
  const query = db
    .from("night_alerts")
    .select("id, case_id, words, attempts, created_at, last_result")
    .is("acked_at", null)
    .is("closed_at", null)
    .order("created_at", { ascending: false })
    .limit(20);
  const { data, error } = await (caseId ? query.eq("case_id", caseId) : query);
  if (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
  return Promise.all(
    ((data ?? []) as Row[]).map(async (row): Promise<NightAlert> => {
      const id = row.case_id as string;
      const [lead, hospital] = await Promise.all([loadLead(admin, id), hospitalOf(admin, id)]);
      return {
        id: row.id as string,
        caseId: id,
        leadId: lead.leadId,
        name: lead.name,
        phone: lead.phone,
        words: row.words as string[],
        attempts: Number(row.attempts),
        createdAt: row.created_at as string,
        lastResult: text(row.last_result),
        hospital: hospital && {
          name: hospital.name,
          emergencyPhone: hospital.emergencyPhone,
          phone: hospital.phone,
        },
      };
    }),
  );
}

export async function takeNightAlert(
  admin: SupabaseClient,
  id: string,
  staffId: string | null,
): Promise<string> {
  const taken = await rows(
    admin
      .from("night_alerts")
      .update({ acked_at: new Date().toISOString(), acked_by: staffId })
      .eq("id", id)
      .is("acked_at", null)
      .select("case_id"),
  );
  if (!taken.length) return "This alert is already stopped.";
  await logNight(admin, taken[0].case_id as string, { event: "on_it" }, staffId);
  return "The alert is stopped. Call the patient now.";
}

/** The admin's test from Settings. */
export async function testNightAlert(): Promise<string> {
  if (await callOwner(spokenAlert(null))) return "Your phone rings in a moment.";
  const { appUrl } = await import("./daily-brief.server");
  const ways = await writeToOwner(
    {
      subject: "Test of the night alert",
      text: `This is a test of the night alert. No patient is waiting.\n\n${appUrl()}/command-center`,
    },
    true,
  );
  if (!ways.length) throw new Error("Nothing could be sent. Check the secrets.");
  return `No phone call was possible. ${ways.join(" and ")} sent instead.`;
}
