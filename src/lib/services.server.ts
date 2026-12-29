/** The promise tracker on the server. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import { LEAD_COLUMNS, readLead } from "./calls.server";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDayStart } from "./india-week";
import { STAGE_ORDER, stageIndex, stageLabel } from "./lead-stages";
import {
  isPromised,
  serviceItems,
  type ServiceItem,
  type ServiceScore,
  type ServiceTick,
} from "./services";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

/** Ticks and proof of these leads. Null before migration 0024. */
async function loadItems(
  admin: SupabaseClient,
  caseIds: string[],
): Promise<Map<string, ServiceItem[]> | null> {
  const proven: Row[] = [];
  const ticks: Row[] = [];
  // In parts, because the ids are in the address and an answer has at most 1,000 rows.
  for (let i = 0; i < Math.max(caseIds.length, 1); i += 80) {
    const part = caseIds.slice(i, i + 80);
    const [a, b] = await Promise.all([
      admin.rpc("proven_services", { p_case_ids: part }),
      admin
        .from("service_ticks")
        .select("case_id, service, note, done_at, users!service_ticks_done_by_fkey ( full_name )")
        .in("case_id", part),
    ]);
    const error = a.error ?? b.error;
    if (error) {
      if (isMissingSchemaError(error)) return null;
      throw error;
    }
    proven.push(...((a.data ?? []) as Row[]));
    ticks.push(...((b.data ?? []) as Row[]));
  }
  return new Map(
    caseIds.map((id) => [
      id,
      serviceItems(
        proven.flatMap((p) => (p.case_id === id ? [p.service as string] : [])),
        ticks.flatMap((t): ServiceTick[] =>
          t.case_id === id
            ? [
                {
                  service: t.service as string,
                  note: t.note as string,
                  by: text(one(t.users)?.full_name),
                  at: t.done_at as string,
                },
              ]
            : [],
        ),
      ),
    ]),
  );
}

/** Null before migration 0024, and before the patient is confirmed. */
export async function loadCaseServices(
  db: SupabaseClient,
  admin: SupabaseClient,
  caseId: string,
): Promise<ServiceItem[] | null> {
  // The user's own client decides who may see the lead.
  const { data, error } = await db
    .from("cases")
    .select("workflow_stage")
    .eq("id", caseId)
    .maybeSingle();
  if (error) throw error;
  const stage = text((data as Row | null)?.workflow_stage);
  if (!stage || !isPromised(stage)) return null;
  return (await loadItems(admin, [caseId]))?.get(caseId) ?? null;
}

/**
 * Every patient on the journey now, and those who completed it in the period.
 * Null before migration 0024.
 */
export async function loadServiceScores(
  admin: SupabaseClient,
  period: { from: string; to: string },
): Promise<ServiceScore[] | null> {
  const promised = STAGE_ORDER.filter((stage) => stageIndex(stage) >= stageIndex("confirmed"));
  const [cases, moves] = await Promise.all([
    allRows((from, to) =>
      admin
        .from("cases")
        .select(`${LEAD_COLUMNS}, workflow_stage, status`)
        .in("workflow_stage", promised)
        .eq("is_demo", false)
        .is("deleted_at", null)
        .order("id")
        .range(from, to),
    ),
    allRows((from, to) =>
      admin
        .from("ai_intake_audit")
        .select("case_id, created_at")
        .eq("action", "stage_change")
        .eq("human_change->>to", "closed")
        .order("created_at")
        .range(from, to),
    ),
  ]);
  // The newest move comes last, so it stays.
  const closedAt = new Map(moves.map((m) => [m.case_id as string, m.created_at as string]));
  const start = Date.parse(indiaDayStart(period.from));
  const end = Date.parse(indiaDayStart(addDays(period.to, 1)));
  const shown = cases.filter((c) => {
    if (c.status === "lost" || c.status === "cancelled") return false;
    if (c.workflow_stage !== "closed") return true;
    const at = Date.parse(closedAt.get(c.id as string) ?? "");
    return at >= start && at < end;
  });
  const items = await loadItems(
    admin,
    shown.map((c) => c.id as string),
  );
  if (!items) return null;
  return shown.map((row) => {
    const lead = readLead(row);
    const own = items.get(lead.caseId) ?? [];
    return {
      caseId: lead.caseId,
      leadId: lead.leadId,
      name: lead.name,
      stageLabel: stageLabel(text(row.workflow_stage)),
      delivered: own.filter((s) => s.isDone).length,
      missing: own.flatMap((s) => (s.isDone ? [] : [s.key])),
      completedAt: row.workflow_stage === "closed" ? (closedAt.get(lead.caseId) ?? null) : null,
    };
  });
}
