/** The arrival day for staff: the plan, the message to approve, and the hospital. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_CARE_MIGRATION } from "./arrival";
import type { ArrivalCard, CareDraft } from "./arrival.server";
import { draftDecision } from "./draft-decision";
import { isMissingSchemaError } from "./hospital-profile";
import { fullPhone } from "./opinion";

type Done = { message: string };
const uuid = z.string().uuid();
const ofCase = z.object({ caseId: uuid });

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

export const getArrival = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ofCase.parse(input))
  .handler(async ({ data, context }): Promise<ArrivalCard | null> => {
    await staffFor(context, data.caseId);
    const { loadArrivalCard } = await import("./arrival.server");
    return loadArrivalCard(
      context.supabase as unknown as SupabaseClient,
      await adminDb(),
      data.caseId,
    ).catch(fail);
  });

export const listCareDrafts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CareDraft[]> => {
    const { loadCareDrafts } = await import("./arrival.server");
    return loadCareDrafts(context.supabase as unknown as SupabaseClient, await adminDb());
  });

const words = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => s || null);

export const saveArrivalPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase
      .extend({
        plan: z.object({
          driverName: words(80),
          driverPhone: words(30).refine(
            (phone) => phone === null || fullPhone(phone, "") !== null,
            "Write the driver's phone with the country code, e.g. +91 …",
          ),
          car: words(80),
          meetingPoint: words(200),
          flightNumber: words(20),
          visitOn: z
            .string()
            .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Choose a date.")
            .transform((s) => s || null),
          hospitalId: uuid.nullable(),
          isSimReady: z.boolean(),
        }),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { saveArrival } = await import("./arrival.server");
    const { hasDriver } = await saveArrival(await adminDb(), { ...data, staffId }).catch(fail);
    if (hasDriver) {
      // The travel checklist has a line for it as well.
      const { error } = await (context.supabase as unknown as SupabaseClient).rpc(
        "set_travel_item",
        { p_case_id: data.caseId, p_item: "pickup_arranged", p_done: true },
      );
      if (error) return { message: "Saved. Tick “Airport pickup arranged” yourself." };
    }
    return { message: "Arrival plan saved." };
  });

export const decideArrivalMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase.extend({ id: uuid, decision: draftDecision }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staff = await staffFor(context, data.caseId);
    const { decideArrival } = await import("./arrival.server");
    return { message: await decideArrival(await adminDb(), { ...data, staff }).catch(fail) };
  });

export const markHospitalInformed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase.extend({ flightOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { markInformed } = await import("./arrival.server");
    return { message: await markInformed(await adminDb(), { ...data, staffId }).catch(fail) };
  });
