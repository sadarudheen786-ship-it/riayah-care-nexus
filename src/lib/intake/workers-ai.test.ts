import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiProviderError, retryLaterReason } from "./ai-errors";
import { validateModelJson } from "./ai-json";
import { reportExtractionJsonSchema, reportExtractionSchema } from "./ai-schemas";
import {
  DEFAULT_WORKERS_AI_MODEL,
  buildWorkersChatInput,
  classifyWorkersAiError,
  extractPdfJpegs,
  hasUsableText,
  isRetryLaterStatus,
  parseAiProvider,
  readMarkdownResult,
  readWhisperText,
  readWorkersReply,
  retryLaterNote,
} from "./workers-ai";
import { finishInternalJob, isInternalJobRequest, startInternalJob } from "../internal-jobs";

const encoder = new TextEncoder();

function concat(...parts: Array<string | Uint8Array>): Uint8Array {
  const chunks = parts.map((part) => (typeof part === "string" ? encoder.encode(part) : part));
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** A fake JPEG: start marker, filler, end marker. */
function fakeJpeg(size: number, fill: number): Uint8Array {
  const bytes = new Uint8Array(size).fill(fill);
  bytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
  bytes.set([0xff, 0xd9], size - 2);
  return bytes;
}

function imageObject(id: number, jpeg: Uint8Array, filter = "/DCTDecode") {
  return concat(
    `${id} 0 obj\n<< /Type /XObject /Subtype /Image /Width 100 /Height 100 /Filter ${filter} /Length ${jpeg.length} >>\nstream\r\n`,
    jpeg,
    "\nendstream\nendobj\n",
  );
}

const minimalReport = {
  patient_name: null,
  age: null,
  gender: null,
  nationality: null,
  country_of_residence: null,
  city: null,
  phone_in_report: null,
  diagnosis: "Osteoarthritis of the right knee",
  condition_summary: "Knee pain with documented osteoarthritis.",
  specialty: "Orthopaedics",
  urgency: "moderate",
  urgency_reason: "Documented chronic condition.",
  report_date: null,
  hospital_or_lab: null,
  key_findings: [],
  red_flags: [],
  missing_info: [],
  possible_treatments: [],
  temperature: "warm",
  score: 60,
  language: "en",
  questions_to_ask: [],
  talking_points: [],
  contains_medical_information: true,
};

describe("provider selection", () => {
  it("uses Workers AI unless AI_PROVIDER is anthropic", () => {
    assert.equal(parseAiProvider(undefined), "workers");
    assert.equal(parseAiProvider(""), "workers");
    assert.equal(parseAiProvider("workers"), "workers");
    assert.equal(parseAiProvider("something-else"), "workers");
    assert.equal(parseAiProvider(" Anthropic "), "anthropic");
    assert.match(DEFAULT_WORKERS_AI_MODEL, /^@cf\//);
  });
});

describe("Workers AI errors", () => {
  it("recognises the daily free limit and busy errors as retry-later", () => {
    assert.equal(
      classifyWorkersAiError(
        "3036: You have used up your daily free allocation of 10,000 neurons.",
      ),
      "quota",
    );
    assert.equal(classifyWorkersAiError("AiError: 3040: Capacity temporarily exceeded"), "busy");
    assert.equal(classifyWorkersAiError("JSON Mode couldn't be met"), "json_mode");
    assert.equal(classifyWorkersAiError("3006: Request too large"), "too_large");
    assert.equal(classifyWorkersAiError("5007: No such model"), "other");
    assert.equal(isRetryLaterStatus(429), true);
    assert.equal(isRetryLaterStatus(529), true);
    assert.equal(isRetryLaterStatus(400), false);
  });

  it("keeps quota failures pending instead of failed", () => {
    assert.equal(retryLaterReason(new AiProviderError(429, "limit", "quota")), "quota");
    assert.equal(retryLaterReason(new AiProviderError(500, "broken")), null);
    assert.equal(retryLaterReason(new Error("other")), null);
    assert.match(retryLaterNote("quota"), /pending.*00:00 UTC/);
  });
});

describe("Workers AI requests and replies", () => {
  it("enforces the JSON Schema first, then falls back to a JSON object", () => {
    const strict = buildWorkersChatInput({
      system: "sys",
      text: "Patient message",
      jsonSchema: reportExtractionJsonSchema,
    });
    assert.equal(strict.response_format.type, "json_schema");
    assert.equal(strict.messages[1].content, "Patient message");
    assert.match(strict.messages[0].content as string, /JSON Schema/);
    assert.ok(strict.max_tokens >= 2048, "the 256-token model default would cut the JSON short");

    const loose = buildWorkersChatInput({
      system: "sys",
      text: "x",
      jsonSchema: reportExtractionJsonSchema,
      strictSchema: false,
    });
    assert.deepEqual(loose.response_format, { type: "json_object" });
  });

  it("attaches images as data URLs after the text", () => {
    const input = buildWorkersChatInput({
      system: "sys",
      text: "Read this report",
      images: [{ mimeType: "image/jpeg", base64: "AAAA" }],
    });
    assert.deepEqual(input.messages[1].content, [
      { type: "text", text: "Read this report" },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } },
    ]);
  });

  it("reads JSON replies whether the model returns a string or an object", () => {
    const asObject = readWorkersReply({ response: minimalReport });
    const asString = readWorkersReply({ response: JSON.stringify(minimalReport) });
    const openAiStyle = readWorkersReply({
      choices: [{ message: { content: JSON.stringify(minimalReport) } }],
    });
    for (const text of [asObject, asString, openAiStyle]) {
      const result = validateModelJson(text, reportExtractionSchema);
      assert.equal(result.ok, true);
      if (result.ok) assert.equal(result.data.specialty, "Orthopaedics");
    }
    assert.equal(readWorkersReply(null), "");
  });

  it("validates Workers AI output with the same zod schema as Claude", () => {
    const bad = readWorkersReply({ response: { ...minimalReport, urgency: "urgent!!" } });
    assert.deepEqual(validateModelJson(bad, reportExtractionSchema), {
      ok: false,
      reason: "invalid_shape",
    });
  });

  it("reads Whisper and toMarkdown results", () => {
    assert.equal(readWhisperText({ text: "  I need knee surgery  " }), "I need knee surgery");
    assert.equal(readWhisperText({}), "");
    assert.equal(readMarkdownResult([{ format: "markdown", data: "# Report" }]), "# Report");
    assert.equal(readMarkdownResult({ format: "error", error: "bad file" }), "");
  });

  it("treats a PDF with almost no letters as a scan", () => {
    assert.equal(hasUsableText("\n\n---\n\n  12  \n"), false);
    assert.equal(
      hasUsableText("Discharge summary. Diagnosis: osteoarthritis of the right knee. Plan: TKR."),
      true,
    );
    assert.equal(
      hasUsableText("التقرير الطبي: المريض يعاني من آلام في الركبة اليمنى منذ سنتين"),
      true,
    );
  });
});

describe("scanned PDF page images", () => {
  it("finds the JPEG page images in order and skips logos and compressed images", () => {
    const page1 = fakeJpeg(30_000, 0x11);
    const page2 = fakeJpeg(40_000, 0x22);
    const logo = fakeJpeg(2_000, 0x33);
    const flate = fakeJpeg(30_000, 0x44);
    const pdf = concat(
      "%PDF-1.4\n",
      imageObject(4, logo),
      imageObject(5, page1),
      imageObject(6, flate, "[/FlateDecode /DCTDecode]"),
      "7 0 obj\n<< /Type /Font /Note (/DCTDecode) >>\nendobj\n",
      imageObject(8, page2),
      "%%EOF\n",
    );
    const images = extractPdfJpegs(pdf);
    assert.equal(images.length, 2);
    assert.deepEqual(images[0], page1);
    assert.deepEqual(images[1], page2);
  });

  it("respects the image count and size limits", () => {
    const pages = [1, 2, 3].map((n) => imageObject(n, fakeJpeg(25_000, n)));
    const pdf = concat("%PDF-1.4\n", ...pages);
    assert.equal(extractPdfJpegs(pdf, { maxImages: 2 }).length, 2);
    assert.equal(extractPdfJpegs(pdf, { maxTotalBytes: 60_000 }).length, 2);
    assert.equal(extractPdfJpegs(pdf, { maxImageBytes: 10_000 }).length, 0);
  });

  it("returns nothing for a text PDF", () => {
    const pdf = concat(
      "%PDF-1.4\n1 0 obj\n<< /Length 20 >>\nstream\nBT (Hello) Tj ET\nendstream\nendobj\n",
    );
    assert.deepEqual(extractPdfJpegs(pdf), []);
  });
});

describe("cron job token", () => {
  const jobRequest = (token: string | null, method = "POST") =>
    new Request("https://riayahos.internal/_internal/jobs/timer?part=1", {
      method,
      headers: token ? { "x-riayah-internal-job": token } : {},
    });

  it("accepts only the in-process request carrying the current one-time token", () => {
    assert.equal(isInternalJobRequest(jobRequest("guess")), false, "no job running");
    const token = startInternalJob();
    try {
      assert.equal(isInternalJobRequest(jobRequest(token)), true);
      assert.equal(isInternalJobRequest(jobRequest("wrong-token")), false);
      assert.equal(isInternalJobRequest(jobRequest(null)), false);
      assert.equal(isInternalJobRequest(jobRequest(token, "GET")), false);
    } finally {
      finishInternalJob(token);
    }
    assert.equal(isInternalJobRequest(jobRequest(token)), false, "token is single-run");
  });
});
