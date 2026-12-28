/** Calls: what staff do in a case, and the admin's hours and Google Calendar. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  CALL_LENGTHS,
  CALL_OUTCOMES,
  DEFAULT_CALL_MINUTES,
  WEEKDAYS,
  minutesOf,
  readCallSettings,
  type CallHours,
} from "./calls";
import type { CallListItem } from "./calls.server";
import type { CalendarState } from "./google-calendar.server";
import { isMissingSchemaError } from "./hospital-profile";
import { NEEDS_GROWTH_MIGRATION } from "./lead-origin";
import { requireAdmin } from "./require-admin";

type Done = { message: string };
const uuid = z.string().uuid();
const lead = z.object({ caseId: uuid });

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

async function staffFor(context: { supabase: unknown; userId: string }, caseId: string) {
  const { leadForStaff } = await import("./case-journey.server");
  return leadForStaff(context, caseId);
}

/** Our own messages reach the user; what the database says does not. */
function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_GROWTH_MIGRATION);
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

/* ---------- in a case ---------- */

export const listCalls = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid.nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<CallListItem[] | null> => {
    const { loadCalls } = await import("./calls.server");
    return loadCalls(context.supabase as unknown as SupabaseClient, data.caseId).catch(fail);
  });

export const offerCall = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => lead.parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const staff = await staffFor(context, data.caseId);
    const { draftOffer } = await import("./calls.server");
    const message = await draftOffer(await admin(), { caseId: data.caseId, ...staff }).catch(fail);
    return { message };
  });

export const decideOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    lead
      .extend({
        offerId: uuid,
        decision: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("send"), text: z.string().trim().min(1).max(1000) }),
          z.object({ kind: z.literal("close") }),
        ]),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staff = await staffFor(context, data.caseId);
    const db = await admin();
    if (data.decision.kind === "send") {
      const { sendOffer } = await import("./calls.server");
      const { offerId, caseId } = data;
      const message = await sendOffer(db, {
        offerId,
        caseId,
        text: data.decision.text,
        staff,
      }).catch(fail);
      return { message };
    }
    const { error } = await db
      .from("call_offers")
      .update({ status: "closed", updated_at: new Date().toISOString() })
      .eq("id", data.offerId)
      .eq("case_id", data.caseId)
      .in("status", ["draft", "sent", "problem"]);
    if (error) fail(error);
    return { message: "Offer closed." };
  });

const callOf = lead.extend({ callId: uuid });

export const saveCallOutcome = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    callOf
      .extend({
        outcome: z.enum(
          Object.keys(CALL_OUTCOMES) as [
            keyof typeof CALL_OUTCOMES,
            ...(keyof typeof CALL_OUTCOMES)[],
          ],
        ),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { saveOutcome } = await import("./calls.server");
    return { message: await saveOutcome(await admin(), { ...data, staffId }).catch(fail) };
  });

export const cancelBookedCall = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => callOf.parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { cancelCall } = await import("./calls.server");
    return { message: await cancelCall(await admin(), { ...data, staffId }).catch(fail) };
  });

/* ---------- settings (admin) ---------- */

export type CallSettingsPage = {
  isReady: boolean;
  hours: CallHours;
  minutes: number;
  calendar: { state: CalendarState; email: string | null };
  /** To be entered in the Google Cloud console. */
  redirectUri: string;
};

export const getCallSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CallSettingsPage> => {
    await requireAdmin(context);
    const db = await admin();
    const { calendarState, redirectUri } = await import("./google-calendar.server");
    const { data, error } = await db.from("app_settings").select("value").eq("key", "calls");
    if (error && !isMissingSchemaError(error)) fail(error);
    const settings = readCallSettings((data as { value: unknown }[] | null)?.[0]?.value);
    return {
      isReady: !error,
      hours: settings?.hours ?? WEEKDAYS.map(() => null),
      minutes: settings?.minutes ?? DEFAULT_CALL_MINUTES,
      calendar: error ? { state: "off", email: null } : await calendarState(db).catch(fail),
      redirectUri: redirectUri(),
    };
  });

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");

export const saveCallSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        hours: z.array(z.object({ from: clock, to: clock }).nullable()).length(7),
        minutes: z.number().refine((m) => CALL_LENGTHS.includes(m)),
      })
      .refine(
        (v) => v.hours.every((day) => !day || minutesOf(day.to) - minutesOf(day.from) >= v.minutes),
        "On each day, the end has to be later than the start.",
      )
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { error } = await (await admin()).from("app_settings").upsert(
      {
        key: "calls",
        value: data,
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
    if (error) fail(error);
    return { message: "Call hours saved." };
  });

export const startGoogleConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ url: string }> => {
    await requireAdmin(context);
    const { connectUrl } = await import("./google-calendar.server");
    return { url: connectUrl(context.userId) };
  });

export const finishGoogleConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(500) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { finishConnecting } = await import("./google-calendar.server");
    const email = await finishConnecting(await admin(), {
      ...data,
      userId: context.userId,
      staffId,
    }).catch(fail);
    return { message: `Google Calendar is connected${email ? `: ${email}` : ""}.` };
  });

export const disconnectGoogle = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Done> => {
    await requireAdmin(context);
    const { disconnect } = await import("./google-calendar.server");
    await disconnect(await admin()).catch(fail);
    return { message: "Google Calendar is disconnected." };
  });
