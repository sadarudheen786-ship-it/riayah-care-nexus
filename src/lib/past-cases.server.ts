/** Reads the earlier patients for the panel on the case page. Staff only. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import { findCaseHospital } from "./case-hospital.server";
import { ageFromBirthDate } from "./email/hospital-email";
import { countryName, UNKNOWN_COUNTRY } from "./funnel";
import { isMissingSchemaError } from "./hospital-profile";
import { indiaDate } from "./india-week";
import {
  ageBand,
  mostAlike,
  stayDays,
  stayText,
  type CaseLikeness,
  type PastCase,
} from "./past-cases";
import { countryFromPhone, leadDisplayId } from "./phone-country";
import { formatPrice } from "./quotation";
import { quotationDraftSchema, type QuotationDraft } from "./quotation-draft";

type Row = Record<string, unknown>;
type Page = Parameters<typeof allRows>[0];
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

/** Empty while the migration of that table is not applied. */
async function optional(page: Page): Promise<Row[]> {
  try {
    return await allRows(page);
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}
async function inParts(ids: readonly string[], read: (part: string[]) => Page): Promise<Row[]> {
  const found: Row[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    found.push(...(await optional(read(ids.slice(i, i + 100)))));
  }
  return found;
}

const conditionOf = (lead: Row) =>
  [...new Set([text(lead.diagnosis), text(lead.disease)].filter(Boolean))].join(" · ");

const LEAD =
  "id, case_number, person_id, disease, diagnosis, specialty, stage_changed_at, persons!cases_person_id_fkey ( country_of_residence, whatsapp_number, primary_phone, date_of_birth )";

/** The latest quotation of each case. */
async function loadQuotations(
  admin: SupabaseClient,
  ids: readonly string[],
): Promise<Map<string, QuotationDraft>> {
  const found = await inParts(
    ids,
    (part) => (from, to) =>
      admin
        .from("patient_quotations")
        .select("id, case_id, document")
        .in("case_id", part)
        .order("updated_at", { ascending: true })
        .order("id")
        .range(from, to),
  );
  const drafts = new Map<string, QuotationDraft>();
  for (const row of found) {
    const draft = quotationDraftSchema.safeParse(row.document);
    if (draft.success) drafts.set(row.case_id as string, draft.data);
  }
  return drafts;
}

const treatmentOf = (draft: QuotationDraft | undefined) =>
  draft?.hospitals.map((h) => h.treatmentPlan.en || h.treatmentPlan.ar).join(" ") ?? "";

function priceOf(draft: QuotationDraft | undefined, hospitalId: string | null): string | null {
  const quoted =
    draft?.hospitals.find((h) => h.id === hospitalId) ??
    (draft?.hospitals.length === 1 && !hospitalId ? draft.hospitals[0] : undefined);
  if (!draft || !quoted) return null;
  const price = formatPrice(quoted.treatmentCost, draft.currency, draft.exchangeRate.usdPerUnit);
  if (!price) return "After the evaluation";
  return draft.exchangeRate.usdPerUnit ? `${price.local} (${price.usd})` : price.local;
}

/** Patients who were discharged, or for whom a complication protocol was opened. */
export async function loadPastCases(admin: SupabaseClient, caseId: string): Promise<PastCase[]> {
  const [[lead], finished, protocols] = await Promise.all([
    allRows((from, to) => admin.from("cases").select(LEAD).eq("id", caseId).range(from, to)),
    allRows((from, to) =>
      admin
        .from("cases")
        .select(LEAD)
        .in("workflow_stage", ["discharge", "follow_up", "closed"])
        .eq("is_demo", false)
        .is("deleted_at", null)
        .neq("id", caseId)
        .order("id")
        .range(from, to),
    ),
    optional((from, to) =>
      admin
        .from("complication_protocols")
        .select(`id, case_id, cases!inner ( ${LEAD}, is_demo, deleted_at )`)
        .neq("case_id", caseId)
        .eq("cases.is_demo", false)
        .is("cases.deleted_at", null)
        .order("id")
        .range(from, to),
    ),
  ]);
  if (!lead) return [];
  const withProtocol = new Set(protocols.map((p) => p.case_id as string));
  const past = new Map(finished.map((c) => [c.id as string, c]));
  for (const p of protocols) {
    if (!past.has(p.case_id as string)) past.set(p.case_id as string, one(p.cases)!);
  }
  // The same person's earlier journey is not another patient.
  const others = [...past.values()].filter((c) => c.person_id !== lead.person_id);
  const quotations = await loadQuotations(admin, [caseId, ...others.map((c) => c.id as string)]);
  const alike = (row: Row): CaseLikeness => ({
    condition: conditionOf(row),
    specialty: text(row.specialty),
    treatment: treatmentOf(quotations.get(row.id as string)),
  });
  const chosen = mostAlike(
    alike(lead),
    others.map((row) => ({ ...alike(row), row, endedOn: text(row.stage_changed_at) ?? "" })),
  );
  if (!chosen.length) return [];

  const ids = chosen.map((c) => c.row.id as string);
  const read = (table: string, columns: string, order: string) =>
    optional((from, to) =>
      admin
        .from(table)
        .select(columns)
        .in("case_id", ids)
        .order(order, { ascending: false })
        .range(from, to),
    );
  const [papers, moves, ratings, feedback, plans, facts] = await Promise.all([
    read("documents", "case_id, document_type, document_date, deleted_at", "created_at"),
    read("ai_intake_audit", "case_id, action, human_change, created_at", "created_at"),
    read("satisfaction_pulses", "case_id, rating, rated_at", "rated_at"),
    read("case_feedback", "case_id, rating, created_at", "created_at"),
    read("arrival_plans", "case_id, hospital_id", "case_id"),
    read("extracted_facts", "case_id, field_key, value_text, created_at", "created_at"),
  ]);

  return Promise.all(
    chosen.map(async ({ row, condition }): Promise<PastCase> => {
      const id = row.id as string;
      const own = (rows: Row[]) => rows.filter((r) => r.case_id === id);
      const { hospital } = await findCaseHospital(
        admin,
        id,
        text(own(plans)[0]?.hospital_id) ?? null,
      );
      /** The date on the hospital's paper; else the day the lead was moved. */
      const dayOf = (paper: string, stage: string) =>
        own(papers)
          .filter((p) => p.document_type === paper && !p.deleted_at)
          .map((p) => text(p.document_date))
          .find(Boolean) ??
        own(moves)
          .filter((m) => m.action === "stage_change" && (m.human_change as Row)?.to === stage)
          .map((m) => indiaDate(m.created_at as string))[0] ??
        null;
      const scores = [
        ...own(ratings).map((r) => ({ rating: r.rating, at: text(r.rated_at) })),
        ...own(feedback).map((r) => ({ rating: r.rating, at: text(r.created_at) })),
      ]
        .filter((s) => typeof s.rating === "number" && s.at)
        .sort((a, b) => b.at!.localeCompare(a.at!));
      const person = one(row.persons);
      const country = countryName(
        text(person?.country_of_residence) ??
          countryFromPhone(text(person?.whatsapp_number) ?? text(person?.primary_phone)),
      );
      const said = own(facts).find((f) => f.field_key === "age");
      const saidAge = Number.parseInt(text(said?.value_text) ?? "", 10);
      return {
        leadId: leadDisplayId(text(row.case_number), id),
        condition,
        country: country === UNKNOWN_COUNTRY ? null : country,
        ageBand: ageBand(
          ageFromBirthDate(text(person?.date_of_birth)) ?? (Number.isNaN(saidAge) ? null : saidAge),
        ),
        hospital: hospital?.name ?? null,
        price: priceOf(quotations.get(id), hospital?.id ?? null),
        stay: stayText(
          stayDays(dayOf("admission_record", "admission"), dayOf("discharge_summary", "discharge")),
        ),
        hadComplication: withProtocol.has(id),
        score: (scores[0]?.rating as number | undefined) ?? null,
      };
    }),
  );
}
