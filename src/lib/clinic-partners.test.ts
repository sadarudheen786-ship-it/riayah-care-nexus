import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EMPTY_BRAND, checkBrand } from "./brand";
import {
  countPartners,
  draftOutreach,
  gulfCountry,
  namesPatient,
  outreachProblem,
  partnerKey,
  type PatientReports,
} from "./clinic-partners";

const patient = (
  person: string,
  extraction: unknown,
  more: Partial<PatientReports> = {},
): PatientReports => ({
  person,
  names: [`Test ${person}`],
  country: "Oman",
  reports: [{ type: "medical_report", extraction }],
  ...more,
});

describe("clinic partners", () => {
  it("counts a patient once and joins different spellings", () => {
    const list = countPartners(
      [
        patient("a", {
          current_care: {
            hospital: "Al Example Clinic",
            doctor: "Dr. Khalid Sample",
            city: "Muscat",
          },
          document: { hospital: "Al-Example Clinic L.L.C", doctor: "Khalid Sample" },
          clinical: { specialty: "Orthopaedics" },
        }),
        patient("b", { hospital_or_lab: "AL EXAMPLE CLINIC", specialty: "Orthopaedics" }),
        patient(
          "c",
          { investigation: { facility: "Sample Lab Doha", doctor: null } },
          { country: null },
        ),
      ],
      [],
    );
    assert.deepEqual(
      list.map((p) => [p.key, p.country, p.city, p.patients]),
      [
        ["clinic:alexample clinic", "Oman", "Muscat", 2],
        ["doctor:khalid sample", "Oman", "Muscat", 1],
        ["clinic:sample lab doha", "Qatar", null, 1],
      ],
    );
    assert.equal(list[0].specialty, "Orthopaedics");
    assert.equal(partnerKey("doctor", "د. خالد"), partnerKey("doctor", "الدكتور خالد"));
  });
  it("leaves out hospitals in India, partners, ourselves and the patient", () => {
    const list = countPartners(
      [
        patient("a", { current_care: { hospital: "Test Medcity", doctor: "Dr Other Person" } }),
        patient("b", {
          current_care: { hospital: "Example Hospital Kochi", doctor: "Dr Some One" },
        }),
        patient("c", { document: { hospital: "Riayahcare", doctor: "Test c" } }),
        patient("d", { current_care: { hospital: "Not mentioned", doctor: "N/A" } }),
        patient("e", { hospital_or_lab: "Example Praxis" }, { country: "Germany" }),
        patient("f", null),
      ],
      ["Test Medcity"],
    );
    assert.deepEqual(list, []);
  });
  it("knows the Gulf countries by country and city", () => {
    assert.equal(gulfCountry("united arab emirates"), "UAE");
    assert.equal(gulfCountry(null, "مسقط"), "Oman");
    assert.equal(gulfCountry("India"), null);
  });
  it("drafts both messages without prices, promises or anything our own check finds", () => {
    const company = { ...EMPTY_BRAND, nameEn: "Riayahcare", nameAr: "رعاية" };
    for (const kind of ["clinic", "doctor"] as const) {
      const draft = draftOutreach(
        { kind, name: kind === "doctor" ? "Dr. Khalid Sample" : "Example Clinic" },
        company,
      );
      for (const text of [draft.email, draft.whatsapp]) {
        assert.equal(outreachProblem(text), null);
        assert.deepEqual(checkBrand(text, company), []);
        assert.match(text, /Riayahcare/);
        assert.match(text, /[\u0600-\u06ff]/);
        assert.match(text, /coordinat/);
        assert.doesNotMatch(text, /Dr\. Dr/);
      }
    }
  });
  it("refuses a price, a promise, a case number and a patient's name", () => {
    assert.match(outreachProblem("From 500 OMR")!, /price/);
    assert.match(outreachProblem("We guarantee it")!, /promises/);
    assert.match(outreachProblem("About RC-TEST0007")!, /case/);
    assert.ok(outreachProblem(" "));
    assert.equal(namesPatient("Thank you for sending Test  Patient to us", ["Test Patient"]), true);
    assert.equal(namesPatient("Thank you for your test", ["Test", "Test Patient"]), false);
  });
});
