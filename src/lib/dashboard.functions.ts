/**
 * Server function backing the Dashboard. Real database records only; demo
 * records (is_demo) and soft-deleted rows are excluded everywhere.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { classifyCase, countPipeline, followUpBucket, type PipelineGroupKey } from "./dashboard";

type PersonJoin = {
  first_name: string;
  last_name: string | null;
  country_of_residence: string | null;
} | null;

function personName(person: PersonJoin): string {
  return [person?.first_name, person?.last_name].filter(Boolean).join(" ") || "Unnamed enquiry";
}

export type DashboardFollowUp = {
  id: string;
  caseId: string;
  patientName: string;
  country: string | null;
  purpose: string | null;
  channel: string | null;
  dueAt: string;
  bucket: "overdue" | "today";
};

export type DashboardRecentLead = {
  caseId: string;
  caseNumber: string | null;
  patientName: string;
  country: string | null;
  source: string | null;
  createdAt: string;
};

export type DashboardOverview = {
  kpis: {
    activeLeads: number;
    activeCases: number;
    opinionsPending: number;
    followUpsOverdue: number;
    followUpsDueToday: number;
  };
  pipeline: Array<{ key: PipelineGroupKey; label: string; count: number }>;
  followUps: DashboardFollowUp[];
  recentLeads: DashboardRecentLead[];
};

export const getDashboardOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ dayEnd: z.string().datetime({ offset: true }) }).parse(data),
  )
  .handler(async ({ data, context }): Promise<DashboardOverview> => {
    const supabase = context.supabase;
    const now = new Date();
    const dayEnd = new Date(data.dayEnd);

    const [cases, opinions, followUps] = await Promise.all([
      supabase
        .from("cases")
        .select(
          `id, case_number, status, workflow_stage, lead_source, created_at,
           persons!cases_person_id_fkey ( first_name, last_name, country_of_residence )`,
        )
        .eq("is_demo", false)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(5000),
      supabase
        .from("hospital_opinions")
        .select("id, cases!inner ( is_demo )", {
          count: "exact",
          head: true,
        })
        .in("status", ["requested", "in_review"])
        .is("deleted_at", null)
        .eq("cases.is_demo", false),
      supabase
        .from("follow_ups")
        .select(
          `id, case_id, purpose, channel, due_at,
           cases!inner ( is_demo, deleted_at,
             persons!cases_person_id_fkey ( first_name, last_name, country_of_residence ) )`,
        )
        .in("status", ["scheduled", "rescheduled"])
        .is("deleted_at", null)
        .eq("cases.is_demo", false)
        .is("cases.deleted_at", null)
        .lte("due_at", dayEnd.toISOString())
        .order("due_at", { ascending: true })
        .limit(500),
    ]);
    if (cases.error) throw cases.error;
    if (opinions.error) throw opinions.error;
    if (followUps.error) throw followUps.error;

    const caseRows = cases.data ?? [];
    let activeLeads = 0;
    let activeCases = 0;
    const recentLeads: DashboardRecentLead[] = [];
    for (const c of caseRows) {
      const phase = classifyCase(c.status, c.workflow_stage);
      if (phase === "lead") {
        activeLeads += 1;
        if (recentLeads.length < 6) {
          const person = c.persons as unknown as PersonJoin;
          recentLeads.push({
            caseId: c.id,
            caseNumber: c.case_number,
            patientName: personName(person),
            country: person?.country_of_residence ?? null,
            source: c.lead_source,
            createdAt: c.created_at,
          });
        }
      } else if (phase === "active_case") {
        activeCases += 1;
      }
    }

    const dueRows: DashboardFollowUp[] = (followUps.data ?? []).map((f) => {
      const caseJoin = f.cases as unknown as { persons: PersonJoin } | null;
      const bucket = followUpBucket(f.due_at, now, dayEnd);
      return {
        id: f.id,
        caseId: f.case_id,
        patientName: personName(caseJoin?.persons ?? null),
        country: caseJoin?.persons?.country_of_residence ?? null,
        purpose: f.purpose,
        channel: f.channel,
        dueAt: f.due_at,
        bucket: bucket === "overdue" ? "overdue" : "today",
      };
    });

    return {
      kpis: {
        activeLeads,
        activeCases,
        opinionsPending: opinions.count ?? 0,
        followUpsOverdue: dueRows.filter((f) => f.bucket === "overdue").length,
        followUpsDueToday: dueRows.filter((f) => f.bucket === "today").length,
      },
      pipeline: countPipeline(
        caseRows.map((c) => ({ status: c.status, workflowStage: c.workflow_stage })),
      ),
      followUps: dueRows.slice(0, 8),
      recentLeads,
    };
  });
