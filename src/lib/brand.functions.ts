/** The brand settings: the admin writes them, staff read them for the check of a draft. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  NEEDS_BRAND_MIGRATION,
  brandSchema,
  readBrand,
  type Brand,
  type BrandWarning,
} from "./brand";
import { requireAdmin } from "./require-admin";
import { requireStaff } from "./require-staff";

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

async function loadBrand(admin: SupabaseClient): Promise<Brand | null> {
  const { data, error } = await admin
    .from("app_settings")
    .select("value")
    .eq("key", "brand")
    .maybeSingle();
  if (error) throw new Error("The brand settings could not be read.");
  return readBrand((data as { value?: unknown } | null)?.value);
}

export const getBrand = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ brand: Brand | null }> => {
    await requireStaff(context);
    return { brand: await loadBrand(await adminDb()) };
  });

export const saveBrand = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    const read = brandSchema.safeParse(input);
    if (!read.success) throw new Error(read.error.issues[0].message);
    return read.data;
  })
  .handler(async ({ data, context }): Promise<{ message: string }> => {
    const staffId = await requireAdmin(context);
    const { error } = await (
      await adminDb()
    )
      .from("app_settings")
      .upsert(
        { key: "brand", value: data, updated_by: staffId, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
    // 23514: the settings know the brand only from migration 0031 on.
    if (error?.code === "23514") throw new Error(NEEDS_BRAND_MIGRATION);
    if (error) throw new Error("That did not work. Try again.");
    return {
      message: readBrand(data)
        ? "Saved. Drafts are checked from now on."
        : "Saved. Nothing is checked.",
    };
  });

/** Your notes on the tone need a reader, so the AI compares the text with them, on request. */
export const checkTone = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ text: z.string().trim().min(1).max(4000) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<{ warnings: BrandWarning[] }> => {
    await requireStaff(context);
    const brand = await loadBrand(await adminDb());
    if (!brand?.tone) return { warnings: [] };
    const { compareTone } = await import("./brand-tone.server");
    return { warnings: await compareTone(data.text, brand) };
  });
