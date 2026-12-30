/**
 * Cloudflare Workers AI provider (`AI_PROVIDER=workers`, the default). It uses
 * the Worker's `AI` binding from wrangler.json, so there is no API key. Locally
 * (Vite dev server) there is no binding, so AI reading stays "pending".
 *
 * - Reports and photos: a vision- and JSON-capable chat model (`WORKERS_AI_MODEL`).
 * - PDFs: the text layer is extracted first (`env.AI.toMarkdown`); a scanned PDF
 *   with no text has its JPEG page images sent to the vision model instead.
 * - Voice notes: `@cf/openai/whisper`.
 *
 * Nothing here logs patient content. Failures throw `AiProviderError`; the daily
 * free limit and capacity errors are marked `retryLater`.
 */

import type { z } from "zod";
import { AiProviderError } from "./ai-errors";
import { baseMimeType, validateModelJson } from "./ai-json";
import { base64ToBytes, bytesToBase64 } from "./bytes";
import {
  DEFAULT_WORKERS_AI_MODEL,
  MAX_PDF_TEXT_CHARS,
  MAX_VISION_IMAGE_BYTES,
  MAX_WHISPER_BYTES,
  WORKERS_IMAGE_TYPES,
  WORKERS_WHISPER_MODEL,
  buildWorkersChatInput,
  classifyWorkersAiError,
  extractPdfJpegs,
  hasUsableText,
  readMarkdownResult,
  readWhisperText,
  readWorkersReply,
  type WorkersImage,
} from "./workers-ai";

type WorkersAiBinding = {
  run(model: string, input: unknown): Promise<unknown>;
  toMarkdown?(file: { name: string; blob: Blob }): Promise<unknown>;
};

/** A provider-neutral piece of model input. */
export type AiPart =
  { type: "text"; text: string } | { type: "file"; mimeType: string; base64: string };

/** The Worker's `AI` binding (Nitro exposes the Worker env on `globalThis.__env__`). */
export function workersAiBinding(): WorkersAiBinding | null {
  const env = (globalThis as { __env__?: Record<string, unknown> }).__env__;
  const ai = env?.AI as WorkersAiBinding | undefined;
  return ai && typeof ai.run === "function" ? ai : null;
}

export function workersAiModel(): string {
  return process.env.WORKERS_AI_MODEL?.trim() || DEFAULT_WORKERS_AI_MODEL;
}

class JsonModeNotMet extends Error {}

/** Runs a Workers AI model, turning its errors into short `AiProviderError`s. */
async function runModel(ai: WorkersAiBinding, model: string, input: unknown): Promise<unknown> {
  try {
    return await ai.run(model, input);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const kind = classifyWorkersAiError(message);
    if (kind === "quota") {
      throw new AiProviderError(429, "Daily free Workers AI limit reached", "quota");
    }
    if (kind === "busy") throw new AiProviderError(429, "Workers AI is busy", "busy");
    if (kind === "json_mode") throw new JsonModeNotMet();
    if (kind === "too_large") throw new AiProviderError(413, "File too large for Workers AI");
    throw new AiProviderError(502, `Workers AI: ${message.slice(0, 200)}`);
  }
}

/** One tiny question, to see that the service answers. Null when it does, else why not. */
export async function testWorkersAi(): Promise<string | null> {
  const ai = workersAiBinding();
  if (!ai) return "Workers AI is not connected here.";
  try {
    const answer = runModel(ai, workersAiModel(), {
      messages: [{ role: "user", content: "Reply with the word OK." }],
      max_tokens: 5,
    });
    const isInTime = await Promise.race([
      answer.then(() => true),
      new Promise<false>((done) => setTimeout(() => done(false), 20_000)),
    ]);
    return isInTime ? null : "Workers AI did not answer within 20 seconds.";
  } catch (error) {
    return error instanceof Error && error.message ? error.message.slice(0, 250) : "It failed.";
  }
}

async function pdfText(ai: WorkersAiBinding, bytes: Uint8Array): Promise<string> {
  if (typeof ai.toMarkdown !== "function") return "";
  try {
    const result = await ai.toMarkdown({
      name: "report.pdf",
      blob: new Blob([bytes as unknown as BlobPart], { type: "application/pdf" }),
    });
    return readMarkdownResult(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const kind = classifyWorkersAiError(message);
    if (kind === "quota" || kind === "busy") {
      throw new AiProviderError(429, "Workers AI is unavailable right now", kind);
    }
    return "";
  }
}

/** Turns the input parts into prompt text and images the vision model can read. */
async function prepareInput(
  ai: WorkersAiBinding,
  parts: AiPart[],
): Promise<{ text: string; images: WorkersImage[] } | null> {
  const texts: string[] = [];
  const images: WorkersImage[] = [];
  for (const part of parts) {
    if (part.type === "text") {
      texts.push(part.text);
      continue;
    }
    const mime =
      baseMimeType(part.mimeType) === "image/jpg" ? "image/jpeg" : baseMimeType(part.mimeType);
    if ((WORKERS_IMAGE_TYPES as readonly string[]).includes(mime)) {
      if ((part.base64.length * 3) / 4 > MAX_VISION_IMAGE_BYTES * 1.5) {
        throw new AiProviderError(413, "Photo too large for Workers AI");
      }
      images.push({ mimeType: mime, base64: part.base64 });
      continue;
    }
    if (mime !== "application/pdf") return null;

    const bytes = base64ToBytes(part.base64);
    const text = await pdfText(ai, bytes);
    if (hasUsableText(text)) {
      texts.unshift(`Text of the PDF document:\n"""\n${text.slice(0, MAX_PDF_TEXT_CHARS)}\n"""`);
      continue;
    }
    const pages = extractPdfJpegs(bytes);
    if (pages.length === 0) {
      throw new AiProviderError(
        422,
        "Scanned PDF without readable text or JPEG pages; try AI_PROVIDER=anthropic",
      );
    }
    texts.unshift(
      `The PDF is a scan without a text layer. Its first ${pages.length} page image(s) are attached in order.`,
    );
    for (const page of pages) images.push({ mimeType: "image/jpeg", base64: bytesToBase64(page) });
  }
  return { text: texts.join("\n\n"), images };
}

/**
 * Asks the Workers AI model for JSON matching `schema`. The first attempt
 * enforces the JSON Schema (JSON mode); if that cannot be met or the reply is
 * invalid, the second asks for a JSON object with the schema in the prompt.
 * Returns null when the input cannot be read or both attempts are invalid.
 */
export async function workersJson<T>(params: {
  system: string;
  parts: AiPart[];
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  jsonSchema?: Record<string, unknown>;
  maxTokens?: number;
  /** Try the schema in the prompt first: long texts then follow the instructions better. */
  schemaInPromptFirst?: boolean;
}): Promise<{ data: T; model: string } | null> {
  const ai = workersAiBinding();
  if (!ai) return null;
  const model = workersAiModel();
  const input = await prepareInput(ai, params.parts);
  if (!input) return null;
  let images = input.images;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const request = buildWorkersChatInput({
      system: params.system,
      text: input.text,
      images,
      jsonSchema: params.jsonSchema,
      strictSchema: (attempt === 1) !== Boolean(params.schemaInPromptFirst),
      maxTokens: params.maxTokens,
    });
    try {
      const reply = await runModel(ai, model, request);
      const result = validateModelJson(readWorkersReply(reply), params.schema);
      if (result.ok) return { data: result.data, model };
    } catch (error) {
      if (error instanceof JsonModeNotMet) continue;
      // Some models accept one image per request: retry with the first page only.
      if (
        error instanceof AiProviderError &&
        !error.retryLater &&
        error.status === 502 &&
        images.length > 1
      ) {
        images = images.slice(0, 1);
        continue;
      }
      throw error;
    }
  }
  return null;
}

/** Transcribes a voice note with Whisper on Workers AI. Null when there is no speech. */
export async function workersTranscribe(
  bytes: Uint8Array,
): Promise<{ transcript: string; model: string } | null> {
  const ai = workersAiBinding();
  if (!ai) return null;
  if (bytes.byteLength > MAX_WHISPER_BYTES) {
    throw new AiProviderError(413, "Voice note too long for Workers AI transcription");
  }
  const reply = await runModel(ai, WORKERS_WHISPER_MODEL, { audio: Array.from(bytes) });
  const transcript = readWhisperText(reply);
  return transcript ? { transcript, model: WORKERS_WHISPER_MODEL } : null;
}
