/** Runs something once every Monday, and tries again when it did not work. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError } from "./hospital-profile";
import { indiaDate, isMondayFrom } from "./india-week";

type Row = Record<string, unknown>;
const MAX_TRIES = 3;

/**
 * `table` has one row for each Monday ("weekly_reports", "weekly_reviews"). The row is
 * claimed first, so that two runs of the cron never do it twice.
 */
export async function onceAWeek(
  admin: SupabaseClient,
  when: { table: string; hour: number; now: Date },
  run: () => Promise<unknown>,
): Promise<"skipped" | "sent" | "failed"> {
  const { now } = when;
  if (!isMondayFrom(now, when.hour)) return "skipped";
  const week = indiaDate(now);
  const table = () => admin.from(when.table);
  const { data, error } = await table().select("status, attempts").eq("week_start", week);
  if (error) {
    if (isMissingSchemaError(error)) return "skipped";
    throw error;
  }
  const row = ((data ?? []) as Row[])[0];
  if (row && (row.status !== "failed" || Number(row.attempts) >= MAX_TRIES)) return "skipped";
  const claim = { status: "sending", updated_at: now.toISOString() };
  const { data: claimed, error: claimError } = row
    ? await table()
        .update({ ...claim, attempts: Number(row.attempts) + 1 })
        .eq("week_start", week)
        .eq("status", "failed")
        .select("week_start")
    : await table()
        .upsert(
          { week_start: week, ...claim },
          { onConflict: "week_start", ignoreDuplicates: true },
        )
        .select("week_start");
  if (claimError) throw claimError;
  if (!claimed?.length) return "skipped";
  let status: "sent" | "failed" = "sent";
  let note: string | null = null;
  try {
    await run();
  } catch (e) {
    status = "failed";
    note = e instanceof Error ? e.message.slice(0, 300) : "It did not work.";
  }
  await table().update({ status, note }).eq("week_start", week);
  return status;
}
