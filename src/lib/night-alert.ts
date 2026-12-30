/**
 * The emergency alert at night, for patients who are in India: when it rings, how often,
 * and its fixed texts. Pure code.
 */

import { textProblem } from "./agents";
import { stageIndex } from "./lead-stages";

export const NIGHT_FROM_HOUR = 21;
export const NIGHT_TO_HOUR = 8;
export const MAX_ATTEMPTS = 3;
export const RING_EVERY_MS = 10 * 60_000;
/** After "I'm on it", further messages of the same patient do not ring again for a while. */
export const QUIET_AFTER_ACK_MS = 30 * 60_000;

/** Minutes since midnight in India (UTC+5:30 all year). */
const indiaMinute = (now: Date) => (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;

/** From 21:00 to 08:00 India time. */
export function isNight(now: Date): boolean {
  const minute = indiaMinute(now);
  return minute >= NIGHT_FROM_HOUR * 60 || minute < NIGHT_TO_HOUR * 60;
}

/** Also for a while after 08:00: an alert of 07:59 still rings three times. */
export const isNightJobTime = (now: Date) =>
  isNight(now) || indiaMinute(now) < NIGHT_TO_HOUR * 60 + 45;

/** Arrived up to and including discharged. */
export function isInIndia(stage: string | null | undefined): boolean {
  const at = stageIndex(stage);
  return at >= stageIndex("arrival") && at <= stageIndex("discharge");
}

export type RingState = { attempts: number; lastAttemptAt: string | null };

export function isRingDue({ attempts, lastAttemptAt }: RingState, now: Date): boolean {
  if (attempts >= MAX_ATTEMPTS) return false;
  if (!lastAttemptAt) return true;
  // The job runs once a minute, a few seconds early or late.
  return now.getTime() - Date.parse(lastAttemptAt) >= RING_EVERY_MS - 20_000;
}

/** It rang three times and the last time is over: a new message starts from the beginning. */
export const isRungOut = ({ attempts, lastAttemptAt }: RingState, now: Date) =>
  attempts >= MAX_ATTEMPTS &&
  (!lastAttemptAt || now.getTime() - Date.parse(lastAttemptAt) >= RING_EVERY_MS - 20_000);

/* ---------- the fixed text to the patient ---------- */

export const EMERGENCY_TEXT_MAX = 640;

/** What the admin sees first. Nothing is sent before it is approved. */
export const SUGGESTED_EMERGENCY_TEXT =
  "وصلتنا رسالتكم، ونتصل عليكم الحين. إذا الحالة طارئة، اتصلوا على 112 أو روحوا مباشرة لقسم الطوارئ في المستشفى.";
export const EMERGENCY_TEXT_MEANING =
  "We got your message and are calling you now. If it is an emergency, call 112 or go straight to the hospital's emergency department.";

export function emergencyTextProblem(text: string): string | null {
  const words = text.trim();
  if (!words) return "Write the text for the patient.";
  if (words.length > EMERGENCY_TEXT_MAX) {
    return `The text may have up to ${EMERGENCY_TEXT_MAX} characters.`;
  }
  if (!/112|١١٢/.test(words)) return "The text must name the emergency number 112.";
  if (!/[\u0600-\u06ff]/.test(words)) return "Write the text in Arabic.";
  const problem = textProblem(words);
  return problem && !problem.includes("medical") ? `This text may not be used: ${problem}.` : null;
}

/** The approved text, or null as long as nobody approved one. */
export function readEmergencyText(value: unknown): string | null {
  const text = (value as { text?: unknown } | null)?.text;
  return typeof text === "string" && emergencyTextProblem(text) === null ? text.trim() : null;
}

/* ---------- what the owner gets ---------- */

export type HospitalContact = {
  name: string;
  emergencyPhone: string | null;
  phone: string | null;
} | null;

export function hospitalLine(hospital: HospitalContact): string {
  if (!hospital) return "Hospital: not clear from the lead. Look in the workspace.";
  if (hospital.emergencyPhone) return `${hospital.name}, emergency: ${hospital.emergencyPhone}`;
  return hospital.phone
    ? `${hospital.name}, general number: ${hospital.phone} (no emergency number is saved)`
    : `${hospital.name}: no phone number is saved in its profile`;
}

/** What the phone says. No name and nothing medical: anyone may pick up. */
export function spokenAlert(leadId: string | null, action = "press: I am on it"): string {
  if (!leadId) return "This is a test call from Riayah O S. The night alert works. Goodbye.";
  const digits = leadId.replace(/^RC-/i, "").split("").join(" ");
  const line = `Urgent alert from Riayah O S. A patient needs you now. Lead ${digits}.`;
  return `${line} Open Riayah O S and ${action}. ${line}`;
}

export function nightMessage(input: {
  leadId: string;
  name: string | null;
  phone: string | null;
  words: readonly string[];
  hospital: HospitalContact;
  attempt: number;
  url: string;
}): { subject: string; text: string } {
  const again = input.attempt > 1 ? ` (alert ${input.attempt} of ${MAX_ATTEMPTS})` : "";
  return {
    // No name in the subject: a locked phone shows it.
    subject: `EMERGENCY AT NIGHT: call ${input.leadId} now${again}`,
    text: [
      `EMERGENCY AT NIGHT${again}`,
      `${[input.leadId, input.name].filter(Boolean).join(" ")}\nThe patient wrote about: ${input.words.join(", ")}`,
      `Patient: ${input.phone ?? "no phone number saved"}\n${hospitalLine(input.hospital)}\nEmergency number in India: 112`,
      input.attempt < MAX_ATTEMPTS
        ? `Press "I'm on it" here, or the alert comes again: ${input.url}`
        : `This was the last alert. Press "I'm on it" here: ${input.url}`,
    ].join("\n\n"),
  };
}

/* ---------- the timeline ---------- */

export const NIGHT_ACTION = "night_alert";

export function nightEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const detail = typeof change.detail === "string" ? change.detail : null;
  if (change.event === "on_it") return { title: "Night alert: “I'm on it”", detail, byAi: false };
  return {
    title: `Night alert ${typeof change.attempt === "number" ? change.attempt : ""} of ${MAX_ATTEMPTS} sent to the owner`,
    detail,
    byAi: false,
  };
}
