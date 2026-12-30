/** Emails to the owner about messages that cannot wait. Each goes out once. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { tidyPatientName } from "./email/hospital-email";
import { isMissingSchemaError } from "./hospital-profile";
import { leadDisplayId } from "./phone-country";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

const DAY_MS = 24 * 3_600_000;
/** A patient who writes five messages in a row alerts by email once. */
const EMAIL_PAUSE_MS = 30 * 60_000;

export type AlertEmail = { subject: string; text: string; html: string };

/** Emails the alerts that wait in `table`, also those whose email failed before. */
export async function emailAlerts(
  admin: SupabaseClient,
  table: "urgent_alerts" | "complaint_alerts",
  render: (alert: Row, lead: { leadId: string; name: string | null; appUrl: string }) => AlertEmail,
  now: Date,
): Promise<number> {
  const { data: found, error } = await admin
    .from(table)
    .select(
      "*, cases ( case_number, is_demo, persons!cases_person_id_fkey ( first_name, last_name ) )",
    )
    .eq("email_status", "waiting")
    .order("created_at")
    .limit(10);
  if (error) {
    if (isMissingSchemaError(error)) return 0;
    throw error;
  }
  const waiting = (found ?? []) as Row[];
  if (!waiting.length) return 0;
  const { emailSendingConfigured, sendEmail } = await import("./email/resend.server");
  const { appUrl, dailyBriefRecipients } = await import("./daily-brief.server");
  const to = dailyBriefRecipients();
  if (!emailSendingConfigured() || !to.length) return 0;

  let sent = 0;
  for (const alert of waiting) {
    const mark = async (change: Row, from = "waiting") => {
      const { data, error: failed } = await admin
        .from(table)
        .update(change)
        .eq("id", alert.id as string)
        .eq("email_status", from)
        .select("id");
      if (failed) throw failed;
      return Boolean(data?.length);
    };
    const lead = one(alert.cases);
    const isOld = now.getTime() - Date.parse(alert.created_at as string) > DAY_MS;
    const recent = await admin
      .from(table)
      .select("id")
      .eq("case_id", alert.case_id as string)
      .eq("email_status", "sent")
      .is("handled_at", null)
      .gte("emailed_at", new Date(now.getTime() - EMAIL_PAUSE_MS).toISOString())
      .limit(1);
    if (recent.error) throw recent.error;
    if (alert.handled_at || isOld || lead?.is_demo === true || recent.data?.length) {
      await mark({ email_status: "skipped" });
      continue;
    }
    // Marked first: two runs at the same time never send it twice.
    if (!(await mark({ email_status: "sent", emailed_at: now.toISOString() }))) continue;
    const person = one(lead?.persons);
    const email = render(alert, {
      leadId: leadDisplayId(text(lead?.case_number), alert.case_id as string),
      name: tidyPatientName(
        [text(person?.first_name), text(person?.last_name)].filter(Boolean).join(" "),
      ),
      appUrl: appUrl(),
    });
    const result = await sendEmail({ to, ...email });
    if (result.ok) sent += 1;
    else {
      console.error("[alerts] an email to the owner was not sent; it is tried again.");
      await mark({ email_status: "waiting", emailed_at: null }, "sent");
    }
  }
  return sent;
}
