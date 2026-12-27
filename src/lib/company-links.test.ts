import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COMPANY_LINKS, shortLink } from "./company-links";

describe("company links", () => {
  it("shortens an address for print", () => {
    assert.equal(shortLink("https://www.instagram.com/name/?hl=en"), "instagram.com/name");
    assert.equal(shortLink("https://www.riayahcare.com/"), "riayahcare.com");
  });
  it("only holds https addresses", () => {
    for (const url of Object.values(COMPANY_LINKS)) {
      if (url !== null) assert.equal(new URL(url).protocol, "https:");
    }
  });
});
