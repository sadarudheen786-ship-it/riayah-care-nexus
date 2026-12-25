import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { caseEvidenceText, cleanMissingInfo, evidenceCount, type CaseEvidence } from "./case-brief";

// Made-up case. No real patient data.
const evidence: CaseEvidence = {
  person: {
    name: "Sample Patient",
    nationality: "Omani",
    countryOfResidence: "Oman",
    city: null,
    age: 61,
    gender: null,
    email: null,
    phoneKnown: true,
  },
  condition: null,
  specialty: null,
  reports: [
    {
      date: "2026-01-10",
      hospitalOrLab: "Example Imaging Centre",
      diagnosis: "Bilateral knee osteoarthritis, grade 3",
      summary: "Joint space narrowing in both knees.",
      findings: ["Medial joint space narrowing", "Osteophytes"],
    },
  ],
  voiceNotes: [
    {
      at: "2026-01-12T08:00:00Z",
      english: "My foot hurts when I walk.",
      summary: "Patient mentions foot pain.",
      transcript: "قدمي تؤلمني",
    },
  ],
  messages: [{ at: "2026-01-11T09:00:00Z", text: "Hello, I sent my report." }],
};

describe("case brief evidence", () => {
  it("puts known details and reports before voice notes and messages", () => {
    const text = caseEvidenceText(evidence);
    const known = text.indexOf("KNOWN PATIENT DETAILS");
    const reports = text.indexOf("MEDICAL REPORTS ALREADY RECEIVED (1");
    const voice = text.indexOf("VOICE NOTES");
    const messages = text.indexOf("WHATSAPP MESSAGES");
    assert.ok(known === 0 && known < reports && reports < voice && voice < messages);
    assert.match(text, /Nationality: Omani/);
    assert.match(text, /Diagnosis stated: Bilateral knee osteoarthritis/);
    assert.match(text, /My foot hurts when I walk\./);
    assert.ok(!text.includes("قدمي"), "uses the English translation when there is one");
    assert.equal(evidenceCount(evidence), 3);
  });

  it("says when no report has been received", () => {
    assert.match(
      caseEvidenceText({ ...evidence, reports: [] }),
      /MEDICAL REPORTS: none received yet\./,
    );
  });

  it("drops missing items the case already has", () => {
    const cleaned = cleanMissingInfo(
      [
        "Medical reports",
        "Nationality",
        "Country of residence",
        "Patient's phone number",
        "Recent MRI report of the knee",
        "Preferred travel dates",
        "Gender",
      ],
      evidence,
    );
    assert.deepEqual(cleaned, [
      "Recent MRI report of the knee",
      "Preferred travel dates",
      "Gender",
    ]);
    assert.deepEqual(cleanMissingInfo(["Medical reports"], { ...evidence, reports: [] }), [
      "Medical reports",
    ]);
  });
});
