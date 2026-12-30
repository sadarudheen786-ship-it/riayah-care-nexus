/**
 * Review requests on the server. The database drafts them when a patient is back home and
 * content, and takes them back when that changes; staff approve each one. Never logs names
 * or messages.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { LEAD_COLUMNS, readLead } from "./calls.server";
import { isClosed } from "./doctor-calls.server";
import { decideDraft, type DraftDecision, type DraftStaff } from "./drafts.server";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays } from "./india-week";
import {
  REVIEW_ACTION,
  blockText,
  readReviewSettings,
  reviewText,
  type ReviewEvent,
  type ReviewKind,
  type ReviewSettings,
  type ReviewSite,
} from "./reviews";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

async function logReview(
  admin: SupabaseClient,
  caseId: string,
  change: { event: ReviewEvent } & Row,
  staffId: string | null,
): Promise<void> {
  const { error } = await admin.from("ai_intake_audit").insert({
    case_id: caseId,
    action: REVIEW_ACTION,
    human_change: change,
    changed_by: staffId,
  });
  if (error) console.error("[reviews] a timeline entry could not be saved.");
}

export async function loadReviewSettings(admin: SupabaseClient): Promise<ReviewSettings> {
  const [row] = await rows(admin.from("app_settings").select("value").eq("key", "reviews"));
  return readReviewSettings(row?.value);
}

/** Prepares what is due now, for every patient. Without our Google link there is nothing to ask. */
export async function draftReviews(admin: SupabaseClient): Promise<number> {
  const settings = await loadReviewSettings(admin);
  if (!settings.googleUrl) return 0;
  const { data, error } = await admin.rpc("draft_review_requests", { p_days: settings.days });
  if (error) {
    if (isMissingSchemaError(error)) return 0;
    throw error;
  }
  return Number(data) || 0;
}

/* ---------- what staff do ---------- */

export async function decideReviewRequest(
  admin: SupabaseClient,
  input: { requestId: string; caseId: string; decision: DraftDecision; staff: DraftStaff },
): Promise<string> {
  const { requestId, caseId, decision, staff } = input;
  const [request] = await rows(
    admin.from("review_requests").select("kind").eq("id", requestId).eq("case_id", caseId),
  );
  if (!request) throw new Error("This request is not there any more.");
  const kind = request.kind as ReviewKind;
  if (decision.kind !== "skip") {
    // The companion's number is not the one this chat is with.
    if (kind === "companion" && decision.kind === "send") {
      throw new Error("Send it to the companion from WhatsApp.");
    }
    const { googleUrl } = await loadReviewSettings(admin);
    if (!googleUrl) throw new Error("Our Google review link is missing in Settings > Agents.");
    if (!decision.text.includes(googleUrl)) {
      throw new Error("The review link is not in the message any more. Put it back first.");
    }
    // A complaint may have come in since the page was drawn.
    const [state] = await rows(admin.rpc("review_state", { p_case_id: caseId }));
    const reason = blockText(text(state?.block));
    if (reason) throw new Error(`Not sent. ${reason}`);
  }
  const { message, event } = await decideDraft(admin, "review_requests", {
    id: requestId,
    caseId,
    decision,
    staff,
  });
  await logReview(admin, caseId, { ...event, kind }, staff.staffId);
  return message;
}

async function saveCaseReview(admin: SupabaseClient, caseId: string, change: Row) {
  const { error } = await admin
    .from("case_reviews")
    .upsert(
      { case_id: caseId, updated_at: new Date().toISOString(), ...change },
      { onConflict: "case_id" },
    );
  if (error) throw error;
}

export async function saveHomeDay(
  admin: SupabaseClient,
  input: { caseId: string; homeOn: string },
): Promise<string> {
  await saveCaseReview(admin, input.caseId, { home_on: input.homeOn });
  // A draft that nobody sent follows the new date.
  await rows(
    admin
      .from("review_requests")
      .delete()
      .eq("case_id", input.caseId)
      .eq("status", "draft")
      .is("busy_since", null)
      .in("kind", ["request", "companion"])
      .select("id"),
  );
  await draftReviews(admin);
  return "Date saved.";
}

/** The same fields as the emergency contact of the patient. */
export async function saveCompanion(
  admin: SupabaseClient,
  input: { personId: string; name: string; phone: string | null },
): Promise<string> {
  const { error } = await admin
    .from("persons")
    .update({
      emergency_contact_name: input.name || null,
      emergency_contact_phone: input.phone,
      emergency_contact_relation: "Companion",
    })
    .eq("id", input.personId);
  if (error) throw error;
  await draftReviews(admin);
  return input.phone ? "Companion saved." : "Companion removed.";
}

export async function setReviewPosted(
  admin: SupabaseClient,
  input: { caseId: string; site: ReviewSite | null; words: string; staffId: string },
): Promise<string> {
  const { caseId, site, staffId } = input;
  if (!site) {
    await saveCaseReview(admin, caseId, { posted_on: null, posted_at: null, posted_by: null });
    await logReview(admin, caseId, { event: "not_posted" }, staffId);
    return "Taken back.";
  }
  await saveCaseReview(admin, caseId, {
    posted_on: site,
    posted_at: new Date().toISOString(),
    posted_by: staffId,
  });
  await logReview(admin, caseId, { event: "posted", site }, staffId);
  // Nobody asks for what is there already.
  await draftReviews(admin).catch(() => 0);
  if (!input.words) return "Marked as posted. Thank you.";
  const { addPostedReview } = await import("./review-library.server");
  await addPostedReview(admin, { caseId, words: input.words, staffId });
  return "Marked as posted. The words wait for the admin in the review library.";
}

/* ---------- for the pages ---------- */

export type ReviewItem = {
  id: string;
  caseId: string;
  leadId: string;
  name: string;
  kind: ReviewKind;
  status: "draft" | "sent" | "skipped";
  isUnsure: boolean;
  text: { ar: string; en: string };
  decidedAt: string | null;
};

const REQUEST_COLUMNS = `*, cases!review_requests_case_id_fkey ( ${LEAD_COLUMNS}, status )`;

function readRequest(row: Row, settings: ReviewSettings): ReviewItem {
  const lead = readLead(one(row.cases) as Row);
  const busy = text(row.busy_since);
  const kind = row.kind as ReviewKind;
  const words = reviewText(kind, settings);
  return {
    id: row.id as string,
    caseId: lead.caseId,
    leadId: lead.leadId,
    name: lead.name,
    kind,
    status: row.status as ReviewItem["status"],
    isUnsure: Boolean(busy && Date.parse(busy) < Date.now() - 3 * 60_000),
    text: { ...words, ar: text(row.text_ar) ?? words.ar },
    decidedAt: text(row.decided_at),
  };
}

/** Every draft that waits. Null before migration 0026. */
export async function loadReviewDrafts(
  db: SupabaseClient,
  admin: SupabaseClient,
): Promise<ReviewItem[] | null> {
  const { data, error } = await db
    .from("review_requests")
    .select(REQUEST_COLUMNS)
    .eq("status", "draft")
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  const found = ((data ?? []) as Row[]).filter(
    (row) => one(row.cases) && !isClosed(one(row.cases)),
  );
  if (!found.length) return [];
  const settings = await loadReviewSettings(admin);
  return settings.googleUrl ? found.map((row) => readRequest(row, settings)) : [];
}

export type CaseReview = {
  /** Why nobody may ask, in words. */
  block: string | null;
  isPosted: boolean;
  posted: { site: ReviewSite; at: string } | null;
  homeOn: string | null;
  /** The first day of asking. */
  askFrom: string | null;
  days: number;
  hasLink: boolean;
  companion: { name: string; phone: string };
  requests: ReviewItem[];
};

/** All about the review of one patient. Null before migration 0026. */
export async function loadCaseReview(
  db: SupabaseClient,
  admin: SupabaseClient,
  caseId: string,
): Promise<CaseReview | null> {
  const [requests, review, lead] = await Promise.all([
    db
      .from("review_requests")
      .select(REQUEST_COLUMNS)
      .eq("case_id", caseId)
      .order("created_at", { ascending: true }),
    db.from("case_reviews").select("*").eq("case_id", caseId).maybeSingle(),
    db
      .from("cases")
      .select(
        "id, persons!cases_person_id_fkey ( emergency_contact_name, emergency_contact_phone )",
      )
      .eq("id", caseId)
      .maybeSingle(),
  ]);
  const error = requests.error ?? review.error ?? lead.error;
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  // Read with the reader's own rights first: the rest is only for a lead they may see.
  if (!lead.data) return null;
  const [settings, [state]] = await Promise.all([
    loadReviewSettings(admin),
    rows(admin.rpc("review_state", { p_case_id: caseId })),
  ]);
  const saved = review.data as Row | null;
  const person = one((lead.data as Row).persons);
  const homeOn = text(state?.home_on);
  return {
    block: blockText(text(state?.block)),
    isPosted: Boolean(saved?.posted_at),
    posted: saved?.posted_at
      ? { site: saved.posted_on as ReviewSite, at: saved.posted_at as string }
      : null,
    homeOn,
    askFrom: homeOn && addDays(homeOn, settings.days),
    days: settings.days,
    hasLink: Boolean(settings.googleUrl),
    companion: {
      name: text(person?.emergency_contact_name) ?? "",
      phone: text(person?.emergency_contact_phone) ?? "",
    },
    requests: ((requests.data ?? []) as Row[]).map((row) => readRequest(row, settings)),
  };
}
