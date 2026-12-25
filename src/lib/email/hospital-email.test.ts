import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ageFromBirthDate,
  buildHospitalOpinionEmail,
  buildHospitalReminderEmail,
  hospitalOpinionSubject,
} from "./hospital-email";

const base = {
  leadId: "RC-24122608",
  hospitalName: "Test Hospital",
  patientName: "Ahmed <b>Ali</b>",
  age: 52,
  gender: "male",
  nationality: "Omani",
  countryOfResidence: "Oman",
  specialty: "Orthopaedics",
  condition: "Severe osteoarthritis of the right knee",
  keyFindings: ["Grade 4 changes", ""],
  attachmentNames: ["report.pdf"],
  coordinatorNote: null,
  senderName: "Sadarudheen Anwar",
};

describe("hospital opinion email", () => {
  it("puts the Lead ID and condition in the subject", () => {
    assert.equal(
      hospitalOpinionSubject(base),
      "Medical opinion request – RC-24122608 – Orthopaedics – Severe osteoarthritis of the right knee",
    );
  });

  it("escapes patient text in the HTML and skips empty findings", () => {
    const email = buildHospitalOpinionEmail(base);
    assert.ok(email.html.includes("Ahmed &lt;b&gt;Ali&lt;/b&gt;"));
    assert.ok(!email.html.includes("<b>Ali</b>"));
    assert.equal((email.text.match(/^- Grade 4 changes$/gm) ?? []).length, 1);
  });

  it("never includes internal fields", () => {
    const email = buildHospitalOpinionEmail(base);
    for (const word of ["Readiness", "score", "temperature", "Possible treatment"]) {
      assert.ok(!email.text.includes(word), word);
    }
  });

  it("works out age from a birth date", () => {
    assert.equal(ageFromBirthDate("1970-12-26", new Date("2026-12-25")), 55);
    assert.equal(ageFromBirthDate("1970-12-25", new Date("2026-12-25")), 56);
    assert.equal(ageFromBirthDate(null), null);
    assert.equal(ageFromBirthDate("not a date"), null);
  });

  it("prefixes reminders once", () => {
    const first = buildHospitalReminderEmail({
      originalSubject: "Medical opinion request – RC-1",
      hospitalName: "X",
      leadId: "RC-1",
      senderName: "S",
    });
    assert.equal(first.subject, "Reminder: Medical opinion request – RC-1");
    const again = buildHospitalReminderEmail({
      originalSubject: first.subject,
      hospitalName: "X",
      leadId: "RC-1",
      senderName: "S",
    });
    assert.equal(again.subject, first.subject);
  });
});
