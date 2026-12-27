/**
 * Hospital profiles: contact purposes, which email Send to hospital uses, and
 * small clean-ups for profile fields. Client-safe and pure, so the Settings
 * page, the profile view and the server share one definition.
 */

export const CONTACT_PURPOSES = [
  { value: "opinion", label: "Medical opinions" },
  { value: "admission", label: "Admissions" },
  { value: "billing", label: "Billing" },
  { value: "other", label: "Other" },
] as const;

export type ContactPurpose = (typeof CONTACT_PURPOSES)[number]["value"];

export function contactPurposeLabel(purpose: string): string {
  return CONTACT_PURPOSES.find((p) => p.value === purpose)?.label ?? "Other";
}

export type ContactLike = { email: string; purpose: string; isDefault: boolean };

/**
 * The address Send to hospital uses: the default "opinion" contact, else any
 * "opinion" contact, else the hospital's own email field. Null when none.
 */
export function pickOpinionEmail(
  contacts: readonly ContactLike[],
  fallbackEmail: string | null | undefined,
): string | null {
  const opinion = contacts.filter((c) => c.purpose === "opinion" && c.email.trim());
  const chosen = opinion.find((c) => c.isDefault) ?? opinion[0];
  const email = chosen?.email.trim() || fallbackEmail?.trim() || "";
  return email ? email.toLowerCase() : null;
}

/** Specialties or accreditations: trimmed, without blanks or repeats (any case), at most 40. */
export function cleanChips(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = raw.replace(/\s+/g, " ").trim().slice(0, 80);
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= 40) break;
  }
  return out;
}

const PHOTO_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export const HOSPITAL_PHOTO_TYPES = Object.keys(PHOTO_EXTENSIONS);
export const MAX_HOSPITAL_PHOTO_BYTES = 5 * 1024 * 1024;

/** Storage path for a hospital photo, e.g. "<hospital id>/photo-20261225T101500.jpg". */
export function hospitalPhotoPath(hospitalId: string, mimeType: string, now = new Date()): string {
  const ext = PHOTO_EXTENSIONS[mimeType] ?? "jpg";
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "");
  return `${hospitalId}/photo-${stamp}.${ext}`;
}

/** Only http(s) addresses are shown as links. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * True when Supabase says a table or column does not exist yet, i.e. the
 * hospital profiles migration (0014) has not been applied.
 */
export function isMissingSchemaError(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : "";
  const message = typeof e?.message === "string" ? e.message : "";
  return (
    ["42P01", "42703", "PGRST202", "PGRST204", "PGRST205"].includes(code) ||
    /does not exist|could not find the .* (table|column|function)/i.test(message)
  );
}

export function sniffImageType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return "image/png";
  if (
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  )
    return "image/webp";
  return null;
}
