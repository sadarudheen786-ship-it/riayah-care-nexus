/**
 * Server functions backing the Lead Management module.
 * Everything here reads REAL database records only — no sample data, no
 * fabricated counters. Demo records (is_demo) are excluded from all metrics.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LEAD_SOURCES, NEEDS_GROWTH_MIGRATION } from "./lead-origin";
import { NEEDS_MARKETING_MIGRATION } from "./opinion";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { hasAdminRole } from "./auth-access";
import { WITH_HOSPITAL, replyState } from "./command-center";
import { isMissingSchemaError } from "./hospital-profile";
import { sortLeadsByAiBrief, type AiBriefSeriousness, type AiBriefTemperature } from "./intake/n8n";
import { isAttachmentStored, type AttachmentStatusFields } from "./whatsapp/attachment-status";
import { countryFromPhone, leadDisplayId } from "./phone-country";
import {
  isReportDocument,
  isReportReading,
  leadCounts,
  leadFilters,
  type LeadFilter,
} from "./lead-filters";
import {
  LOST_REASONS,
  lostNoteMissing,
  STAGE_ORDER,
  lostReasonLabel,
  stageLabel,
  statusForStage,
  type WorkflowStage,
} from "./lead-stages";

type Urgency = Database["public"]["Enums"]["urgency_level"];
export type LeadAiBrief = Database["public"]["Tables"]["lead_ai_briefs"]["Row"];
/** Generated row plus the download/AI status columns added by migration 0009. */
export type LeadIntakeAttachment = Database["public"]["Tables"]["lead_intake_attachments"]["Row"] &
  AttachmentStatusFields;

export const LEAD_FUNNEL_STAGES = [
  "New Lead",
  "Contacted",
  "Reports Requested",
  "Reports Received",
  "Medical Review",
  "Hospital Opinion",
  "Proposal",
  "Follow-up",
  "Converted",
  "Lost",
] as const;
export type LeadFunnelStage = (typeof LEAD_FUNNEL_STAGES)[number];

const STAGE_MAP: Record<string, LeadFunnelStage> = {
  lead_captured: "New Lead",
  reports_requested: "Reports Requested",
  reports_received: "Reports Received",
  medical_review: "Medical Review",
  hospital_shortlist: "Medical Review",
  hospital_opinion_requested: "Hospital Opinion",
  hospital_opinion_received: "Hospital Opinion",
  quotation_prepared: "Proposal",
  quotation_sent: "Proposal",
  patient_decision: "Follow-up",
  confirmed: "Converted",
  visa_processing: "Converted",
  travel_booking: "Converted",
  arrival: "Converted",
  op_consultation: "Converted",
  admission: "Converted",
  surgery: "Converted",
  icu: "Converted",
  recovery: "Converted",
  discharge: "Converted",
  follow_up: "Converted",
  closed: "Converted",
};

export function funnelStageFor(
  workflowStage: string,
  status: string,
  contacted: boolean,
): LeadFunnelStage {
  if (status === "lost" || status === "cancelled") return "Lost";
  const mapped = STAGE_MAP[workflowStage] ?? "New Lead";
  if (mapped === "New Lead" && contacted) return "Contacted";
  return mapped;
}

type ReportReading = Parameters<typeof isReportReading>[0] & { case_id: string | null };

export type LeadRow = {
  caseId: string;
  /** Lead ID staff quote: the case number, or a short code from the case id. */
  leadId: string;
  personId: string;
  name: string;
  country: string | null;
  /** True when `country` is only a guess from the phone's calling code. */
  countryFromPhone: boolean;
  phone: string | null;
  whatsapp: string | null;
  source: string | null;
  channelLabel: string | null;
  condition: string | null;
  specialty: string | null;
  stage: LeadFunnelStage;
  workflowStage: string;
  status: string;
  urgency: Urgency;
  aiPriority: Urgency | null;
  aiPriorityReason: string | null;
  aiSeriousness: AiBriefSeriousness | null;
  aiTemperature: AiBriefTemperature | null;
  aiScore: number | null;
  humanConfirmed: boolean;
  coordinator: string | null;
  coordinatorId: string | null;
  createdAt: string;
  lastContactAt: string | null;
  hasConflicts: boolean;
  /** When the report was last sent to a hospital (moved to Medical review), if known. */
  sentToHospitalAt: string | null;
  /** With a hospital for more than 24 hours without a plan. */
  opinionOverdue: boolean;
  /** The first message of the patient that nobody answered yet. */
  waitingSince: string | null;
  /** The count cards this lead is in. */
  filters: LeadFilter[];
};

export type LeadDashboard = {
  counts: Record<LeadFilter, number>;
  funnel: Array<{ stage: LeadFunnelStage; count: number }>;
  bySource: Array<{ source: string; count: number }>;
  leads: LeadRow[];
  intakeHealth: {
    receivedToday: number;
    failed: number;
    needsReview: number;
    lastEventAt: string | null;
  };
};

export const getLeadDashboard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<LeadDashboard> => {
    const supabase = context.supabase;

    const { data: cases, error } = await supabase
      .from("cases")
      .select(
        `id, case_number, person_id, status, workflow_stage, urgency, lead_source, disease, diagnosis, specialty,
         created_at, coordinator_id, is_demo,
         persons!cases_person_id_fkey ( first_name, last_name, country_of_residence, primary_phone, whatsapp_number ),
         users!cases_coordinator_id_fkey ( full_name )`,
      )
      .eq("is_demo", false)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;

    const caseIds = (cases ?? []).map((c) => c.id);

    const [triage, comms, leadMessages, facts, docs, readings, intake, identity, latestBriefs] =
      await Promise.all([
        caseIds.length
          ? supabase
              .from("ai_triage_assessments")
              .select("case_id, recommended_priority, reason, decided_by_type, created_at")
              .in("case_id", caseIds)
              .eq("is_current", true)
          : Promise.resolve({ data: [], error: null }),
        caseIds.length
          ? supabase
              .from("communications")
              .select("case_id, channel, provider, occurred_at, direction")
              .in("case_id", caseIds)
              .is("deleted_at", null)
              .order("occurred_at", { ascending: false })
          : Promise.resolve({ data: [], error: null }),
        caseIds.length
          ? supabase
              .from("lead_messages")
              .select("lead_id, direction, created_at, received_at")
              .in("lead_id", caseIds)
              .order("created_at", { ascending: false })
          : Promise.resolve({ data: [], error: null }),
        caseIds.length
          ? supabase
              .from("extracted_facts")
              .select("case_id")
              .in("case_id", caseIds)
              .eq("status", "conflicted")
          : Promise.resolve({ data: [], error: null }),
        caseIds.length
          ? supabase
              .from("documents")
              .select("case_id, document_type, uploaded_by, notes")
              .in("case_id", caseIds)
              .is("deleted_at", null)
          : Promise.resolve({ data: [], error: null }),
        caseIds.length
          ? supabase
              .from("document_extractions")
              .select(
                "case_id, processor_key, detected_document_type, is_medical:extraction->>contains_medical_information",
              )
              .in("case_id", caseIds)
              .eq("status", "completed")
          : Promise.resolve({ data: [], error: null }),
        supabase
          .from("lead_intake_events")
          .select("id, status, received_at")
          .eq("is_demo", false)
          .order("received_at", { ascending: false })
          .limit(200),
        supabase
          .from("identity_match_candidates")
          .select("new_person_id")
          .eq("resolution", "pending"),
        caseIds.length
          ? supabase.rpc("get_latest_lead_ai_briefs", { p_lead_ids: caseIds })
          : Promise.resolve({ data: [], error: null }),
      ]);

    // When each lead was last moved to Medical review (report sent to a hospital).
    const sentToHospital = new Map<string, string>();
    if (caseIds.length) {
      const { data: stageMoves } = await supabase
        .from("ai_intake_audit")
        .select("case_id, created_at, human_change")
        .eq("action", "stage_change")
        .in("case_id", caseIds)
        .order("created_at", { ascending: false });
      for (const move of stageMoves ?? []) {
        const to = (move.human_change as { to?: string } | null)?.to;
        if (move.case_id && to === "medical_review" && !sentToHospital.has(move.case_id)) {
          sentToHospital.set(move.case_id, move.created_at);
        }
      }
    }
    const opinionWaitMs = 24 * 60 * 60 * 1000;

    const triageByCase = new Map((triage.data ?? []).map((t) => [t.case_id ?? "", t]));
    const lastContact = new Map<string, string>();
    const chats = new Map<string, Array<{ direction: string; occurredAt: string }>>();
    const addToChat = (caseId: string, direction: string, occurredAt: string) =>
      chats.set(caseId, [...(chats.get(caseId) ?? []), { direction, occurredAt }]);
    for (const comm of comms.data ?? []) {
      if (!comm.case_id) continue;
      if (!lastContact.has(comm.case_id)) lastContact.set(comm.case_id, comm.occurred_at);
      // Emails with hospitals are not messages with the patient.
      const isWithPatient =
        comm.direction === "outgoing" ? comm.provider !== "resend" : comm.channel !== "email";
      if (isWithPatient) {
        addToChat(comm.case_id, comm.direction, comm.occurred_at);
      }
    }
    for (const message of leadMessages.data ?? []) {
      addToChat(message.lead_id, message.direction, message.received_at);
      const current = lastContact.get(message.lead_id);
      if (!current || new Date(message.created_at).getTime() > new Date(current).getTime()) {
        lastContact.set(message.lead_id, message.created_at);
      }
    }
    const duplicates = new Set((identity.data ?? []).map((match) => match.new_person_id));
    const conflictCases = new Set((facts.data ?? []).map((f) => f.case_id ?? ""));
    const aiBriefByCase = new Map((latestBriefs.data ?? []).map((brief) => [brief.lead_id, brief]));
    const withReport = new Set([
      ...(docs.data ?? []).filter(isReportDocument).map((d) => d.case_id),
      ...((readings.data ?? []) as unknown as ReportReading[])
        .filter(isReportReading)
        .map((r) => r.case_id),
    ]);

    const leads: LeadRow[] = sortLeadsByAiBrief(
      (cases ?? []).map((c) => {
        const person = c.persons as unknown as {
          first_name: string;
          last_name: string | null;
          country_of_residence: string | null;
          primary_phone: string | null;
          whatsapp_number: string | null;
        } | null;
        const coordinator = c.users as unknown as { full_name: string } | null;
        const t = triageByCase.get(c.id);
        const aiBrief = aiBriefByCase.get(c.id);
        const phoneCountry = person?.country_of_residence
          ? null
          : countryFromPhone(person?.whatsapp_number ?? person?.primary_phone);
        const { isContacted, waitingSince } = replyState(chats.get(c.id) ?? []);
        const opinionOverdue =
          WITH_HOSPITAL.has(c.workflow_stage) &&
          c.status !== "lost" &&
          Date.now() - new Date(sentToHospital.get(c.id) ?? c.created_at).getTime() > opinionWaitMs;
        return {
          caseId: c.id,
          leadId: leadDisplayId(c.case_number, c.id),
          personId: c.person_id,
          name:
            [person?.first_name, person?.last_name].filter(Boolean).join(" ") || "Unnamed enquiry",
          country: person?.country_of_residence ?? phoneCountry,
          countryFromPhone: !!phoneCountry,
          phone: person?.primary_phone ?? null,
          whatsapp: person?.whatsapp_number ?? null,
          source: c.lead_source,
          channelLabel: c.lead_source ? c.lead_source.replace(/_/g, " ") : null,
          condition: c.diagnosis ?? c.disease,
          specialty: c.specialty,
          stage: funnelStageFor(c.workflow_stage, c.status, isContacted),
          workflowStage: c.workflow_stage,
          status: c.status,
          urgency: c.urgency,
          aiPriority: (t?.recommended_priority as Urgency | null) ?? null,
          aiPriorityReason: t?.reason ?? null,
          aiSeriousness: (aiBrief?.seriousness as AiBriefSeriousness | undefined) ?? null,
          aiTemperature: (aiBrief?.temperature as AiBriefTemperature | undefined) ?? null,
          aiScore: aiBrief?.score ?? null,
          humanConfirmed: t?.decided_by_type === "human",
          coordinator: coordinator?.full_name ?? null,
          coordinatorId: c.coordinator_id ?? null,
          createdAt: c.created_at,
          lastContactAt: lastContact.get(c.id) ?? null,
          hasConflicts: conflictCases.has(c.id),
          sentToHospitalAt: sentToHospital.get(c.id) ?? null,
          opinionOverdue,
          waitingSince,
          filters: leadFilters({
            status: c.status,
            workflowStage: c.workflow_stage,
            createdAt: c.created_at,
            coordinatorId: c.coordinator_id ?? null,
            isContacted,
            hasReport: withReport.has(c.id),
            opinionOverdue,
            isPossibleDuplicate: duplicates.has(c.person_id),
            hasConflicts: conflictCases.has(c.id),
          }),
        };
      }),
    );

    const countStage = (stage: LeadFunnelStage) => leads.filter((l) => l.stage === stage).length;
    const bySourceMap = new Map<string, number>();
    for (const lead of leads) {
      const key = lead.source ?? "unknown";
      bySourceMap.set(key, (bySourceMap.get(key) ?? 0) + 1);
    }

    const today = new Date().toISOString().slice(0, 10);
    const intakeRows = intake.data ?? [];

    return {
      counts: leadCounts(leads),
      funnel: LEAD_FUNNEL_STAGES.map((stage) => ({ stage, count: countStage(stage) })),
      bySource: Array.from(bySourceMap.entries())
        .map(([source, count]) => ({ source, count }))
        .sort((a, b) => b.count - a.count),
      leads,
      intakeHealth: {
        receivedToday: intakeRows.filter((r) => r.received_at.slice(0, 10) === today).length,
        failed: intakeRows.filter((r) => r.status === "failed").length,
        needsReview: intakeRows.filter((r) => r.status === "needs_review").length,
        lastEventAt: intakeRows[0]?.received_at ?? null,
      },
    };
  });

/* ------------------------------------------------------------------ */
/*  Lead detail: evidence, triage history, communications              */
/* ------------------------------------------------------------------ */

export const getLeadDetail = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ caseId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const supabase = context.supabase;

    const [
      facts,
      triage,
      comms,
      summary,
      tasks,
      attribution,
      transcripts,
      extractions,
      leadMessages,
      aiBriefs,
      intakeAttachments,
    ] = await Promise.all([
      supabase
        .from("extracted_facts")
        .select("*")
        .eq("case_id", data.caseId)
        .order("created_at", { ascending: false }),
      supabase
        .from("ai_triage_assessments")
        .select("*")
        .eq("case_id", data.caseId)
        .order("created_at", { ascending: false }),
      supabase
        .from("communications")
        .select("id, channel, direction, subject, body, occurred_at, attachment_path")
        .eq("case_id", data.caseId)
        .is("deleted_at", null)
        .order("occurred_at", { ascending: false })
        .limit(50),
      supabase
        .from("ai_analysis")
        .select("summary, output, confidence, created_at")
        .eq("case_id", data.caseId)
        .eq("analysis_type", "lead_summary")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("tasks")
        .select("id, title, status, priority, due_at")
        .eq("case_id", data.caseId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(10),
      supabase
        .from("lead_attribution")
        .select("*")
        .eq("case_id", data.caseId)
        .order("created_at", { ascending: true }),
      supabase
        .from("voice_transcripts")
        .select("id, transcript, status, audio_storage_path, created_at")
        .eq("case_id", data.caseId)
        .order("created_at", { ascending: false }),
      supabase
        .from("document_extractions")
        .select("id, processor_key, status, detected_document_type, created_at")
        .eq("case_id", data.caseId)
        .order("created_at", { ascending: false }),
      supabase
        .from("lead_messages")
        .select("id, source, direction, text, attachments, received_at")
        .eq("lead_id", data.caseId)
        .order("received_at", { ascending: false }),
      supabase
        .from("lead_ai_briefs")
        .select("*")
        .eq("lead_id", data.caseId)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("lead_intake_attachments")
        .select("*")
        .eq("lead_id", data.caseId)
        .order("created_at", { ascending: false }),
    ]);

    return {
      facts: facts.data ?? [],
      triage: triage.data ?? [],
      communications: comms.data ?? [],
      summary: summary.data ?? null,
      tasks: tasks.data ?? [],
      attribution: attribution.data ?? [],
      transcripts: transcripts.data ?? [],
      extractions: extractions.data ?? [],
      leadMessages: leadMessages.data ?? [],
      aiBriefHistory: aiBriefs.data ?? [],
      intakeAttachments: (intakeAttachments.data ?? []) as LeadIntakeAttachment[],
    };
  });

export const getLeadReportSignedUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ attachmentId: z.string().uuid(), download: z.boolean().default(false) })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: attachment, error } = await context.supabase
      .from("lead_intake_attachments")
      .select("*")
      .eq("id", data.attachmentId)
      .maybeSingle();
    if (error || !attachment) throw new Error("This private report is unavailable.");
    if (!isAttachmentStored(attachment as LeadIntakeAttachment)) {
      throw new Error("This file has not been downloaded yet.");
    }

    const storage = context.supabase.storage.from("patient-intake");
    const signedResult = data.download
      ? await storage.createSignedUrl(attachment.storage_path, 60, {
          download: attachment.file_name,
        })
      : await storage.createSignedUrl(attachment.storage_path, 60);
    if (signedResult.error || !signedResult.data?.signedUrl) {
      throw new Error("This private report is unavailable.");
    }
    return signedResult.data.signedUrl;
  });

/** Admin only: downloads a WhatsApp file that is still pending, or failed earlier. */
export const retryLeadAttachment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ attachmentId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: roles, error: rolesError } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    if (rolesError || !hasAdminRole((roles ?? []).map((row) => row.role as string))) {
      throw new Error("Only admins can retry a download.");
    }
    // The caller must be able to see the file before the service role touches it.
    const { data: visible } = await context.supabase
      .from("lead_intake_attachments")
      .select("id")
      .eq("id", data.attachmentId)
      .maybeSingle();
    if (!visible) throw new Error("This file is not available.");

    const { retryWhatsAppAttachment } = await import("@/lib/whatsapp/process.server");
    return retryWhatsAppAttachment(data.attachmentId);
  });

/** Admin only: writes a fresh AI brief from ALL evidence on the lead (reports first). */
export const regenerateLeadBrief = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { data: roles, error: rolesError } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    if (rolesError || !hasAdminRole((roles ?? []).map((row) => row.role as string))) {
      throw new Error("Only admins can regenerate the AI brief.");
    }
    // The caller must be able to see the lead before the service role reads it.
    const { data: visible } = await context.supabase
      .from("cases")
      .select("id")
      .eq("id", data.caseId)
      .maybeSingle();
    if (!visible) throw new Error("Lead not found.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { regenerateCaseBrief } = await import("./intake/case-brief.server");
    const result = await regenerateCaseBrief(supabaseAdmin, data.caseId);
    if (!result.ok) throw new Error(result.message);
    await supabaseAdmin.from("ai_intake_audit").insert({
      case_id: data.caseId,
      action: "brief_regenerated",
      model: result.model,
      changed_by: await staffIdFor(context),
    });
    return { ok: true, message: "AI brief rewritten from all reports, voice notes and messages." };
  });

/* ------------------------------------------------------------------ */
/*  Moving a lead through the journey                                  */
/* ------------------------------------------------------------------ */

const workflowStageSchema = z.enum(STAGE_ORDER as unknown as [WorkflowStage, ...WorkflowStage[]]);
const lostReasonSchema = z.enum(
  LOST_REASONS.map((r) => r.value) as unknown as [string, ...string[]],
);

async function staffIdFor(context: {
  supabase: SupabaseClient<Database>;
  userId: string;
}): Promise<string | null> {
  const { data: staff } = await context.supabase
    .from("users")
    .select("id")
    .eq("auth_user_id", context.userId)
    .maybeSingle();
  return staff?.id ?? null;
}

export type Coordinator = { id: string; name: string; jobTitle: string | null; isMe: boolean };

/** Active staff who can be made responsible for a lead. */
export const listCoordinators = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Coordinator[]> => {
    const { data, error } = await context.supabase
      .from("users")
      .select("id, full_name, job_title, auth_user_id")
      .eq("is_active", true)
      .is("deleted_at", null)
      .order("full_name");
    if (error) throw error;
    return (data ?? []).map((u) => ({
      id: u.id,
      name: u.full_name,
      jobTitle: u.job_title,
      isMe: u.auth_user_id === context.userId,
    }));
  });

/** Makes a staff member responsible for a lead (or clears it) and records who did it. */
export const assignLeadCoordinator = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        coordinatorId: z.string().uuid().nullable(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase;
    const { data: caseRow, error: caseError } = await supabase
      .from("cases")
      .select("id, person_id, coordinator_id")
      .eq("id", data.caseId)
      .single();
    if (caseError) throw caseError;

    let name: string | null = null;
    if (data.coordinatorId) {
      const { data: staff, error: staffError } = await supabase
        .from("users")
        .select("id, full_name")
        .eq("id", data.coordinatorId)
        .eq("is_active", true)
        .is("deleted_at", null)
        .maybeSingle();
      if (staffError) throw staffError;
      if (!staff) throw new Error("That staff member is not active.");
      name = staff.full_name;
    }

    const { error } = await supabase
      .from("cases")
      .update({ coordinator_id: data.coordinatorId })
      .eq("id", data.caseId);
    if (error) throw error;

    await supabase.from("ai_intake_audit").insert({
      case_id: data.caseId,
      person_id: caseRow.person_id,
      action: "coordinator_assigned",
      human_change: {
        from: caseRow.coordinator_id,
        to: data.coordinatorId,
        to_name: name,
      },
      changed_by: await staffIdFor(context),
    });

    return { ok: true, message: name ? `Assigned to ${name}.` : "Lead is now unassigned." };
  });

/**
 * Moves a lead one stage on, when its proof is there. The database decides (migration
 * 0019) and records who did it; only an admin can move without proof, or back, and only
 * with a reason (the note).
 */
export const updateLeadStage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        stage: workflowStageSchema,
        note: z.string().max(1000).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase;
    const { data: moved, error: moveError } = await (supabase as unknown as SupabaseClient).rpc(
      "move_case_stage",
      { p_case_id: data.caseId, p_stage: data.stage, p_reason: data.note?.trim() || null },
    );
    if (!moveError) return { ok: true, message: `Moved to ${stageLabel(moved as string)}.` };
    if (!isMissingSchemaError(moveError)) throw new Error(moveError.message);

    // Until migration 0019 is applied, a move works as before.
    const { data: caseRow, error: caseError } = await supabase
      .from("cases")
      .select("id, person_id, workflow_stage, status")
      .eq("id", data.caseId)
      .single();
    if (caseError) throw caseError;

    const status = statusForStage(data.stage);
    const { error } = await supabase
      .from("cases")
      .update({ workflow_stage: data.stage, status })
      .eq("id", data.caseId);
    if (error) throw error;

    await supabase.from("ai_intake_audit").insert({
      case_id: data.caseId,
      person_id: caseRow.person_id,
      action: "stage_change",
      human_change: {
        from: caseRow.workflow_stage,
        to: data.stage,
        previous_status: caseRow.status,
        status,
        note: data.note?.trim() || null,
      },
      changed_by: await staffIdFor(context),
    });

    return { ok: true, message: `Moved to ${stageLabel(data.stage)}.` };
  });

/** Marks a lead lost (including "not a patient"), keeping its stage for a later reopen. */
export const markLeadLost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        reason: lostReasonSchema,
        note: z.string().max(1000).optional(),
      })
      .refine((v) => !lostNoteMissing(v.reason, v.note), "Write in the note why the lead is lost.")
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase;
    const { data: caseRow, error: caseError } = await supabase
      .from("cases")
      .select("id, person_id, workflow_stage, status")
      .eq("id", data.caseId)
      .single();
    if (caseError) throw caseError;

    const { error } = await supabase.from("cases").update({ status: "lost" }).eq("id", data.caseId);
    if (error) throw error;

    const { error: reasonError } = await supabase.from("ai_intake_audit").insert({
      case_id: data.caseId,
      person_id: caseRow.person_id,
      action: "marked_lost",
      human_change: {
        reason: data.reason,
        reason_label: lostReasonLabel(data.reason),
        note: data.note?.trim() || null,
        stage: caseRow.workflow_stage,
        previous_status: caseRow.status,
      },
      changed_by: await staffIdFor(context),
    });
    if (reasonError) {
      throw new Error("The lead is lost, but the reason was not saved. Reopen it and try again.");
    }

    return { ok: true, message: `Marked as lost: ${lostReasonLabel(data.reason)}.` };
  });

/** Where the lead came from, set by staff; null lets RiayahOS work it out again. */
export const setLeadSource = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ caseId: z.string().uuid(), source: z.enum(LEAD_SOURCES).nullable() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const db = context.supabase as unknown as SupabaseClient;
    const { data: saved, error } = await db
      .from("cases")
      .update({ source_set: data.source })
      .eq("id", data.caseId)
      .select("id");
    if (error && isMissingSchemaError(error)) throw new Error(NEEDS_GROWTH_MIGRATION);
    // The database does not know this source yet.
    if (error?.code === "23514") throw new Error(NEEDS_MARKETING_MIGRATION);
    if (error || !saved?.length) throw new Error("The source was not saved. Try again.");
    await db.from("ai_intake_audit").insert({
      case_id: data.caseId,
      action: "source_set",
      human_change: { source: data.source },
      changed_by: await staffIdFor(context),
    });
    return { ok: true, message: "Source saved." };
  });

/** Reopens a lost lead at the stage it had reached. */
export const reopenLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ caseId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const supabase = context.supabase;
    const { data: caseRow, error: caseError } = await supabase
      .from("cases")
      .select("id, person_id, workflow_stage, status")
      .eq("id", data.caseId)
      .single();
    if (caseError) throw caseError;

    const status = statusForStage(caseRow.workflow_stage as WorkflowStage);
    const { error } = await supabase.from("cases").update({ status }).eq("id", data.caseId);
    if (error) throw error;

    await supabase.from("ai_intake_audit").insert({
      case_id: data.caseId,
      person_id: caseRow.person_id,
      action: "reopened",
      human_change: { previous_status: caseRow.status, status, stage: caseRow.workflow_stage },
      changed_by: await staffIdFor(context),
    });

    return { ok: true, message: "Lead reopened." };
  });

/* ------------------------------------------------------------------ */
/*  Human override of the AI triage recommendation                     */
/* ------------------------------------------------------------------ */

export const overrideLeadPriority = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        priority: z.enum(["low", "medium", "high", "critical"]),
        reason: z.string().min(3).max(1000),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase;

    const { data: staff } = await supabase
      .from("users")
      .select("id")
      .eq("auth_user_id", context.userId)
      .maybeSingle();

    const { data: caseRow, error: caseError } = await supabase
      .from("cases")
      .select("id, person_id, urgency")
      .eq("id", data.caseId)
      .single();
    if (caseError) throw caseError;

    const { data: current } = await supabase
      .from("ai_triage_assessments")
      .select("id, recommended_priority")
      .eq("case_id", data.caseId)
      .eq("is_current", true)
      .maybeSingle();

    const { data: inserted, error } = await supabase
      .from("ai_triage_assessments")
      .insert({
        case_id: data.caseId,
        person_id: caseRow.person_id,
        decided_by_type: "human",
        recommended_priority: data.priority,
        previous_priority: current?.recommended_priority ?? caseRow.urgency,
        reason: data.reason,
        change_reason: "Human override",
        requires_human_review: false,
        is_current: true,
        overridden_by: staff?.id ?? null,
      })
      .select("id")
      .single();
    if (error) throw error;

    if (current) {
      await supabase
        .from("ai_triage_assessments")
        .update({ is_current: false, superseded_by: inserted.id })
        .eq("id", current.id);
    }

    await supabase.from("cases").update({ urgency: data.priority }).eq("id", data.caseId);

    await supabase.from("ai_intake_audit").insert({
      case_id: data.caseId,
      person_id: caseRow.person_id,
      action: "priority_override",
      human_change: {
        priority: data.priority,
        reason: data.reason,
        previous: current?.recommended_priority ?? caseRow.urgency,
      },
      changed_by: staff?.id ?? null,
    });

    return { ok: true, assessmentId: inserted.id };
  });

/* ------------------------------------------------------------------ */
/*  Confirming / rejecting AI-extracted information                    */
/* ------------------------------------------------------------------ */

export const reviewExtractedFact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        factId: z.string().uuid(),
        decision: z.enum(["confirmed", "rejected"]),
        note: z.string().max(500).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase;
    const { data: staff } = await supabase
      .from("users")
      .select("id")
      .eq("auth_user_id", context.userId)
      .maybeSingle();

    const { error } = await supabase
      .from("extracted_facts")
      .update({
        status: data.decision,
        confirmed_by: staff?.id ?? null,
        confirmed_at: new Date().toISOString(),
        review_note: data.note ?? null,
      })
      .eq("id", data.factId);
    if (error) throw error;
    return { ok: true };
  });

/* ------------------------------------------------------------------ */
/*  Manual lead entry — same intake pipeline as every other channel    */
/* ------------------------------------------------------------------ */

export const createManualLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        name: z.string().min(1).max(200),
        phone: z.string().max(40).optional(),
        whatsapp: z.string().max(40).optional(),
        email: z.string().email().max(200).optional().or(z.literal("")),
        country: z.string().max(100).optional(),
        message: z.string().max(8000).optional(),
        channel: z.enum(["manual", "referral", "website", "whatsapp", "email"]).default("manual"),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (!data.phone && !data.whatsapp && !data.email) {
      throw new Error("Provide at least a phone number, WhatsApp number or email address.");
    }
    const { data: staff } = await context.supabase
      .from("users")
      .select("id")
      .eq("auth_user_id", context.userId)
      .maybeSingle();

    const { ingestIntakeEvent } = await import("@/lib/intake/pipeline.server");
    const result = await ingestIntakeEvent({
      channel: data.channel,
      provider: "manual_entry",
      contact: {
        name: data.name,
        phone: data.phone || null,
        whatsapp: data.whatsapp || null,
        email: data.email || null,
        country: data.country || null,
      },
      message: data.message || null,
      createdBy: staff?.id ?? null,
    });
    return result;
  });

/* ------------------------------------------------------------------ */
/*  Duplicate-patient review queue                                     */
/* ------------------------------------------------------------------ */

export const resolveIdentityMatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        matchId: z.string().uuid(),
        resolution: z.enum(["same_patient", "different_patient"]),
        note: z.string().max(500).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    const supabase = context.supabase;
    const { data: staff } = await supabase
      .from("users")
      .select("id")
      .eq("auth_user_id", context.userId)
      .maybeSingle();

    const { error } = await supabase
      .from("identity_match_candidates")
      .update({
        resolution: data.resolution,
        resolved_by: staff?.id ?? null,
        resolved_at: new Date().toISOString(),
        note: data.note ?? null,
      })
      .eq("id", data.matchId);
    if (error) throw error;
    return { ok: true };
  });

export const getN8nLastExecution = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("lead_messages")
      .select("created_at")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data?.created_at ?? null;
  });

type BriefForTreatment = {
  id: string;
  lead_id: string;
  summary: string;
  key_findings: string[];
  red_flags: string[];
  likely_specialty: string;
  seriousness_reason: string;
  possible_treatments: string[] | null;
};

function treatmentCaseText(brief: BriefForTreatment): string {
  return [
    `Summary: ${brief.summary}`,
    brief.likely_specialty ? `Specialty: ${brief.likely_specialty}` : null,
    brief.key_findings.length ? `Key findings:\n- ${brief.key_findings.join("\n- ")}` : null,
    brief.red_flags.length ? `Red flags:\n- ${brief.red_flags.join("\n- ")}` : null,
    brief.seriousness_reason ? `Seriousness: ${brief.seriousness_reason}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function briefHasMedicalContent(brief: BriefForTreatment): boolean {
  return (
    brief.key_findings.length > 0 ||
    (brief.summary.trim().length > 20 && !brief.summary.startsWith("No medical summary"))
  );
}

/**
 * Adds AI "possible treatment options" to reports that were read before the
 * feature existed. With a caseId it (re)does that one lead; without, it fills
 * every lead whose latest brief has none yet (up to 15 per run).
 */
export const generateTreatmentOptions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ caseId: z.string().uuid().optional() }).parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    // Signed-in staff only; RLS on this read confirms the caller can see the briefs.
    let query = context.supabase
      .from("lead_ai_briefs")
      .select(
        "id, lead_id, summary, key_findings, red_flags, likely_specialty, seriousness_reason, possible_treatments, generated_at",
      )
      .order("generated_at", { ascending: false })
      .limit(500);
    if (data.caseId) query = query.eq("lead_id", data.caseId);
    const { data: rows, error } = await query;
    if (error) throw error;

    const latest = new Map<string, BriefForTreatment>();
    for (const row of (rows ?? []) as BriefForTreatment[]) {
      if (!latest.has(row.lead_id)) latest.set(row.lead_id, row);
    }
    const targets = Array.from(latest.values())
      .filter(briefHasMedicalContent)
      .filter((brief) => data.caseId || !(brief.possible_treatments ?? []).length)
      .slice(0, 15);

    if (data.caseId && targets.length === 0) {
      return {
        updated: 0,
        skipped: 0,
        message:
          "No medical details have been read for this lead yet, so there is nothing to base options on.",
      };
    }

    const { suggestTreatmentOptions, aiAvailable, aiUnavailableNote } =
      await import("./intake/ai.server");
    if (!aiAvailable()) throw new Error(aiUnavailableNote());
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    let updated = 0;
    let skipped = 0;
    for (const brief of targets) {
      const result = await suggestTreatmentOptions(treatmentCaseText(brief)).catch(() => null);
      if (!result || result.options.length === 0) {
        skipped += 1;
        continue;
      }
      const { error: updateError } = await supabaseAdmin
        .from("lead_ai_briefs")
        .update({ possible_treatments: result.options })
        .eq("id", brief.id);
      if (updateError) {
        skipped += 1;
        continue;
      }
      updated += 1;
    }

    const message =
      targets.length === 0
        ? "Every lead with a readable report already has treatment options."
        : `Treatment options added for ${updated} lead${updated === 1 ? "" : "s"}` +
          (skipped ? `; ${skipped} had too little detail or the AI couldn't answer.` : ".");
    return { updated, skipped, message };
  });
