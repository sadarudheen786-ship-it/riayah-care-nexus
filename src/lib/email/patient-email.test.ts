/** Emails to patients. Made-up data only. */
import assert from "node:assert/strict";
import { it } from "node:test";
import { agentEventText } from "../agent-timeline";
import { buildPatientEmail, patientEmail } from "./patient-email";

it("accepts only one plain address", () => {
  assert.equal(patientEmail(" patient@example.com "), "patient@example.com");
  for (const bad of [null, "", "patient", "a@b", "a@example.com, b@example.com", "A <a@b.com>"]) {
    assert.equal(patientEmail(bad), null, String(bad));
  }
});

it("writes the approved words, safely and from the right in Arabic", () => {
  const email = buildPatientEmail("السلام عليكم\n\nسطر <b>\nسطر\n\nفريق RiayahCare");
  assert.match(email.html, /dir="rtl"/);
  assert.match(email.html, /سطر &lt;b&gt;<br>سطر/);
  assert.equal(email.text, "السلام عليكم\n\nسطر <b>\nسطر\n\nفريق RiayahCare");
  // Anyone may see a subject on a locked phone.
  assert.doesNotMatch(email.subject, /RC-|hospital|quotation|مستشفى|علاج|سعر/i);
  assert.match(buildPatientEmail("Hello").html, /dir="ltr"/);
});

it("says on the timeline that it went by email", () => {
  const change = { agent: "follow_up", event: "sent_by_email", day: 1, text: "Hello" };
  assert.match(agentEventText(change, "Test Staff").detail ?? "", /^Sent by email/);
});
