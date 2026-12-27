import type { SupabaseClient } from "@supabase/supabase-js";
import {
  parseHospitalWording,
  quotationDraftSchema,
  type DraftHospital,
  type HospitalProfileForDraft,
} from "./quotation-draft";

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** What newDraftHospital needs: the hospital's profile and its part of the latest quotation. */
export async function loadQuotationHospital(
  db: SupabaseClient,
  hospitalId: string,
): Promise<{ profile: HospitalProfileForDraft; earlier: DraftHospital | null }> {
  const [profile, last] = await Promise.all([
    db.from("hospitals").select("*").eq("id", hospitalId).is("deleted_at", null).maybeSingle(),
    db
      .from("patient_quotations")
      .select("document")
      .contains("document", { hospitals: [{ id: hospitalId }] })
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (profile.error) throw profile.error;
  if (last.error) throw last.error;
  if (!profile.data) throw new Error("Hospital not found.");
  const row = profile.data as Record<string, unknown>;
  const document = (last.data as { document?: unknown } | null)?.document;
  return {
    profile: {
      id: hospitalId,
      name: row.name as string,
      city: text(row.city),
      country: text(row.country) ?? "India",
      accreditations: Array.isArray(row.accreditations)
        ? row.accreditations.filter((a): a is string => typeof a === "string")
        : [],
      wording: parseHospitalWording(row.quotation_details),
    },
    earlier:
      quotationDraftSchema.safeParse(document).data?.hospitals.find((h) => h.id === hospitalId) ??
      null,
  };
}
