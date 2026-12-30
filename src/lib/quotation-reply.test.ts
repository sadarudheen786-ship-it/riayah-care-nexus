import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  missingItems,
  newDraft,
  newDraftHospital,
  parseHospitalWording,
  quotationDraftSchema,
  REVIEW_GAP,
  toQuotation,
} from "./quotation-draft";
import {
  applyReplies,
  currencyCode,
  FIXED_USD_RATES,
  hasNewPhoto,
  hospitalReplySchema,
  mentionsNumber,
  NO_EMAIL_REPLY,
  replyParts,
  textsNeedingArabic,
  type HospitalReply,
  type ReadReplies,
  type ReadReply,
} from "./quotation-reply";

const both = (en: string) => ({ en, ar: "نص" });
const none = { low: null, high: null };
const PROFILE = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Sample Hospital",
  city: "Kochi",
  country: "India",
  accreditations: ["JCI"],
  wording: parseHospitalWording({}),
};
const SOURCE = "Package USD 6,000 to 7,500. Evaluation USD 300. Stay 5 days, 14 days in India.";
const reply = (part: Record<string, unknown> = {}): HospitalReply =>
  hospitalReplySchema.parse({
    has_quotation: true,
    treatment_plan: both("Total knee replacement"),
    doctor_name: both("Dr. Sample"),
    doctor_specialty: both("Orthopaedic surgeon"),
    doctor_experience_years: 18,
    doctor_languages: both("English"),
    doctor_bio: null,
    hospital_stay_days: { low: 5, high: 5 },
    india_stay_days: { low: 14, high: 14 },
    evaluation_cost: { low: 300, high: 300, currency: "USD" },
    treatment_cost: { low: 6000, high: 7500, currency: "USD" },
    cost_only_after_evaluation: false,
    included: [both("Surgery")],
    not_included: [],
    extra_stay: null,
    deposit_and_payment: null,
    notes_for_patient: [],
    notes_for_staff: [],
    ...part,
  });
const read = (part: Partial<ReadReply> = {}, all: Partial<ReadReplies> = {}): ReadReplies => ({
  replies: [
    {
      profile: PROFILE,
      earlier: null,
      doctorPhotos: [],
      foundPhoto: null,
      reply: reply(),
      rates: { ...FIXED_USD_RATES, INR: 0.0108 },
      readAt: "2026-12-27T08:00:00Z",
      notes: [],
      source: SOURCE,
      hasFiles: false,
      ...part,
    },
  ],
  arabic: {
    Sample: "نموذج",
    Knee: "الركبة",
    "Sample Hospital": "مستشفى نموذجي",
    Kochi: "كوتشي",
  },
  photos: {},
  exchangeRate: null,
  problems: [],
  ...all,
});
const start = () => newDraft({ name: "Sample", country: "Oman", condition: "Knee" }, "2026-12-27");

describe("filling a quotation from a hospital's reply", () => {
  it("fills everything, so only the check is left", () => {
    const draft = applyReplies(start(), read());
    assert.ok(quotationDraftSchema.safeParse(draft).success);
    assert.deepEqual(missingItems(draft), [REVIEW_GAP]);
    const [hospital] = draft.hospitals;
    // 6000 / 2.6008 = 2306.98 and 7500 / 2.6008 = 2883.73, rounded up.
    assert.deepEqual(hospital.treatmentCost, { kind: "range", low: 2307, high: 2884 });
    assert.deepEqual(hospital.evaluationCost, { kind: "fixed", amount: 116 });
    assert.deepEqual(hospital.stayInHospital, { low: 5 });
    assert.equal(hospital.name.ar, "مستشفى نموذجي");
    assert.ok(draft.review.notes.some((n) => n.includes("USD 6,000–7,500 = 2,307–2,884 OMR")));
  });

  it("never shows staff notes in the patient's document", () => {
    const quotation = toQuotation(applyReplies(start(), read()), "Q-1", {});
    assert.ok(!("review" in quotation));
    assert.ok(!JSON.stringify(quotation).includes("the hospital wrote"));
  });

  it("leaves a price empty when the hospital's email does not have it", () => {
    const wrong = { treatment_cost: { low: 4000, high: 4000, currency: "USD" } };
    const draft = applyReplies(start(), read({ reply: reply(wrong) }));
    assert.deepEqual(draft.hospitals[0].treatmentCost, { kind: "range", low: 0, high: 0 });
    assert.ok(draft.review.notes.some((n) => n.includes("Type it yourself")));
  });

  it("takes a price from an attached file, but asks staff to compare it", () => {
    const wrong = { treatment_cost: { low: 4000, high: 4000, currency: "USD" } };
    const draft = applyReplies(start(), read({ reply: reply(wrong), hasFiles: true }));
    assert.deepEqual(draft.hospitals[0].treatmentCost, { kind: "fixed", amount: 1538 });
    assert.ok(draft.review.notes.some((n) => n.includes("attached file")));
  });

  it("converts rupees, and leaves a currency without a rate to staff", () => {
    const inr = { treatment_cost: { low: 250000, high: 250000, currency: "Rs." } };
    const source = "Total Rs. 2,50,000. USD 300 evaluation";
    const converted = applyReplies(start(), read({ reply: reply(inr), source }));
    assert.deepEqual(converted.hospitals[0].treatmentCost, { kind: "fixed", amount: 1039 });
    const unknown = applyReplies(
      start(),
      read({ reply: reply(inr), source, rates: FIXED_USD_RATES }),
    );
    assert.deepEqual(unknown.hospitals[0].treatmentCost, { kind: "range", low: 0, high: 0 });
    assert.ok(unknown.review.notes.some((n) => n.includes("INR 250,000. Type the amount in OMR")));
  });

  it("never overwrites what staff typed", () => {
    const draft = start();
    draft.hospitals = [
      {
        ...newDraftHospital(PROFILE),
        treatmentPlan: { en: "Typed plan", ar: "" },
        treatmentCost: { kind: "fixed", amount: 999 },
        stayInIndia: { low: 20 },
      },
    ];
    const [hospital] = applyReplies(draft, read()).hospitals;
    assert.equal(hospital.treatmentPlan.en, "Typed plan");
    assert.deepEqual(hospital.treatmentCost, { kind: "fixed", amount: 999 });
    assert.deepEqual(hospital.stayInIndia, { low: 20 });
    assert.equal(hospital.doctor.name.en, "Dr. Sample");
  });

  it("does not mix a new doctor with the details of an earlier one", () => {
    const earlier = {
      ...newDraftHospital(PROFILE),
      doctor: {
        name: both("Dr. Earlier"),
        specialty: both("Cardiologist"),
        yearsOfExperience: 30,
        languages: both("Hindi"),
        bio: both("Heart expert"),
      },
    };
    const partial = { doctor_experience_years: null, doctor_languages: null };
    const changed = applyReplies(start(), read({ earlier, reply: reply(partial) })).hospitals[0];
    assert.equal(changed.doctor.name.en, "Dr. Sample");
    assert.equal(changed.doctor.yearsOfExperience, 0);
    assert.equal(changed.doctor.bio.en, "");
    const kept = applyReplies(start(), read({ earlier, reply: reply({ doctor_name: null }) }));
    assert.equal(kept.hospitals[0].doctor.name.en, "Dr. Earlier");
    assert.ok(kept.review.notes.some((n) => n.includes("last quotation")));
  });

  it("uses the photo of the same doctor from an earlier quotation, never another's", () => {
    const path = `${PROFILE.id}/doctor-${PROFILE.id}.jpg`;
    const photo = (name: string) =>
      applyReplies(start(), read({ doctorPhotos: [{ name, path }] })).hospitals[0].doctor.photoPath;
    assert.equal(photo("dr sample"), path);
    assert.equal(photo("Dr. Other"), undefined);
    assert.equal(photo(""), undefined);
  });

  it("stores a photo from the hospital's file only for a doctor without one", () => {
    const [found] = read({ foundPhoto: "abcd" }).replies;
    assert.equal(hasNewPhoto(found), true);
    assert.equal(hasNewPhoto({ ...found, doctorPhotos: [{ name: "Sample", path: "p" }] }), false);
    assert.equal(hasNewPhoto({ ...found, reply: reply({ doctor_name: null }) }), false);
    assert.equal(hasNewPhoto({ ...found, foundPhoto: null }), false);
  });

  it("keeps commissions, links and phone numbers out of patient texts", () => {
    const parsed = reply({
      included: [both("Surgery"), both("10% referral fee for Riayahcare"), both("Commission")],
      deposit_and_payment: both("Pay 30% at https://pay.example.com or +91 98765 43210"),
    });
    assert.deepEqual(parsed.included, [both("Surgery")]);
    assert.equal(parsed.deposit_and_payment?.en, "Pay 30% at or");
  });

  it("writes text in capitals normally, but keeps abbreviations", () => {
    const plan = (en: string) => reply({ treatment_plan: both(en) }).treatment_plan?.en;
    assert.equal(plan("MEDICAL MANAGEMENT"), "Medical management");
    assert.equal(plan("CABG"), "CABG");
    assert.equal(plan("Bypass surgery (CABG)"), "Bypass surgery (CABG)");
  });

  it("reads the reply in parts that together have every field once", () => {
    const fields = Object.values(replyParts).flatMap((part) => part.jsonSchema.required);
    assert.deepEqual([...fields].sort(), Object.keys(hospitalReplySchema.shape).sort());
  });

  it("asks staff when the file seems to be another patient's", () => {
    const asked = (patient_name: string | null, mine: string) => {
      const draft = newDraft({ name: mine, country: "Oman", condition: "Knee" }, "2026-12-27");
      const filled = applyReplies(draft, read({ reply: reply({ patient_name }) }));
      return filled.review.notes.some((note) => note.includes("same person"));
    };
    assert.equal(asked("SALIM NASSER", "Ahmed Khalid"), true);
    assert.equal(asked("MR. HUSSIEN NASSER", "Hussain Naser"), false);
    assert.equal(asked(null, "Ahmed Khalid"), false);
    assert.equal(asked("Salim Nasser", ""), false);
  });

  it("keeps unchecked notes when a second hospital's file is read", () => {
    const first = applyReplies(start(), read({ notes: ["first note"] }));
    const second = applyReplies(first, read({ notes: ["second note"] }));
    const has = (text: string) => second.review.notes.filter((n) => n.includes(text)).length;
    assert.deepEqual([has("first note"), has("second note")], [1, 1]);
  });

  it("no longer says that nobody replied once a file has been read", () => {
    const none = applyReplies(start(), { ...read(), replies: [], problems: [NO_EMAIL_REPLY] });
    assert.deepEqual(none.review.notes, [NO_EMAIL_REPLY]);
    assert.ok(!applyReplies(none, read()).review.notes.includes(NO_EMAIL_REPLY));
  });

  it("shows staff what the hospital asks for", () => {
    const filled = applyReplies(
      start(),
      read({ reply: reply({ hospital_questions: ["A recent ECG"] }) }),
    );
    assert.ok(filled.review.notes.some((n) => n.endsWith("The hospital asks: A recent ECG")));
  });

  it("splits items written on one line, when both languages have as many", () => {
    const line = { en: "surgery, bed (single, AC), medicines", ar: "الجراحة، سرير، الأدوية" };
    assert.deepEqual(
      reply({ included: [line] }).included.map((item) => item.en),
      ["Surgery", "Bed (single, AC)", "Medicines"],
    );
    const uneven = { en: "Surgery, implant", ar: "الجراحة" };
    assert.deepEqual(reply({ included: [uneven] }).included, [uneven]);
    const price = { en: "Tests up to 1,000", ar: "فحوصات" };
    assert.deepEqual(reply({ included: [price] }).included, [price]);
  });

  it("uses today's rate only when the quotation has none", () => {
    const exchangeRate = { usdPerUnit: 3.208, asOf: "2026-12-28" };
    const kuwait = newDraft({ name: "S", country: "Kuwait", condition: "K" }, "2026-12-27");
    assert.equal(applyReplies(kuwait, read({}, { exchangeRate })).exchangeRate.usdPerUnit, 3.208);
    assert.equal(applyReplies(start(), read({}, { exchangeRate })).exchangeRate.usdPerUnit, 2.6008);
  });

  it("asks Arabic only for texts that have none", () => {
    assert.deepEqual(textsNeedingArabic(start(), [PROFILE]), [
      "Sample",
      "Knee",
      "Sample Hospital",
      "Kochi",
    ]);
  });
});

describe("numbers in a hospital's text", () => {
  it("finds a number however it is written", () => {
    for (const text of ["Rs 2,50,000/-", "2.5 lakhs", "INR 250000", "250k"]) {
      assert.ok(mentionsNumber(text, 250000), text);
    }
    assert.ok(mentionsNumber("USD5,500.00 all inclusive", 5500));
    assert.ok(!mentionsNumber("USD 5,500", 550));
    assert.ok(!mentionsNumber("USD 5,500", 5000));
  });

  it("knows the usual names of currencies, and no others", () => {
    assert.equal(currencyCode("US$"), "USD");
    assert.equal(currencyCode("rs."), "INR");
    assert.equal(currencyCode("Dhs"), "AED");
    assert.equal(currencyCode("points"), null);
    assert.equal(currencyCode(null), null);
  });
});
