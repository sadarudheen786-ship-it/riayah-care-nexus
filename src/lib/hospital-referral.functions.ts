/**
 * Hospital list and "Send to hospital" for leads. Signed-in staff can send and
 * see requests; only admins can add hospitals or change their email.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { hasAdminRole } from "./auth-access";

type Context = { supabase: SupabaseClient<Database>; userId: string };

async function staffIdFor(context: Context): Promise<string | null> {
  const { data } = await context.supabase
    .from("users")
    .select("id")
    .eq("auth_user_id", context.userId)
    .maybeSingle();
  return data?.id ?? null;
}

async function requireAdmin(context: Context) {
  const { data } = await context.supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", context.userId);
  if (!hasAdminRole((data ?? []).map((r) => r.role as string))) {
    throw new Error("Only the admin can change the hospital list.");
  }
}

export type HospitalContact = {
  id: string;
  name: string;
  /** Where Send to hospital emails go: the "opinion" contact, else the hospital's own email. */
  email: string | null;
  /** The hospital's own email field (hospitals.email), edited in Settings. */
  deskEmail: string | null;
  city: string | null;
};

export const listHospitalContacts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<HospitalContact[]> => {
    const { data, error } = await context.supabase
      .from("hospitals")
      .select("id, name, email, city, is_active")
      .is("deleted_at", null)
      .eq("is_active", true)
      .order("name");
    if (error) throw error;
    const { resolveOpinionEmails } = await import("./hospital-contacts.server");
    const opinionEmails = await resolveOpinionEmails(
      context.supabase as unknown as SupabaseClient,
      data ?? [],
    );
    return (data ?? []).map((h) => ({
      id: h.id,
      name: h.name,
      email: opinionEmails.get(h.id) ?? null,
      deskEmail: h.email,
      city: h.city,
    }));
  });

export const saveHospitalContact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid().optional(),
        name: z.string().trim().min(2).max(160),
        email: z.string().trim().toLowerCase().email().max(200).or(z.literal("")),
        city: z.string().trim().max(80).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const row = { name: data.name, email: data.email || null, city: data.city || null };
    const { error } = data.id
      ? await supabaseAdmin.from("hospitals").update(row).eq("id", data.id)
      : await supabaseAdmin.from("hospitals").insert({ ...row, country: "India", is_active: true });
    if (error) throw error;
    return { message: `${data.name} saved.` };
  });

export const removeHospitalContact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("hospitals")
      .update({ is_active: false })
      .eq("id", data.id);
    if (error) throw error;
    return { message: "Hospital removed from the list." };
  });

export type LeadHospitalEmail = {
  id: string;
  hospitalName: string;
  toEmail: string;
  subject: string;
  status: "sent" | "failed" | "replied" | "cancelled";
  errorMessage: string | null;
  sentAt: string;
  reminderCount: number;
  lastReminderAt: string | null;
  repliedAt: string | null;
  /** Reply emails matched to this request, newest first, quoted tails removed. */
  replies: Array<{ id: string; occurredAt: string; text: string }>;
};

async function assertCanSeeCase(context: Context, caseId: string) {
  const { data, error } = await context.supabase
    .from("cases")
    .select("id")
    .eq("id", caseId)
    .maybeSingle();
  if (error || !data) throw new Error("Lead not found.");
}

export const listLeadHospitalEmails = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<LeadHospitalEmail[]> => {
    await assertCanSeeCase(context, data.caseId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await (supabaseAdmin as unknown as SupabaseClient)
      .from("hospital_case_emails")
      .select("*")
      .eq("case_id", data.caseId)
      .order("sent_at", { ascending: false });
    if (error) throw error;
    const requestRows = (rows ?? []) as Array<Record<string, unknown>>;
    const { data: replyRows } = await (supabaseAdmin as unknown as SupabaseClient)
      .from("communications")
      .select("id, from_identifier, body, occurred_at, provider_payload")
      .eq("case_id", data.caseId)
      .eq("provider", "resend_inbound")
      .is("deleted_at", null)
      .order("occurred_at", { ascending: false })
      .limit(100);
    const { matchHospitalReplies, replyRequestId } = await import("./case-workspace");
    const replies = matchHospitalReplies(
      requestRows.map((r) => ({
        id: r.id as string,
        hospitalName: r.hospital_name as string,
        toEmail: r.to_email as string,
        sentAt: r.sent_at as string,
      })),
      ((replyRows ?? []) as Array<Record<string, unknown>>).map((m) => ({
        id: m.id as string,
        fromAddress: (m.from_identifier as string | null) ?? null,
        body: (m.body as string | null) ?? null,
        occurredAt: m.occurred_at as string,
        requestId: replyRequestId(m.provider_payload),
      })),
    );
    return requestRows.map((r) => ({
      id: r.id as string,
      hospitalName: r.hospital_name as string,
      toEmail: r.to_email as string,
      subject: r.subject as string,
      status: r.status as LeadHospitalEmail["status"],
      errorMessage: (r.error_message as string | null) ?? null,
      sentAt: r.sent_at as string,
      reminderCount: (r.reminder_count as number) ?? 0,
      lastReminderAt: (r.last_reminder_at as string | null) ?? null,
      repliedAt: (r.replied_at as string | null) ?? null,
      replies: replies[r.id as string] ?? [],
    }));
  });

export const sendLeadToHospitals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        hospitalIds: z.array(z.string().uuid()).min(1).max(6),
        note: z.string().trim().max(1500).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertCanSeeCase(context, data.caseId);
    const { emailSendingConfigured } = await import("./email/resend.server");
    if (!emailSendingConfigured()) throw new Error("Email sending is not set up yet.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendHospitalOpinionRequests } = await import("./email/hospital-referral.server");
    const result = await sendHospitalOpinionRequests(supabaseAdmin, {
      caseId: data.caseId,
      hospitalIds: data.hospitalIds,
      note: data.note || null,
      staffId: await staffIdFor(context),
    });
    const parts: string[] = [];
    if (result.sent.length) parts.push(`Sent to ${result.sent.join(", ")}.`);
    if (result.failed.length)
      parts.push(
        `Not sent: ${result.failed.map((f) => `${f.hospital} (${f.message})`).join("; ")}`,
      );
    return { ...result, message: parts.join(" ") };
  });

export const remindHospitalNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ emailId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await (supabaseAdmin as unknown as SupabaseClient)
      .from("hospital_case_emails")
      .select("*")
      .eq("id", data.emailId)
      .maybeSingle();
    if (!row) throw new Error("Request not found.");
    await assertCanSeeCase(context, (row as { case_id: string }).case_id);
    const { sendHospitalReminder } = await import("./email/hospital-referral.server");
    const ok = await sendHospitalReminder(supabaseAdmin, row as never, {
      staffId: await staffIdFor(context),
    });
    if (!ok) throw new Error("The reminder could not be sent.");
    return { message: "Reminder sent." };
  });

export const markHospitalReplied = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ emailId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as SupabaseClient;
    const { data: row } = await db
      .from("hospital_case_emails")
      .select("case_id, hospital_name")
      .eq("id", data.emailId)
      .maybeSingle();
    if (!row) throw new Error("Request not found.");
    await assertCanSeeCase(context, (row as { case_id: string }).case_id);
    const { error } = await db
      .from("hospital_case_emails")
      .update({ status: "replied", replied_at: new Date().toISOString() })
      .eq("id", data.emailId);
    if (error) throw error;
    return { message: `${(row as { hospital_name: string }).hospital_name} marked as replied.` };
  });
