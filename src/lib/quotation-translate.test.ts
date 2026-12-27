import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tidyPatientName } from "./email/hospital-email";
import {
  doctorPhotoPaths,
  newDraft,
  newDraftHospital,
  parseHospitalWording,
  quotationDraftSchema,
  toQuotation,
} from "./quotation-draft";
import { applyTranslations, textsToTranslate } from "./quotation-translate";

const ID = "00000000-0000-4000-8000-000000000001";
const PHOTO = `${ID}/doctor-${ID}.jpg`;
const draftFor = (name: string) =>
  newDraft({ name, country: "Oman", condition: "Knee" }, "2026-12-28");
const KNEE = { Knee: "الركبة" };

describe("filling the other language", () => {
  it("asks for every text that has one language only", () => {
    const draft = draftFor("Adrubi");
    draft.hospitals = [
      newDraftHospital({
        id: ID,
        name: "Sample Hospital",
        city: "Kochi",
        country: "India",
        accreditations: ["JCI"],
        wording: parseHospitalWording({ nameAr: "مستشفى نموذجي" }),
      }),
    ];
    assert.deepEqual(textsToTranslate(draft, {}), {
      toArabic: ["Adrubi", "Knee", "Kochi"],
      toEnglish: [],
    });
  });

  it("puts an Arabic name from the lead on the Arabic side and asks for English", () => {
    const draft = draftFor("محمد");
    assert.deepEqual(draft.patient.name, { en: "", ar: "محمد" });
    assert.deepEqual(textsToTranslate(draft, {}).toEnglish, ["محمد"]);
    const filled = applyTranslations(draft, { arabic: {}, english: { محمد: "Mohammed" } }, {});
    assert.deepEqual(filled.patient.name, { en: "Mohammed", ar: "محمد" });
  });

  it("fills the boxes and asks staff to check what AI wrote", () => {
    const filled = applyTranslations(
      draftFor("Adrubi"),
      { arabic: { ...KNEE, Adrubi: "الدروبي" }, english: {} },
      {},
    );
    assert.ok(quotationDraftSchema.safeParse(filled).success);
    assert.equal(filled.patient.name.ar, "الدروبي");
    assert.equal(filled.review.needed, true);
    assert.deepEqual(filled.review.notes, [
      "Written by AI: Adrubi = الدروبي",
      "Written by AI: Knee = الركبة",
    ]);
  });

  it("never changes Arabic a person typed", () => {
    const draft = draftFor("Adrubi");
    draft.patient.name.ar = "كتبه موظف";
    const made = { arabic: { Adrubi: "الدروبي" }, english: {} };
    assert.equal(applyTranslations(draft, made, {}), draft);
  });

  it("writes the Arabic again when the English of its own text is corrected", () => {
    const written = { ...KNEE, Adrubi: "الدروبي" };
    const draft = draftFor("Al Balushi");
    draft.patient.name.ar = "الدروبي";
    draft.patient.condition.ar = "الركبة";
    assert.deepEqual(textsToTranslate(draft, written).toArabic, ["Al Balushi"]);
    const made = { arabic: { "Al Balushi": "البلوشي" }, english: {} };
    assert.equal(applyTranslations(draft, made, written).patient.name.ar, "البلوشي");
  });
});

describe("the doctor's photo", () => {
  const draftWith = (photoPath: string) => {
    const draft = draftFor("Sample");
    const hospital = newDraftHospital({
      id: ID,
      name: "H",
      city: null,
      country: "India",
      accreditations: [],
      wording: parseHospitalWording({}),
    });
    draft.hospitals = [{ ...hospital, doctor: { ...hospital.doctor, photoPath } }];
    return draft;
  };

  it("shows the photo without giving away where it is stored", () => {
    const draft = draftWith(PHOTO);
    assert.deepEqual(doctorPhotoPaths(draft), [PHOTO]);
    const url = "https://example.com/d.jpg";
    const { doctor } = toQuotation(draft, "Q", { [PHOTO]: { url, credit: null } }).hospitals[0];
    assert.equal(doctor.photoUrl, url);
    assert.ok(!("photoPath" in doctor));
    assert.equal(toQuotation(draft, "Q", {}).hospitals[0].doctor.photoUrl, undefined);
  });

  it("accepts only a doctor's photo as the path", () => {
    assert.ok(quotationDraftSchema.safeParse(draftWith(PHOTO)).success);
    for (const path of ["../secret.jpg", `${ID}/photo-1.jpg`, `${ID}/doctor-x/../a.jpg`]) {
      assert.ok(!quotationDraftSchema.safeParse(draftWith(path)).success, path);
    }
  });
});

describe("patient names", () => {
  it("loses emoji from a WhatsApp profile name, never letters", () => {
    assert.equal(tidyPatientName("Sample Patient😍"), "Sample Patient");
    assert.equal(tidyPatientName("👨‍👩‍👧 sample_patient ❤️"), "Sample Patient");
    assert.equal(tidyPatientName("محمد 🇴🇲"), "محمد");
  });
});
