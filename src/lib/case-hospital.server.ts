/** Which hospital treats a patient, with its number for an emergency and our email thread. */

import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export type CaseHospital = {
  id: string;
  name: string;
  /** From the hospital's profile (migration 0027). */
  emergencyPhone: string | null;
  /** The general number, when no emergency number is saved. */
  phone: string | null;
  /** Our first request to it, for an email in the same thread. */
  request: { id: string; toEmail: string; subject: string } | null;
};
export type CaseHospitals = { hospital: CaseHospital | null; choices: CaseHospital[] };

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

/**
 * The one that staff chose; else the one that gave the patient a number (the newest first);
 * else the only one that answered us. Null when that is not clear, never a guess.
 */
export function treatingHospital(
  chosenId: string | null,
  ids: readonly Row[],
  requests: readonly Row[],
): string | null {
  const from = (list: readonly Row[]) => [
    ...new Set(list.map((r) => text(r.hospital_id)).filter((id): id is string => id !== null)),
  ];
  const replied = from(requests.filter((r) => r.status === "replied"));
  const known = from([...ids, ...requests]);
  return (
    chosenId ??
    text(ids[0]?.hospital_id) ??
    (replied.length === 1 ? replied[0] : known.length === 1 ? known[0] : null)
  );
}

export async function findCaseHospital(
  admin: SupabaseClient,
  caseId: string,
  chosenId: string | null,
): Promise<CaseHospitals> {
  const [ids, requests] = await Promise.all([
    rows(
      admin
        .from("case_hospital_ids")
        .select("hospital_id, created_at")
        .eq("case_id", caseId)
        .order("created_at", { ascending: false }),
    ),
    rows(
      admin
        .from("hospital_case_emails")
        .select("id, hospital_id, to_email, subject, status, sent_at")
        .eq("case_id", caseId)
        .in("status", ["sent", "replied"])
        .order("sent_at", { ascending: false }),
    ),
  ]);
  const known = [
    ...new Set([chosenId, ...[...ids, ...requests].map((r) => text(r.hospital_id))]),
  ].filter((id): id is string => id !== null);
  if (!known.length) return { hospital: null, choices: [] };
  const found = await rows(admin.from("hospitals").select("*").in("id", known));
  const choices = found.map((h): CaseHospital => {
    const own = requests.filter((r) => r.hospital_id === h.id);
    const request = own.find((r) => r.status === "replied") ?? own[0];
    return {
      id: h.id as string,
      name: h.name as string,
      emergencyPhone: text(h.emergency_phone),
      phone: text(h.phone),
      request: request
        ? {
            id: request.id as string,
            toEmail: request.to_email as string,
            subject: request.subject as string,
          }
        : null,
    };
  });
  const id = treatingHospital(chosenId, ids, requests);
  return { hospital: choices.find((h) => h.id === id) ?? null, choices };
}
