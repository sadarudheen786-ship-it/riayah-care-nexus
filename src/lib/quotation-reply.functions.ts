/**
 * "Fill from the hospital's reply" for a quotation. Returns a proposal for the
 * form; staff check it there and save it themselves.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { sniffImageType } from "./hospital-profile";
import { quotationDraftSchema } from "./quotation-draft";
import { loadQuotationHospital } from "./quotation-hospital";
import type { Translations } from "./quotation-translate";
import { MAX_HOSPITAL_FILE_BYTES, NO_EMAIL_REPLY, type ReadReplies } from "./quotation-reply";

const MAX_HOSPITALS = 3;

/** The quotation, when row-level security lets this person see it. */
async function visibleQuotation(db: SupabaseClient, id: string) {
  const { data: found, error } = await db
    .from("patient_quotations")
    .select("case_id, document")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!found) throw new Error("Quotation not found.");
  const { case_id: caseId, document } = found as { case_id: string; document: unknown };
  const { aiAvailable } = await import("./intake/ai.server");
  if (!aiAvailable()) throw new Error("The AI reader is not available here. Fill in the form.");
  return { caseId, draft: quotationDraftSchema.parse(document) };
}

export const readQuotationReplies = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<ReadReplies> => {
    // The user's own client first: row-level security decides who may see the lead.
    const db = context.supabase as unknown as SupabaseClient;
    const { caseId, draft } = await visibleQuotation(db, data.id);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { findHospitalReplies, readHospitalReply } = await import("./quotation-reply.server");
    const { proposeHospitalId } = await import("./case-journey.server");
    const admin = supabaseAdmin as unknown as SupabaseClient;
    const { sources, unlinked } = await findHospitalReplies(admin, caseId);
    const { readSources } = await import("./quotation-sources.server");
    const result = await readSources(
      db,
      draft,
      sources.slice(0, MAX_HOSPITALS).map((source) => ({
        hospitalId: source.hospitalId,
        hospitalName: source.hospitalName,
        read: async () => {
          const reading = await readHospitalReply(source);
          if (reading) {
            await proposeHospitalId(admin, { caseId, hospitalId: source.hospitalId, reading });
          }
          return reading;
        },
        emptyNote: `${source.hospitalName}: replied, but gave no plan or cost yet.`,
      })),
    );
    return {
      ...result,
      problems: [
        ...result.problems,
        ...unlinked.map((name) => `${name}: replied, but is no longer in your hospital list.`),
        ...sources
          .slice(MAX_HOSPITALS)
          .map((s) => `${s.hospitalName}: replied too, but was not read.`),
        ...(sources.length || unlinked.length ? [] : [NO_EMAIL_REPLY]),
      ],
    };
  });

/**
 * Reads a hospital's quotation that came another way, e.g. on WhatsApp. The file is
 * kept in the lead's documents: it is the proof of the hospital's plan.
 */
export const readQuotationFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        hospitalId: z.string().uuid(),
        base64: z
          .string()
          .min(10)
          .max(Math.ceil((MAX_HOSPITAL_FILE_BYTES * 4) / 3) + 8),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<ReadReplies> => {
    const db = context.supabase as unknown as SupabaseClient;
    const [{ caseId, draft }, { profile }] = await Promise.all([
      visibleQuotation(db, data.id),
      loadQuotationHospital(db, data.hospitalId),
    ]);
    const { base64ToBytes } = await import("./intake/bytes");
    const bytes = base64ToBytes(data.base64);
    const isPdf = String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
    const mimeType = isPdf ? "application/pdf" : sniffImageType(bytes);
    if (!mimeType) throw new Error("Use a PDF, or a JPG or PNG photo of the quotation.");
    const { readHospitalFiles } = await import("./quotation-reply.server");
    const { readSources } = await import("./quotation-sources.server");
    const { keepEstimate, leadForStaff, proposeHospitalId } = await import("./case-journey.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as SupabaseClient;
    const { personId, staffId } = await leadForStaff(context, caseId);
    await keepEstimate(admin, {
      caseId,
      personId,
      staffId,
      hospitalName: profile.name,
      bytes,
      mimeType,
    });
    return readSources(db, draft, [
      {
        hospitalId: profile.id,
        hospitalName: profile.name,
        read: async () => {
          const reading = await readHospitalFiles(
            profile.name,
            [{ type: "file", mimeType, base64: data.base64 }],
            "The hospital sent the attached file.",
          );
          if (reading) await proposeHospitalId(admin, { caseId, hospitalId: profile.id, reading });
          return reading;
        },
        emptyNote: `${profile.name}: no plan or cost was found in this file.`,
      },
    ]);
  });

/** The other language for texts typed in the form; staff check them there. */
export const translateQuotationTexts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    const texts = z.array(z.string().trim().min(1).max(1500)).max(200);
    return z.object({ id: z.string().uuid(), toArabic: texts, toEnglish: texts }).parse(input);
  })
  .handler(async ({ data, context }): Promise<Translations> => {
    // Only for people who may see this quotation.
    const db = context.supabase as unknown as SupabaseClient;
    const { data: found, error } = await db
      .from("patient_quotations")
      .select("id")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw error;
    if (!found) throw new Error("Quotation not found.");
    const { aiAvailable, retryLaterReason } = await import("./intake/ai.server");
    if (!aiAvailable()) throw new Error("The AI is not available here. Type both languages.");
    const { arabicFor, englishFor } = await import("./quotation-reply.server");
    try {
      const [arabic, english] = await Promise.all([
        arabicFor(data.toArabic),
        englishFor(data.toEnglish),
      ]);
      return { arabic, english };
    } catch (e) {
      console.error("[quotation-reply] a translation failed.");
      throw new Error(
        retryLaterReason(e)
          ? "The AI is busy or today's free limit is used up. Try again later, or type it."
          : "Could not write the other language. Try again, or type it.",
      );
    }
  });
