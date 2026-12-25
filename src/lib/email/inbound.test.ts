import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { emailAddressOf, findLeadId, stripQuotedReply, verifySvixSignature } from "./inbound";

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
});
