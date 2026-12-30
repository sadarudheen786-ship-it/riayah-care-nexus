/** The quotation checker. Made-up data only. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkQuotation, differentNumbers, numbersIn, type CheckFacts } from "./quotation-check";
import {
  newDraft,
  newDraftHospital,
  parseHospitalWording,
  toQuotation,
  type QuotationDraft,
} from "./quotation-draft";

const ID = "00000000-0000-4000-8000-000000000001";
const TODAY = "2026-12-30";
const facts = (hospital: Partial<CheckFacts["hospitals"][number]> = {}): CheckFacts => ({
  today: TODAY,
  rates: { USD: 1, OMR: 2.6008, AED: 0.2723, SAR: 0.2667, INR: 0.0111, KWD: 3.25 },
  hospitals: [
    {
      id: ID,
      name: { en: "Sample Hospital", ar: "مستشفى نموذجي" },
      emails: ["Package Rs 2,50,000 to 3 lakh. Evaluation USD 100."],
      newestEmailAt: "2026-12-29T10:00:00Z",
      doctors: ["Dr. Arun Nair"],
      ...hospital,
    },
  ],
});
/** Rs 250,000 = OMR 1,067, Rs 300,000 = OMR 1,281, USD 100 = OMR 39 (rounded up). */
function good(change: (draft: QuotationDraft) => void = () => {}): QuotationDraft {
  const draft = newDraft({ name: "Sample", country: "Oman", condition: "Knee" }, TODAY);
  draft.hospitals = [
    {
      ...newDraftHospital({
        id: ID,
        name: "Sample Hospital",
        city: "Kochi",
        country: "India",
        accreditations: [],
        wording: parseHospitalWording({ nameAr: "مستشفى نموذجي" }),
      }),
      evaluationCost: { kind: "fixed", amount: 39 },
      treatmentCost: { kind: "range", low: 1067, high: 1281 },
      inclusions: [{ en: "Room for 5 days", ar: "غرفة لمدة ٥ أيام" }],
    },
  ];
  draft.hospitals[0].doctor.name = { en: "Dr Arun Nair", ar: "د. أرون ناير" };
  draft.quoted = [
    {
      hospitalId: ID,
      evaluation: { low: 100, high: 100, currency: "USD" },
      treatment: { low: 250_000, high: 300_000, currency: "INR" },
      doctor: "Dr. Arun Nair",
      readAt: "2026-12-29T11:00:00Z",
    },
  ];
  change(draft);
  return draft;
}
const keys = (draft: QuotationDraft, known = facts()) =>
  checkQuotation(draft, known).map((p) => p.key.split(":").slice(0, 2).join(":"));

describe("the quotation checker", () => {
  it("finds nothing in a correct quotation", () => {
    assert.deepEqual(checkQuotation(good(), facts()), []);
  });

  it("compares amounts with what was read, and else with the email's own numbers", () => {
    const wrong = (d: QuotationDraft) => {
      d.hospitals[0].treatmentCost = { kind: "range", low: 1067, high: 1181 };
    };
    assert.deepEqual(keys(good(wrong)), ["amount:treatment"]);
    const unread = (d: QuotationDraft) => {
      d.quoted = [];
    };
    assert.deepEqual(keys(good(unread)), []);
    assert.deepEqual(
      keys(
        good((d) => {
          unread(d);
          wrong(d);
        }),
      ),
      ["amount:treatment"],
    );
    const [problem] = checkQuotation(good(unread), facts({ emails: [], newestEmailAt: null }));
    assert.match(problem.text, /no reply from the hospital/);
    assert.equal(
      keys(good((d) => void (d.hospitals[0].treatmentCost = { kind: "after_evaluation" })))[0],
      "amount:treatment",
    );
  });

  it("notices that the hospital wrote again", () => {
    assert.match(keys(good(), facts({ newestEmailAt: "2026-12-30T09:00:00Z" }))[0], /^newer/);
  });

  it("wants today's rate, and offers it", () => {
    const old = good((d) => void (d.exchangeRate.asOf = "2026-12-28"));
    assert.deepEqual(checkQuotation(old, facts())[0].fix, {
      kind: "rate",
      usdPerUnit: 2.6008,
      asOf: TODAY,
    });
    const wrong = good((d) => void (d.exchangeRate.usdPerUnit = 2.4));
    assert.match(checkQuotation(wrong, facts())[0].text, /1 OMR is 2.6008/);
  });

  it("compares the names with the hospital's profile and reply", () => {
    assert.deepEqual(
      keys(good((d) => void (d.hospitals[0].name = { en: "Simple Hospital", ar: "آخر" }))),
      [`hospital:${ID}`, `hospital-ar:${ID}`],
    );
    assert.deepEqual(keys(good(), facts({ name: null })), [`hospital:${ID}`]);
    assert.deepEqual(keys(good((d) => void (d.hospitals[0].doctor.name.en = "Dr. Other"))), [
      `doctor:${ID}`,
    ]);
    // Saved with a typing mistake, so the wrong name stands in the list too, but later.
    const typo = good((d) => {
      d.quoted[0].doctor = null;
      d.hospitals[0].doctor.name.en = "Dr Arun Nayr";
    });
    const both = facts({ doctors: ["Dr. Arun Nair", "Dr Arun Nayr"] });
    assert.deepEqual(keys(typo, both), [`doctor:${ID}`]);
    const right = good((d) => void (d.quoted[0].doctor = null));
    assert.deepEqual(keys(right, both), []);
  });

  it("compares the numbers of both languages", () => {
    assert.deepEqual(numbersIn("Rs 2,50,000 for L4-L5, 3D, 24/7, 10 mg"), ["10", "250000"]);
    assert.deepEqual(numbersIn("٢٬٥٠٠ و ٣٫٥"), ["2500", "3.5"]);
    assert.deepEqual(differentNumbers({ en: "2 days", ar: "يومان" }), []);
    assert.deepEqual(differentNumbers({ en: "Room for 5 days", ar: "غرفة لمدة 6 أيام" }), [
      "5",
      "6",
    ]);
    const draft = good((d) => void (d.hospitals[0].inclusions[0].ar = "غرفة لمدة ٧ أيام"));
    assert.deepEqual(keys(draft), [`numbers:${ID}`]);
  });

  it("finds a fee of our own in both languages", () => {
    for (const item of [
      { en: "Riayahcare service fee", ar: "رسوم" },
      { en: "Commission", ar: "نسبة" },
      { en: "Other", ar: "رسوم الخدمة" },
    ]) {
      assert.deepEqual(keys(good((d) => void (d.hospitals[0].exclusions = [item]))), [`fee:${ID}`]);
    }
    const nursing = { en: "Nursing and surgeon's fees", ar: "أتعاب الجراح والتمريض" };
    assert.deepEqual(keys(good((d) => void (d.hospitals[0].inclusions = [nursing]))), []);
  });

  it("never lets an expired quotation pass", () => {
    const [problem] = checkQuotation(
      good((d) => void (d.validUntil = "2026-12-29")),
      facts(),
    );
    assert.equal(problem.key, "expired");
    assert.equal(problem.isFinal, true);
  });

  it("keeps what was read away from the patient", () => {
    const text = JSON.stringify(toQuotation(good(), "Q-1", {}));
    assert.doesNotMatch(text, /quoted|250000/);
  });
});
