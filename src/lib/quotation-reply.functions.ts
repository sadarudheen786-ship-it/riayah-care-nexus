/**
 * "Fill from the hospital's reply" for a quotation. Returns a proposal for the
 * form; staff check it there and save it themselves.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { indiaToday, quotationDraftSchema } from "./quotation-draft";
import { loadQuotationHospital } from "./quotation-hospital";
import { loadPhotos } from "./quotation-photos";
import type { Translations } from "./quotation-translate";
import { textsNeedingArabic, type ReadReplies, type ReadReply } from "./quotation-reply";

const MAX_HOSPITALS = 3;

export const readQuotationReplies = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<ReadReplies> => {
    // The user's own client first: row-level security decides who may see the lead.
    const db = context.supabase as unknown as SupabaseClient;
    const { data: found, error } = await db
      .from("patient_quotations")
      .select("case_id, document")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw error;
    if (!found) throw new Error("Quotation not found.");
    const { case_id: caseId, document } = found as { case_id: string; document: unknown };
    const draft = quotationDraftSchema.parse(document);

    const { aiAvailable, retryLaterReason } = await import("./intake/ai.server");
    if (!aiAvailable()) throw new Error("The AI reader is not available here. Fill in the form.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { arabicFor, findHospitalReplies, ownRate, readHospitalReply, usdRates } =
      await import("./quotation-reply.server");
    const { sources, unlinked } = await findHospitalReplies(
      supabaseAdmin as unknown as SupabaseClient,
      caseId,
    );
    const chosen = sources.slice(0, MAX_HOSPITALS);
    const problems = [
      ...unlinked.map((name) => `${name}: replied, but is no longer in your hospital list.`),
      ...sources
        .slice(MAX_HOSPITALS)
        .map((s) => `${s.hospitalName}: replied too, but was not read.`),
    ];
    const known = await Promise.all(chosen.map((s) => loadQuotationHospital(db, s.hospitalId)));

    let isLimitReached = false;
    /** One failed reading must not lose the others. */
    const attempt = async <T>(work: Promise<T>): Promise<T | null> => {
      try {
        return await work;
      } catch (e) {
        if (retryLaterReason(e)) isLimitReached = true;
        console.error("[quotation-reply] an AI reading failed.");
        return null;
      }
    };
    const [rates, arabic, readings, photos] = await Promise.all([
      usdRates(),
      attempt(
        arabicFor(
          textsNeedingArabic(
            draft,
            known.map((k) => k.profile),
          ),
        ),
      ),
      Promise.all(chosen.map((source) => attempt(readHospitalReply(source)))),
      loadPhotos(
        db,
        chosen.map((s) => s.hospitalId),
        known.flatMap((k) => k.doctorPhotos.map((photo) => photo.path)),
      ),
    ]);

    const replies: ReadReply[] = [];
    chosen.forEach((source, i) => {
      const reading = readings[i];
      if (!reading) problems.push(`${source.hospitalName}: the reply could not be read.`);
      else if (!reading.reply.has_quotation) {
        problems.push(`${source.hospitalName}: replied, but gave no plan or cost yet.`);
      } else replies.push({ ...known[i], ...reading, rates });
    });
    if (isLimitReached) {
      problems.unshift("The AI reader is busy or today's free limit is used up. Try again later.");
    }
    if (!sources.length && !unlinked.length) {
      problems.push("No hospital has replied to this lead yet.");
    }
    const usdPerUnit = ownRate(draft.currency, rates);
    return {
      replies,
      arabic: arabic ?? {},
      photos,
      exchangeRate: usdPerUnit > 0 ? { usdPerUnit, asOf: indiaToday() } : null,
      problems,
    };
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
