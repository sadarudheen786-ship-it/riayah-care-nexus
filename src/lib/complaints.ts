/** The warning before a bad review: what staff read about it. Pure code. */

export const COMPLAINT_REASONS = ["rating", "angry", "words"] as const;
export type ComplaintReason = (typeof COMPLAINT_REASONS)[number];

export type ComplaintSigns = {
  reasons: readonly string[];
  words: readonly string[];
  rating: number | null;
};

/** "gave 2 of 5, sounds angry, wrote about: refund" */
export function complaintWhy(signs: ComplaintSigns): string {
  const { reasons, rating } = signs;
  const words = [...new Set(signs.words)];
  return [
    reasons.includes("rating") && rating ? `gave ${rating} of 5` : null,
    reasons.includes("angry") ? "sounds angry" : null,
    words.length ? `mentions: ${words.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join("; ");
}

/** Several messages of one patient as one warning; the newest words are shown. */
export function joinComplaints<T extends ComplaintSigns & { message: string | null; at: string }>(
  found: readonly T[],
): (ComplaintSigns & { message: string | null; since: string; until: string }) | null {
  if (!found.length) return null;
  const sorted = [...found].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const ratings = sorted.flatMap((c) => c.rating ?? []);
  return {
    reasons: [...new Set(sorted.flatMap((c) => c.reasons))],
    words: [...new Set(sorted.flatMap((c) => c.words))],
    rating: ratings.length ? Math.min(...ratings) : null,
    message: sorted.filter((c) => c.message).at(-1)?.message ?? null,
    since: sorted[0].at,
    until: sorted[sorted.length - 1].at,
  };
}

/* ---------- the timeline ---------- */

export const COMPLAINT_ACTION = "complaint_event";

export function complaintEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  if (change.event === "closed") {
    return {
      title: "Unhappy patient: taken care of",
      detail: typeof change.note === "string" ? change.note : null,
      byAi: false,
    };
  }
  const why = complaintWhy({
    reasons: [String(change.reason)],
    words: Array.isArray(change.words) ? change.words.map(String) : [],
    rating: typeof change.rating === "number" ? change.rating : null,
  });
  return {
    title: "Warning: call before they post",
    detail: why ? `The patient ${why}` : null,
    byAi: true,
  };
}
