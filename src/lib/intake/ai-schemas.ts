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

/* ------------------------------------------------------------------ */
/*  Medical report reading (WhatsApp PDFs, photos, voice notes, text)  */
/* ------------------------------------------------------------------ */

export const PARTNER_HOSPITALS = [
  "Aster Medcity",
  "Amrita",
  "VPS Lakeshore",
  "KIMS Health",
] as const;
export const REPORT_URGENCY = ["critical", "high", "moderate", "low"] as const;
export const REPORT_TEMPERATURE = ["hot", "warm", "cold"] as const;

/** Lenient readers: long values are clipped rather than rejected, so one long line never discards a report. */
const clipped = (max: number) => z.string().transform((value) => value.trim().slice(0, max));
const optionalText = (max: number) =>
  z
    .string()
    .nullable()
    .transform((value) => {
      const trimmed = value?.trim().slice(0, max);
      return trimmed ? trimmed : null;
    });
const textList = z.array(z.string()).transform((items) =>
  items
    .map((item) => item.trim().slice(0, 2000))
    .filter(Boolean)
    .slice(0, 50),
);

export const reportExtractionSchema = z.object({
  contains_medical_information: z.boolean(),
  patient_name: optionalText(200),
  age: z
    .number()
    .nullable()
    .transform((value) =>
      value === null || !Number.isFinite(value) || value < 0 || value > 130
        ? null
        : Math.round(value),
    ),
  gender: optionalText(50),
  nationality: optionalText(100),
  country_of_residence: optionalText(100),
  city: optionalText(100),
  phone_in_report: optionalText(40),
  diagnosis: optionalText(500),
  condition_summary: optionalText(5000),
  specialty: optionalText(200),
  urgency: z.enum(REPORT_URGENCY),
  urgency_reason: clipped(2000),
  report_date: optionalText(40),
  hospital_or_lab: optionalText(300),
  key_findings: textList,
  red_flags: textList,
  missing_info: textList,
  // Hospitals are chosen by the team, not the AI. Older replies may still send this.
  possible_treatments: textList.transform((items) => items.slice(0, 5)),
  temperature: z.enum(REPORT_TEMPERATURE),
  score: z.number().transform((value) => Math.min(100, Math.max(0, value))),
  language: z.enum(["ar", "en"]),
  questions_to_ask: textList,
  talking_points: textList,
});
export type ReportExtraction = z.infer<typeof reportExtractionSchema>;

export const reportExtractionJsonSchema = objectSchema({
  contains_medical_information: { type: "boolean" },
  patient_name: nullableString,
  age: { anyOf: [{ type: "integer" }, { type: "null" }] },
  gender: nullableString,
  nationality: nullableString,
  country_of_residence: nullableString,
  city: nullableString,
  phone_in_report: nullableString,
  diagnosis: nullableString,
  condition_summary: nullableString,
  specialty: nullableString,
  urgency: { type: "string", enum: [...REPORT_URGENCY] },
  urgency_reason: { type: "string" },
  report_date: nullableString,
  hospital_or_lab: nullableString,
  key_findings: stringArray,
  red_flags: stringArray,
  missing_info: stringArray,
  possible_treatments: stringArray,
  temperature: { type: "string", enum: [...REPORT_TEMPERATURE] },
  score: { type: "number" },
  language: { type: "string", enum: ["ar", "en"] },
  questions_to_ask: stringArray,
  talking_points: stringArray,
});

/* ------------------------------------------------------------------ */
/*  Possible treatment options from a lead's existing AI brief         */
/* ------------------------------------------------------------------ */

export const treatmentOptionsSchema = z.object({
  possible_treatments: textList.transform((items) => items.slice(0, 5)),
});

export type TreatmentOptions = z.infer<typeof treatmentOptionsSchema>;

export const treatmentOptionsJsonSchema = objectSchema({
  possible_treatments: stringArray,
});

/* ------------------------------------------------------------------ */
/*  English translation and summary of an Arabic voice note           */
/* ------------------------------------------------------------------ */

export const voiceTranslationSchema = z.object({
  english: z.string().trim().min(1),
  summary: z.string().trim(),
  unclear: textList.transform((items) => items.slice(0, 5)),
});

export type VoiceTranslation = z.infer<typeof voiceTranslationSchema>;

export const voiceTranslationJsonSchema = objectSchema({
  english: { type: "string" },
  summary: { type: "string" },
  unclear: stringArray,
});
