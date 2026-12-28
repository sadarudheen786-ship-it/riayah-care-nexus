import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withQuotationWords } from "./case-doctor.server";
import { buildTrustPack, reviewsFor, trustPackEventText, type TrustHospital } from "./trust-pack";

const full: TrustHospital = {
  name: { ar: "مستشفى تجريبي", en: "Sample Hospital" },
  city: { ar: "كوتشي", en: "Kochi" },
  accreditations: ["JCI", "NABH"],
  specialties: { ar: ["العظام"], en: ["Orthopaedics"] },
  doctor: {
    name: { ar: "د. تجربة", en: "Dr Sample" },
    specialty: { ar: "جراحة العظام", en: "Orthopaedics" },
    years: 20,
    languages: { ar: "العربية", en: "Arabic" },
  },
  photoPaths: ["a.jpg", "b.png", "c.jpg"],
};
const review = { treatment: "Knee replacement", countryAr: "عُمان", textAr: "تجربة ممتازة" };

describe("the trust pack", () => {
  it("says everything that is saved, and nothing is missing", () => {
    const pack = buildTrustPack({ hospitals: [full], reviews: [review] });
    for (const part of ["مستشفى تجريبي", "JCI، NABH", "د. تجربة", "20", "تجربة ممتازة", "عُمان"]) {
      assert.ok(pack.text.includes(part), part);
    }
    assert.equal(pack.photos.length, 3);
    assert.deepEqual(pack.missing, []);
  });

  it("lists what is missing instead of making it up", () => {
    const empty: TrustHospital = {
      name: { ar: null, en: "Other Hospital" },
      city: { ar: null, en: null },
      accreditations: [],
      specialties: { ar: [], en: [] },
      doctor: null,
      photoPaths: ["x.webp"],
    };
    const { text, missing, photos } = buildTrustPack({ hospitals: [empty], reviews: [] });
    assert.doesNotMatch(text, /الاعتمادات|التخصص|الطبيب:|null|undefined/);
    assert.equal(photos.length, 0);
    for (const what of [/accreditations/, /specialties/, /doctor's name/, /WebP/, /review/]) {
      assert.ok(
        missing.some((m) => what.test(m)),
        String(what),
      );
    }
  });

  it("shares three photos between the hospitals", () => {
    const other = { ...full, name: { ar: "ثاني", en: "Second" }, photoPaths: ["d.jpg"] };
    const { photos } = buildTrustPack({ hospitals: [full, other], reviews: [] });
    assert.deepEqual(
      photos.map((p) => p.path),
      ["a.jpg", "d.jpg", "b.png"],
    );
  });

  it("shows up to two reviews, of the same treatment only", () => {
    const many = [review, review, review, { ...review, treatment: "Heart bypass" }];
    assert.equal(reviewsFor("Knee replacement", many).length, 2);
    assert.equal(reviewsFor("IVF", many).length, 0);
    assert.equal(reviewsFor("", many).length, 0);
  });

  it("takes the doctor from the quotation first, then from the Doctors list", () => {
    assert.equal(withQuotationWords(undefined, undefined), null);
    assert.equal(withQuotationWords(full.doctor ?? undefined, undefined)?.name.en, "Dr Sample");
  });

  it("is written in the timeline", () => {
    assert.equal(trustPackEventText({ event: "sent", photos: 1 }).title, "Trust pack sent");
    assert.equal(trustPackEventText({ event: "sent", photos: 1 }).detail, "1 photo");
  });
});
