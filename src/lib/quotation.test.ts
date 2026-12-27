import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatDays,
  formatPrice,
  formatQuotationDate,
  formatRate,
  packIntoPages,
  whatsappLink,
} from "./quotation";

describe("quotation prices", () => {
  it("shows a range in the patient's currency with USD", () => {
    assert.deepEqual(formatPrice({ kind: "range", low: 250, high: 300 }, "OMR", 2.6), {
      local: "250–300 OMR",
      usd: "≈ USD 650–780",
    });
  });

  it("shows a fixed package as one amount", () => {
    assert.deepEqual(formatPrice({ kind: "fixed", amount: 12500 }, "AED", 0.2723), {
      local: "12,500 AED",
      usd: "≈ USD 3,404",
    });
  });

  it("has no amount when the cost comes after evaluation", () => {
    assert.equal(formatPrice({ kind: "after_evaluation" }, "SAR", 0.2667), null);
  });
});

describe("formatRate", () => {
  it("keeps the decimals the amounts were worked out with", () => {
    assert.equal(formatRate(2.6), "2.60");
    assert.equal(formatRate(0.2723), "0.2723");
  });
});

describe("quotation stays and dates", () => {
  it("counts days in both languages", () => {
    assert.deepEqual(formatDays({ low: 1 }), { en: "1 day", ar: "يوم واحد" });
    assert.deepEqual(formatDays({ low: 2 }), { en: "2 days", ar: "يومين" });
    assert.deepEqual(formatDays({ low: 4, high: 5 }), { en: "4–5 days", ar: "من 4 إلى 5 أيام" });
    assert.deepEqual(formatDays({ low: 14, high: 18 }), {
      en: "14–18 days",
      ar: "من 14 إلى 18 يومًا",
    });
  });

  it("writes the same date in both languages", () => {
    assert.deepEqual(formatQuotationDate("2026-12-27"), {
      en: "27 Dec 2026",
      ar: "27 ديسمبر 2026",
    });
  });
});

describe("packIntoPages", () => {
  it("moves a block that does not fit to the next page", () => {
    assert.deepEqual(packIntoPages([40, 40, 40], 100, 10), [[0, 1], [2]]);
  });

  it("gives a block taller than a page its own page", () => {
    assert.deepEqual(packIntoPages([20, 150, 20], 100, 10), [[0], [1], [2]]);
    assert.deepEqual(packIntoPages([], 100, 10), []);
  });
});

describe("whatsappLink", () => {
  it("keeps only the digits of the number and escapes the message", () => {
    assert.equal(whatsappLink("+91 85898 00000"), "https://wa.me/918589800000");
    assert.equal(
      whatsappLink("+91 1", "Hi & bye\nأهلا").split("?text=")[1],
      encodeURIComponent("Hi & bye\nأهلا"),
    );
  });
});
