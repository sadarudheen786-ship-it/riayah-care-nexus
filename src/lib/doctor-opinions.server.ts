/**
 * Keeps what doctors answered (migration 0018), and prepares a quotation when a
 * hospital's reply arrives. The prepared quotation is only a proposal: it cannot
 * go to a patient before staff have checked it. Never logs what a reply says.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { detailsFromDraft, detailsFromReply, type OpinionDetails } from "./doctor-opinions";
import { storeDoctorPhoto } from "./doctor-photo.server";
import { proposeHospitalId } from "./case-journey.server";
import { isMissingSchemaError } from "./hospital-profile";
import { aiAvailable, retryLaterReason } from "./intake/ai.server";
import type { QuotationDraft } from "./quotation-draft";
import { quotationDraftSchema } from "./quotation-draft";
import { draftForLead } from "./quotation-lead";
import {
  applyReplies,
  hasNewPhoto,
  isSameName,
  type HospitalReply,
  type ReadReplies,
} from "./quotation-reply";
import {
  findHospitalReplies,
  readHospitalReply,
  type HospitalReading,
  type HospitalReplySource,
} from "./quotation-reply.server";
import { readSources } from "./quotation-sources.server";

type DoctorDetails = {
  name: string;
  specialty: string | null;
  years: number | null;
  languages: string | null;
  photoPath?: string;
};

/** The doctor's id. A new doctor is added; what staff checked replaces what was known. */
async function saveDoctor(
  admin: SupabaseClient,
  hospitalId: string,
  doctor: DoctorDetails,
  isChecked: boolean,
): Promise<string | null> {
  if (!doctor.name.trim()) return null;
  const { data, error } = await admin
    .from("doctors")
    .select("id, full_name, specialty, years_experience, languages, photo_path")
    .eq("hospital_id", hospitalId)
    .is("deleted_at", null);
  if (error) throw error;
  const known = ((data ?? []) as Array<Record<string, unknown>>).find((row) =>
    isSameName(row.full_name as string, doctor.name),
  );
  const languages = (doctor.languages ?? "")
    .split(/[,،;]|\band\b/i)
    .map((language) => language.trim())
    .filter(Boolean);
  const given = Object.entries({
    specialty: doctor.specialty?.trim(),
    years_experience: doctor.years,
    languages: languages.length ? languages : null,
    photo_path: doctor.photoPath,
  }).filter(([column, value]) => value && (!known || isChecked || !known[column]));
  const row = Object.fromEntries(given);
  if (known) {
    if (given.length) {
      const { error: failed } = await admin.from("doctors").update(row).eq("id", known.id);
      if (failed) throw failed;
    }
    return known.id as string;
  }
  const { data: added, error: failed } = await admin
    .from("doctors")
    .insert({ ...row, hospital_id: hospitalId, full_name: doctor.name.trim() })
    .select("id")
    .single();
  if (failed) throw failed;
  return (added as { id: string }).id;
}

const columns = ({ plan, cost, hospitalDays, indiaDays }: OpinionDetails) => ({
  treatment_plan: plan,
  cost_low: cost?.low ?? null,
  cost_high: cost?.high ?? null,
  cost_currency: cost?.currency ?? null,
  hospital_days_low: hospitalDays?.low ?? null,
  hospital_days_high: hospitalDays?.high ?? null,
  india_days_low: indiaDays?.low ?? null,
  india_days_high: indiaDays?.high ?? null,
});

/** After staff checked a quotation: its doctors and plans as they are in the document. */
export async function recordCheckedQuotation(
  admin: SupabaseClient,
  caseId: string,
  draft: QuotationDraft,
): Promise<void> {
  try {
    for (const hospital of draft.hospitals) {
      const { doctor } = hospital;
      const doctorId = await saveDoctor(
        admin,
        hospital.id,
        {
          name: doctor.name.en,
          specialty: doctor.specialty.en,
          years: doctor.yearsOfExperience,
          languages: doctor.languages.en,
          photoPath: doctor.photoPath,
        },
        true,
      );
      // Questions and the date of the answer stay as the reply gave them.
      const { error } = await admin.from("doctor_opinions").upsert(
        {
          case_id: caseId,
          hospital_id: hospital.id,
          doctor_id: doctorId,
          ...columns(detailsFromDraft(hospital, draft.currency)),
          is_checked: true,
        },
        { onConflict: "case_id,hospital_id" },
      );
      if (error) throw error;
    }
  } catch (e) {
    // The quotation itself is saved; the doctors list must not turn that into an error.
    if (!isMissingSchemaError(e)) console.error("[doctors] an answer could not be recorded.");
  }
}

async function recordReply(
  admin: SupabaseClient,
  caseId: string,
  hospitalId: string,
  reply: HospitalReply,
  answeredAt: string,
): Promise<void> {
  if (!reply.has_quotation && !reply.doctor_name && !reply.hospital_questions.length) return;
  const { data, error } = await admin
    .from("doctor_opinions")
    .select("id, is_checked")
    .eq("case_id", caseId)
    .eq("hospital_id", hospitalId)
    .maybeSingle();
  if (error) throw error;
  const existing = data as { id: string; is_checked: boolean } | null;
  const news = { questions: reply.hospital_questions, answered_at: answeredAt };
  if (existing?.is_checked) {
    // What staff checked stays; only the questions and the date are new.
    const { error: failed } = await admin
      .from("doctor_opinions")
      .update(news)
      .eq("id", existing.id);
    if (failed) throw failed;
    return;
  }
  const doctorId = reply.doctor_name
    ? await saveDoctor(
        admin,
        hospitalId,
        {
          name: reply.doctor_name.en,
          specialty: reply.doctor_specialty?.en ?? null,
          years: Math.min(80, Math.floor(reply.doctor_experience_years ?? 0)),
          languages: reply.doctor_languages?.en ?? null,
        },
        false,
      )
    : null;
  const { error: failed } = await admin.from("doctor_opinions").upsert(
    {
      case_id: caseId,
      hospital_id: hospitalId,
      ...(doctorId ? { doctor_id: doctorId } : {}),
      ...columns(detailsFromReply(reply)),
      ...news,
    },
    { onConflict: "case_id,hospital_id" },
  );
  if (failed) throw failed;
}

/* ---------- the timed job ---------- */

type Job = {
  communication_id: string;
  case_id: string;
  attempts: number;
  prepare_quotation: boolean;
};

const MAX_ATTEMPTS = 3;
const MAX_HOSPITALS = 3;
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

/** Stores the found photo and names it on the reading, as the form does for staff. */
async function withStoredPhoto(admin: SupabaseClient, read: ReadReplies): Promise<ReadReplies> {
  const replies = await Promise.all(
    read.replies.map(async (reply) => {
      const name = reply.reply.doctor_name?.en;
      if (!name || !reply.foundPhoto || !hasNewPhoto(reply)) return reply;
      try {
        const { path } = await storeDoctorPhoto(admin, reply.profile.id, reply.foundPhoto);
        return {
          ...reply,
          doctorPhotos: [...reply.doctorPhotos, { name, path }],
          notes: [...reply.notes, `Photo from the hospital's file: check that it is ${name}.`],
        };
      } catch {
        return {
          ...reply,
          notes: [...reply.notes, "The doctor's photo could not be stored. Add it yourself."],
        };
      }
    }),
  );
  return { ...read, replies };
}

/** Makes the lead's quotation, or adds a hospital to one that nobody has edited yet. */
async function prepareQuotation(
  admin: SupabaseClient,
  caseId: string,
  source: HospitalReplySource,
  reading: HospitalReading,
): Promise<{ quotation_id: string; quotation_version: string } | null> {
  const [existing, made] = await Promise.all([
    admin
      .from("patient_quotations")
      .select("id, document, updated_at")
      .eq("case_id", caseId)
      .order("updated_at", { ascending: false })
      .limit(1),
    admin
      .from("hospital_reply_jobs")
      .select("quotation_id, quotation_version")
      .eq("case_id", caseId),
  ]);
  if (existing.error) throw existing.error;
  if (made.error) throw made.error;
  const current = (existing.data ?? [])[0] as
    { id: string; document: unknown; updated_at: string } | undefined;
  const isUntouched =
    current &&
    ((made.data ?? []) as Array<Record<string, string | null>>).some(
      (job) =>
        // Both as the database writes them, so also a change in the same millisecond counts.
        job.quotation_id === current.id && job.quotation_version === current.updated_at,
    );
  // Staff are working on this one; they add the reply themselves with one button.
  if (current && !isUntouched) return null;

  const draft = current
    ? quotationDraftSchema.parse(current.document)
    : await draftForLead(admin, caseId);
  if (
    draft.hospitals.length >= MAX_HOSPITALS &&
    !draft.hospitals.some((hospital) => hospital.id === source.hospitalId)
  ) {
    return null;
  }
  const read = await readSources(admin, draft, [
    {
      hospitalId: source.hospitalId,
      hospitalName: source.hospitalName,
      read: async () => reading,
      emptyNote: "",
    },
  ]);
  const document = quotationDraftSchema.parse(
    applyReplies(draft, await withStoredPhoto(admin, read)),
  );
  const saving = current
    ? admin
        .from("patient_quotations")
        .update({ document })
        .eq("id", current.id)
        .eq("updated_at", current.updated_at)
    : admin.from("patient_quotations").insert({ case_id: caseId, document });
  const { data: saved, error } = await saving.select("id, updated_at").maybeSingle();
  if (error) throw error;
  const row = saved as { id: string; updated_at: string } | null;
  return row && { quotation_id: row.id, quotation_version: row.updated_at };
}

/**
 * Reads the next received hospital reply: records the doctor's answer and
 * prepares the quotation. One reply per run keeps the run small.
 */
export async function prepareNextReply(admin: SupabaseClient): Promise<"idle" | string> {
  if (!aiAvailable()) return "idle";
  const { data, error } = await admin
    .from("hospital_reply_jobs")
    .select("communication_id, case_id, attempts, prepare_quotation")
    .eq("status", "waiting")
    .lte("next_try_at", new Date().toISOString())
    .order("next_try_at", { ascending: true })
    .limit(1);
  if (error) {
    if (isMissingSchemaError(error)) return "idle";
    throw error;
  }
  const job = ((data ?? []) as Job[])[0];
  if (!job) return "idle";
  const update = (values: Record<string, unknown>) =>
    admin.from("hospital_reply_jobs").update(values).eq("communication_id", job.communication_id);
  // A run that is cut short is tried again later, but not for ever.
  const attempts = job.attempts + 1;
  const { data: claimed, error: claimError } = await update({
    attempts,
    next_try_at: later(20),
  })
    .eq("attempts", job.attempts)
    .select("communication_id")
    .maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return "taken";
  if (attempts > MAX_ATTEMPTS) {
    await update({ status: "failed" });
    return "failed";
  }

  try {
    const [{ data: email, error: emailError }, { sources }] = await Promise.all([
      admin
        .from("communications")
        .select("external_message_id, occurred_at")
        .eq("id", job.communication_id)
        .maybeSingle(),
      findHospitalReplies(admin, job.case_id),
    ]);
    if (emailError) throw emailError;
    const received = email as { external_message_id: string; occurred_at: string } | null;
    const source = sources.find((s) =>
      s.emails.some((e) => received && e.receivedId === received.external_message_id),
    );
    if (!received || !source) {
      await update({ status: "nothing" });
      return "nothing";
    }
    const reading = await readHospitalReply(source);
    if (!reading) throw new Error("The reply could not be read.");
    await proposeHospitalId(admin, {
      caseId: job.case_id,
      hospitalId: source.hospitalId,
      reading,
    });
    await recordReply(admin, job.case_id, source.hospitalId, reading.reply, received.occurred_at);
    const quotation =
      job.prepare_quotation && reading.reply.has_quotation
        ? await prepareQuotation(admin, job.case_id, source, reading)
        : null;
    const { error: doneError } = await update({ status: "done", ...quotation });
    if (doneError) throw doneError;
    return "done";
  } catch (e) {
    // The daily free limit is not the reply's fault: wait, and do not count this try.
    if (retryLaterReason(e)) await update({ attempts: job.attempts, next_try_at: later(60) });
    else {
      console.error("[hospital-reply] a reply could not be read.");
      if (attempts >= MAX_ATTEMPTS) await update({ status: "failed" });
    }
    return "retry";
  }
}
