/** Hooks shared by the lead actions (Case Workspace, Command Center). */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getMyProfile } from "@/lib/me.functions";

/** True when the signed-in user may change leads (same roles as the cases policy). */
export function useCanManageLeads(): boolean {
  const fetchProfile = useServerFn(getMyProfile);
  const profile = useQuery({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
    staleTime: 5 * 60_000,
  });
  return profile.data?.canManageLeads === true;
}

/** Refreshes every view that shows leads after a change. */
export function useRefreshLeadViews() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      ["case-workspace", "command-center", "lead-detail", "lead-dashboard"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
}
