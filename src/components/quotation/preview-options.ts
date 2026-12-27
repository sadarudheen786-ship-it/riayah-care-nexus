import { z } from "zod";

/** The address options of both preview pages: how many hospitals, and which language leads. */
export const previewSearch = z.object({
  hospitals: z.number().int().min(1).max(3).optional().catch(undefined),
  lang: z.enum(["ar", "en"]).optional().catch(undefined),
});

export const PREVIEW_DEFAULTS = { hospitals: 2, lang: "ar" } as const;
