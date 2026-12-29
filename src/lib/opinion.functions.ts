/** For the Funnel ads page: whether the form on the public page is open. Admins only. */

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { FormState } from "./opinion.server";
import { requireAdmin } from "./require-admin";

export const getOpinionFormState = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<FormState> => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { readFormState } = await import("./opinion.server");
    return (await readFormState(supabaseAdmin as never)).state;
  });
