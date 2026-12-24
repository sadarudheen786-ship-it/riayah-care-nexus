/**
 * Records replies the business sent from the WhatsApp Business app on the phone
 * (coexistence "message echoes") as outgoing messages on the patient's lead, so
 * the lead counts as contacted and its last-contact time is right. An echo never
 * creates a lead: a reply to a number with no lead is skipped.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import type { ParsedWhatsAppEcho } from "./payload";

type Admin = SupabaseClient<Database>;

const PROVIDER = "meta_whatsapp";

function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value ?? null)) as Json;
}

/** Last nine digits: matches a number however its country code or "+" was stored. */
function last9(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "").slice(-9);
}

export type EchoOutcome = "recorded" | "duplicate" | "no_lead";

export async function recordBusinessReply(
  admin: Admin,
  echo: ParsedWhatsAppEcho,
  businessNumber: string | null,
): Promise<EchoOutcome> {
  const { data: existing } = await admin
    .from("communications")
    .select("id")
    .eq("provider", PROVIDER)
    .eq("external_message_id", echo.id)
    .maybeSingle();
  if (existing) return "duplicate";

  const key = last9(echo.to);
  if (key.length < 9) return "no_lead";
  const { data: people } = await admin
    .from("persons")
    .select("id, primary_phone, whatsapp_number")
    .or(`whatsapp_number.ilike.%${key},primary_phone.ilike.%${key}`)
    .is("deleted_at", null)
    .limit(10);
  const personIds = (people ?? [])
    .filter((p) => last9(p.whatsapp_number) === key || last9(p.primary_phone) === key)
    .map((p) => p.id);
  if (personIds.length === 0) return "no_lead";

  const { data: caseRow } = await admin
    .from("cases")
    .select("id, person_id")
    .in("person_id", personIds)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!caseRow) return "no_lead";

  const { error } = await admin.from("communications").insert({
    case_id: caseRow.id,
    person_id: caseRow.person_id,
    channel: "whatsapp",
    direction: "outgoing",
    subject: "Reply from the WhatsApp Business app",
    body: echo.text,
    external_message_id: echo.id,
    provider: PROVIDER,
    provider_message_type: echo.type,
    provider_payload: toJson(echo.raw),
    from_identifier: businessNumber,
    to_identifier: echo.to,
    occurred_at: echo.sentAt,
  });
  if (error) throw error;
  return "recorded";
}
