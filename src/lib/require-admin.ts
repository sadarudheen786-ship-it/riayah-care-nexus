/** Server functions that only an admin may use. Row-level security says the same. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { hasAdminRole } from "./auth-access";

/** The admin's staff id; anyone else is refused with `message`. */
export async function requireAdmin(
  context: { supabase: unknown; userId: string },
  message = "Only the admin can see and change this.",
): Promise<string | null> {
  const db = context.supabase as SupabaseClient;
  const [roles, staff] = await Promise.all([
    db.from("user_roles").select("role").eq("user_id", context.userId),
    db.from("users").select("id").eq("auth_user_id", context.userId).maybeSingle(),
  ]);
  if (!hasAdminRole(((roles.data ?? []) as { role: string }[]).map((r) => r.role))) {
    throw new Error(message);
  }
  return (staff.data as { id: string } | null)?.id ?? null;
}
