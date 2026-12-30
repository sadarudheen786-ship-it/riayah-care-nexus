/** Server functions for all staff; a viewer is refused, as row-level security does. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { canManageLeads, hasAdminRole } from "./auth-access";

export async function requireStaff(context: {
  supabase: unknown;
  userId: string;
}): Promise<{ isAdmin: boolean; staffId: string | null }> {
  const db = context.supabase as SupabaseClient;
  const [roles, staff] = await Promise.all([
    db.from("user_roles").select("role").eq("user_id", context.userId),
    db.from("users").select("id").eq("auth_user_id", context.userId).maybeSingle(),
  ]);
  const names = ((roles.data ?? []) as { role: string }[]).map((r) => r.role);
  if (!canManageLeads(names)) throw new Error("Only staff can see and change this.");
  return {
    isAdmin: hasAdminRole(names),
    staffId: (staff.data as { id: string } | null)?.id ?? null,
  };
}
