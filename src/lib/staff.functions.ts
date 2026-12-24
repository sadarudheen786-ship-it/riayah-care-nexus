/**
 * Staff accounts: admins add staff, choose their role and switch logins on
 * or off. Every function here checks that the caller is an admin first; the
 * service-role client is only used after that check.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { hasAdminRole, STAFF_ROLE_CHOICES, type StaffRole } from "./auth-access";

const STAFF_ROLES = STAFF_ROLE_CHOICES.map((choice) => choice.value) as [StaffRole, ...StaffRole[]];

async function requireAdmin(supabase: SupabaseClient<Database>, authUserId: string) {
  const { data, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", authUserId);
  if (error || !hasAdminRole((data ?? []).map((row) => row.role as string))) {
    throw new Error("Only the admin can manage staff.");
  }
}

/** Only an https origin with a plain host name, such as the CRM's own address. */
const appOriginSchema = z
  .string()
  .url()
  .refine((value) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(value), "Invalid app address.");

export type StaffMember = {
  id: string;
  authUserId: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  role: StaffRole | null;
  isActive: boolean;
  isMe: boolean;
  lastLoginAt: string | null;
  hasLogin: boolean;
};

export const listStaff = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<StaffMember[]> => {
    await requireAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [users, roles, authUsers] = await Promise.all([
      supabaseAdmin
        .from("users")
        .select("id, auth_user_id, full_name, email, phone, job_title, is_active")
        .is("deleted_at", null)
        .order("created_at", { ascending: true }),
      supabaseAdmin.from("user_roles").select("user_id, role"),
      supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 }),
    ]);
    if (users.error) throw users.error;
    if (roles.error) throw roles.error;

    const roleByUser = new Map<string, StaffRole>();
    for (const row of roles.data ?? []) {
      const role = row.role as StaffRole;
      // Admin wins if someone has more than one role.
      if (!roleByUser.has(row.user_id) || role === "admin") roleByUser.set(row.user_id, role);
    }
    const lastSignIn = new Map(
      (authUsers.data?.users ?? []).map((u) => [u.id, u.last_sign_in_at ?? null]),
    );

    return (users.data ?? []).map((u) => ({
      id: u.id,
      authUserId: u.auth_user_id,
      name: u.full_name,
      email: u.email,
      phone: u.phone,
      jobTitle: u.job_title,
      role: u.auth_user_id ? (roleByUser.get(u.auth_user_id) ?? null) : null,
      isActive: u.is_active,
      isMe: u.auth_user_id === context.userId,
      lastLoginAt: u.auth_user_id ? (lastSignIn.get(u.auth_user_id) ?? null) : null,
      hasLogin: Boolean(u.auth_user_id),
    }));
  });

async function linkFor(email: string, fullName: string, redirectTo: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const invite = await supabaseAdmin.auth.admin.generateLink({
    type: "invite",
    email,
    options: { redirectTo, data: { full_name: fullName } },
  });
  if (!invite.error && invite.data.user) {
    return { authUserId: invite.data.user.id, link: invite.data.properties.action_link };
  }
  // Someone who already has a login gets a set-password link instead.
  const recovery = await supabaseAdmin.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo },
  });
  if (recovery.error || !recovery.data.user) {
    throw new Error(
      invite.error?.message ?? recovery.error?.message ?? "Could not create the login.",
    );
  }
  return { authUserId: recovery.data.user.id, link: recovery.data.properties.action_link };
}

async function setOnlyRole(authUserId: string, role: StaffRole) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error: deleteError } = await supabaseAdmin
    .from("user_roles")
    .delete()
    .eq("user_id", authUserId)
    .neq("role", role);
  if (deleteError) throw deleteError;
  const { error } = await supabaseAdmin
    .from("user_roles")
    .upsert({ user_id: authUserId, role }, { onConflict: "user_id,role", ignoreDuplicates: true });
  if (error) throw error;
}

export const addStaffMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        fullName: z.string().trim().min(2).max(120),
        email: z.string().trim().toLowerCase().email().max(200),
        phone: z.string().trim().max(40).optional(),
        jobTitle: z.string().trim().max(120).optional(),
        role: z.enum(STAFF_ROLES),
        appOrigin: appOriginSchema,
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { authUserId, link } = await linkFor(
      data.email,
      data.fullName,
      `${data.appOrigin}/reset-password`,
    );

    const byLogin = await supabaseAdmin
      .from("users")
      .select("id")
      .eq("auth_user_id", authUserId)
      .maybeSingle();
    const byEmail = byLogin.data
      ? null
      : await supabaseAdmin.from("users").select("id").eq("email", data.email).maybeSingle();
    const existing = byLogin.data ?? byEmail?.data ?? null;
    const row = {
      full_name: data.fullName,
      email: data.email,
      phone: data.phone || null,
      job_title: data.jobTitle || null,
      auth_user_id: authUserId,
      is_active: true,
      deleted_at: null,
    };
    const { error: saveError } = existing
      ? await supabaseAdmin.from("users").update(row).eq("id", existing.id)
      : await supabaseAdmin.from("users").insert(row);
    if (saveError) throw saveError;

    await setOnlyRole(authUserId, data.role);
    // A login that was switched off earlier is switched back on.
    await supabaseAdmin.auth.admin.updateUserById(authUserId, { ban_duration: "none" });

    return {
      link,
      message: `${data.fullName} was added. Send them the link to set their password.`,
    };
  });

export const newStaffLoginLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ staffId: z.string().uuid(), appOrigin: appOriginSchema }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: staff } = await supabaseAdmin
      .from("users")
      .select("email, full_name")
      .eq("id", data.staffId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!staff?.email) throw new Error("This staff member has no email address.");
    const { link } = await linkFor(
      staff.email,
      staff.full_name,
      `${data.appOrigin}/reset-password`,
    );
    return { link };
  });

export const updateStaffMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        staffId: z.string().uuid(),
        role: z.enum(STAFF_ROLES).optional(),
        isActive: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: staff } = await supabaseAdmin
      .from("users")
      .select("id, auth_user_id, full_name")
      .eq("id", data.staffId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!staff) throw new Error("Staff member not found.");
    const isMe = staff.auth_user_id === context.userId;
    if (isMe && (data.isActive === false || (data.role && data.role !== "admin"))) {
      throw new Error("You can't remove your own admin access.");
    }

    if (data.role) {
      if (!staff.auth_user_id) throw new Error("Create a login for this person first.");
      await setOnlyRole(staff.auth_user_id, data.role);
    }
    if (data.isActive !== undefined) {
      const { error } = await supabaseAdmin
        .from("users")
        .update({ is_active: data.isActive })
        .eq("id", staff.id);
      if (error) throw error;
      if (staff.auth_user_id) {
        // A switched-off login can't sign in again until it is switched back on.
        const { error: banError } = await supabaseAdmin.auth.admin.updateUserById(
          staff.auth_user_id,
          { ban_duration: data.isActive ? "none" : "876000h" },
        );
        if (banError) throw banError;
      }
    }
    return { message: `${staff.full_name} was updated.` };
  });
