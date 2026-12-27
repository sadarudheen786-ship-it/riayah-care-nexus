/**
 * Server-only AI helpers for the lead intake engine. The provider is chosen by
 * `AI_PROVIDER`, and every helper returns the same zod-validated JSON for both:
 *
 * - "workers" (default): Cloudflare Workers AI through the Worker's `AI` binding
 *   (no key). Reports, photos and text go to a vision/JSON model; voice notes to
 *   Whisper. See workers-ai.server.ts.
 * - "anthropic": the Claude Messages API over `fetch` (secret `ANTHROPIC_API_KEY`,
 *   model `AI_MODEL`, default Claude Haiku). Voice notes use OpenAI transcription
 *   (`OPENAI_API_KEY`) when set, otherwise Whisper on Workers AI.
 *
 * Keys never leave the server and are never logged. Every helper returns `null`
 * (never fabricated data) when AI is unavailable, so intake still records the
 * genuine enquiry. Provider failures throw `AiProviderError` with a short,
 * non-sensitive message; the daily free limit and busy services are marked
 * `retryLater` so callers keep the extraction "pending" for the automatic retry.
 */

import type { z } from "zod";
import { AiProviderError } from "./ai-errors";
import {
  ANTHROPIC_MESSAGES_URL,
  DEFAULT_AI_MODEL,
  buildClaudeRequest,
  fileContentBlock,
  providerErrorMessage,
  readClaudeReply,
  validateModelJson,
  type ClaudeContentBlock,
} from "./ai-json";
import { isRetryLaterStatus, parseAiProvider, type AiProviderName } from "./workers-ai";
import {
  workersAiBinding,
  workersAiModel,
  workersJson,
  workersTranscribe,
  type AiPart,
} from "./workers-ai.server";

export { AiProviderError, retryLaterReason } from "./ai-errors";
export type { AiPart } from "./workers-ai.server";
import {
  documentExtractionSchema,
  enquiryExtractionJsonSchema,
  enquiryExtractionSchema,
  reportExtractionJsonSchema,
  reportExtractionSchema,
  treatmentOptionsJsonSchema,
  treatmentOptionsSchema,
  voiceTranslationJsonSchema,
  voiceTranslationSchema,
  triageJsonSchema,
  triageSchema,
  type ReportExtraction,
} from "./ai-schemas";

const OPENAI_TRANSCRIBE_URL = "https://api.openai.com/v1/audio/transcriptions";
const DEFAULT_TRANSCRIBE_MODEL = "gpt-4o-transcribe";
const REQUEST_TIMEOUT_MS = 120_000;

function env(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

/** The selected provider: `AI_PROVIDER=anthropic`, otherwise Workers AI. */
export function aiProvider(): AiProviderName {
  return parseAiProvider(env("AI_PROVIDER"));
}

/** True when the selected provider can read messages, reports and photos. */
export function aiAvailable(): boolean {
  return aiProvider() === "anthropic" ? !!env("ANTHROPIC_API_KEY") : !!workersAiBinding();
}

/** Status note for an extraction waiting because the selected provider is not configured. */
export function aiUnavailableNote(): string {
  return aiProvider() === "anthropic"
    ? "AI reading pending: ANTHROPIC_API_KEY is not set."
    : "AI reading pending: the Workers AI binding (AI) is not available here.";
}

/** The model the selected provider uses for reading. */
export function aiModel(): string {
  return aiProvider() === "anthropic" ? (env("AI_MODEL") ?? DEFAULT_AI_MODEL) : workersAiModel();
}

type Transcriber = "openai" | "workers";

/** Which transcription service to use: the selected provider's first, the other as fallback. */
function transcriber(): Transcriber | null {
  const openai = !!env("OPENAI_API_KEY");
  const workers = !!workersAiBinding();
  if (aiProvider() === "anthropic") return openai ? "openai" : workers ? "workers" : null;
  return workers ? "workers" : openai ? "openai" : null;
}

/** True when voice notes can be transcribed. */
export function transcriptionAvailable(): boolean {
  return transcriber() !== null;
}

export function transcriptionUnavailableNote(): string {
  return aiProvider() === "anthropic"
    ? "Transcription pending: OPENAI_API_KEY is not set."
    : "Transcription pending: the Workers AI binding (AI) is not available here.";
}

/** A short, safe description of any error thrown by these helpers. */
export function aiErrorMessage(error: unknown): string {
  if (error instanceof AiProviderError) return `${error.status}: ${error.message}`;
  if (error instanceof Error && error.name === "TimeoutError") return "AI request timed out";
  return error instanceof Error ? error.message.slice(0, 300) : "Unknown AI error";
}

type AiJsonParams<T> = {
  system: string;
  content: string | AiPart[];
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
  /** Workers AI only; see workersJson. */
  schemaInPromptFirst?: boolean;
};

/**
 * Asks the selected provider for JSON matching `schema`. Returns null when AI is
 * not configured, the input cannot be read, the model declines, or no valid JSON
 * came back after a retry.
 */
export async function aiJson<T>(
  params: AiJsonParams<T>,
): Promise<{ data: T; model: string } | null> {
  const parts: AiPart[] =
    typeof params.content === "string" ? [{ type: "text", text: params.content }] : params.content;
  if (aiProvider() === "workers" && !claudeReadsFiles(parts)) {
    return workersJson({ ...params, parts });
  }

  const blocks: ClaudeContentBlock[] = [];
  for (const part of parts) {
    if (part.type === "text") {
      blocks.push({ type: "text", text: part.text });
      continue;
    }
    const block = fileContentBlock(part.mimeType, part.base64);
    if (!block) return null;
    blocks.push(block);
  }
  return claudeJson({ ...params, content: blocks });
}

/**
 * Photos and PDFs (including phone photos turned into PDFs) go to Claude even
 * when Workers AI is the main provider, because the Workers vision model often
 * misses text in low-resolution or angled photos of reports. Needs
 * `ANTHROPIC_API_KEY`; set `AI_FILES_PROVIDER=workers` to switch this off.
 */
function claudeReadsFiles(parts: AiPart[]): boolean {
  if (!env("ANTHROPIC_API_KEY")) return false;
  if (env("AI_FILES_PROVIDER")?.toLowerCase() === "workers") return false;
  return parts.some((part) => part.type === "file");
}

/** The Claude model used for reading (`AI_MODEL`, default Claude Haiku). */
function claudeModel(): string {
  return env("AI_MODEL") ?? DEFAULT_AI_MODEL;
}

/**
 * Asks Claude for JSON matching `schema`. Retries once when the reply is not
 * valid JSON for the schema. Returns null when no key is set, when the model
 * declines, or when both attempts are invalid.
 */
async function claudeJson<T>(params: {
  system: string;
  content: ClaudeContentBlock[];
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
}): Promise<{ data: T; model: string } | null> {
  const key = env("ANTHROPIC_API_KEY");
  if (!key) return null;

  const model = claudeModel();
  const { headers, body } = buildClaudeRequest({
    model,
    system: params.system,
    content: params.content,
    jsonSchema: params.jsonSchema,
    maxTokens: params.maxTokens,
  });
  const requestBody = JSON.stringify(body);

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const response = await fetch(ANTHROPIC_MESSAGES_URL, {
      method: "POST",
      headers: { ...headers, "x-api-key": key },
      body: requestBody,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const payload = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      throw new AiProviderError(
        response.status,
        providerErrorMessage(payload, response.statusText || "Claude request failed"),
        isRetryLaterStatus(response.status) ? "busy" : null,
      );
    }

    const reply = readClaudeReply(payload);
    if (reply.stopReason === "refusal") return null;
    const result = validateModelJson(reply.text, params.schema);
    if (result.ok) return { data: result.data, model: reply.model ?? model };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*  1. Enquiry extraction (text messages + voice transcripts)          */
/* ------------------------------------------------------------------ */

export type ExtractedField = {
  field: string;
  value: string;
  quote?: string;
  confidence?: number;
};

const EXTRACTION_SYSTEM = `You are a medical-tourism enquiry parser for a healthcare CRM.
Extract ONLY information that is explicitly stated in the patient's message.
NEVER guess, infer, complete, translate-into-diagnosis or normalise missing data.
If a field is not stated, leave it out of "fields". Do not diagnose. Do not infer a medical
condition from tone, emotion, urgency words, treatment names, medicines or hospitals.
"value" is the verbatim or lightly cleaned value; "quote" is the exact supporting text from
the message; "confidence" is between 0 and 1. Reply with JSON only.`;

export async function extractEnquiryFields(text: string): Promise<{
  fields: ExtractedField[];
  isGenuineEnquiry: boolean;
  languageDetected: string | null;
  model: string;
} | null> {
  if (!text.trim()) return null;
  const result = await aiJson({
    system: EXTRACTION_SYSTEM,
    content: `Patient message:\n"""\n${text.slice(0, 12000)}\n"""`,
    schema: enquiryExtractionSchema,
    jsonSchema: enquiryExtractionJsonSchema,
  });
  if (!result) return null;
  return {
    fields: result.data.fields
      .filter((f) => f.value.trim())
      .map((f) => ({
        field: f.field,
        value: f.value,
        quote: f.quote ?? undefined,
        confidence: f.confidence ?? undefined,
      })),
    isGenuineEnquiry: result.data.is_genuine_enquiry,
    languageDetected: result.data.language_detected,
    model: result.model,
  };
}

/* ------------------------------------------------------------------ */
/*  2. Voice transcription (OpenAI)                                    */
/* ------------------------------------------------------------------ */

const AUDIO_EXTENSIONS: Record<string, string> = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "mp4",
  "audio/m4a": "m4a",
  "audio/aac": "m4a",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/opus": "ogg",
  "audio/amr": "amr",
};

/** Transcribes a voice note (Whisper on Workers AI or OpenAI). Null when unavailable or silent. */
export async function transcribeAudio(
  bytes: Uint8Array,
  mimeType: string,
  fileName = "voice-note",
): Promise<{ transcript: string; model: string } | null> {
  const service = transcriber();
  if (service === "workers") return workersTranscribe(bytes);
  const key = env("OPENAI_API_KEY");
  if (service !== "openai" || !key) return null;

  const model = env("OPENAI_TRANSCRIBE_MODEL") ?? DEFAULT_TRANSCRIBE_MODEL;
  const ext = AUDIO_EXTENSIONS[mimeType.split(";")[0].trim().toLowerCase()] ?? "ogg";
  const form = new FormData();
  form.append("model", model);
  form.append(
    "file",
    new Blob([bytes as unknown as BlobPart], { type: mimeType }),
    `${fileName}.${ext}`,
  );

  const response = await fetch(OPENAI_TRANSCRIBE_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const payload = (await response.json().catch(() => null)) as { text?: string } | null;
  if (!response.ok) {
    throw new AiProviderError(
      response.status,
      providerErrorMessage(payload, response.statusText || "Transcription failed"),
      isRetryLaterStatus(response.status) ? "busy" : null,
    );
  }

  const transcript = (payload?.text ?? "").trim();
  if (!transcript) return null;
  return { transcript, model };
}

/* ------------------------------------------------------------------ */
/*  3. Typed medical document extraction                               */
/* ------------------------------------------------------------------ */

export type DocumentProcessorKey =
  | "medical_report"
  | "discharge_summary"
  | "prescription"
  | "lab_report"
  | "pathology_report"
  | "radiology_report"
  | "other";

const DOC_SCHEMAS: Record<DocumentProcessorKey, string> = {
  medical_report: `patient:{name,age,gender,location}, clinical:{diagnosed_condition,specialty,current_issue,symptoms,duration,investigation_results,key_findings,previous_treatment,previous_procedure,current_treatment,current_medications,recommended_treatment,recommended_procedure,recommended_specialty}, current_care:{hospital,doctor,city,institution,referral_information}, document:{document_type,hospital,doctor,report_date,procedure_date,key_findings,impression,recommendations}`,
  discharge_summary: `document:{document_type,hospital,doctor,report_date}, discharge:{admission_date,discharge_date,primary_diagnosis,secondary_diagnoses,procedures_performed,hospital_course,discharge_medications,follow_up_recommendations,treating_doctor,hospital}`,
  prescription: `prescription:{doctor,hospital,prescription_date,medicines:[{name,dosage,frequency,duration,instructions}],instructions,diagnosis_if_explicitly_stated}`,
  lab_report: `investigation:{test_type,test_date,facility,doctor,key_findings,impression,results:[{parameter,value,unit,reference_range}]}`,
  pathology_report: `investigation:{test_type,test_date,facility,doctor,key_findings,impression,results:[{parameter,value,unit,reference_range}]}`,
  radiology_report: `investigation:{test_type,test_date,facility,doctor,key_findings,impression,results:[{parameter,value,unit,reference_range}]}`,
  other: `document:{document_type,issuer,date,summary}`,
};

const DOC_SYSTEM = `You are a clinical document extractor for a medical-tourism CRM.
Extract ONLY information explicitly present in the document. If a field is absent, use null.
NEVER infer a diagnosis from a medicine, procedure, department or hospital name.
NEVER add clinical interpretation of your own. Copy values as written in the document.
Reply with JSON only, in this shape (unknown fields must be null):
{"document_type":"<detected type or null>","extraction":{ ... },"evidence":[{"field":"<dot.path>","quote":"<exact text from the document>"}],"confidence":0.0-1.0}`;

export async function extractDocument(params: {
  processor: DocumentProcessorKey;
  mimeType: string;
  base64: string;
  fileName?: string;
}): Promise<{
  documentType: string | null;
  extraction: Record<string, unknown>;
  evidence: Array<{ field: string; quote: string }>;
  confidence: number | null;
  model: string;
} | null> {
  const instruction = `Expected structure for a ${params.processor.replace(/_/g, " ")}: ${DOC_SCHEMAS[params.processor]}`;

  const result = await aiJson({
    system: DOC_SYSTEM,
    content: [
      { type: "file", mimeType: params.mimeType, base64: params.base64 },
      { type: "text", text: instruction },
    ],
    schema: documentExtractionSchema,
  });
  if (!result) return null;
  return {
    documentType: result.data.document_type ?? null,
    extraction: result.data.extraction,
    evidence: result.data.evidence,
    confidence: result.data.confidence ?? null,
    model: result.model,
  };
}

/* ------------------------------------------------------------------ */
/*  4. Triage recommendation + lead summary + next best action         */
/* ------------------------------------------------------------------ */

const TRIAGE_SYSTEM = `You are an AI triage assistant for a medical-tourism coordination team.
You do NOT diagnose and you do NOT replace a doctor. You produce a routing recommendation only,
which a human must review.

Rules:
- Base the recommendation on documented clinical evidence, not on urgent wording, tone,
  emotion, channel (WhatsApp/ad), or the fact that a voice note was sent.
- If the evidence is thin, recommend "low" or "medium" and say what is missing.
- Cite the evidence you used and where it came from. Evidence sources are one of:
  patient_message, voice_transcript, medical_report, discharge_summary, lab_report,
  pathology_report, radiology_report, existing_record, doctor_opinion, hospital_opinion.
- "reason" is one or two sentences with no diagnosis. "summary" says who the patient is,
  where from, what they seek, the condition only if actually known, and documents available.
- "next_best_action" is one operational action for the coordinator.
Reply with JSON only.`;

export async function assessLead(context: string): Promise<{
  priority: "low" | "medium" | "high" | "critical" | null;
  reason: string | null;
  evidence: Array<{ summary: string; source: string }>;
  confidence: number | null;
  summary: string | null;
  missingInformation: string[];
  nextBestAction: string | null;
  model: string;
} | null> {
  const result = await aiJson({
    system: TRIAGE_SYSTEM,
    content: context.slice(0, 20000),
    schema: triageSchema,
    jsonSchema: triageJsonSchema,
  });
  if (!result) return null;
  return {
    priority: result.data.recommended_priority,
    reason: result.data.reason || null,
    evidence: result.data.evidence,
    confidence: result.data.confidence,
    summary: result.data.summary || null,
    missingInformation: result.data.missing_information,
    nextBestAction: result.data.next_best_action,
    model: result.model,
  };
}

/* ------------------------------------------------------------------ */
/*  5. Medical report reading for automatic lead filling               */
/* ------------------------------------------------------------------ */

const REPORT_SYSTEM = `You are a medical-document reader for a medical-tourism coordinator at
RiayahCare, which helps patients from the GCC get treatment at partner hospitals in Kerala, India.
Your output is internal decision support for staff. It is never sent to the patient.

Rules:
- Extract only what is written in the document or message. Never guess or complete data.
- Leave every unknown field null (or an empty list). Never invent names, ages, dates or numbers.
- Never diagnose beyond the document: "diagnosis" is only a diagnosis the document states.
- "condition_summary" is a short, plain-language summary of what the document says.
- "specialty" is the medical specialty the case needs, e.g. Orthopaedics, Cardiology, Oncology.
- "urgency" is critical, high, moderate or low, based only on documented findings, never on tone;
  "urgency_reason" explains it in one or two sentences. With thin evidence choose low or moderate.
- "red_flags" lists only findings or symptoms the document or message actually states that need
  prompt medical attention. Never list risks, possible complications or symptoms the patient
  "may" develop. If nothing like that is written, leave it empty.
- "missing_info" lists what the coordinator still needs (e.g. recent scans, report date, city).
  The patient's WhatsApp phone number is always known already: never list a phone number.
- "possible_treatments" is internal background for staff, never for the patient: up to four
  treatment options that current medical guidelines usually consider for the condition the
  document states, most common first. Write each as "Option: when it is usually chosen, and what
  it involves (stay, recovery)" in one short line. Base it on established medical practice; never
  give doses, never pick one for the patient, and leave it empty when no condition is stated. The
  treating hospital decides the actual plan.
- Never suggest or name hospitals; the team chooses them.
- "temperature" is how ready the enquiry looks to proceed: hot, warm or cold. "score" (0 to 100)
  is the same readiness to proceed, not medical seriousness.
- "language" is "ar" if the patient wrote in Arabic, otherwise "en".
- "questions_to_ask" and "talking_points" are short suggestions for the coordinator's next call.
- "contains_medical_information" is false when the input has no medical content at all.
Reply with JSON only.`;

export type ReportInput =
  | { kind: "file"; mimeType: string; base64: string; caption?: string | null }
  | { kind: "text"; text: string; source: "patient_message" | "voice_transcript" };

/**
 * Reads a medical report, photo, voice transcript or long message into the
 * structured lead-filling shape. Returns null when AI is unavailable, the file
 * type cannot be read, or the model declines.
 */
export async function extractReport(
  input: ReportInput,
): Promise<{ data: ReportExtraction; model: string } | null> {
  let content: AiPart[];
  if (input.kind === "file") {
    const note = input.caption?.trim()
      ? `The patient sent this file on WhatsApp with the caption:\n"""\n${input.caption.slice(0, 2000)}\n"""`
      : "The patient sent this file on WhatsApp without a caption.";
    content = [
      { type: "file", mimeType: input.mimeType, base64: input.base64 },
      { type: "text", text: note },
    ];
  } else {
    if (!input.text.trim()) return null;
    const label = input.source === "voice_transcript" ? "Voice note transcript" : "Patient message";
    content = [{ type: "text", text: `${label}:\n"""\n${input.text.slice(0, 12000)}\n"""` }];
  }
  return aiJson({
    system: REPORT_SYSTEM,
    content,
    schema: reportExtractionSchema,
    jsonSchema: reportExtractionJsonSchema,
  });
}

const CASE_BRIEF_SYSTEM = `${REPORT_SYSTEM}

This time you get ALL the evidence on one patient's case, not a single document:
- "KNOWN PATIENT DETAILS" are already on file. Never list any of them under missing_info.
- When medical reports were received they are the main source for diagnosis, condition_summary,
  specialty, key_findings, red_flags and possible_treatments. Voice notes and messages add context
  (symptoms, wishes, timing) but never replace what a report states. If a message mentions another
  body part or problem, mention both in condition_summary; never drop the reported condition.
- If medical reports were received, never list "medical reports" as missing; list only specific
  newer tests that are actually needed.
- When a report states a condition, possible_treatments must not be empty.
- urgency, temperature and score describe the whole case so far.
Reply with JSON only.`;

/** A brief for the whole case from all its evidence (see caseEvidenceText). */
export async function extractCaseBrief(
  evidenceText: string,
): Promise<{ data: ReportExtraction; model: string } | null> {
  if (!evidenceText.trim()) return null;
  return aiJson({
    system: CASE_BRIEF_SYSTEM,
    content: [{ type: "text", text: `Case evidence:\n"""\n${evidenceText.slice(0, 14000)}\n"""` }],
    schema: reportExtractionSchema,
    jsonSchema: reportExtractionJsonSchema,
  });
}

/* ------------------------------------------------------------------ */
/*  6. Possible treatment options for reports already read            */
/* ------------------------------------------------------------------ */

const TREATMENT_SYSTEM = `You help a medical-tourism coordinator at RiayahCare understand a
patient's case before it goes to a hospital. You get the summary and findings already read from
the patient's medical reports. Your output is internal background for staff, never for the patient.

List up to four treatment options that current medical guidelines usually consider for the
condition described, most common first. Write each in one short line as
"Option: when it is usually chosen, and what it involves (hospital stay, recovery time)".
Base it on established medical practice only. Never give medicine doses, never choose one for the
patient, and never name hospitals or doctors. If the information is too thin to tell what the
condition is, return an empty list. The treating hospital decides the actual plan.
Reply with JSON only.`;

/** Treatment options for a case from its existing summary and findings. */
export async function suggestTreatmentOptions(
  caseText: string,
): Promise<{ options: string[]; model: string } | null> {
  if (!caseText.trim()) return null;
  const result = await aiJson({
    system: TREATMENT_SYSTEM,
    content: caseText.slice(0, 12000),
    schema: treatmentOptionsSchema,
    jsonSchema: treatmentOptionsJsonSchema,
  });
  if (!result) return null;
  return { options: result.data.possible_treatments, model: result.model };
}

/* ------------------------------------------------------------------ */
/*  7. English translation of Arabic voice notes                       */
/* ------------------------------------------------------------------ */

const VOICE_TRANSLATION_SYSTEM = `You translate WhatsApp voice-note transcripts from patients for the
staff of RiayahCare, a medical-tourism coordinator. The transcript was made by speech recognition,
often from Gulf Arabic, so some words may be misheard.

- "english": a faithful, plain English translation of the whole message. Keep names, places and
  numbers as heard. Where words make no sense, translate your best reading and mark it "(unclear)".
- "summary": one or two sentences for staff: who is speaking, where from, and what they want.
- "unclear": short notes on parts that sound misheard or uncertain, especially medical words,
  names and numbers, so staff know to listen to the audio. Empty if everything is clear.
Never add facts that are not in the transcript. Reply with JSON only.`;

/** True when the text is mostly Arabic script. */
export function isMostlyArabic(text: string): boolean {
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (!letters) return false;
  const arabic = letters.replace(/[^\u0600-\u06FF\u0750-\u077F]/g, "");
  return arabic.length / letters.length > 0.5;
}

/** English translation, short summary and unclear parts of an Arabic voice-note transcript. */
export async function translateVoiceNote(
  transcript: string,
): Promise<{ english: string; summary: string; unclear: string[]; model: string } | null> {
  if (!transcript.trim()) return null;
  const result = await aiJson({
    system: VOICE_TRANSLATION_SYSTEM,
    content: `Transcript:\n"""\n${transcript.slice(0, 8000)}\n"""`,
    schema: voiceTranslationSchema,
    jsonSchema: voiceTranslationJsonSchema,
  });
  if (!result) return null;
  return { ...result.data, model: result.model };
}
