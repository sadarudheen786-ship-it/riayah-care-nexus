import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makePrintKey, readPrintKey } from "./quotation-print-key.server";

const ID = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

describe("print key", () => {
  it("opens its own quotation for two minutes", () => {
    const key = makePrintKey(ID, "secret", 1000);
    assert.equal(readPrintKey(key, "secret", 1000), ID);
    assert.equal(readPrintKey(key, "secret", 121_000), ID);
    assert.equal(readPrintKey(key, "secret", 121_001), null);
  });

  it("refuses a changed quotation, a changed expiry, another secret and nonsense", () => {
    const key = makePrintKey(ID, "secret", 1000);
    const [, expiry, signature] = key.split(".");
    assert.equal(readPrintKey(key.replace(ID, OTHER), "secret", 1000), null);
    assert.equal(readPrintKey(`${ID}.${Number(expiry) + 1}.${signature}`, "secret", 1000), null);
    assert.equal(readPrintKey(key, "other", 1000), null);
    assert.equal(readPrintKey(makePrintKey(ID, "", 1000), "", 1000), null);
    for (const bad of ["", "a", "a.b.c", `${key}.x`]) {
      assert.equal(readPrintKey(bad, "secret", 1000), null);
    }
  });
});
