import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateModelJson } from "@/lib/intake/ai-json";
import {
  reportExtractionJsonSchema,
  reportExtractionSchema,
  type ReportExtraction,
} from "@/lib/intake/ai-schemas";
import {
  isTextWorthReading,
  planLeadFill,
  sameValue,
  splitFullName,
  urgencyToPriority,
  type CurrentLead,
} from "./lead-fill";

// Fake fixture: an invented patient, not real data.
function extraction(overrides: Partial<ReportExtraction> = {}): ReportExtraction {
  return {
    contains_medical_information: true,
    patient_name: "Test Patient",
    age: 54,
    gender: "Male",
    nationality: "Omani",
    country_of_residence: "Oman",
    city: "Muscat",
    phone_in_report: null,
    diagnosis: "Osteoarthritis of the right knee",
    condition_summary: "Long-standing right knee pain with joint space narrowing.",
    specialty: "Orthopaedics",
    urgency: "moderate",
    urgency_reason: "Chronic condition without documented emergency findings.",
    report_date: "2026-11-02",
    hospital_or_lab: "Test Imaging Centre",
    key_findings: ["Joint space narrowing", "Osteophytes"],
    red_flags: [],
    missing_info: ["Recent X-ray"],
    possible_treatments: ["Physiotherapy: first step for mild pain"],
    temperature: "warm",
    score: 62,
    language: "en",
    questions_to_ask: ["When did the pain start?"],
    talking_points: ["Knee replacement options"],
    ...overrides,
  };
}

const emptyLead: CurrentLead = {
  person: {
    first_name: "Unknown",
    last_name: null,
    gender: null,
    nationality: null,
    country_of_residence: null,
    city: null,
  },
  case: { diagnosis: null, disease: null, specialty: null },
};

describe("planLeadFill: only fill empty fields", () => {
  it("fills every empty field on a new lead", () => {
    const plan = planLeadFill(emptyLead, extraction());
    assert.deepEqual(plan.fills.map((fill) => `${fill.table}.${fill.column}`).sort(), [
      "cases.diagnosis",
      "cases.disease",
      "cases.specialty",
      "persons.city",
      "persons.country_of_residence",
      "persons.gender",
      "persons.name",
      "persons.nationality",
    ]);
    assert.equal(plan.conflicts.length, 0);
  });

  it("never overwrites a stored value; a different value becomes a conflict", () => {
    const lead: CurrentLead = {
      person: { ...emptyLead.person, first_name: "Sender", last_name: "Name", city: "Sohar" },
      case: { diagnosis: null, disease: "Knee pain", specialty: "orthopaedics" },
    };
    const plan = planLeadFill(lead, extraction());
    const filled = plan.fills.map((fill) => `${fill.table}.${fill.column}`);
    assert.equal(filled.includes("persons.city"), false);
    assert.equal(filled.includes("persons.name"), false);
    assert.equal(filled.includes("cases.disease"), false, "disease already set");
    assert.equal(filled.includes("cases.diagnosis"), true, "diagnosis was empty");
    assert.deepEqual(
      plan.conflicts.map((conflict) => [
        conflict.fieldKey,
        conflict.existingValue,
        conflict.newValue,
      ]),
      [
        ["patient_name", "Sender Name", "Test Patient"],
        ["city", "Sohar", "Muscat"],
      ],
    );
  });

  it("treats a same value with different case or spacing as no conflict", () => {
    const lead: CurrentLead = {
      ...emptyLead,
      case: { diagnosis: null, disease: null, specialty: "  ORTHOPAEDICS " },
    };
    const plan = planLeadFill(lead, extraction());
    assert.equal(plan.conflicts.length, 0);
    assert.equal(
      plan.fills.some((fill) => fill.column === "specialty"),
      false,
    );
  });

  it("ignores unknown (null) values and records the rest as facts", () => {
    const plan = planLeadFill(emptyLead, extraction({ city: null, gender: null, age: null }));
    const keys = plan.facts.map((fact) => fact.fieldKey);
    assert.equal(keys.includes("city"), false);
    assert.equal(keys.includes("age"), false);
    assert.equal(keys.includes("key_findings"), true);
    assert.equal(keys.includes("condition_summary"), true);
    assert.equal(
      plan.fills.some((fill) => fill.column === "city" || fill.column === "gender"),
      false,
    );
  });
});

describe("helpers", () => {
  it("splits names and compares values", () => {
    assert.deepEqual(splitFullName(" Test   Patient Name "), {
      first: "Test",
      last: "Patient Name",
    });
    assert.deepEqual(splitFullName("Single"), { first: "Single", last: null });
    assert.equal(sameValue("Muscat ", "muscat"), true);
  });

  it("maps urgency and decides which text is worth reading", () => {
    assert.equal(urgencyToPriority("moderate"), "medium");
    assert.equal(urgencyToPriority("critical"), "critical");
    assert.equal(isTextWorthReading("Hello"), false);
    assert.equal(
      isTextWorthReading("My father has knee pain for two years, we live in Muscat"),
      true,
    );
  });
});

describe("report JSON validation", () => {
  it("accepts a valid report and clips or clamps values instead of failing", () => {
    const result = validateModelJson(
      JSON.stringify({
        ...extraction(),
        age: 54.6,
        score: 140,
        city: "   ",
        key_findings: ["  Osteophytes  ", "", "x".repeat(3000)],
        possible_treatments: ["a", "b", "c", "d", "e", "f"],
      }),
      reportExtractionSchema,
    );
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.data.age, 55);
    assert.equal(result.data.score, 100);
    assert.equal(result.data.city, null);
    assert.deepEqual(
      result.data.key_findings.map((item) => item.length),
      [11, 2000],
    );
    assert.equal(result.data.possible_treatments.length, 5);
  });

  it("ignores hospital suggestions and rejects unknown urgency", () => {
    const withHospitals = validateModelJson(
      JSON.stringify({ ...extraction(), suggested_hospitals: ["Some Other Hospital"] }),
      reportExtractionSchema,
    );
    assert.equal(withHospitals.ok, true);
    if (withHospitals.ok) assert.equal("suggested_hospitals" in withHospitals.data, false);
    assert.equal(
      validateModelJson(
        JSON.stringify({ ...extraction(), urgency: "urgent" }),
        reportExtractionSchema,
      ).ok,
      false,
    );
    assert.equal(validateModelJson("not json", reportExtractionSchema).ok, false);
  });

  it("keeps the JSON Schema in step with the zod schema", () => {
    assert.deepEqual(
      [...reportExtractionJsonSchema.required].sort(),
      Object.keys(reportExtractionSchema.shape).sort(),
    );
  });
});
