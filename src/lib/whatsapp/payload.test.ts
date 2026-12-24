import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  attachmentTypeFor,
  extensionForMime,
  parseWhatsAppWebhook,
  timestampToIso,
  whatsappFileName,
  whatsappStoragePath,
} from "./payload";
import { attachmentBadges, canRetryAttachment, isAttachmentStored } from "./attachment-status";

// Fake fixtures only: no real patient data, numbers or media ids.
const PHONE_NUMBER_ID = "100000000000001";
const BUSINESS_NUMBER = "15550000000";
const PATIENT = "971500000001";

function webhook(value: Record<string, unknown>, phoneNumberId = PHONE_NUMBER_ID) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-test",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: phoneNumberId, display_phone_number: BUSINESS_NUMBER },
              contacts: [{ wa_id: PATIENT, profile: { name: "Test Patient" } }],
              ...value,
            },
          },
        ],
      },
    ],
  };
}

const parse = (payload: unknown) =>
  parseWhatsAppWebhook(payload, { phoneNumberId: PHONE_NUMBER_ID, now: new Date(0) });

describe("parseWhatsAppWebhook", () => {
  it("parses a text message with the sender's profile name", () => {
    const result = parse(
      webhook({
        messages: [
          {
            id: "wamid.TEXT1",
            from: PATIENT,
            timestamp: "1766145600",
            type: "text",
            text: { body: "  Hello, I need help for my father  " },
          },
        ],
      }),
    );
    assert.equal(result.messages.length, 1);
    const [message] = result.messages;
    assert.equal(message.id, "wamid.TEXT1");
    assert.equal(message.text, "Hello, I need help for my father");
    assert.equal(message.profileName, "Test Patient");
    assert.equal(message.media, null);
    assert.equal(message.receivedAt, "2025-12-19T12:00:00.000Z");
  });

  it("parses a PDF document with its file name and caption", () => {
    const [message] = parse(
      webhook({
        messages: [
          {
            id: "wamid.DOC1",
            from: PATIENT,
            timestamp: "1766145600",
            type: "document",
            document: {
              id: "media-doc-1",
              mime_type: "application/pdf",
              filename: "MRI report.pdf",
              caption: "Report attached",
            },
          },
        ],
      }),
    ).messages;
    assert.equal(message.text, "Report attached");
    assert.deepEqual(message.media, {
      id: "media-doc-1",
      kind: "document",
      mimeType: "application/pdf",
      fileName: "MRI report.pdf",
      voice: false,
    });
  });

  it("parses a photo without a caption", () => {
    const [message] = parse(
      webhook({
        messages: [
          {
            id: "wamid.IMG1",
            from: PATIENT,
            timestamp: "1766145600",
            type: "image",
            image: { id: "media-img-1", mime_type: "image/jpeg" },
          },
        ],
      }),
    ).messages;
    assert.equal(message.text, null);
    assert.equal(message.media?.kind, "image");
    assert.equal(message.media?.fileName, null);
  });

  it("parses a voice note and marks it as voice", () => {
    const [message] = parse(
      webhook({
        messages: [
          {
            id: "wamid.VOICE1",
            from: PATIENT,
            timestamp: "1766145600",
            type: "audio",
            audio: { id: "media-voice-1", mime_type: "audio/ogg; codecs=opus", voice: true },
          },
        ],
      }),
    ).messages;
    assert.equal(message.media?.kind, "audio");
    assert.equal(message.media?.voice, true);
    assert.equal(message.media?.mimeType, "audio/ogg; codecs=opus");
  });

  it("returns delivery statuses separately and never as messages", () => {
    const result = parse(
      webhook({
        statuses: [
          { id: "wamid.OUT1", status: "delivered", timestamp: "1766145600", recipient_id: PATIENT },
          { id: "wamid.OUT1", status: "read", timestamp: "1766145660", recipient_id: PATIENT },
        ],
      }),
    );
    assert.equal(result.messages.length, 0);
    assert.deepEqual(
      result.statuses.map((status) => status.status),
      ["delivered", "read"],
    );
  });

  it("ignores our own number, reactions and other business numbers", () => {
    const own = parse(
      webhook({
        messages: [
          { id: "wamid.OWN", from: BUSINESS_NUMBER, type: "text", text: { body: "hi" } },
          {
            id: "wamid.REACT",
            from: PATIENT,
            type: "reaction",
            reaction: { message_id: "x", emoji: "👍" },
          },
        ],
      }),
    );
    assert.equal(own.messages.length, 0);
    assert.equal(own.ignored, 2);

    const otherNumber = parse(
      webhook(
        { messages: [{ id: "wamid.X", from: PATIENT, type: "text", text: { body: "hi" } }] },
        "999",
      ),
    );
    assert.equal(otherNumber.messages.length, 0);
  });

  it("copes with empty or malformed payloads", () => {
    assert.deepEqual(parse(null), { messages: [], statuses: [], echoes: [], ignored: 0 });
    assert.deepEqual(parse({ entry: "nope" }), {
      messages: [],
      statuses: [],
      echoes: [],
      ignored: 0,
    });
    assert.equal(
      parse(webhook({ messages: [{ type: "text", text: { body: "no id" } }] })).messages.length,
      0,
    );
  });
});

describe("attachment naming", () => {
  const media = {
    id: "m",
    kind: "document" as const,
    mimeType: "application/pdf",
    fileName: "Blood test (Jan).PDF",
    voice: false,
  };

  it("stores files under cases/{case_id}/whatsapp/", () => {
    assert.equal(
      whatsappStoragePath("case-1", "wamid.HBgM=+/x", "application/pdf"),
      "cases/case-1/whatsapp/wamid-HBgM-x.pdf",
    );
  });

  it("keeps a safe version of the patient's file name", () => {
    assert.equal(whatsappFileName(media, "2026-12-19T10:00:00.000Z"), "Blood-test-Jan.pdf");
    assert.equal(
      whatsappFileName(
        { ...media, kind: "audio", mimeType: "audio/ogg", fileName: null, voice: true },
        "2026-12-19T10:00:00.000Z",
      ),
      "voice-note-20261219100000.ogg",
    );
  });

  it("maps types and extensions", () => {
    assert.equal(attachmentTypeFor(media), "report");
    assert.equal(attachmentTypeFor({ ...media, kind: "audio", voice: true }), "voice_note");
    assert.equal(extensionForMime("audio/ogg; codecs=opus"), "ogg");
    assert.equal(extensionForMime("image/jpeg"), "jpg");
    assert.equal(timestampToIso("not-a-number", new Date(0)), "1970-01-01T00:00:00.000Z");
  });
});

describe("attachment status", () => {
  it("treats rows from before the migration as stored", () => {
    assert.equal(isAttachmentStored({}), true);
    assert.equal(canRetryAttachment({}), false);
  });

  it("offers a retry for pending or failed downloads", () => {
    const pending = { download_status: "pending" as const, ai_status: null };
    assert.equal(isAttachmentStored(pending), false);
    assert.equal(canRetryAttachment(pending), true);
    assert.deepEqual(
      attachmentBadges(pending).map((badge) => badge.label),
      ["Download pending"],
    );
  });
});

describe("parseWhatsAppWebhook message echoes", () => {
  function echoWebhook(echoes: unknown[], phoneNumberId = PHONE_NUMBER_ID) {
    return {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "waba-test",
          changes: [
            {
              field: "smb_message_echoes",
              value: {
                messaging_product: "whatsapp",
                metadata: { phone_number_id: phoneNumberId, display_phone_number: BUSINESS_NUMBER },
                message_echoes: echoes,
              },
            },
          ],
        },
      ],
    };
  }

  it("reads a reply sent from the WhatsApp Business app", () => {
    const result = parse(
      echoWebhook([
        {
          from: BUSINESS_NUMBER,
          to: PATIENT,
          id: "wamid.ECHO1",
          timestamp: "1766145600",
          type: "text",
          text: { body: "Thank you, please send your report" },
        },
      ]),
    );
    assert.equal(result.messages.length, 0);
    assert.equal(result.echoes.length, 1);
    const [echo] = result.echoes;
    assert.equal(echo.id, "wamid.ECHO1");
    assert.equal(echo.to, PATIENT);
    assert.equal(echo.text, "Thank you, please send your report");
    assert.equal(echo.sentAt, new Date(1766145600 * 1000).toISOString());
  });

  it("keeps a photo caption and skips reactions and other numbers", () => {
    const result = parse(
      echoWebhook([
        {
          from: BUSINESS_NUMBER,
          to: PATIENT,
          id: "wamid.ECHO2",
          type: "image",
          image: { id: "m1", caption: "Hospital photo" },
        },
        { from: BUSINESS_NUMBER, to: PATIENT, id: "wamid.ECHO3", type: "reaction" },
        { from: BUSINESS_NUMBER, id: "wamid.ECHO4", type: "text", text: { body: "no recipient" } },
      ]),
    );
    assert.equal(result.echoes.length, 1);
    assert.equal(result.echoes[0].text, "Hospital photo");
    assert.equal(result.ignored, 1);
    assert.equal(
      parseWhatsAppWebhook(echoWebhook([{ to: PATIENT, id: "x", type: "text" }], "999"), {
        phoneNumberId: PHONE_NUMBER_ID,
      }).echoes.length,
      0,
    );
  });
});
