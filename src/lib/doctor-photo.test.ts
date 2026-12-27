import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasPortraitShape, jpegSize } from "./doctor-photo";

/** A JPEG's headers only: start, an APP0 block and a frame header. */
const jpeg = (width: number, height: number, frame = 0xc0) =>
  Uint8Array.from([
    ...[0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2],
    ...[0xff, frame, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0],
  ]);

describe("the doctor's photo in a PDF", () => {
  it("reads the size of normal and progressive JPEGs", () => {
    assert.deepEqual(jpegSize(jpeg(246, 300)), { width: 246, height: 300 });
    assert.deepEqual(jpegSize(jpeg(1414, 780, 0xc2)), { width: 1414, height: 780 });
    assert.equal(jpegSize(new Uint8Array([1, 2, 3])), null);
    assert.equal(jpegSize(jpeg(246, 246).slice(0, 12)), null);
  });

  it("keeps square and upright pictures, not banners, logos or icons", () => {
    assert.ok(hasPortraitShape(jpeg(246, 246)));
    assert.ok(hasPortraitShape(jpeg(600, 800)));
    assert.ok(!hasPortraitShape(jpeg(1414, 780)));
    assert.ok(!hasPortraitShape(jpeg(413, 144)));
    assert.ok(!hasPortraitShape(jpeg(64, 64)));
  });
});
