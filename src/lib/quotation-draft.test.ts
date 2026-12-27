import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addDays,
  missingItems,
  newDraft,
  newDraftHospital,
  parseHospitalWording,
  quotationDraftSchema,
  toQuotation,
  type DraftHospital,
} from "./quotation-draft";

const both = (text: string) => ({ en: text, ar: "نص" });
const PROFILE = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Sample Hospital",
  city: "Kochi",
  country: "India",
  accreditations: ["JCI"],
  wording: parseHospitalWording({ nameAr: "مستشفى نموذجي", cityAr: "كوتشي" }),
};
const filled = (): DraftHospital => ({
  ...newDraftHospital(PROFILE),
  doctor: {
    name: both("Dr. Sample"),
    specialty: both("Surgeon"),
    yearsOfExperience: 12,
    languages: both("English"),
    bio: { en: "", ar: "" },
  },
  treatmentPlan: both("Plan"),
  stayInHospital: { low: 4, high: 5 },
  stayInIndia: { low: 14 },
  evaluationCost: { kind: "fixed", amount: 90 },
  treatmentCost: { kind: "after_evaluation" },
  inclusions: [both("Consultation")],
});
const complete = () => {
  const draft = newDraft({ name: "Sample", country: "Oman", condition: "Knee" }, "2026-12-27");
  draft.patient.name.ar = "نموذج";
  draft.patient.condition.ar = "الركبة";
  draft.hospitals = [filled()];
  return draft;
};

describe("quotation draft", () => {
  it("starts from the lead, with the country's Arabic name, currency and rate", () => {
    const draft = newDraft(
      { name: "Sample", country: "Saudi Arabia", condition: null },
      "2026-12-27",
    );
    assert.equal(draft.patient.country.ar, "المملكة العربية السعودية");
    assert.equal(draft.currency, "SAR");
    assert.equal(draft.primaryLanguage, "ar");
    assert.ok(draft.preparedBy.en && draft.preparedBy.ar);
    assert.equal(draft.exchangeRate.usdPerUnit, 0.2667);
    assert.equal(draft.validUntil, "2027-01-26");
    assert.ok(quotationDraftSchema.safeParse(draft).success);
  });

  it("starts English first for a country outside the list", () => {
    const draft = newDraft({ name: null, country: "Germany", condition: null }, "2026-12-27");
    assert.equal(draft.primaryLanguage, "en");
  });

  it("still opens a quotation saved before the newer fields, unchanged for the patient", () => {
    const { primaryLanguage: _p, preparedBy: _b, hospitals, ...rest } = complete();
    const old = {
      ...rest,
      hospitals: hospitals.map(({ extraStay: _e, paymentPolicy: _m, ...h }) => h),
    };
    const draft = quotationDraftSchema.parse(old);
    assert.deepEqual(missingItems(draft), []);
    const quotation = toQuotation(draft, "Q-RC-2026-0001", {});
    assert.equal(quotation.primaryLanguage, "en");
    assert.equal(quotation.preparedBy, undefined);
    assert.deepEqual(quotation.hospitals[0].extraStay, { en: "", ar: "" });
  });

  it("adds days across a year end", () => {
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  });

  it("reuses doctor and inclusions of an earlier quotation, never the patient's part", () => {
    const next = newDraftHospital(PROFILE, {
      ...filled(),
      notes: [both("About one patient")],
      extraStay: both("USD 50 per day"),
      paymentPolicy: both("30% deposit"),
    });
    assert.deepEqual(next.paymentPolicy, both("30% deposit"));
    assert.equal(next.extraStay.en, "");
    assert.equal(next.doctor.name.en, "Dr. Sample");
    assert.deepEqual(next.inclusions, [both("Consultation")]);
    assert.equal(next.treatmentPlan.en, "");
    assert.deepEqual(next.evaluationCost, { kind: "fixed", amount: 0 });
    assert.equal(next.stayInIndia.low, 0);
    assert.ok(!JSON.stringify(next).includes("About one patient"));
  });

  it("drops any fee or unknown field before it is stored", () => {
    const parsed = quotationDraftSchema.parse({ ...complete(), riayahServiceFee: 100 });
    assert.ok(!("riayahServiceFee" in parsed));
  });

  it("ignores broken hospital wording", () => {
    assert.equal(parseHospitalWording({ pageUrl: "javascript:alert(1)" }).pageUrl, "");
    assert.deepEqual(parseHospitalWording(null).centres, []);
  });
});

describe("missingItems", () => {
  it("is empty for a complete quotation", () => {
    assert.deepEqual(missingItems(complete()), []);
  });

  it("names what is missing", () => {
    const draft = complete();
    draft.patient.name.ar = " ";
    draft.exchangeRate.usdPerUnit = 0;
    draft.hospitals[0].treatmentCost = { kind: "range", low: 300, high: 200 };
    draft.hospitals[0].about = { en: "Only English", ar: "" };
    draft.hospitals[0].extraStay = { en: "USD 50 per day", ar: "" };
    assert.deepEqual(missingItems(draft), [
      "Patient name (Arabic)",
      "Exchange rate",
      "Hospital 1: about (Arabic)",
      'Hospital 1: treatment cost: "from" is higher than "to"',
      "Hospital 1: extra stay (Arabic)",
    ]);
  });

  it("asks for a hospital", () => {
    const draft = { ...complete(), hospitals: [] };
    assert.deepEqual(missingItems(draft), ["At least one hospital"]);
  });
});

describe("toQuotation", () => {
  it("adds the photo and is not marked as a sample", () => {
    const quotation = toQuotation(complete(), "Q-RC-2026-0002", {
      [PROFILE.id]: { url: "https://example.com/a.jpg", credit: null },
    });
    assert.equal(quotation.hospitals[0].photoUrl, "https://example.com/a.jpg");
    assert.equal(quotation.isSample, undefined);
    assert.equal(quotation.primaryLanguage, "ar");
    assert.ok(quotation.preparedBy?.name.ar);
    assert.equal(quotation.number, "Q-RC-2026-0002");
  });
});

describe("halal food and prayer room", () => {
  const profile = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Sample Hospital",
    city: "Kochi",
    country: "India",
    accreditations: [],
  };
  it("are not marked unless the hospital's page says so", () => {
    const hospital = newDraftHospital({
      ...profile,
      wording: parseHospitalWording({ nameAr: "" }),
    });
    assert.equal(hospital.halalFood, undefined);
    assert.equal(hospital.prayerRoom, undefined);
  });
  it("go from the hospital's page to its quotation", () => {
    const wording = parseHospitalWording({ halal_food: true, prayer_room: true });
    const hospital = newDraftHospital({ ...profile, wording });
    assert.deepEqual([hospital.halalFood, hospital.prayerRoom], [true, true]);
  });
});
