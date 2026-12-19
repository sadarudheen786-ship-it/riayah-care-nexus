/**
 * Shapes the AI must return, as zod schemas (validation) plus matching JSON
 * Schemas (sent to Claude as structured-output formats). Pure and client-safe.
 *
 * Structured-output JSON Schemas must list every property in `required` and set
 * `additionalProperties: false`; unknown values are expressed as `null`.
 */

import { z } from "zod";
import { ENQUIRY_FIELDS } from "./types";

const nullableString = { anyOf: [{ type: "string" }, { type: "null" }] };
const nullableNumber = { anyOf: [{ type: "number" }, { type: "null" }] };
const stringArray = { type: "array", items: { type: "string" } };

function objectSchema(properties: Record<string, unknown>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

/* ------------------------------------------------------------------ */
/*  Enquiry extraction (patient text messages and voice transcripts)   */
/* ------------------------------------------------------------------ */

export const enquiryExtractionSchema = z.object({
  fields: z.array(
    z.object({
      field: z.enum(ENQUIRY_FIELDS),
      value: z.string(),
      quote: z.string().nullable(),
      confidence: z.number().min(0).max(1).nullable(),
    }),
  ),
  is_genuine_enquiry: z.boolean(),
  language_detected: z.string().nullable(),
});
export type EnquiryExtraction = z.infer<typeof enquiryExtractionSchema>;

export const enquiryExtractionJsonSchema = objectSchema({
  fields: {
    type: "array",
    items: objectSchema({
      field: { type: "string", enum: [...ENQUIRY_FIELDS] },
      value: { type: "string" },
      quote: nullableString,
      confidence: nullableNumber,
    }),
  },
  is_genuine_enquiry: { type: "boolean" },
  language_detected: nullableString,
});

/* ------------------------------------------------------------------ */
/*  Triage recommendation                                              */
/* ------------------------------------------------------------------ */

export const TRIAGE_PRIORITIES = ["low", "medium", "high", "critical"] as const;

export const triageSchema = z.object({
  recommended_priority: z.enum(TRIAGE_PRIORITIES),
  reason: z.string(),
  evidence: z.array(z.object({ summary: z.string(), source: z.string() })),
  confidence: z.number().min(0).max(1).nullable(),
  summary: z.string(),
  missing_information: z.array(z.string()),
  next_best_action: z.string().nullable(),
});
export type TriageResult = z.infer<typeof triageSchema>;

export const triageJsonSchema = objectSchema({
  recommended_priority: { type: "string", enum: [...TRIAGE_PRIORITIES] },
  reason: { type: "string" },
  evidence: {
    type: "array",
    items: objectSchema({ summary: { type: "string" }, source: { type: "string" } }),
  },
  confidence: nullableNumber,
  summary: { type: "string" },
  missing_information: stringArray,
  next_best_action: nullableString,
});

/* ------------------------------------------------------------------ */
/*  Typed document extraction (free-form per processor)                */
/* ------------------------------------------------------------------ */

/** The extraction object differs per document type, so this one is prompt-only JSON. */
export const documentExtractionSchema = z.object({
  document_type: z.string().nullable().optional(),
  extraction: z.record(z.string(), z.unknown()).default({}),
  evidence: z.array(z.object({ field: z.string(), quote: z.string() })).default([]),
  confidence: z.number().min(0).max(1).nullable().optional(),
});
export type DocumentExtraction = z.infer<typeof documentExtractionSchema>;
