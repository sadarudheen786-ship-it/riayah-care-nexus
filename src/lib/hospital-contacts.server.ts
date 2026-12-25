/**
 * Reads hospital email contacts (migration 0014). Until that migration is
 * applied the table does not exist, and every hospital simply has no
 * contacts, so Send to hospital keeps using hospitals.email.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError, pickOpinionEmail, type ContactLike } from "@/lib/hospital-profile";

export type StoredHospitalContact = ContactLike & {
  id: string;
  hospitalId: string;
  label: string | null;
  createdAt: string;
};

export async function loadHospitalContacts(
  db: SupabaseClient,
  hospitalIds: readonly string[],
): Promise<Map<string, StoredHospitalContact[]>> {
  const byHospital = new Map<string, StoredHospitalContact[]>();
  if (!hospitalIds.length) return byHospital;
  const { data, error } = await db
    .from("hospital_contacts")
    .select("id, hospital_id, email, purpose, label, is_default, created_at")
    .in("hospital_id", [...hospitalIds])
    .order("created_at");
  if (error) {
    if (isMissingSchemaError(error)) return byHospital;
    throw error;
  }
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const contact: StoredHospitalContact = {
      id: row.id as string,
      hospitalId: row.hospital_id as string,
      email: row.email as string,
      purpose: row.purpose as string,
      label: (row.label as string | null) ?? null,
      isDefault: Boolean(row.is_default),
      createdAt: row.created_at as string,
    };
    const list = byHospital.get(contact.hospitalId) ?? [];
    list.push(contact);
    byHospital.set(contact.hospitalId, list);
  }
  return byHospital;
}

/** hospital id → the address Send to hospital uses (null when there is none). */
export async function resolveOpinionEmails(
  db: SupabaseClient,
  hospitals: ReadonlyArray<{ id: string; email: string | null }>,
): Promise<Map<string, string | null>> {
  const contacts = await loadHospitalContacts(
    db,
    hospitals.map((h) => h.id),
  );
  return new Map(hospitals.map((h) => [h.id, pickOpinionEmail(contacts.get(h.id) ?? [], h.email)]));
}
