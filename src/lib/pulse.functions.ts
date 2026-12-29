/** The satisfaction pulse for staff: approve, write down, solve, and see the ratings. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_QUALITY_MIGRATION } from "./consent";
import { isMissingSchemaError } from "./hospital-profile";
import type { HospitalRating, PulseItem } from "./pulse.server";

type Done = { message: string };
const uuid = z.string().uuid();
const of = { caseId: uuid, pulseId: uuid };

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_QUALITY_MIGRATION);
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

export const listPulses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid.nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<PulseItem[] | null> => {
    const { loadPulses } = await import("./pulse.server");
    return loadPulses(context.supabase as unknown as SupabaseClient, data.caseId);
  });

export const decidePulseDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        ...of,
        decision: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("send"), text: z.string().trim().min(1).max(4000) }),
          z.object({ kind: z.literal("phone"), text: z.string().trim().min(1).max(4000) }),
          z.object({ kind: z.literal("skip") }),
        ]),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    const staff = await leadForStaff(context, data.caseId);
    const { decidePulse } = await import("./pulse.server");
    return { message: await decidePulse(await adminDb(), { ...data, staff }).catch(fail) };
  });

export const writeDownRating = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ ...of, rating: z.number().int().min(1).max(5), words: z.string().trim().max(500) })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    const { staffId } = await leadForStaff(context, data.caseId);
    const { writeRating } = await import("./pulse.server");
    return { message: await writeRating(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const solveLowRating = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ ...of, note: z.string().trim().min(1, "Write what was done.").max(500) })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    const { staffId } = await leadForStaff(context, data.caseId);
    const { handleLowRating } = await import("./pulse.server");
    return { message: await handleLowRating(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const getHospitalRating = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ hospitalId: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<HospitalRating | null> => {
    const { loadHospitalRating } = await import("./pulse.server");
    return loadHospitalRating(context.supabase as unknown as SupabaseClient, data.hospitalId);
  });
