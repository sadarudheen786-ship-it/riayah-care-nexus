/** Leaving the hospital, for staff: the checklist and the summary in Arabic. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_CARE_MIGRATION } from "./arrival";
import type { DischargeCard } from "./discharge.server";
import { draftDecision } from "./draft-decision";
import { isMissingSchemaError } from "./hospital-profile";

type Done = { message: string };
const uuid = z.string().uuid();
const ofCase = z.object({ caseId: uuid });
const ofTranslation = ofCase.extend({ id: uuid });

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_CARE_MIGRATION);
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

async function staffFor(context: { supabase: unknown; userId: string }, caseId: string) {
  const { leadForStaff } = await import("./case-journey.server");
  return leadForStaff(context, caseId);
}

/** The translation has to belong to the lead that was checked. */
async function ofLead(db: SupabaseClient, input: { id: string; caseId: string }): Promise<void> {
  const { data, error } = await db
    .from("discharge_translations")
    .select("id")
    .eq("id", input.id)
    .eq("case_id", input.caseId)
    .maybeSingle();
  if (error) fail(error);
  if (!data) throw new Error("This summary was not found.");
}

export const getDischarge = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ofCase.parse(input))
  .handler(async ({ data, context }): Promise<DischargeCard | null> => {
    await staffFor(context, data.caseId);
    const { loadDischarge } = await import("./discharge.server");
    return loadDischarge(context.supabase as unknown as SupabaseClient, data.caseId).catch(fail);
  });

export const setDischargeItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase
      .extend({
        item: z.string().max(40),
        state: z.enum(["done", "requested", "not_needed"]).nullable(),
        note: z.string().trim().max(500).default(""),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date.")
          .nullable()
          .default(null),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    // The database checks the role, logs it, and moves the lead when everything is there.
    const { error } = await (context.supabase as unknown as SupabaseClient).rpc(
      "set_discharge_item",
      {
        p_case_id: data.caseId,
        p_item: data.item,
        p_state: data.state,
        p_note: data.note || null,
        p_on: data.date,
      },
    );
    if (error) {
      throw new Error(isMissingSchemaError(error) ? NEEDS_CARE_MIGRATION : error.message);
    }
    return { message: "Saved." };
  });

export const translateNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ofTranslation.parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await staffFor(context, data.caseId);
    const db = await adminDb();
    await ofLead(db, data);
    const { translate } = await import("./discharge.server");
    const run = await translate(db, data.id).catch(fail);
    const messages: Record<typeof run, string> = {
      drafted: "Translated. Check it next to the original.",
      busy: "It is being translated already.",
      retry: "The AI could not do it now. It is tried again by itself.",
      failed: "The AI could not read this file. Write the text yourself.",
      none: "Nothing to translate.",
    };
    return { message: messages[run] };
  });

export const writeTranslation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ofTranslation.parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await staffFor(context, data.caseId);
    const db = await adminDb();
    await ofLead(db, data);
    const { writeByHand } = await import("./discharge.server");
    return { message: await writeByHand(db, data.id).catch(fail) };
  });

export const decideDischargeText = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofTranslation.extend({ decision: draftDecision }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staff = await staffFor(context, data.caseId);
    const db = await adminDb();
    await ofLead(db, data);
    const { decideTranslation } = await import("./discharge.server");
    return { message: await decideTranslation(db, { ...data, staff }).catch(fail) };
  });
