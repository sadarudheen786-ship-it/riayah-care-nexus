import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ageFromBirthDate,
  buildHospitalOpinionEmail,
  buildHospitalReminderEmail,
  buildPatientSummary,
  tidyPatientName,
  withExtension,
  summarizeReports,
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
      "Medical opinion request – RC-24122608 – Ahmed <b>Ali</b> – Orthopaedics – Severe osteoarthritis of the right knee",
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

  it("writes a patient summary from recorded facts only", () => {
    assert.equal(
      buildPatientSummary({ ...base, patientName: "Ahmed Ali" }),
      "Ahmed Ali, a 52-year-old male Omani, has been referred to us with severe osteoarthritis of the right knee. The reports show grade 4 changes. The patient is seeking an orthopaedics opinion and treatment in Kerala.",
    );
    assert.equal(
      buildPatientSummary({
        ...base,
        patientName: null,
        age: null,
        gender: null,
        nationality: null,
        countryOfResidence: null,
        specialty: null,
        condition: null,
        keyFindings: [],
      }),
      "The patient has shared medical reports with us for review. The patient is seeking a specialist opinion and treatment in Kerala.",
    );
  });

  it("shows the summary in the email", () => {
    const email = buildHospitalOpinionEmail(base);
    assert.ok(email.text.includes("Patient summary:"));
    assert.ok(email.html.includes("Patient summary"));
  });

  it("summarizes medical report readings", () => {
    const result = summarizeReports([
      {
        diagnosis: "Severe knee osteoarthritis",
        condition_summary: "Severe wear of the right knee joint",
        hospital_or_lab: "KIMS",
        report_date: "12 Nov 2026",
        key_findings: ["Grade 4 changes", "Joint space loss"],
      },
      { contains_medical_information: false, condition_summary: "Blurry photo" },
      {
        condition_summary: "Severe wear of the right knee joint",
        hospital_or_lab: "KIMS",
        report_date: "12 Nov 2026",
        key_findings: ["grade 4 changes"],
      },
    ]);
    assert.deepEqual(result.lines, ["Severe wear of the right knee joint (KIMS, 12 Nov 2026)"]);
    assert.deepEqual(result.findings, ["Grade 4 changes", "Joint space loss"]);
    assert.equal(result.diagnosis, "Severe knee osteoarthritis");
  });

  it("lists report summaries in the email", () => {
    const email = buildHospitalOpinionEmail({ ...base, reportSummaries: ["MRI knee (KIMS)"] });
    assert.ok(email.text.includes("Medical report summary:\n- MRI knee (KIMS)"));
  });

  it("tidies WhatsApp profile names", () => {
    assert.equal(tidyPatientName("Sadarudheen_anwar"), "Sadarudheen Anwar");
    assert.equal(tidyPatientName("Ahmed Al-Farsi"), "Ahmed Al-Farsi");
    assert.equal(tidyPatientName("الحمد لله"), "الحمد لله");
    assert.equal(tidyPatientName("  "), null);
    assert.equal(tidyPatientName("+91 95629"), null);
  });

  it("adds a file extension when missing", () => {
    assert.equal(withExtension("image-20261224112448", "image/jpeg"), "image-20261224112448.jpg");
    assert.equal(withExtension("report.pdf", "application/pdf"), "report.pdf");
    assert.equal(withExtension("scan", "application/octet-stream"), "scan");
  });

  it("keeps acronyms in the summary", () => {
    const text = buildPatientSummary({ ...base, keyFindings: ["MRI shows tear", "Swelling"] });
    assert.ok(text.includes("The reports show MRI shows tear; swelling."));
  });

  it("works out age from a birth date", () => {
    assert.equal(ageFromBirthDate("1970-12-26", new Date("2026-12-25")), 55);
    assert.equal(ageFromBirthDate("1970-12-25", new Date("2026-12-25")), 56);
    assert.equal(ageFromBirthDate(null), null);
    assert.equal(ageFromBirthDate("not a date"), null);
  });

  it("keeps reminders in the same email thread", () => {
    const first = buildHospitalReminderEmail({
      originalSubject: "Medical opinion request – RC-1",
      hospitalName: "X",
      leadId: "RC-1",
      senderName: "S",
    });
    assert.equal(first.subject, "Re: Medical opinion request – RC-1");
    const again = buildHospitalReminderEmail({
      originalSubject: first.subject,
      hospitalName: "X",
      leadId: "RC-1",
      senderName: "S",
    });
    assert.equal(again.subject, first.subject);
  });
});
