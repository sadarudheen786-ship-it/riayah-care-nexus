/** Greetings on special days, for the admin: the dates, the batches and the templates. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { GreetingBatch } from "./greetings.server";
import { isMissingSchemaError } from "./hospital-profile";
import { requireAdmin } from "./require-admin";
import {
  NEEDS_RETENTION_MIGRATION,
  TEMPLATES,
  TEMPLATE_KEYS,
  TEMPLATE_STATES,
  specialDaysProblem,
  specialDaysSchema,
  type SpecialDays,
  type TemplateStates,
} from "./retention";

type Done = { message: string };
const uuid = z.string().uuid();

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  // 23514: the settings know these keys only from migration 0028 on.
  if (isMissingSchemaError(error) || (error as { code?: string } | null)?.code === "23514") {
    throw new Error(NEEDS_RETENTION_MIGRATION);
  }
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

/** The admin's staff id: a batch is always approved by somebody. */
async function adminId(context: { supabase: unknown; userId: string }): Promise<string> {
  const id = await requireAdmin(context, "Only the admin can approve greetings.");
  if (!id) throw new Error("Your staff profile is missing.");
  return id;
}

export type GreetingsPage = {
  /** Null before migration 0028. */
  batches: GreetingBatch[] | null;
  days: SpecialDays;
  templates: TemplateStates;
};

export const getGreetings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<GreetingsPage> => {
    await requireAdmin(context);
    const { loadBatches, loadSpecialDays } = await import("./greetings.server");
    const { loadTemplateStates } = await import("./retention.server");
    const admin = await adminDb();
    const [batches, days, templates] = await Promise.all([
      loadBatches(admin),
      loadSpecialDays(admin),
      loadTemplateStates(admin),
    ]).catch(fail);
    return { batches, days, templates };
  });

async function saveSetting(key: string, value: unknown, staffId: string): Promise<void> {
  const { error } = await (
    await adminDb()
  )
    .from("app_settings")
    .upsert(
      { key, value, updated_by: staffId, updated_at: new Date().toISOString() },
      { onConflict: "key" },
    );
  if (error) fail(error);
}

export const saveSpecialDays = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    const read = specialDaysSchema.safeParse(input);
    if (!read.success) throw new Error("Check the dates: each day needs a real date and a name.");
    return read.data;
  })
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await adminId(context);
    const problem = specialDaysProblem(data);
    if (problem) throw new Error(problem);
    await saveSetting("special_days", data, staffId);
    const { prepareGreetings } = await import("./greetings.server");
    await prepareGreetings(await adminDb(), new Date()).catch(fail);
    return { message: "Dates saved." };
  });

export const saveTemplateState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ key: z.enum(TEMPLATE_KEYS), state: z.enum(TEMPLATE_STATES) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await adminId(context);
    const { loadTemplateStates } = await import("./retention.server");
    const states = await loadTemplateStates(await adminDb());
    const next = { ...states, [data.key]: data.state };
    await saveSetting(
      "templates",
      Object.fromEntries(TEMPLATE_KEYS.map((key) => [TEMPLATES[key].name, next[key]])),
      staffId,
    );
    return { message: "Saved." };
  });

export const removeFromBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: uuid, isRemoved: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await adminId(context);
    const { setRemoved } = await import("./greetings.server");
    return { message: await setRemoved(await adminDb(), data).catch(fail) };
  });

export const decideGreetingBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: uuid,
        decision: z.enum(["approve", "skip", "undo"]),
        seen: z.array(uuid).max(1000),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await adminId(context);
    const { decideBatch } = await import("./greetings.server");
    return { message: await decideBatch(await adminDb(), { ...data, staffId }).catch(fail) };
  });
