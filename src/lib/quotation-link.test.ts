import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { newDraft, newDraftHospital, parseHospitalWording } from "./quotation-draft";
import {
  isExpired,
  LINK_TOKEN,
  linkMessage,
  patientAccess,
  sendLink,
  whatsappNumber,
} from "./quotation-link";

const both = (text: string) => ({ en: text, ar: "نص" });
const complete = () => {
  const draft = newDraft({ name: "Sample", country: "Oman", condition: "Knee" }, "2026-12-01");
  draft.patient.name.ar = "نموذج";
  draft.patient.condition.ar = "الركبة";
  const wording = parseHospitalWording({ nameAr: "نص", cityAr: "نص" });
  draft.hospitals = [
    {
      ...newDraftHospital({
        id: "00000000-0000-4000-8000-000000000001",
        name: "Sample Hospital",
        city: "Kochi",
        country: "India",
        accreditations: [],
        wording,
      }),
      doctor: {
        name: both("Dr. Sample"),
        specialty: both("Surgeon"),
        yearsOfExperience: 12,
        languages: both("English"),
        bio: { en: "", ar: "" },
      },
      treatmentPlan: both("Plan"),
      stayInHospital: { low: 4 },
      stayInIndia: { low: 14 },
      evaluationCost: { kind: "fixed", amount: 90 },
      treatmentCost: { kind: "after_evaluation" },
      inclusions: [both("Consultation")],
    },
  ];
  return draft;
};

describe("patient quotation link", () => {
  it("works through the valid-until date and stops after it", () => {
    assert.equal(isExpired("2026-12-31", new Date("2026-12-31T23:59:00Z")), false);
    assert.equal(isExpired("2026-12-31", new Date("2027-01-01T00:00:00Z")), true);
  });

  it("shows only a complete, valid quotation", () => {
    const now = new Date("2026-12-20T10:00:00Z");
    assert.equal(patientAccess(complete(), now), "ok");
    assert.equal(patientAccess({ ...complete(), hospitals: [] }, now), "updating");
    assert.equal(patientAccess({ ...complete(), validUntil: "2026-12-19" }, now), "expired");
  });

  it("accepts only tokens the database makes", () => {
    assert.ok(LINK_TOKEN.test("0123456789abcdef".repeat(4)));
    for (const bad of ["", "abc", "0123456789abcdef".repeat(4) + "0", "Z".repeat(64)]) {
      assert.ok(!LINK_TOKEN.test(bad));
    }
  });

  it("writes to the patient in the quotation's first language, without medical details", () => {
    const draft = complete();
    const arabic = linkMessage(draft, "https://example.com/q/1");
    assert.ok(arabic.includes("نموذج") && arabic.endsWith("\nhttps://example.com/q/1"));
    const english = linkMessage({ ...draft, primaryLanguage: "en" }, "https://example.com/q/1");
    assert.ok(english.startsWith("Hello Sample,"));
    assert.ok(!english.includes("Knee") && !arabic.includes("الركبة"));
  });

  it("uses only numbers that carry a country code", () => {
    assert.equal(whatsappNumber("96890000000", null), "96890000000");
    assert.equal(whatsappNumber("+968 9000 0000", null), "96890000000");
    assert.equal(whatsappNumber(null, "00968 9000 0000"), "96890000000");
    assert.equal(whatsappNumber("90000000", "+96890000001"), "96890000001");
    assert.equal(whatsappNumber("0501234567", null), null);
    assert.equal(whatsappNumber(null, "90000000"), null);
    assert.ok(sendLink(null, "Hi").startsWith("https://wa.me/?text="));
  });
});
