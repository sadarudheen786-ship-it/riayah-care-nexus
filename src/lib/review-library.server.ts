/** The review library on the server. Only the functions of an admin read the names. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import { countryName, UNKNOWN_COUNTRY } from "./funnel";
import { isMissingSchemaError } from "./hospital-profile";
import { indiaDayStart } from "./india-week";
import { countryFromPhone, leadDisplayId } from "./phone-country";
import {
  countryInArabic,
  libraryProblem,
  type Consent,
  type LibraryReview,
  type ReviewLanguage,
  type ReviewType,
} from "./review-library";
import { summariseMonth, type MonthSummary, type Said } from "./review-summary";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

const PERSON =
  "persons!cases_person_id_fkey ( first_name, last_name, country_of_residence, whatsapp_number, primary_phone )";
const CASE = `case_number, disease, diagnosis, ${PERSON}`;

const namesOf = (lead: Row | null | undefined) => {
  const person = one(lead?.persons);
  return [text(person?.first_name), text(person?.last_name)];
};
const conditionOf = (lead: Row | null | undefined) =>
  text(lead?.diagnosis) ?? text(lead?.disease) ?? "";
function countryOf(lead: Row | null | undefined): string {
  const person = one(lead?.persons);
  const country = countryName(
    text(person?.country_of_residence) ??
      countryFromPhone(text(person?.whatsapp_number) ?? text(person?.primary_phone)),
  );
  return country === UNKNOWN_COUNTRY ? "" : country;
}

const COLUMNS = "*, hospitals ( name ), cases!patient_reviews_case_id_fkey ( case_number )";
function readReview(row: Row): LibraryReview {
  const caseId = text(row.case_id);
  return {
    id: row.id as string,
    kind: row.kind as ReviewType,
    treatment: row.treatment as string,
    country: (row.country as string) ?? "",
    countryAr: (row.country_ar as string) ?? "",
    hospitalId: text(row.hospital_id),
    hospital: text(one(row.hospitals)?.name),
    language: row.language as ReviewLanguage,
    textAr: (row.text_ar as string) ?? "",
    textEn: (row.text_en as string) ?? "",
    link: (row.link as string) ?? "",
    consent: (row.consent_method as Consent | null) ?? null,
    consentNote: (row.consent_note as string) ?? "",
    nameAgreed: row.name_agreed === true,
    personName: (row.person_name as string) ?? "",
    isApproved: Boolean(row.approved_at),
    leadId: caseId && leadDisplayId(text(one(row.cases)?.case_number), caseId),
  };
}

/** Feedback in a case that is not in the library yet. */
export type NewFeedback = {
  feedbackId: string;
  leadId: string;
  feedback: string;
  rating: number | null;
  condition: string;
  country: string;
  hospitalId: string | null;
};
export type Library = {
  reviews: LibraryReview[];
  feedback: NewFeedback[];
  hospitals: { id: string; name: string }[];
};

/** Null before migration 0026. */
export async function loadLibrary(db: SupabaseClient): Promise<Library | null> {
  const [reviews, feedback, hospitals] = await Promise.all([
    db.from("patient_reviews").select(COLUMNS).order("created_at", { ascending: false }).limit(500),
    db
      .from("case_feedback")
      .select(
        `id, feedback, rating, case_id, cases!case_feedback_case_id_fkey!inner ( ${CASE}, is_demo ), patient_reviews!patient_reviews_feedback_id_fkey ( id )`,
      )
      .eq("cases.is_demo", false)
      .order("created_at", { ascending: false })
      .limit(100),
    db.from("hospitals").select("id, name").order("name").limit(500),
  ]);
  const error = reviews.error ?? feedback.error ?? hospitals.error;
  if (error) {
    if (isMissingSchemaError(error) || error.code === "PGRST200") return null;
    throw error;
  }
  const fresh = ((feedback.data ?? []) as unknown as Row[]).filter(
    (row) => !one(row.patient_reviews),
  );
  const numbers = fresh.length
    ? await rows(
        db
          .from("case_hospital_ids")
          .select("case_id, hospital_id")
          .in(
            "case_id",
            fresh.map((row) => row.case_id),
          )
          .order("created_at", { ascending: true }),
      )
    : [];
  const treatedAt = new Map(numbers.map((n) => [n.case_id, n.hospital_id as string]));
  return {
    reviews: ((reviews.data ?? []) as unknown as Row[]).map(readReview),
    feedback: fresh.map((row) => {
      const lead = one(row.cases);
      return {
        feedbackId: row.id as string,
        leadId: leadDisplayId(text(lead?.case_number), row.case_id as string),
        feedback: row.feedback as string,
        rating: (row.rating as number | null) ?? null,
        condition: conditionOf(lead),
        country: countryOf(lead),
        hospitalId: treatedAt.get(row.case_id) ?? null,
      };
    }),
    hospitals: ((hospitals.data ?? []) as Row[]).map((h) => ({
      id: h.id as string,
      name: h.name as string,
    })),
  };
}

/** The approved reviews with these ids, for the posts that show them. */
export async function reviewsById(
  admin: SupabaseClient,
  ids: string[],
): Promise<Map<string, LibraryReview>> {
  if (!ids.length) return new Map();
  const found = await rows(admin.from("patient_reviews").select(COLUMNS).in("id", ids));
  return new Map(found.map((row) => [row.id as string, readReview(row)]));
}

export type ReviewInput = Omit<LibraryReview, "id" | "hospital" | "isApproved" | "leadId"> & {
  id: string | null;
  feedbackId: string | null;
  isApproved: boolean;
};

export async function saveLibraryReview(
  admin: SupabaseClient,
  input: ReviewInput,
  staffId: string | null,
): Promise<string> {
  const [before] = input.id
    ? await rows(admin.from("patient_reviews").select("case_id").eq("id", input.id))
    : [];
  if (input.id && !before) throw new Error("This review is not there any more.");
  const [feedback] = input.feedbackId
    ? await rows(admin.from("case_feedback").select("case_id").eq("id", input.feedbackId))
    : [];
  if (input.feedbackId && !feedback) throw new Error("This feedback is not there any more.");
  const caseId = text(before?.case_id) ?? text(feedback?.case_id);
  if (input.isApproved) {
    const [lead] = caseId ? await rows(admin.from("cases").select(CASE).eq("id", caseId)) : [];
    const problem = libraryProblem(input, namesOf(lead));
    if (problem) throw new Error(problem);
  }
  const country = input.country.trim() ? countryName(input.country) : "";
  const row = {
    kind: input.kind,
    treatment: input.treatment.trim() || "Not written yet",
    country,
    country_ar: countryInArabic(country),
    hospital_id: input.hospitalId,
    language: input.language,
    text_ar: text(input.textAr),
    text_en: text(input.textEn),
    link: text(input.link),
    consent_method: input.consent,
    consent_note: input.consent ? text(input.consentNote) : null,
    patient_agreed: input.consent !== null,
    name_agreed: input.consent !== null && input.nameAgreed,
    person_name: input.consent !== null && input.nameAgreed ? text(input.personName) : null,
    approved_by: input.isApproved ? staffId : null,
    approved_at: input.isApproved ? new Date().toISOString() : null,
  };
  const { error } = input.id
    ? await admin.from("patient_reviews").update(row).eq("id", input.id)
    : await admin
        .from("patient_reviews")
        .insert({ ...row, case_id: caseId, feedback_id: input.feedbackId, created_by: staffId });
  if (error) {
    // Two people opened the same feedback.
    if (error.code === "23505") throw new Error("This feedback is in the library already.");
    throw error;
  }
  return input.isApproved
    ? "Approved. Trust packs and the content calendar may use it."
    : "Saved. It is not used until you approve it.";
}

/** The words staff copied when they saw the review; it waits for the admin. */
export async function addPostedReview(
  admin: SupabaseClient,
  input: { caseId: string; words: string; staffId: string },
): Promise<void> {
  const [[lead], [number]] = await Promise.all([
    rows(admin.from("cases").select(CASE).eq("id", input.caseId)),
    rows(
      admin
        .from("case_hospital_ids")
        .select("hospital_id")
        .eq("case_id", input.caseId)
        .order("created_at", { ascending: false })
        .limit(1),
    ),
  ]);
  const isArabic = /[\u0621-\u064a]/.test(input.words);
  const country = countryOf(lead);
  const { error } = await admin.from("patient_reviews").insert({
    kind: "google",
    case_id: input.caseId,
    treatment: conditionOf(lead).slice(0, 200) || "Not written yet",
    country,
    country_ar: countryInArabic(country),
    hospital_id: number?.hospital_id ?? null,
    language: isArabic ? "ar" : "en",
    [isArabic ? "text_ar" : "text_en"]: input.words,
    created_by: input.staffId,
  });
  if (error) throw error;
}

/* ---------- the month ---------- */

/** `month` is "2026-12", a month in India. */
export async function loadMonthSummary(db: SupabaseClient, month: string): Promise<MonthSummary> {
  const [year, number] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10);
  const start = indiaDayStart(`${month}-01`);
  const end = indiaDayStart(next);
  const inMonth = (table: string, columns: string, at: string) =>
    allRows((from, to) =>
      db
        .from(table)
        .select(`${columns}, cases!${table}_case_id_fkey!inner ( is_demo, ${PERSON} )`)
        .eq("cases.is_demo", false)
        .gte(at, start)
        .lt(at, end)
        .order("id")
        .range(from, to),
    );
  const [ratings, feedback, complaints] = await Promise.all([
    inMonth("satisfaction_pulses", "id, words, rating, rated_at", "rated_at"),
    inMonth("case_feedback", "id, feedback, rating, created_at", "created_at"),
    inMonth(
      "complaint_alerts",
      "id, message, message_key, pulse_id, rating, message_at",
      "message_at",
    ),
  ]);
  const said = (row: Row, words: unknown): Said => ({
    text: text(words) ?? "",
    rating: (row.rating as number | null) ?? null,
    names: namesOf(one(row.cases)),
  });
  return summariseMonth([
    ...ratings.map((r) => said(r, r.words)),
    ...feedback.map((f) => said(f, f.feedback)),
    // A warning about a rating or about feedback is counted there already.
    ...complaints
      .filter((c) => !c.pulse_id && !(c.message_key as string).startsWith("f:"))
      .map((c) => said(c, c.message)),
  ]);
}
