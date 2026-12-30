/** Staying in touch, for staff: the health calendar, the family health circle, and the marks. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { draftDecision } from "./draft-decision";
import { isMissingSchemaError } from "./hospital-profile";
import { NEEDS_RETENTION_MIGRATION, RELATION_KEYS, withoutNumbers } from "./retention";
import type { RetentionCard, Upcoming } from "./retention.server";

type Done = { message: string };
const uuid = z.string().uuid();
const ofCase = z.object({ caseId: uuid });
const ofRow = ofCase.extend({ id: uuid });
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date.")
  .refine((d) => !Number.isNaN(Date.parse(d)), "Choose the date.");
const words = (max: number, empty: string) => z.string().trim().min(3, empty).max(max);

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_RETENTION_MIGRATION);
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

async function staffFor(context: { supabase: unknown; userId: string }, caseId: string) {
  const { leadForStaff } = await import("./case-journey.server");
  return leadForStaff(context, caseId);
}

export const getRetention = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ofCase.parse(input))
  .handler(async ({ data, context }): Promise<RetentionCard | null> => {
    const { personId } = await staffFor(context, data.caseId);
    const { loadRetention } = await import("./retention.server");
    return loadRetention(
      context.supabase as unknown as SupabaseClient,
      await adminDb(),
      data.caseId,
      personId,
    ).catch(fail);
  });

export const listUpcoming = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Upcoming | null> => {
    const { loadUpcoming } = await import("./retention.server");
    return loadUpcoming(context.supabase as unknown as SupabaseClient, await adminDb()).catch(fail);
  });

export const confirmFollowUp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase
      .extend({
        id: uuid.nullable(),
        sourceLine: words(500, "Copy the line that the hospital wrote."),
        whatAr: words(300, "Write it in Arabic for the patient.").regex(
          /[\u0600-\u06ff]/,
          "Write it in Arabic for the patient.",
        ),
        dueOn: date,
        repeatMonths: z.number().int().min(1).max(60).nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { saveFollowUp } = await import("./retention.server");
    return { message: await saveFollowUp(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const endFollowUp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofRow.extend({ how: z.enum(["done", "deleted"]) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { closeFollowUp } = await import("./retention.server");
    return { message: await closeFollowUp(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const decideRetentionMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ofRow.extend({ decision: draftDecision }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const staff = await staffFor(context, data.caseId);
    const { decideRetention } = await import("./retention.server");
    return { message: await decideRetention(await adminDb(), { ...data, staff }).catch(fail) };
  });

export const saveFamily = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase
      .extend({
        id: uuid.nullable(),
        relation: z.enum(RELATION_KEYS),
        firstName: z
          .string()
          .trim()
          .max(40)
          .transform((s) => withoutNumbers(s) || null),
        need: words(500, "Write the need in the patient's own words.").transform(withoutNumbers),
        agreedHow: words(200, "Write down how the patient agreed."),
        offerOn: date.nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { saveFamilyNote } = await import("./retention.server");
    return { message: await saveFamilyNote(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const removeFamily = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ofRow.parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { removeFamilyNote } = await import("./retention.server");
    return { message: await removeFamilyNote(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const setContactRule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase
      .extend({
        rule: z.enum(["no_greetings", "do_not_contact", "passed_away"]),
        isOn: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    // The database checks the role, and logs it.
    const { error } = await (context.supabase as unknown as SupabaseClient).rpc(
      "set_contact_rule",
      { p_case_id: data.caseId, p_rule: data.rule, p_on: data.isOn },
    );
    if (error) {
      throw new Error(isMissingSchemaError(error) ? NEEDS_RETENTION_MIGRATION : error.message);
    }
    return { message: "Saved." };
  });
