/**
 * Server functions about the signed-in staff member: their profile, roles and
 * notifications. RLS lets each user read their own `users` row, roles and
 * notifications; we still filter by the caller explicitly.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { canManageLeads, hasAdminRole } from "./auth-access";

export type MyProfile = {
  staffId: string | null;
  fullName: string | null;
  email: string | null;
  jobTitle: string | null;
  roles: string[];
  isAdmin: boolean;
  /** May assign coordinators, move stages and mark leads lost (same as the cases policy). */
  canManageLeads: boolean;
};

export const getMyProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MyProfile> => {
    const supabase = context.supabase;
    const [staff, profile, roles] = await Promise.all([
      supabase
        .from("users")
        .select("id, full_name, email, job_title")
        .eq("auth_user_id", context.userId)
        .maybeSingle(),
      supabase.from("profiles").select("display_name").eq("id", context.userId).maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", context.userId),
    ]);

    const roleList = (roles.data ?? []).map((r) => r.role as string);
    const claimEmail = typeof context.claims.email === "string" ? context.claims.email : null;

    return {
      staffId: staff.data?.id ?? null,
      fullName: staff.data?.full_name || profile.data?.display_name || null,
      email: staff.data?.email ?? claimEmail,
      jobTitle: staff.data?.job_title ?? null,
      roles: roleList,
      isAdmin: hasAdminRole(roleList),
      canManageLeads: canManageLeads(roleList),
    };
  });

export type MyNotification = {
  id: string;
  title: string;
  body: string | null;
  type: string;
  createdAt: string;
  readAt: string | null;
  caseId: string | null;
};

async function staffIdFor(
  supabase: SupabaseClient<Database>,
  authUserId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from("users")
    .select("id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  return data?.id ?? null;
}

export const getMyNotifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MyNotification[]> => {
    const staffId = await staffIdFor(context.supabase, context.userId);
    if (!staffId) return [];

    const { data, error } = await context.supabase
      .from("notifications")
      .select("id, title, body, notification_type, created_at, read_at, case_id")
      .eq("recipient_user_id", staffId)
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw error;

    return (data ?? []).map((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      type: n.notification_type,
      createdAt: n.created_at,
      readAt: n.read_at,
      caseId: n.case_id,
    }));
  });

export const markNotificationsRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ ids: z.array(z.string().uuid()).max(100).optional() }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    const staffId = await staffIdFor(context.supabase, context.userId);
    if (!staffId) return { ok: true };

    let query = context.supabase
      .from("notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("recipient_user_id", staffId)
      .is("read_at", null);
    if (data.ids?.length) query = query.in("id", data.ids);

    const { error } = await query;
    if (error) throw error;
    return { ok: true };
  });
