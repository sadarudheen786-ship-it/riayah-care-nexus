import type { SupabaseClient } from "@supabase/supabase-js";
import { HOSPITAL_PHOTO_BUCKET } from "./hospitals.functions";
import type { HospitalPhotos } from "./quotation-draft";

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Short-lived links to the hospitals' own photos. The client decides who may read them. */
export async function loadPhotos(
  db: SupabaseClient,
  hospitalIds: string[],
): Promise<HospitalPhotos> {
  const photos: HospitalPhotos = {};
  if (!hospitalIds.length) return photos;
  const { data, error } = await db.from("hospitals").select("*").in("id", hospitalIds);
  if (error) throw error;
  await Promise.all(
    ((data ?? []) as Record<string, unknown>[]).map(async (row) => {
      const path = text(row.photo_path);
      if (!path) return;
      const { data: signed } = await db.storage
        .from(HOSPITAL_PHOTO_BUCKET)
        .createSignedUrl(path, 4 * 60 * 60);
      if (signed?.signedUrl) {
        photos[row.id as string] = { url: signed.signedUrl, credit: text(row.photo_credit) };
      }
    }),
  );
  return photos;
}
