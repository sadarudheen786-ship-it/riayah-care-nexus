/**
 * The assistant: short questions to the CRM, from the owner's own WhatsApp or from the
 * dashboard. It only reads. It never moves a lead, writes to a patient or approves anything,
 * and it says only the stage and the next step, never a diagnosis. Pure code, no AI.
 */

import { z } from "zod";
import type { ActionItem, ActionReason } from "./command-center";

export type Question =
  | { kind: "needs" }
  | { kind: "status"; who: string }
  | { kind: "arrivals"; days: "today" | "week" }
  | { kind: "overdue" }
  | { kind: "new_leads" }
  | { kind: "help" }
  | { kind: "unknown" };

/** What the buttons of the Ask box send. */
export const EXAMPLES = [
  "Who needs me today?",
  "Arrivals today",
  "Arrivals this week",
  "Overdue",
  "New leads today",
] as const;

export function readQuestion(text: string | null): Question {
  const words = (text ?? "")
    .trim()
    .toLowerCase()
    .replace(/[?!.,؟]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const status = words.match(/^(?:status|stage)(?: of)?(?: (.+))?$/);
  if (status) return status[1] ? { kind: "status", who: status[1] } : { kind: "help" };
  if (/^rc-[\w-]+$/.test(words)) return { kind: "status", who: words };
  if (/\bneeds? (me|us|action|attention)\b/.test(words)) return { kind: "needs" };
  if (/\barriv(al|als|es|ing|e)\b/.test(words)) {
    return { kind: "arrivals", days: /\bweek\b/.test(words) ? "week" : "today" };
  }
  if (/\boverdue\b/.test(words)) return { kind: "overdue" };
  if (/\bnew leads?\b|\bleads today\b/.test(words)) return { kind: "new_leads" };
  if (/^(help|hi|hello|menu|start)$/.test(words)) return { kind: "help" };
  return { kind: "unknown" };
}

export const HELP = `You can ask:
- who needs me today?
- status <name or lead ID>
- arrivals today, or arrivals this week
- overdue
- new leads today
I only read. I change nothing and send nothing to patients.`;

/** Without the words of the patient, which can say what is wrong with them. */
const REASONS: Record<ActionReason, string> = {
  urgent_words: "call now, urgent message",
  complaint: "unhappy, call today",
  low_rating: "gave a low rating, call today",
  arrival_missing: "arrives soon, not everything is ready",
  patient_waiting: "waits for a reply",
  new_lead_uncontacted: "new, no message sent yet",
  hospital_replied: "the hospital replied",
  reports_not_sent: "reports not sent to a hospital",
  hospital_overdue: "the hospital has not replied",
  no_coordinator: "no coordinator",
};

const MAX_LINES = 8;
/** At most eight lines, and how many more there are. */
export function shortList(lines: readonly string[]): string[] {
  const more = lines.length - MAX_LINES;
  return [
    ...lines.slice(0, MAX_LINES).map((l) => `- ${l}`),
    ...(more > 0 ? [`and ${more} more`] : []),
  ];
}

const age = (hours: number) =>
  hours < 1 ? "" : hours < 48 ? ` (${hours} h)` : ` (${Math.floor(hours / 24)} days)`;

export function needsText(actions: readonly ActionItem[]): string {
  // One line for each patient: the most urgent reason comes first.
  const seen = new Set<string>();
  const lines = actions
    .filter((a) => !seen.has(a.caseId) && seen.add(a.caseId))
    .map((a) => `${a.leadId} ${a.name}: ${REASONS[a.reason]}${age(a.ageHours)}`);
  if (!lines.length) return "Nobody needs you now.";
  const title = lines.length === 1 ? "1 patient needs you:" : `${lines.length} patients need you:`;
  return [title, ...shortList(lines)].join("\n");
}

/* ---------- who may ask on WhatsApp ---------- */

const digitsOf = (phone: string) => phone.replace(/\D/g, "").replace(/^00/, "");

export const askerSchema = z.object({
  name: z.string().trim().min(1, "Write a name for every number.").max(80),
  phone: z
    .string()
    .transform(digitsOf)
    .refine(
      (digits) => /^[1-9]\d{9,14}$/.test(digits),
      "Write each number with its country code, for example +91 and then the number.",
    ),
  /** May also see the money. */
  isAdmin: z.boolean(),
});
export type Asker = z.infer<typeof askerSchema>;
export const askersSchema = z
  .array(askerSchema)
  .max(10)
  .refine((list) => new Set(list.map((a) => a.phone)).size === list.length, {
    message: "A number is in the list twice.",
  });
export const readAskers = (value: unknown): Asker[] =>
  askersSchema.safeParse((value as { numbers?: unknown } | null)?.numbers).data ?? [];

/** The whole number has to be the same: never the last digits only. */
export const askerOf = (askers: readonly Asker[], phone: string): Asker | null =>
  askers.find((a) => a.phone === digitsOf(phone)) ?? null;
