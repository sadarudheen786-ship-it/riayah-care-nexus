/** The brand kit: files, colours and fonts, and the comparison of a design with it. */

import { z } from "zod";
import { sniffImageType } from "./hospital-profile";

export const BRAND_FILE_KINDS = {
  logo: "Logo",
  whatsapp_card: "WhatsApp card",
  quotation_header: "Quotation header",
  social_post: "Social post",
} as const;
export type BrandFileKind = keyof typeof BRAND_FILE_KINDS;
export const BRAND_FILE_KEYS = Object.keys(BRAND_FILE_KINDS) as [BrandFileKind, ...BrandFileKind[]];

export const MAX_BRAND_FILE_BYTES = 8 * 1024 * 1024;
export const BRAND_FILE_TYPES: Record<string, string> = {
  "image/svg+xml": "svg",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

/** What the file really is, whatever its name says. */
export function brandFileType(bytes: Uint8Array): string | null {
  const image = sniffImageType(bytes);
  if (image) return image;
  const start = new TextDecoder().decode(bytes.subarray(0, 2000));
  if (start.startsWith("%PDF-")) return "application/pdf";
  if (!/^\uFEFF?\s*(<\?xml|<!--|<!DOCTYPE svg|<svg)/i.test(start) || !/<svg[\s>]/i.test(start)) {
    return null;
  }
  // A drawing may hold a program. Ours do not need one.
  const all = new TextDecoder().decode(bytes);
  return /<script|<foreignObject|\son\w+\s*=|javascript:/i.test(all) ? null : "image/svg+xml";
}

export type BrandFile = {
  id: string;
  kind: BrandFileKind;
  name: string;
  mimeType: string;
  bytes: number;
  addedAt: string;
};
export const fileName = (file: Pick<BrandFile, "name" | "mimeType">) =>
  `${file.name.replace(/[\\/:*?"<>|]+/g, " ").trim()}.${BRAND_FILE_TYPES[file.mimeType] ?? "bin"}`;

const HEX = /^#[0-9a-f]{6}$/;
export const kitSchema = z.object({
  colours: z
    .array(
      z.object({
        name: z.string().trim().min(1, "Give each colour a name.").max(40),
        hex: z
          .string()
          .trim()
          .toLowerCase()
          .transform((v) => (v.startsWith("#") ? v : `#${v}`))
          .refine((v) => HEX.test(v), "Write each colour like #0E5F56."),
      }),
    )
    .max(20, "Up to 20 colours."),
  fonts: z
    .array(
      z.object({
        name: z.string().trim().min(1, "Give each font a name.").max(60),
        use: z.string().trim().max(120),
      }),
    )
    .max(10, "Up to 10 fonts."),
});
export type Kit = z.infer<typeof kitSchema>;

export function readKit(value: unknown): Kit {
  const read = kitSchema.safeParse(value);
  return read.success ? read.data : { colours: [], fonts: [] };
}

/** The name as the logo has it: the only right way to write it. */
export const PACK_NAMES = { nameEn: "Riayahcare", nameAr: "رعاية" } as const;

/** The colours and fonts of the logo, the website and the quotation. */
export const PACK_KIT: Kit = {
  colours: [
    { name: "Brand green", hex: "#0e5f56" },
    { name: "Gold", hex: "#d1a64c" },
    { name: "Mint", hex: "#b6dcd1" },
    { name: "Deep green", hex: "#0a4640" },
    { name: "Text", hex: "#12302c" },
  ],
  fonts: [
    { name: "Lora", use: "English headings and the quotation" },
    { name: "Figtree", use: "English text" },
    { name: "Amiri", use: "Arabic headings" },
    { name: "IBM Plex Sans Arabic", use: "Arabic text" },
  ],
};

/* ---------- "Check a design" ---------- */

type Rgb = [number, number, number];
const rgb = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;
const hexOf = (colour: Rgb) =>
  `#${colour.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** CIE Lab, where the distance between two colours is about what the eye sees. */
function lab([r, g, b]: Rgb): Rgb {
  const linear = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const [x, y, z] = [
    (0.4124 * linear[0] + 0.3576 * linear[1] + 0.1805 * linear[2]) / 0.9505,
    0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2],
    (0.0193 * linear[0] + 0.1192 * linear[1] + 0.9505 * linear[2]) / 1.089,
  ].map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116));
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export function colourDistance(a: string, b: string): number {
  const [one, two] = [lab(rgb(a)), lab(rgb(b))];
  return Math.hypot(one[0] - two[0], one[1] - two[1], one[2] - two[2]);
}

export type MainColour = { hex: string; share: number };

/** The main colours of a picture (its pixels as red, green, blue, alpha). */
export function mainColours(pixels: ArrayLike<number>, max = 6): MainColour[] {
  const groups = new Map<number, { sum: Rgb; count: number }>();
  let all = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const own: Rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const key = ((own[0] >> 5) << 6) | ((own[1] >> 5) << 3) | (own[2] >> 5);
    const group = groups.get(key) ?? { sum: [0, 0, 0] as Rgb, count: 0 };
    own.forEach((v, c) => (group.sum[c] += v));
    group.count += 1;
    groups.set(key, group);
    all += 1;
  }
  const merged: { hex: string; count: number }[] = [];
  for (const { sum, count } of [...groups.values()].sort((a, b) => b.count - a.count)) {
    const hex = hexOf(sum.map((v) => v / count) as Rgb);
    const same = merged.find((m) => colourDistance(m.hex, hex) < 14);
    if (same) same.count += count;
    else merged.push({ hex, count });
  }
  return merged
    .sort((a, b) => b.count - a.count)
    .map(({ hex, count }) => ({ hex, share: count / all }))
    .filter(({ share }) => share >= 0.04)
    .slice(0, max);
}

/** White, black and grey go with every colour. */
const isNeutral = (hex: string) => {
  const [light, a, b] = lab(rgb(hex));
  return Math.hypot(a, b) < 10 || light < 8 || light > 97;
};
const CLOSE = 25;

/** What is wrong with the colours, or null. Measured, not guessed. */
export function colourIssue(main: readonly MainColour[], kit: Kit): string | null {
  if (!kit.colours.length) return null;
  const strong = main.filter((c) => !isNeutral(c.hex));
  const far = strong.filter((c) => kit.colours.every((k) => colourDistance(k.hex, c.hex) > CLOSE));
  if (far.length) {
    const nearest = [...kit.colours].sort(
      (a, b) => colourDistance(a.hex, far[0].hex) - colourDistance(b.hex, far[0].hex),
    )[0];
    return `The colour ${far[0].hex} is not in the kit. The closest one is ${nearest.name} (${nearest.hex}).`;
  }
  return strong.length ? null : "None of the brand colours stands out in it.";
}

export const designAnswer = z.object({
  has_logo: z.boolean(),
  logo_problem: z.string().nullish(),
  text_readable: z.boolean(),
  text_problem: z.string().nullish(),
});

export function designIssues(
  answer: z.infer<typeof designAnswer>,
  colours: string | null,
): string[] {
  const words = (text: string | null | undefined) => {
    const own = text?.trim().slice(0, 200);
    return own && !/^(none|no|null|n\/a|ok)\.?$/i.test(own) ? own : null;
  };
  return [
    answer.has_logo ? words(answer.logo_problem) : "Our logo is not on it.",
    colours,
    answer.text_readable ? null : (words(answer.text_problem) ?? "The text is hard to read."),
  ].filter((issue): issue is string => Boolean(issue));
}
