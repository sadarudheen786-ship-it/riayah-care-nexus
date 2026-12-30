/** A serious complication: the checklist for staff, the embassies and the review for the admin. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  NEEDS_PROTOCOL_MIGRATION,
  STEP_KEYS,
  embassiesSchema,
  readEmbassies,
  type Embassy,
} from "./complication";
import type { Incident, OpenProtocol, ProtocolCard } from "./complication.server";
import { draftDecision } from "./draft-decision";
import { isMissingSchemaError } from "./hospital-profile";
import { requireAdmin } from "./require-admin";

type Done = { message: string };
const uuid = z.string().uuid();
const note = z.string().trim().max(500);

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  const e = error as { code?: string; message?: string } | null;
  // 23514: the settings know the embassies only from migration 0029 on.
  if (isMissingSchemaError(error) || e?.code === "23514") {
    throw new Error(NEEDS_PROTOCOL_MIGRATION);
  }
  // The database's own rules, in words for staff.
  if (e?.code === "P0001" && e.message) throw new Error(e.message);
  if (error instanceof Error && !e?.code) throw error;
  throw new Error("That did not work. Try again.");
}

/** The functions of migration 0029 check who is asking. */
async function run(context: { supabase: unknown }, name: string, args: object): Promise<void> {
  const { error } = await (context.supabase as SupabaseClient).rpc(name, args);
  if (error) fail(error);
}

export const getProtocol = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<ProtocolCard | null> => {
    const { leadForStaff } = await import("./case-journey.server");
    await leadForStaff(context, data.caseId);
    const { loadProtocol } = await import("./complication.server");
    const db = context.supabase as unknown as SupabaseClient;
    return loadProtocol(db, await adminDb(), data.caseId).catch(fail);
  });

export const listOpenProtocols = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OpenProtocol[]> => {
    const { loadOpenProtocols } = await import("./complication.server");
    return loadOpenProtocols(context.supabase as unknown as SupabaseClient, await adminDb()).catch(
      fail,
    );
  });

export const startComplication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ caseId: uuid, from: z.enum(["staff", "alert"]), reason: note }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    await leadForStaff(context, data.caseId);
    const { startProtocol } = await import("./complication.server");
    const db = context.supabase as unknown as SupabaseClient;
    return { message: await startProtocol(db, await adminDb(), data).catch(fail) };
  });

export const callOwnerNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid, id: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    await leadForStaff(context, data.caseId);
    const { ringOwner } = await import("./complication.server");
    const db = context.supabase as unknown as SupabaseClient;
    return { message: await ringOwner(db, await adminDb(), data.id).catch(fail) };
  });

export const setStep = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: uuid,
        step: z.enum(STEP_KEYS),
        state: z.enum(["done", "not_needed"]).nullable(),
        note,
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await run(context, "set_protocol_step", {
      p_id: data.id,
      p_step: data.step,
      p_state: data.state,
      p_note: data.note,
    });
    return { message: data.state ? "Written down with the time." : "Taken back." };
  });

export const addHospitalUpdate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: uuid,
        body: z.string().trim().min(3, "Write what the hospital said.").max(2000),
        saidBy: z.string().trim().max(120),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await run(context, "add_protocol_update", {
      p_id: data.id,
      p_body: data.body,
      p_said_by: data.saidBy,
    });
    return { message: "Written down with the time." };
  });

export const decideFamilyMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ caseId: uuid, id: uuid, decision: draftDecision }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    const staff = await leadForStaff(context, data.caseId);
    const { decideDraft } = await import("./drafts.server");
    const { message } = await decideDraft(await adminDb(), "protocol_messages", {
      ...data,
      staff,
    }).catch(fail);
    return { message };
  });

export const closeComplication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: uuid,
        summary: z.string().trim().min(10, "Write a short summary of what happened.").max(2000),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await run(context, "close_protocol", { p_id: data.id, p_summary: data.summary });
    return { message: "Protocol closed. It is in the admin's incident review." };
  });

/* ---------- for the admin ---------- */

export const getIncidents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ incidents: Incident[] | null }> => {
    await requireAdmin(context);
    const { loadIncidents } = await import("./complication.server");
    return { incidents: await loadIncidents(await adminDb()).catch(fail) };
  });

export const reviewIncident = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: uuid, note: z.string().trim().max(2000) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { error } = await (
      await adminDb()
    )
      .from("incident_records")
      .update({
        review_note: data.note || null,
        reviewed_by: staffId,
        reviewed_at: new Date().toISOString(),
      })
      .eq("protocol_id", data.id);
    if (error) fail(error);
    return { message: "Reviewed." };
  });

export const getEmbassies = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ isReady: boolean; list: Embassy[] }> => {
    await requireAdmin(context);
    const admin = await adminDb();
    const probe = await admin.from("complication_protocols").select("id").limit(1);
    if (probe.error) {
      if (isMissingSchemaError(probe.error)) return { isReady: false, list: [] };
      throw new Error("The embassies could not be read.");
    }
    const { data, error } = await admin
      .from("app_settings")
      .select("value")
      .eq("key", "embassies")
      .maybeSingle();
    if (error) throw new Error("The embassies could not be read.");
    return { isReady: true, list: readEmbassies((data as { value?: unknown } | null)?.value) };
  });

export const saveEmbassies = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    const read = embassiesSchema.safeParse(input);
    if (!read.success) throw new Error(read.error.issues[0]?.message ?? "Check the contacts.");
    return read.data;
  })
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { error } = await (await adminDb()).from("app_settings").upsert(
      {
        key: "embassies",
        value: { list: data },
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
    if (error) fail(error);
    return { message: "Embassy contacts saved." };
  });
