/**
 * Pure helpers for talking to the Claude Messages API over `fetch`: request
 * building, response reading and JSON validation. No secrets, no network and no
 * server-only imports, so it can be unit-tested with fake payloads.
 */

import type { z } from "zod";

export const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
export const ANTHROPIC_VERSION = "2026-10-21";
export const DEFAULT_AI_MODEL = "claude-haiku-5-5";
export const SERVER_FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Models that accept the server-side `fallbacks: "default"` option. */
const MODELS_WITH_SERVER_FALLBACK = new Set([
  "claude-fable-5-2",
  "claude-fable-5-1",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
]);

export function supportsServerFallback(model: string): boolean {
  return MODELS_WITH_SERVER_FALLBACK.has(model);
}

export type ClaudeImageMediaType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

export type ClaudeContentBlock =
  | { type: "text"; text: string }
  | {
      type: "image";
      source: { type: "base64"; media_type: ClaudeImageMediaType; data: string };
    }
  | {
      type: "document";
      source: { type: "base64"; media_type: "application/pdf"; data: string };
    };

const CLAUDE_IMAGE_TYPES: readonly ClaudeImageMediaType[] = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
];

/** Normalises a MIME type (drops parameters, lower-cases). */
export function baseMimeType(mimeType: string | null | undefined): string {
  return (mimeType ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Builds the content block Claude can read for a file, or `null` when Claude
 * cannot read that file type (the file is still stored, just not AI-read).
 */
export function fileContentBlock(mimeType: string, base64: string): ClaudeContentBlock | null {
  const mime = baseMimeType(mimeType) === "image/jpg" ? "image/jpeg" : baseMimeType(mimeType);
  if (mime === "application/pdf") {
    return {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: base64 },
    };
  }
  if ((CLAUDE_IMAGE_TYPES as readonly string[]).includes(mime)) {
    return {
      type: "image",
      source: { type: "base64", media_type: mime as ClaudeImageMediaType, data: base64 },
    };
  }
  return null;
}

export type ClaudeRequestOptions = {
  model: string;
  system: string;
  content: string | ClaudeContentBlock[];
  /** JSON Schema for structured output. Omit for free-form JSON asked for in the prompt. */
  jsonSchema?: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
};

/** Request headers (without the API key) and body for one Messages API call. */
export function buildClaudeRequest(options: ClaudeRequestOptions): {
  headers: Record<string, string>;
  body: Record<string, unknown>;
} {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "anthropic-version": ANTHROPIC_VERSION,
  };
  const outputConfig: Record<string, unknown> = { effort: options.effort ?? "low" };
  if (options.jsonSchema) {
    outputConfig.format = { type: "json_schema", schema: options.jsonSchema };
  }
  const body: Record<string, unknown> = {
    model: options.model,
    max_tokens: options.maxTokens ?? 16000,
    system: options.system,
    messages: [{ role: "user", content: options.content }],
    output_config: outputConfig,
  };
  if (supportsServerFallback(options.model)) {
    // On a safety-classifier decline, the API retries on Anthropic's recommended model.
    headers["anthropic-beta"] = SERVER_FALLBACK_BETA;
    body.fallbacks = "default";
  }
  return { headers, body };
}

export type ClaudeReply = {
  text: string;
  stopReason: string | null;
  model: string | null;
};

/** Reads the text and stop reason out of a Messages API response body. */
export function readClaudeReply(payload: unknown): ClaudeReply {
  const record = (payload ?? {}) as {
    content?: Array<{ type?: string; text?: string }>;
    stop_reason?: string | null;
    model?: string;
  };
  const text = (Array.isArray(record.content) ? record.content : [])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("");
  return {
    text,
    stopReason: typeof record.stop_reason === "string" ? record.stop_reason : null,
    model: typeof record.model === "string" ? record.model : null,
  };
}

/** Parses model output as JSON, tolerating ```json fences. `undefined` when not JSON. */
export function parseModelJson(text: string): unknown {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  if (!cleaned) return undefined;
  try {
    return JSON.parse(cleaned) as unknown;
  } catch {
    return undefined;
  }
}

export type ModelJsonResult<T> =
  { ok: true; data: T } | { ok: false; reason: "not_json" | "invalid_shape" };

/** Parses and validates model output against a zod schema. Never throws. */
export function validateModelJson<T>(
  text: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): ModelJsonResult<T> {
  const parsed = parseModelJson(text);
  if (parsed === undefined) return { ok: false, reason: "not_json" };
  const result = schema.safeParse(parsed);
  return result.success ? { ok: true, data: result.data } : { ok: false, reason: "invalid_shape" };
}

/** Pulls a short, non-sensitive error message out of a provider error body. */
export function providerErrorMessage(body: unknown, fallback: string): string {
  const record = (body ?? {}) as { error?: { message?: unknown } | string; message?: unknown };
  const nested = typeof record.error === "object" ? record.error?.message : record.error;
  const message = typeof nested === "string" ? nested : record.message;
  return (typeof message === "string" && message.trim() ? message.trim() : fallback).slice(0, 300);
}
