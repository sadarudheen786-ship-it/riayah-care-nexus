/** The negotiation pack of a hospital. Everything here is admin only. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isMissingSchemaError } from "./hospital-profile";
import { NEEDS_MARKET_MIGRATION, type Pack } from "./negotiation";
import { requireAdmin } from "./require-admin";

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose both dates.")
  .refine((d) => !Number.isNaN(Date.parse(d)), "Choose both dates.");
const periodSchema = z
  .object({ hospitalId: z.string().uuid(), from: day, to: day })
  .refine((p) => p.from <= p.to, "The first day must be before the last day.");
function readPeriod(input: unknown) {
  const read = periodSchema.safeParse(input);
  if (!read.success) throw new Error(read.error.issues[0].message);
  return read.data;
}

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const getPack = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(readPeriod)
  .handler(async ({ data, context }): Promise<Pack> => {
    await requireAdmin(context);
    const { loadPack } = await import("./negotiation.server");
    const pack = await loadPack(await adminDb(), data).catch(() => {
      throw new Error("The numbers could not be read. Try again.");
    });
    if (!pack) throw new Error("Hospital not found.");
    return pack;
  });

export const makePackPdf = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(readPeriod)
  .handler(async ({ data, context }): Promise<{ base64: string }> => {
    await requireAdmin(context);
    const { packPdf } = await import("./negotiation.server");
    return { base64: (await packPdf(data)).toString("base64") };
  });

/** For the PDF maker, with the short-lived key that only an admin can make. */
export const getPrintPack = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ key: z.string().max(400) }).parse(input))
  .handler(async ({ data }): Promise<Pack | null> => {
    const { loadPack, readPackKey } = await import("./negotiation.server");
    const period = readPackKey(data.key);
    return period ? loadPack(await adminDb(), period).catch(() => null) : null;
  });

export const saveMarket = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    const read = z
      .object({
        hospitalId: z.string().uuid(),
        /** Null: not known any more. */
        patientsPerYear: z
          .number()
          .int("Enter a whole number.")
          .min(1, "Enter a number above 0.")
          .max(1_000_000, "This number is too high.")
          .nullable(),
        source: z
          .string()
          .trim()
          .max(200)
          .transform((v) => v || null),
      })
      .safeParse(input);
    if (!read.success) throw new Error(read.error.issues[0].message);
    return read.data;
  })
  .handler(async ({ data, context }): Promise<{ message: string }> => {
    const staffId = await requireAdmin(context);
    const table = (await adminDb()).from("hospital_market");
    const { error } =
      data.patientsPerYear === null
        ? await table.delete().eq("hospital_id", data.hospitalId)
        : await table.upsert(
            {
              hospital_id: data.hospitalId,
              patients_per_year: data.patientsPerYear,
              source: data.source,
              updated_by: staffId,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "hospital_id" },
          );
    if (isMissingSchemaError(error)) throw new Error(NEEDS_MARKET_MIGRATION);
    if (error) throw new Error("That did not work. Try again.");
    return { message: "Saved." };
  });
