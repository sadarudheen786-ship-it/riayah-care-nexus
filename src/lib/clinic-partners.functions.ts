/** Clinics in the Gulf. Admin only: each message goes out after the admin approves it. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PARTNER_STATUS_KEYS } from "./clinic-partners";
import type { PartnersPage } from "./clinic-partners.server";
import { requireAdmin } from "./require-admin";

type Done = { message: string };
const key = z
  .string()
  .regex(/^(clinic|doctor):./)
  .max(250);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null);

/** The first problem in words, not zod's list. */
function parse<T extends z.ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const read = schema.safeParse(input);
  if (!read.success) throw new Error(read.error.issues[0]?.message ?? "Check what you entered.");
  return read.data;
}
async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const getClinicPartners = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PartnersPage> => {
    await requireAdmin(context);
    const { loadPartners } = await import("./clinic-partners.server");
    return loadPartners(await adminDb()).catch(() => {
      throw new Error("The list could not be read. Try again.");
    });
  });

export const saveClinicPartner = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z.object({
        key,
        status: z.enum(PARTNER_STATUS_KEYS),
        email: optional(254).refine((v) => v === null || z.string().email().safeParse(v).success, {
          message: "This email address is not complete.",
        }),
        whatsapp: optional(30)
          .transform((v) => v?.replace(/\D/g, "").replace(/^00/, "") || null)
          .refine((v) => v === null || /^[1-9]\d{9,14}$/.test(v), {
            message: "Write the WhatsApp number with its country code, like +968 …",
          }),
        note: optional(500),
      }),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { savePartner } = await import("./clinic-partners.server");
    await savePartner(await adminDb(), data, staffId);
    return { message: "Saved." };
  });

/** One clinic and one message in each call. */
export const approveClinicMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    parse(
      z
        .object({
          key,
          channel: z.enum(["email", "whatsapp"]),
          subject: optional(200),
          body: z.string().trim().min(1, "The message is empty.").max(8000),
        })
        .refine((m) => m.channel === "whatsapp" || m.subject, "Write a subject."),
      input,
    ),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context, "Only the admin can approve these messages.");
    if (!staffId) throw new Error("Your login has no staff profile yet.");
    const { sendToClinic } = await import("./clinic-partners.server");
    return { message: await sendToClinic(await adminDb(), { ...data, staffId }) };
  });
