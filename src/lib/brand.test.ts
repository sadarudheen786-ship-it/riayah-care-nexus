import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EMPTY_BRAND, checkBrand, misspelledName, readBrand, type Brand } from "./brand";
import {
  PACK_KIT,
  brandFileType,
  colourDistance,
  colourIssue,
  designIssues,
  kitSchema,
  mainColours,
  readKit,
} from "./brand-kit";

const brand: Brand = {
  ...EMPTY_BRAND,
  nameEn: "RiayahCare",
  nameAr: "رعاية كير",
  taglineEn: "With you at every step",
  taglineAr: "معكم في كل خطوة",
  use: ["with you", "سلامتكم"],
  never: ["cheap", "زبون"],
};
const whats = (text: string, own: Brand | null = brand) => checkBrand(text, own).map((w) => w.what);

describe("brand voice guard", () => {
  it("does nothing while the setting is empty", () => {
    assert.equal(readBrand(null), null);
    assert.equal(readBrand(EMPTY_BRAND), null);
    assert.deepEqual(checkBrand("CHEAP!!! We guarantee it", null), []);
    assert.deepEqual(readBrand(brand), brand);
  });
  it("finds the name in a wrong spelling, and leaves the right one alone", () => {
    for (const wrong of ["Riayah Care", "Riyahcare", "riayahcare", "RiyahCare", "Riayahcare"]) {
      assert.equal(misspelledName(`Hello from ${wrong}, we are here`, "RiayahCare"), wrong);
    }
    for (const fine of [
      "The RiayahCare team is here",
      "Hello, care for you",
      "See www.riayahcare.com or info@riayahcare.com #riayahcare",
    ]) {
      assert.equal(misspelledName(fine, "RiayahCare"), null, fine);
    }
    assert.equal(misspelledName("حياكم الله في رعايه كير", "رعاية كير"), "رعايه كير");
    assert.equal(misspelledName("حياكم الله في رعاية كير", "رعاية كير"), null);
    // "رعاية" alone is also the word "care".
    assert.equal(misspelledName("نوفر لكم رعايتكم الصحية", "رعاية"), null);
  });
  it("finds a changed tagline and words never to use, with a fix", () => {
    assert.deepEqual(whats("RiayahCare. With you at every step"), []);
    assert.deepEqual(whats("RiayahCare. With you in every step"), ["The tagline was changed"]);
    const [warning] = checkBrand("A cheap trip", brand);
    assert.match(warning.what, /cheap/);
    assert.equal(warning.fix, "Take it out. Words you like: “with you”.");
    assert.equal(whats("حياك يا الزبون").length, 1);
    assert.deepEqual(whats("Cheaper words are not this word"), []);
  });
  it("finds pressure, promises and words that are not from the Gulf", () => {
    assert.deepEqual(whats("Special offer, book now!"), ["It sounds pushy"]);
    assert.deepEqual(whats("نضمن لكم الشفاء التام"), ["It sounds like a promise of a result"]);
    assert.deepEqual(whats("We cannot promise a result"), []);
    const [gulf] = checkBrand("عايزين نعرف متى يناسبكم", brand);
    assert.match(gulf.what, /not Gulf Arabic/);
    assert.equal(gulf.fix, "Say “تبون”.");
    assert.deepEqual(whats("حياكم الله، متى يناسبكم نتكلم؟ إذا تحبون نتصل عليكم الحين."), []);
  });
});

describe("brand kit", () => {
  it("has a pack that the kit accepts", () => {
    const folder = new URL("../assets/brand-pack/", import.meta.url);
    const files = readdirSync(folder);
    assert.equal(files.length, 7);
    for (const file of files) {
      assert.equal(brandFileType(readFileSync(new URL(file, folder))), "image/svg+xml", file);
    }
    assert.deepEqual(readKit(PACK_KIT), PACK_KIT);
  });

  const bytes = (text: string) => new TextEncoder().encode(text);
  const kit = kitSchema.parse({
    colours: [
      { name: "Dark green", hex: "0E5F56" },
      { name: "Gold", hex: "#d1a64c" },
    ],
    fonts: [],
  });
  it("knows a file by its content and refuses a drawing with a program in it", () => {
    assert.equal(brandFileType(bytes('<svg xmlns="x"><path/></svg>')), "image/svg+xml");
    assert.equal(brandFileType(bytes("<svg><script>1</script></svg>")), null);
    assert.equal(brandFileType(bytes('<svg onload="x()"></svg>')), null);
    assert.equal(brandFileType(bytes("<html><svg></svg></html>")), null);
    assert.equal(brandFileType(bytes("%PDF-1.7")), "application/pdf");
    assert.equal(brandFileType(new Uint8Array([0xff, 0xd8, 0xff, 0])), "image/jpeg");
  });
  it("wants real colours", () => {
    assert.equal(kit.colours[0].hex, "#0e5f56");
    assert.equal(
      kitSchema.safeParse({ colours: [{ name: "x", hex: "green" }], fonts: [] }).success,
      false,
    );
  });
  it("measures the main colours and compares them with the kit", () => {
    const pixels = [
      ...Array.from({ length: 60 }, () => [14, 95, 86, 255]),
      ...Array.from({ length: 40 }, () => [255, 255, 255, 255]),
    ].flat();
    const main = mainColours(pixels);
    assert.deepEqual(main, [
      { hex: "#0e5f56", share: 0.6 },
      { hex: "#ffffff", share: 0.4 },
    ]);
    assert.equal(colourIssue(main, kit), null);
    assert.match(colourIssue([{ hex: "#e01020", share: 1 }], kit)!, /#e01020 is not in the kit/);
    assert.match(colourIssue([{ hex: "#ffffff", share: 1 }], kit)!, /None of the brand colours/);
    assert.equal(colourIssue([{ hex: "#e01020", share: 1 }], { colours: [], fonts: [] }), null);
    assert.equal(colourDistance("#0e5f56", "#0e5f56"), 0);
  });
  it("answers with a short list, or nothing when it looks right", () => {
    const fine = { has_logo: true, logo_problem: "none", text_readable: true, text_problem: null };
    assert.deepEqual(designIssues(fine, null), []);
    assert.deepEqual(designIssues({ ...fine, has_logo: false, text_readable: false }, "Colour."), [
      "Our logo is not on it.",
      "Colour.",
      "The text is hard to read.",
    ]);
  });
});
