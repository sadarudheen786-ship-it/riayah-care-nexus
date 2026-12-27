/** Which picture in a hospital's PDF may be the doctor's photo. Pure code. */

/** A JPEG's width and height, from its frame header. Null when it cannot be read. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      return {
        height: (bytes[at + 5] << 8) | bytes[at + 6],
        width: (bytes[at + 7] << 8) | bytes[at + 8],
      };
    }
    at += 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
  }
  return null;
}

/** Portraits are upright or about square; banners, logos and building photos are wide. */
export function hasPortraitShape(bytes: Uint8Array): boolean {
  const size = jpegSize(bytes);
  if (!size || size.width < 100 || size.height < 100) return false;
  const ratio = size.width / size.height;
  return ratio >= 0.55 && ratio <= 1.4;
}
