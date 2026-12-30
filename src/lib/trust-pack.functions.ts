/** Trust packs, for staff. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_SALES_MIGRATION } from "./first-reply";
import { isMissingSchemaError } from "./hospital-profile";
import type { TrustPackItem } from "./trust-pack.server";

type Done = { message: string };
const uuid = z.string().uuid();

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_SALES_MIGRATION);
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

export const listTrustPacks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid.nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<TrustPackItem[] | null> => {
    const { loadTrustPacks } = await import("./trust-pack.server");
    return loadTrustPacks(context.supabase as unknown as SupabaseClient, data.caseId);
  });

export const prepareTrustPack = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    const { staffId } = await leadForStaff(context, data.caseId);
    const { draftTrustPack } = await import("./trust-pack.server");
    const message = await draftTrustPack(await adminDb(), {
      caseId: data.caseId,
      staffId,
    }).catch(fail);
    return { message };
  });

export const decideTrustPackDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseId: uuid,
        packId: uuid,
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
    const { decideTrustPack } = await import("./trust-pack.server");
    return { message: await decideTrustPack(await adminDb(), { ...data, staff }).catch(fail) };
  });
