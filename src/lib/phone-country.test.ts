import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { countryFromPhone, formatPhoneInternational, leadDisplayId } from "./phone-country";

describe("countryFromPhone", () => {
  it("reads GCC calling codes", () => {
    assert.equal(countryFromPhone("96899890087"), "Oman");
    assert.equal(countryFromPhone("+971 50 123 4567"), "UAE");
    assert.equal(countryFromPhone("00966501234567"), "Saudi Arabia");
    assert.equal(countryFromPhone("96550123456"), "Kuwait");
  });

  it("reads India and prefers the longest code", () => {
    assert.equal(countryFromPhone("918589868653"), "India");
    assert.equal(countryFromPhone("212612345678"), "Morocco");
    assert.equal(countryFromPhone("201001234567"), "Egypt");
  });

  it("returns null for missing, short or unknown numbers", () => {
    assert.equal(countryFromPhone(null), null);
    assert.equal(countryFromPhone("12345"), null);
    assert.equal(countryFromPhone("8612345678901"), null);
  });
});

describe("leadDisplayId", () => {
  it("uses the case number when there is one", () => {
    assert.equal(leadDisplayId("RC-2612-0001", "588459e6-12da-4bdd"), "RC-2612-0001");
  });

  it("falls back to a short code from the case id", () => {
    assert.equal(leadDisplayId(null, "588459e6-12da-4bdd-95b9-7a2da30fae37"), "RC-588459E6");
    assert.equal(leadDisplayId("  ", "abcdef12-0000"), "RC-ABCDEF12");
  });
});

describe("formatPhoneInternational", () => {
  it("groups known countries", () => {
    assert.equal(formatPhoneInternational("919876543210"), "+91 98765 43210");
    assert.equal(formatPhoneInternational("+971501234567"), "+971 50 123 4567");
    assert.equal(formatPhoneInternational("00966501234567"), "+966 50 123 4567");
    assert.equal(formatPhoneInternational("96891234567"), "+968 9123 4567");
  });

  it("keeps unknown or short numbers readable", () => {
    assert.equal(formatPhoneInternational("8612345678901"), "+8612345678901");
    assert.equal(formatPhoneInternational("12345"), "12345");
    assert.equal(formatPhoneInternational(null), null);
    assert.equal(formatPhoneInternational("9198765432"), "+91 987 654 32");
  });
});
