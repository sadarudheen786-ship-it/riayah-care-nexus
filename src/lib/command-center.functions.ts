/**
 * Command Center server functions. Signed-in staff can read it; only the admin
 * can send the daily brief by hand (for testing).
 */

import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { hasAdminRole } from "./auth-access";
import type { CommandCenterData } from "./command-center.server";

export const getCommandCenter = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CommandCenterData> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadCommandCenter } = await import("./command-center.server");
    return loadCommandCenter(
      context.supabase as unknown as SupabaseClient,
      supabaseAdmin as unknown as SupabaseClient,
    );
  });

export const sendDailyBriefNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: roles, error } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    if (error || !hasAdminRole((roles ?? []).map((r) => r.role as string))) {
      throw new Error("Only the admin can send the daily brief.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { sendDailyBrief } = await import("./daily-brief.server");
    const outcome = await sendDailyBrief(supabaseAdmin as unknown as SupabaseClient, {
      force: true,
    });
    if (outcome.status === "failed") throw new Error(outcome.message);
    return outcome;
  });
