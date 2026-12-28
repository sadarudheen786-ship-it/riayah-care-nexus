/** Doctor video calls: what staff do in a case and on the Command Center. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { DOCTOR_CALL_OUTCOMES, fromIndiaClock, type DoctorCallOutcome } from "./doctor-calls";
import type { DoctorCall } from "./doctor-calls.server";
import { NEEDS_SALES_MIGRATION } from "./first-reply";
import { isMissingSchemaError } from "./hospital-profile";

type Done = { message: string };
const uuid = z.string().uuid();
const of = z.object({ caseId: uuid, callId: uuid });
const clock = z.string().transform((value, ctx) => {
  const at = fromIndiaClock(value);
  if (!at) ctx.addIssue({ code: "custom", message: "Enter a date and a time." });
  return at ?? "";
});

async function open(context: { supabase: unknown; userId: string }, caseId: string) {
  const { leadForStaff } = await import("./case-journey.server");
  const staff = await leadForStaff(context, caseId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const server = await import("./doctor-calls.server");
  return { staff, admin: supabaseAdmin as unknown as SupabaseClient, server };
}

/** Our own messages reach the user; what the database says does not. */
async function done(run: Promise<string>): Promise<Done> {
  try {
    return { message: await run };
  } catch (error) {
    if (isMissingSchemaError(error)) throw new Error(NEEDS_SALES_MIGRATION);
    if (error instanceof Error) throw error;
    throw new Error("That did not work. Try again.");
  }
}

export const listDoctorCalls = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid.nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<DoctorCall[] | null> => {
    const { loadDoctorCalls } = await import("./doctor-calls.server");
    return loadDoctorCalls(context.supabase as unknown as SupabaseClient, data.caseId);
  });

export const prepareDoctorCall = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ caseId: uuid, requestId: uuid, slots: z.array(clock).length(3).nullable() })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staff, admin, server } = await open(context, data.caseId);
    return done(server.draftDoctorCall(admin, { ...data, staffId: staff.staffId }));
  });

export const approveDoctorRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    of.extend({ text: z.string().trim().min(1).max(4000) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staff, admin, server } = await open(context, data.caseId);
    return done(server.sendDoctorRequest(admin, { ...data, staff }));
  });

export const saveDoctorCallTime = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    of.extend({ startsAt: clock, meetingUrl: z.string().trim().max(600) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { admin, server } = await open(context, data.caseId);
    return done(server.setDoctorCallTime(admin, data));
  });

export const approveDoctorCallMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    of
      .extend({ text: z.string().trim().min(1).max(2000), how: z.enum(["send", "phone"]) })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staff, admin, server } = await open(context, data.caseId);
    return done(server.tellPatient(admin, { ...data, staff }));
  });

export const saveDoctorCallOutcome = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    of
      .extend({
        outcome: z.enum(
          Object.keys(DOCTOR_CALL_OUTCOMES) as [DoctorCallOutcome, ...DoctorCallOutcome[]],
        ),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staff, admin, server } = await open(context, data.caseId);
    return done(server.saveDoctorOutcome(admin, { ...data, staffId: staff.staffId }));
  });

export const confirmDoctorCallTime = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => of.parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { admin, server } = await open(context, data.caseId);
    return done(server.keepDoctorCallTime(admin, data));
  });

export const endDoctorCall = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => of.parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { staff, admin, server } = await open(context, data.caseId);
    return done(server.closeDoctorCall(admin, { ...data, staffId: staff.staffId }));
  });
