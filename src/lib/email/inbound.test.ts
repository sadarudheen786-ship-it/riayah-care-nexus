import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  emailAddressOf,
  findLeadId,
  pickRepliedRequest,
  referencedRequestIds,
  requestThreadToken,
  stripQuotedReply,
  verifySvixSignature,
} from "./inbound";

const secretBytes = Buffer.from("test-secret-key-for-webhooks-123");
const secret = `whsec_${secretBytes.toString("base64")}`;

function sign(id: string, timestamp: string, body: string): string {
  return createHmac("sha256", secretBytes).update(`${id}.${timestamp}.${body}`).digest("base64");
}

describe("inbound email helpers", () => {
  it("accepts a valid Svix signature and rejects others", async () => {
    const body = '{"type":"email.received"}';
    const ts = "1798200000";
    const good = sign("msg_1", ts, body);
    const headers = { id: "msg_1", timestamp: ts, signature: `v1,wrong v1,${good}` };
    assert.equal(
      await verifySvixSignature({ secret, headers, body, nowSeconds: 1798200010 }),
      true,
    );
    assert.equal(
      await verifySvixSignature({ secret, headers, body: body + " ", nowSeconds: 1798200010 }),
      false,
    );
    assert.equal(
      await verifySvixSignature({ secret, headers, body, nowSeconds: 1798200000 + 3600 }),
      false,
    );
    assert.equal(
      await verifySvixSignature({
        secret,
        headers: { id: null, timestamp: ts, signature: `v1,${good}` },
        body,
        nowSeconds: 1798200010,
      }),
      false,
    );
  });

  it("finds Lead IDs in subjects", () => {
    assert.equal(
      findLeadId("Re: Medical opinion request – RC-20122601 – Ahmed – Orthopaedics"),
      "RC-20122601",
    );
    assert.equal(findLeadId("RE: RC-1a2b3c4d plan"), "RC-1a2b3c4d");
    assert.equal(findLeadId("Hello there"), null);
  });

  it("reads email addresses", () => {
    assert.equal(emailAddressOf("Intl Desk <Desk@Hospital.com>"), "desk@hospital.com");
    assert.equal(emailAddressOf("desk@hospital.com"), "desk@hospital.com");
    assert.equal(emailAddressOf("not an email"), null);
  });

  it("keeps only the new part of a reply", () => {
    const text = [
      "Dear Sadarudheen,",
      "Total knee replacement is advised. Package INR 2.5 lakh.",
      "",
      "On Thu, 25 Dec 2026 at 16:49, Sadarudheen <s@riayahcare.com> wrote:",
      "> Dear Test Hospital,",
      "> We would like your opinion",
    ].join("\n");
    assert.equal(
      stripQuotedReply(text),
      "Dear Sadarudheen,\nTotal knee replacement is advised. Package INR 2.5 lakh.",
    );
  });

  it("cuts an 'On … wrote:' line that is wrapped or cut off early", () => {
    const wrapped = [
      "Plan attached.",
      "",
      "On Thu, Dec 25, 2026 at 4:49 PM Sadarudheen Anwar <",
      "sadarudheen.anwar@riayahcare.com> wrote:",
      "Dear Test Hospital,",
    ].join("\n");
    assert.equal(stripQuotedReply(wrapped), "Plan attached.");
    const cutOff = "Plan attached.\n\nOn Thu, 25 Dec 2026 at 16:49 Sadarudheen";
    assert.equal(stripQuotedReply(cutOff), "Plan attached.");
    const sentence = "Admission possible.\nOn 12 Jan 2027 the patient can travel.";
    assert.equal(stripQuotedReply(sentence), sentence);
  });
});

describe("matching a reply to its hospital request", () => {
  const requests = [
    {
      id: "aaaaaaaa-1111-4111-8111-111111111111",
      to_email: "desk@hospital.in",
      status: "replied",
      sent_at: "2026-12-25T12:00:00.000Z",
      provider_message_id: "11111111-2222-4333-8444-555555555555",
    },
    {
      id: "bbbbbbbb-2222-4222-8222-222222222222",
      to_email: "desk@hospital.in",
      status: "sent",
      sent_at: "2026-12-24T09:00:00.000Z",
      provider_message_id: "66666666-7777-4888-8999-000000000000",
    },
    {
      id: "cccccccc-3333-4333-8333-333333333333",
      to_email: "Desk@Hospital.in",
      status: "sent",
      sent_at: "2026-12-25T08:00:00.000Z",
      provider_message_id: null,
    },
    {
      id: "dddddddd-4444-4444-8444-444444444444",
      to_email: "intl@other.in",
      status: "sent",
      sent_at: "2026-12-25T13:00:00.000Z",
      provider_message_id: null,
    },
  ];

  it("uses our request reference or Resend's id in In-Reply-To / References first", () => {
    const token = requestThreadToken("BBBBBBBB-2222-4222-8222-222222222222");
    assert.equal(token, "<hospital-request-bbbbbbbb-2222-4222-8222-222222222222@riayahcare.com>");
    assert.deepEqual(referencedRequestIds(`<x@mail.gmail.com> ${token}`), [
      "bbbbbbbb-2222-4222-8222-222222222222",
    ]);
    const byToken = pickRepliedRequest({
      threadHeaders: `<abc@mail.gmail.com> ${token}`,
      senders: ["intl@other.in"],
      requests,
    });
    assert.equal(byToken?.id, "bbbbbbbb-2222-4222-8222-222222222222");
    const byResendId = pickRepliedRequest({
      threadHeaders: "<11111111-2222-4333-8444-555555555555@email.amazonses.com>",
      senders: [],
      requests,
    });
    assert.equal(byResendId?.id, "aaaaaaaa-1111-4111-8111-111111111111");
  });

  it("otherwise takes the latest still-waiting request to exactly the sender", () => {
    const match = pickRepliedRequest({
      threadHeaders: "<unrelated@mail.gmail.com>",
      senders: ["desk@hospital.in"],
      requests,
    });
    // The newest request to that address is already replied, so it is skipped.
    assert.equal(match?.id, "cccccccc-3333-4333-8333-333333333333");
    assert.equal(
      pickRepliedRequest({ threadHeaders: null, senders: ["someone@hospital.in"], requests }),
      null,
    );
  });
});
