import type { SupabaseClient } from "@supabase/supabase-js";
import { retryLaterReason } from "./intake/ai.server";
import { indiaToday, type QuotationDraft } from "./quotation-draft";
import { loadQuotationHospital } from "./quotation-hospital";
import { loadPhotos } from "./quotation-photos";
import { textsNeedingArabic, type ReadReplies, type ReadReply } from "./quotation-reply";
import { arabicFor, ownRate, usdRates, type HospitalReading } from "./quotation-reply.server";

const LIMIT_REACHED = "The AI reader is busy or today's free limit is used up. Try again later.";

export type QuotationSource = {
  hospitalId: string;
  hospitalName: string;
  read: () => Promise<HospitalReading | null>;
  /** Said when there is no plan or cost in it. */
  emptyNote: string;
};

/** Reads every source, and everything else the form needs to use it. */
export async function readSources(
  db: SupabaseClient,
  draft: QuotationDraft,
  sources: QuotationSource[],
): Promise<ReadReplies> {
  const known = await Promise.all(sources.map((s) => loadQuotationHospital(db, s.hospitalId)));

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
  const readAt = new Date().toISOString();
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
    Promise.all(sources.map((source) => attempt(source.read()))),
    loadPhotos(
      db,
      sources.map((s) => s.hospitalId),
      known.flatMap((k) => k.doctorPhotos.map((photo) => photo.path)),
    ),
  ]);

  const replies: ReadReply[] = [];
  const problems: string[] = [];
  sources.forEach((source, i) => {
    const reading = readings[i];
    if (!reading) problems.push(`${source.hospitalName}: the reply could not be read.`);
    else if (!reading.reply.has_quotation) problems.push(source.emptyNote);
    else replies.push({ ...known[i], ...reading, rates, readAt });
  });
  if (isLimitReached) problems.unshift(LIMIT_REACHED);
  const usdPerUnit = ownRate(draft.currency, rates);
  return {
    replies,
    arabic: arabic ?? {},
    photos,
    exchangeRate: usdPerUnit > 0 ? { usdPerUnit, asOf: indiaToday() } : null,
    problems,
  };
}
