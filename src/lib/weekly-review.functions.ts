/** The weekly review page. Only for admins, because it shows money. */

import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "./require-admin";
import type { WeeklyReview } from "./weekly-review";
import type { SavedReview } from "./weekly-review.server";

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const getWeeklyReviews = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ reviews: SavedReview[] | null }> => {
    await requireAdmin(context);
    const { loadWeeklyReviews } = await import("./weekly-review.server");
    return { reviews: await loadWeeklyReviews(await adminDb()) };
  });

/** The review of last week as it would be now. Nothing is saved or sent. */
export const previewWeeklyReview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<WeeklyReview> => {
    await requireAdmin(context);
    const { composeWeeklyReview } = await import("./weekly-review.server");
    return composeWeeklyReview(await adminDb());
  });
