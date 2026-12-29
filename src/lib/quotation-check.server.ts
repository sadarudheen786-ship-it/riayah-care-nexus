/** The quotation checker on the server. Never logs names or amounts. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError } from "./hospital-profile";
import {
  EXCEPTION_ACTION,
  checkQuotation,
  type CheckFacts,
  type QuotationProblem,
} from "./quotation-check";
import { indiaToday, parseHospitalWording, quotationDraftSchema } from "./quotation-draft";
import { findHospitalReplies, usdRates } from "./quotation-reply.server";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

export type QuotationCheck = {
  /** The saved version that was checked. */
  version: string;
  problems: QuotationProblem[];
  /** An admin's exception that covers every open problem of this version. */
  exception: { by: string | null; reason: string; at: string } | null;
  /** False before migration 0024: then problems are shown, but nothing is blocked. */
  isEnforced: boolean;
};

async function loadFacts(
  admin: SupabaseClient,
  caseId: string,
  hospitalIds: string[],
): Promise<CheckFacts> {
  const [rates, replies, hospitals, doctors] = await Promise.all([
    usdRates(),
    findHospitalReplies(admin, caseId),
    admin
      .from("hospitals")
      .select("id, name, quotation_details")
      .in("id", hospitalIds)
      .is("deleted_at", null),
    admin
      .from("doctors")
      .select("hospital_id, full_name")
      .in("hospital_id", hospitalIds)
      .is("deleted_at", null)
      .order("created_at", { ascending: true }),
  ]);
  if (hospitals.error) throw hospitals.error;
  if (doctors.error) throw doctors.error;
  return {
    today: indiaToday(),
    rates,
    hospitals: hospitalIds.map((id) => {
      const row = ((hospitals.data ?? []) as Row[]).find((h) => h.id === id);
      const source = replies.sources.find((s) => s.hospitalId === id);
      return {
        id,
        name: row
          ? { en: row.name as string, ar: parseHospitalWording(row.quotation_details).nameAr }
          : null,
        emails: (source?.emails ?? []).map((email) => email.text),
        newestEmailAt: source?.newestAt ?? null,
        doctors: ((doctors.data ?? []) as Row[]).flatMap((d) =>
          d.hospital_id === id ? (text(d.full_name) ?? []) : [],
        ),
      };
    }),
  };
}

type Checked = QuotationCheck & { caseId: string; number: string };

/** Checks the saved version. `db` is the user's own client: it decides who may see it. */
export async function loadQuotationCheck(
  db: SupabaseClient,
  admin: SupabaseClient,
  quotationId: string,
): Promise<Checked> {
  const { data, error } = await db
    .from("patient_quotations")
    .select("case_id, quotation_number, document, updated_at")
    .eq("id", quotationId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Quotation not found.");
  const row = data as Row;
  const draft = quotationDraftSchema.parse(row.document);
  const caseId = row.case_id as string;
  const [facts, exceptions] = await Promise.all([
    loadFacts(admin, caseId, [...new Set(draft.hospitals.map((h) => h.id))]),
    admin
      .from("quotation_exceptions")
      .select(
        "problems, reason, allowed_at, users!quotation_exceptions_allowed_by_fkey ( full_name )",
      )
      .eq("quotation_id", quotationId)
      .eq("document_updated_at", row.updated_at as string)
      .order("allowed_at", { ascending: false }),
  ]);
  const isEnforced = !exceptions.error;
  if (exceptions.error && !isMissingSchemaError(exceptions.error)) throw exceptions.error;
  const problems = checkQuotation(draft, facts);
  const covering = ((exceptions.data ?? []) as Row[]).find((e) =>
    problems.every((p) => !p.isFinal && (e.problems as string[]).includes(p.key)),
  );
  return {
    caseId,
    number: row.quotation_number as string,
    version: row.updated_at as string,
    problems,
    exception:
      covering && problems.length
        ? {
            by: text(one(covering.users)?.full_name),
            reason: covering.reason as string,
            at: covering.allowed_at as string,
          }
        : null,
    isEnforced,
  };
}

export const mayBeSent = (c: Pick<QuotationCheck, "problems" | "exception" | "isEnforced">) =>
  !c.isEnforced || !c.problems.length || c.exception !== null;

/** Before a PDF or a link is made. */
export async function requireCheckedQuotation(
  db: SupabaseClient,
  quotationId: string,
): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const check = await loadQuotationCheck(
    db,
    supabaseAdmin as unknown as SupabaseClient,
    quotationId,
  );
  if (mayBeSent(check)) return;
  throw new Error(`Fix this first: ${check.problems.map((p) => p.text).join(" ")}`.slice(0, 600));
}

/** An admin lets this saved version go out as it is. The reason goes to the timeline. */
export async function allowQuotation(
  db: SupabaseClient,
  admin: SupabaseClient,
  input: { quotationId: string; version: string; reason: string; staffId: string | null },
): Promise<string> {
  const check = await loadQuotationCheck(db, admin, input.quotationId);
  if (check.version !== input.version) {
    throw new Error("The quotation was changed in the meantime. Reload the page.");
  }
  if (!check.problems.length) return "There are no problems any more.";
  const final = check.problems.find((p) => p.isFinal);
  if (final) throw new Error(`This cannot be allowed: ${final.text}`);
  const { error } = await admin.from("quotation_exceptions").insert({
    quotation_id: input.quotationId,
    case_id: check.caseId,
    document_updated_at: check.version,
    problems: check.problems.map((p) => p.key),
    reason: input.reason,
    allowed_by: input.staffId,
  });
  if (error) throw error;
  const { error: logError } = await admin.from("ai_intake_audit").insert({
    case_id: check.caseId,
    action: EXCEPTION_ACTION,
    human_change: {
      number: check.number,
      reason: input.reason,
      problems: check.problems.map((p) => p.text),
    },
    changed_by: input.staffId,
  });
  if (logError) console.error("[quotation-check] a timeline entry could not be saved.");
  return "Allowed. This version can be sent now.";
}
