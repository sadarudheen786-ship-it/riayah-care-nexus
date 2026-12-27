import type { SupabaseClient } from "@supabase/supabase-js";
import { sniffImageType } from "./hospital-profile";
import { HOSPITAL_PHOTO_BUCKET } from "./hospitals.functions";
import { base64ToBytes } from "./intake/bytes";

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Stores a doctor's photo in the private bucket, with a link that works for four hours. */
export async function storeDoctorPhoto(
  admin: SupabaseClient,
  hospitalId: string,
  base64: string,
): Promise<{ path: string; url: string }> {
  const bytes = base64ToBytes(base64);
  const type = sniffImageType(bytes);
  if (!type || !EXTENSIONS[type]) throw new Error("Use a JPEG, PNG or WebP photo.");
  const path = `${hospitalId}/doctor-${crypto.randomUUID()}.${EXTENSIONS[type]}`;
  const storage = admin.storage.from(HOSPITAL_PHOTO_BUCKET);
  const { error } = await storage.upload(path, bytes, { contentType: type, upsert: false });
  if (error) throw new Error("Could not store the photo. Try again.");
  const { data: signed } = await storage.createSignedUrl(path, 4 * 60 * 60);
  if (!signed?.signedUrl) throw new Error("Could not open the stored photo. Try again.");
  return { path, url: signed.signedUrl };
}
