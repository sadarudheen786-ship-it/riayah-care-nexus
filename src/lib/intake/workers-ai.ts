/**
 * Pure helpers for Cloudflare Workers AI and for choosing the AI provider:
 * provider and model selection, request building, reply reading, error
 * classification, and finding the page images inside a scanned PDF. No network,
 * no bindings and no server-only imports, so it can be unit-tested.
 */

export type AiProviderName = "workers" | "anthropic";

/** `AI_PROVIDER`: "anthropic" selects Claude; anything else (or unset) is Workers AI. */
export function parseAiProvider(value: string | null | undefined): AiProviderName {
  return value?.trim().toLowerCase() === "anthropic" ? "anthropic" : "workers";
}

/** Vision- and JSON-capable chat model on Workers AI (override with `WORKERS_AI_MODEL`). */
export const DEFAULT_WORKERS_AI_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
export const WORKERS_WHISPER_MODEL = "@cf/openai/whisper";

/** Largest voice note sent to Whisper (it takes the audio as an array of byte values). */
export const MAX_WHISPER_BYTES = 8_000_000;
/** Images sent to the vision model per request, and their size limits. */
export const MAX_VISION_IMAGES = 4;
export const MAX_VISION_IMAGE_BYTES = 3_000_000;
export const MAX_VISION_TOTAL_BYTES = 6_000_000;
/** Embedded images smaller than this are logos or stamps, not scanned pages. */
export const MIN_SCANNED_PAGE_BYTES = 20_000;
/** Text sent to the model from a PDF's text layer. */
export const MAX_PDF_TEXT_CHARS = 40_000;

export const WORKERS_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;

/* ------------------------------------------------------------------ */
/*  Errors                                                             */
/* ------------------------------------------------------------------ */

/**
 * Why a request should be retried later instead of being marked failed:
 * - "quota": the daily free Workers AI allocation is used up (error 3036),
 * - "busy": the provider is temporarily out of capacity or rate-limited.
 */
export type RetryLaterReason = "quota" | "busy";

export type WorkersAiErrorKind = RetryLaterReason | "json_mode" | "too_large" | "other";

/** Classifies a Workers AI error message by its documented code or wording. */
export function classifyWorkersAiError(message: string): WorkersAiErrorKind {
  const text = message.toLowerCase();
  if (/\b3036\b/.test(text) || text.includes("daily free allocation")) return "quota";
  if (/\b3040\b/.test(text) || text.includes("capacity temporarily exceeded")) return "busy";
  if (/\b429\b/.test(text) || text.includes("rate limit")) return "busy";
  if (text.includes("json mode couldn't be met") || text.includes("json mode could not be met")) {
    return "json_mode";
  }
  if (/\b3006\b/.test(text) || text.includes("request too large")) return "too_large";
  return "other";
}

/** HTTP statuses from Claude or OpenAI that mean "try again later". */
export function isRetryLaterStatus(status: number): boolean {
  return status === 429 || status === 529 || status === 503;
}

/** A short status note for an extraction left pending to retry later. */
export function retryLaterNote(reason: RetryLaterReason): string {
  return reason === "quota"
    ? "AI reading pending: the daily free AI limit is used up. It retries automatically after the limit resets (00:00 UTC)."
    : "AI reading pending: the AI service was busy. It retries automatically.";
}

/* ------------------------------------------------------------------ */
/*  Requests and replies                                               */
/* ------------------------------------------------------------------ */

export type WorkersImage = { mimeType: string; base64: string };

type WorkersContentPart =
  { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

export type WorkersChatInput = {
  messages: Array<{ role: "system" | "user"; content: string | WorkersContentPart[] }>;
  response_format:
    | { type: "json_schema"; json_schema: Record<string, unknown> }
    | {
        type: "json_object";
      };
  max_tokens: number;
};

/**
 * Builds a Workers AI chat request that asks for JSON. With `strictSchema`, the
 * JSON Schema is enforced by the model (JSON mode); otherwise only a JSON object
 * is enforced and the schema is given in the prompt (the fallback when JSON mode
 * cannot be met).
 */
export function buildWorkersChatInput(options: {
  system: string;
  text: string;
  images?: WorkersImage[];
  jsonSchema?: Record<string, unknown>;
  strictSchema?: boolean;
  maxTokens?: number;
}): WorkersChatInput {
  const schemaNote = options.jsonSchema
    ? `\n\nReply with one JSON object that matches this JSON Schema:\n${JSON.stringify(options.jsonSchema)}`
    : "\n\nReply with one JSON object only.";
  const images = options.images ?? [];
  const userContent: string | WorkersContentPart[] = images.length
    ? [
        { type: "text", text: options.text },
        ...images.map((image): WorkersContentPart => ({
          type: "image_url",
          image_url: { url: `data:${image.mimeType};base64,${image.base64}` },
        })),
      ]
    : options.text;
  return {
    messages: [
      { role: "system", content: options.system + schemaNote },
      { role: "user", content: userContent },
    ],
    response_format:
      options.jsonSchema && options.strictSchema !== false
        ? { type: "json_schema", json_schema: options.jsonSchema }
        : { type: "json_object" },
    max_tokens: options.maxTokens ?? 4096,
  };
}

/**
 * Reads the model's answer from a Workers AI chat reply as text. JSON mode can
 * return `response` as an already-parsed object; OpenAI-style replies use
 * `choices[0].message.content`.
 */
export function readWorkersReply(payload: unknown): string {
  if (typeof payload === "string") return payload;
  const record = (payload ?? {}) as {
    response?: unknown;
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const value = record.response ?? record.choices?.[0]?.message?.content;
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return JSON.stringify(value);
  return "";
}

/** Reads a Whisper transcript from a Workers AI reply. */
export function readWhisperText(payload: unknown): string {
  const text = (payload as { text?: unknown } | null)?.text;
  return typeof text === "string" ? text.trim() : "";
}

/** Reads the text from an `env.AI.toMarkdown` result (one result or an array of one). */
export function readMarkdownResult(result: unknown): string {
  const first = (Array.isArray(result) ? result[0] : result) as {
    format?: unknown;
    data?: unknown;
  } | null;
  if (!first || first.format === "error" || typeof first.data !== "string") return "";
  return first.data;
}

/** True when extracted PDF text holds real words (a scan without a text layer has none). */
export function hasUsableText(text: string): boolean {
  const letters = text.match(/\p{L}/gu);
  return (letters?.length ?? 0) >= 50;
}

/* ------------------------------------------------------------------ */
/*  Scanned PDFs: find the page images                                 */
/* ------------------------------------------------------------------ */

const encoder = new TextEncoder();
const DCT_DECODE = encoder.encode("/DCTDecode");
const STREAM = encoder.encode("stream");
const END_STREAM = encoder.encode("endstream");
const OBJ = encoder.encode(" obj");

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from: number, to?: number) {
  const end = Math.min(to ?? haystack.length, haystack.length) - needle.length;
  let index = from;
  while (index <= end) {
    index = haystack.indexOf(needle[0], index);
    if (index === -1 || index > end) return -1;
    let match = true;
    for (let offset = 1; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) {
        match = false;
        break;
      }
    }
    if (match) return index;
    index += 1;
  }
  return -1;
}

function lastIndexOfBytes(haystack: Uint8Array, needle: Uint8Array, before: number, after: number) {
  for (let index = before - needle.length; index >= Math.max(after, 0); index -= 1) {
    let match = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) {
        match = false;
        break;
      }
    }
    if (match) return index;
  }
  return -1;
}

function latin1(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

/**
 * Finds the JPEG page images inside a scanned PDF. Scanners store each page as
 * one JPEG (`/DCTDecode`) image, whose stream bytes are a complete JPEG file, so
 * no rendering is needed. Returns them in file order (usually page order),
 * skipping small images (logos, stamps), compressed or non-JPEG images, and
 * anything over the size limits. Pages stored in other formats (fax/JBIG2
 * scans) are not found; the caller then reports the file as unreadable.
 */
export function extractPdfJpegs(
  pdf: Uint8Array,
  limits: {
    maxImages?: number;
    maxImageBytes?: number;
    maxTotalBytes?: number;
    minImageBytes?: number;
  } = {},
): Uint8Array[] {
  const maxImages = limits.maxImages ?? MAX_VISION_IMAGES;
  const maxImageBytes = limits.maxImageBytes ?? MAX_VISION_IMAGE_BYTES;
  const maxTotalBytes = limits.maxTotalBytes ?? MAX_VISION_TOTAL_BYTES;
  const minImageBytes = limits.minImageBytes ?? MIN_SCANNED_PAGE_BYTES;

  const images: Uint8Array[] = [];
  let total = 0;
  let cursor = 0;
  while (images.length < maxImages) {
    const filterAt = indexOfBytes(pdf, DCT_DECODE, cursor);
    if (filterAt === -1) break;
    cursor = filterAt + DCT_DECODE.length;

    // The object's dictionary: from its "N 0 obj" header to the "stream" keyword.
    const streamAt = indexOfBytes(pdf, STREAM, cursor, cursor + 4096);
    if (streamAt === -1) continue;
    const objAt = lastIndexOfBytes(pdf, OBJ, filterAt, filterAt - 4096);
    const dictionary = latin1(pdf.subarray(objAt === -1 ? filterAt : objAt, streamAt));
    if (!/\/Subtype\s*\/Image/.test(dictionary)) continue;
    if (/FlateDecode|LZWDecode|ASCII85Decode|ASCIIHexDecode|RunLengthDecode/.test(dictionary)) {
      continue;
    }

    // Stream data starts after the end-of-line that follows "stream".
    let start = streamAt + STREAM.length;
    if (pdf[start] === 0x0d) start += 1;
    if (pdf[start] === 0x0a) start += 1;
    const endAt = indexOfBytes(pdf, END_STREAM, start);
    if (endAt === -1) break;
    cursor = endAt + END_STREAM.length;

    // Trim the stream to the JPEG's start (FF D8) and end (FF D9) markers.
    if (pdf[start] !== 0xff || pdf[start + 1] !== 0xd8) continue;
    let end = endAt;
    while (end > start + 2 && !(pdf[end - 2] === 0xff && pdf[end - 1] === 0xd9)) end -= 1;
    if (end <= start + 2) continue;

    const size = end - start;
    if (size < minImageBytes || size > maxImageBytes || total + size > maxTotalBytes) continue;
    images.push(pdf.slice(start, end));
    total += size;
  }
  return images;
}
