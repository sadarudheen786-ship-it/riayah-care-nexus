/** Instagram and Facebook: the connection (admin), and joining two leads of one person (staff). */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { tidyPatientName } from "@/lib/email/hospital-email";
import { isMissingSchemaError } from "@/lib/hospital-profile";
import { leadDisplayId } from "@/lib/phone-country";
import { requireAdmin } from "@/lib/require-admin";
import { SOCIAL_PROVIDERS } from "./channels";
import type { SocialConnection } from "./graph.server";
import { phoneKeys } from "./same-person";

type Row = Record<string, unknown>;
type Done = { message: string };
const uuid = z.string().uuid();

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

/* ---------- the connection ---------- */

export type SocialSettings = SocialConnection & { hasHumanAgent: boolean };

export const getSocialSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SocialSettings> => {
    await requireAdmin(context);
    const { readConnection } = await import("./graph.server");
    const { hasHumanAgent } = await import("./inbound.server");
    const [connection, isApproved] = await Promise.all([
      readConnection(),
      hasHumanAgent(await adminDb()),
    ]);
    return { ...connection, hasHumanAgent: isApproved };
  });

export const connectPage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Done> => {
    await requireAdmin(context);
    const { subscribePage } = await import("./graph.server");
    await subscribePage();
    return { message: "Meta now sends the messages of the Page to RiayahOS." };
  });

export const saveHumanAgent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ isApproved: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await requireAdmin(context);
    const { SOCIAL_SETTINGS_KEY } = await import("./inbound.server");
    const { error } = await (
      await adminDb()
    )
      .from("app_settings")
      .upsert(
        { key: SOCIAL_SETTINGS_KEY, value: { human_agent: data.isApproved } },
        { onConflict: "key" },
      );
    // 23514: the database does not know this setting before migration 0033.
    if (error && (error.code === "23514" || isMissingSchemaError(error))) {
      throw new Error(
        "This switch works once migration 0033 (0033_social_messages.sql) is applied in Supabase.",
      );
    }
    if (error) throw new Error("That was not saved. Try again.");
    return {
      message: data.isApproved
        ? "Staff can now answer up to 7 days after the patient's last message."
        : "Replies stop after 24 hours again.",
    };
  });

/* ---------- one person, two leads ---------- */

export type SamePersonLead = { caseId: string; leadId: string; name: string };

const LEAD = `id, case_number, status,
  persons!cases_person_id_fkey ( id, first_name, last_name, primary_phone, whatsapp_number )`;
const one = (value: unknown) => (Array.isArray(value) ? value[0] : value) as Row | null;

function readLead(row: Row): SamePersonLead {
  const person = one(row.persons);
  return {
    caseId: row.id as string,
    leadId: leadDisplayId((row.case_number as string | null) ?? null, row.id as string),
    name:
      tidyPatientName([person?.first_name, person?.last_name].filter(Boolean).join(" ")) ??
      "Unnamed enquiry",
  };
}

/** Open leads with a phone number that the patient wrote in this chat. Only a suggestion. */
export const findSamePerson = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<SamePersonLead[]> => {
    // What the reader may see is decided by row-level security.
    const db = context.supabase as unknown as SupabaseClient;
    const [messages, own] = await Promise.all([
      db
        .from("communications")
        .select("body")
        .eq("case_id", data.caseId)
        .eq("direction", "incoming")
        .in("provider", SOCIAL_PROVIDERS)
        .is("deleted_at", null)
        .order("occurred_at", { ascending: false })
        .limit(100),
      db.from("cases").select(LEAD).eq("id", data.caseId).maybeSingle(),
    ]);
    if (messages.error || own.error) throw new Error("The messages could not be read.");
    const person = one((own.data as Row | null)?.persons);
    const keys = phoneKeys([
      person?.primary_phone,
      person?.whatsapp_number,
      ...(messages.data as Row[]).map((m) => m.body),
    ]).slice(0, 5);
    if (!keys.length) return [];
    const { data: people, error } = await db
      .from("persons")
      .select("id")
      .or(keys.flatMap((k) => [`primary_phone.ilike.%${k}`, `whatsapp_number.ilike.%${k}`]).join())
      .is("deleted_at", null)
      .limit(10);
    if (error) throw new Error("The leads could not be read.");
    const ids = (people as Row[]).map((p) => p.id).filter((id) => id !== person?.id);
    if (!ids.length) return [];
    const { data: leads, error: leadsError } = await db
      .from("cases")
      .select(LEAD)
      .in("person_id", ids)
      .is("deleted_at", null)
      .not("status", "in", "(completed,cancelled,lost)")
      .order("created_at", { ascending: false })
      .limit(5);
    if (leadsError) throw new Error("The leads could not be read.");
    return (leads as Row[]).map(readLead);
  });

/** Moves this lead's messages and files to the other lead, after staff confirmed it. */
export const joinSocialLead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseId: uuid,
        intoLeadId: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^RC-[0-9A-Z]{4,24}$/, "Write the Lead ID, for example RC-12345678."),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done & { leadId: string }> => {
    const db = context.supabase as unknown as SupabaseClient;
    const { data: into, error } = await db
      .from("cases")
      .select("id")
      .eq("case_number", data.intoLeadId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw new Error("The other lead could not be read. Try again.");
    if (!into) throw new Error(`There is no lead ${data.intoLeadId}.`);
    const { error: joinError } = await db.rpc("join_social_lead", {
      p_from: data.caseId,
      p_into: (into as Row).id,
    });
    if (joinError) {
      if (isMissingSchemaError(joinError)) {
        throw new Error(
          "Joining starts once migration 0033 (0033_social_messages.sql) is applied in Supabase.",
        );
      }
      throw new Error(joinError.message);
    }
    return { message: `Joined with ${data.intoLeadId}.`, leadId: data.intoLeadId };
  });
