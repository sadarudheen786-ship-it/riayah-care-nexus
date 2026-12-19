import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ANTHROPIC_VERSION,
  DEFAULT_AI_MODEL,
  SERVER_FALLBACK_BETA,
  buildClaudeRequest,
  fileContentBlock,
  parseModelJson,
  providerErrorMessage,
  readClaudeReply,
  validateModelJson,
} from "./ai-json";
import {
  enquiryExtractionJsonSchema,
  enquiryExtractionSchema,
  triageJsonSchema,
  triageSchema,
} from "./ai-schemas";
import { base64ToBytes, bytesToBase64 } from "./bytes";

describe("buildClaudeRequest", () => {
  it("defaults to a cheaper Claude model than Opus", () => {
    assert.equal(DEFAULT_AI_MODEL, "claude-haiku-5-5");
  });

  it("sends structured output, effort and the default fallback for models that support it", () => {
    const { headers, body } = buildClaudeRequest({
      model: "claude-sonnet-5-5",
      system: "sys",
      content: "hello",
      jsonSchema: { type: "object" },
    });
    assert.equal(headers["anthropic-version"], ANTHROPIC_VERSION);
    assert.equal(headers["anthropic-beta"], SERVER_FALLBACK_BETA);
    assert.equal(body.fallbacks, "default");
    assert.deepEqual(body.output_config, {
      effort: "low",
      format: { type: "json_schema", schema: { type: "object" } },
    });
    assert.deepEqual(body.messages, [{ role: "user", content: "hello" }]);
    assert.equal("x-api-key" in headers, false, "the key is added by the caller, never built here");
  });

  it("leaves out fallbacks for models without server-side fallback", () => {
    const { headers, body } = buildClaudeRequest({
      model: "claude-haiku-5-5",
      system: "sys",
      content: "hello",
    });
    assert.equal(headers["anthropic-beta"], undefined);
    assert.equal(body.fallbacks, undefined);
    assert.deepEqual(body.output_config, { effort: "low" });
  });
});

describe("fileContentBlock", () => {
  it("sends PDFs as document blocks and photos as image blocks", () => {
    assert.equal(fileContentBlock("application/pdf", "AAA")?.type, "document");
    assert.deepEqual(fileContentBlock("image/jpg", "AAA"), {
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: "AAA" },
    });
    assert.equal(fileContentBlock("image/png; charset=binary", "AAA")?.type, "image");
  });

  it("returns null for files Claude cannot read", () => {
    assert.equal(fileContentBlock("image/heic", "AAA"), null);
    assert.equal(fileContentBlock("application/msword", "AAA"), null);
  });
});

describe("readClaudeReply", () => {
  it("joins text blocks and ignores thinking blocks", () => {
    const reply = readClaudeReply({
      model: "claude-opus-5-5",
      stop_reason: "end_turn",
      content: [
        { type: "thinking", thinking: "" },
        { type: "text", text: '{"a":' },
        { type: "text", text: "1}" },
      ],
    });
    assert.deepEqual(reply, { text: '{"a":1}', stopReason: "end_turn", model: "claude-opus-5-5" });
  });

  it("copes with an empty or unexpected body", () => {
    assert.deepEqual(readClaudeReply(null), { text: "", stopReason: null, model: null });
  });
});

describe("AI JSON validation", () => {
  it("parses fenced JSON and rejects prose", () => {
    assert.deepEqual(parseModelJson('```json\n{"ok":true}\n```'), { ok: true });
    assert.equal(parseModelJson("Sorry, I cannot help."), undefined);
    assert.equal(parseModelJson("   "), undefined);
  });

  it("accepts a valid enquiry extraction", () => {
    const result = validateModelJson(
      JSON.stringify({
        fields: [{ field: "country", value: "Oman", quote: "from Oman", confidence: 0.9 }],
        is_genuine_enquiry: true,
        language_detected: "English",
      }),
      enquiryExtractionSchema,
    );
    assert.equal(result.ok, true);
  });

  it("rejects unknown fields and out-of-range confidence", () => {
    const unknownField = validateModelJson(
      JSON.stringify({
        fields: [{ field: "blood_type", value: "O+", quote: null, confidence: null }],
        is_genuine_enquiry: true,
        language_detected: null,
      }),
      enquiryExtractionSchema,
    );
    assert.deepEqual(unknownField, { ok: false, reason: "invalid_shape" });

    const badTriage = validateModelJson(
      JSON.stringify({
        recommended_priority: "urgent",
        reason: "",
        evidence: [],
        confidence: 2,
        summary: "",
        missing_information: [],
        next_best_action: null,
      }),
      triageSchema,
    );
    assert.deepEqual(badTriage, { ok: false, reason: "invalid_shape" });
  });

  it("keeps the JSON Schemas in step with the zod schemas", () => {
    assert.deepEqual(
      [...enquiryExtractionJsonSchema.required].sort(),
      Object.keys(enquiryExtractionSchema.shape).sort(),
    );
    assert.deepEqual([...triageJsonSchema.required].sort(), Object.keys(triageSchema.shape).sort());
    assert.equal(triageJsonSchema.additionalProperties, false);
  });
});

describe("providerErrorMessage", () => {
  it("reads Anthropic and OpenAI error shapes", () => {
    assert.equal(
      providerErrorMessage({ type: "error", error: { type: "x", message: "Overloaded" } }, "f"),
      "Overloaded",
    );
    assert.equal(providerErrorMessage({ error: { message: "Bad key" } }, "f"), "Bad key");
    assert.equal(providerErrorMessage(null, "fallback"), "fallback");
  });
});

describe("base64 helpers", () => {
  it("round-trips bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 37, 80, 68, 70]);
    const encoded = bytesToBase64(bytes);
    assert.equal(encoded, "AAEC+v8lUERG");
    assert.deepEqual(base64ToBytes(encoded), bytes);
  });
});
