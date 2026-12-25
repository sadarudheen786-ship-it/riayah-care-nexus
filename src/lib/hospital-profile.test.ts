import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cleanChips,
  hospitalPhotoPath,
  isMissingSchemaError,
  pickOpinionEmail,
  safeHttpUrl,
} from "./hospital-profile";

describe("hospital profile helpers", () => {
  it("uses the default opinion contact, then any opinion contact, then the hospital email", () => {
    const contacts = [
      { email: "billing@h.in", purpose: "billing", isDefault: true },
      { email: "Opinion2@H.in", purpose: "opinion", isDefault: false },
      { email: "intl@h.in", purpose: "opinion", isDefault: true },
    ];
    assert.equal(pickOpinionEmail(contacts, "old@h.in"), "intl@h.in");
    assert.equal(pickOpinionEmail([contacts[0], contacts[1]], "old@h.in"), "opinion2@h.in");
    assert.equal(pickOpinionEmail([contacts[0]], " Old@H.in "), "old@h.in");
    assert.equal(pickOpinionEmail([contacts[0]], null), null);
  });

  it("cleans chip lists", () => {
    assert.deepEqual(cleanChips([" Cardiology ", "cardiology", "", "  Liver  transplant "]), [
      "Cardiology",
      "Liver transplant",
    ]);
  });

  it("builds a photo path per hospital", () => {
    assert.equal(
      hospitalPhotoPath("abc", "image/png", new Date("2026-12-25T10:15:00.123Z")),
      "abc/photo-20261225T101500.png",
    );
  });

  it("only links http(s) addresses", () => {
    assert.equal(safeHttpUrl("https://www.astermedcity.com"), "https://www.astermedcity.com/");
    assert.equal(safeHttpUrl("javascript:alert(1)"), null);
    assert.equal(safeHttpUrl("not a url"), null);
  });

  it("recognises a database that has not been updated yet", () => {
    assert.equal(isMissingSchemaError({ code: "42703", message: "column x does not exist" }), true);
    assert.equal(
      isMissingSchemaError({
        code: "PGRST205",
        message: "Could not find the table 'public.hospital_contacts'",
      }),
      true,
    );
    assert.equal(isMissingSchemaError({ code: "23505", message: "duplicate key" }), false);
  });
});
