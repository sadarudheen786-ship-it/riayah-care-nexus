/** Settings > System health. Only for admins. */

import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "./require-admin";
import type { HealthPage } from "./system-health.server";

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const getHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ page: HealthPage | null }> => {
    await requireAdmin(context);
    const { loadHealthPage } = await import("./system-health.server");
    return { page: await loadHealthPage(await adminDb()) };
  });

export const checkNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ message: string }> => {
    await requireAdmin(context);
    const { runHealthCheck } = await import("./system-health.server");
    const outcome = await runHealthCheck(await adminDb(), { isForced: true });
    return {
      message:
        outcome === "ok"
          ? "Everything works."
          : outcome === "problem"
            ? "Checked. Something needs you: see the red line."
            : "A check is running already. Reload in a minute.",
    };
  });
