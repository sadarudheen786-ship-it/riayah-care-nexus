import { redirect } from "@tanstack/react-router";
import { getMyProfile } from "./me.functions";

/** For a route's beforeLoad: only staff who may work on a lead, others go to the dashboard. */
export async function requireLeadManager(): Promise<void> {
  const profile = await getMyProfile();
  if (!profile.canManageLeads) throw redirect({ to: "/" });
}
