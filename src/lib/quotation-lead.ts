import type { SupabaseClient } from "@supabase/supabase-js";
import { tidyPatientName } from "./email/hospital-email";
import { countryFromPhone } from "./phone-country";
import { newDraft, type QuotationDraft } from "./quotation-draft";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

/** A new quotation with the lead's patient. The client decides who may read the lead. */
export async function draftForLead(db: SupabaseClient, caseId: string): Promise<QuotationDraft> {
  const { data, error } = await db
    .from("cases")
    .select(
      `id, disease, diagnosis, persons!cases_person_id_fkey ( first_name, last_name,
        country_of_residence, primary_phone, whatsapp_number )`,
    )
    .eq("id", caseId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Lead not found.");
  const row = data as Row;
  const person = one(row.persons);
  return newDraft({
    name: tidyPatientName(
      [text(person?.first_name), text(person?.last_name)].filter(Boolean).join(" "),
    ),
    country:
      text(person?.country_of_residence) ??
      countryFromPhone(text(person?.whatsapp_number) ?? text(person?.primary_phone)),
    condition: text(row.diagnosis) ?? text(row.disease),
  });
}
