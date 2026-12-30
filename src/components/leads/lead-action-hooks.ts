/** Hooks shared by the lead actions (Case Workspace, Command Center). */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getMyProfile } from "@/lib/me.functions";

function useMyProfile() {
  const fetchProfile = useServerFn(getMyProfile);
  return useQuery({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
    staleTime: 5 * 60_000,
  }).data;
}

/** True when the signed-in user may change leads (same roles as the cases policy). */
export function useCanManageLeads(): boolean {
  return useMyProfile()?.canManageLeads === true;
}

export function useIsAdmin(): boolean {
  return useMyProfile()?.isAdmin === true;
}

const LEAD_VIEWS = [
  "case-workspace",
  "command-center",
  "lead-detail",
  "lead-dashboard",
  "lead-journeys",
  "dashboard-overview",
  "lead-hospital-emails",
  "quotations",
  "agent-items",
  "reply-coach",
  "calls",
  "first-replies",
  "doctor-calls",
  "trust-packs",
  "consent",
  "pulses",
  "services",
  "case-review",
  "review-drafts",
  "complaints",
  "quotation-check",
  "arrival",
  "care-drafts",
  "night-alerts",
  "discharge",
  "handover",
  "retention",
  "upcoming-follow-ups",
  "greetings",
  "case-money",
  "finance",
  "protocol",
  "open-protocols",
];

/** Refreshes every view that shows leads after a change. */
export function useRefreshLeadViews() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(LEAD_VIEWS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}

/** Runs one lead action, refreshes every view, and says what happened. */
export function useLeadMutation<V>(
  run: (vars: V) => Promise<{ message: string }>,
  onDone?: () => void,
) {
  const refresh = useRefreshLeadViews();
  return useMutation({
    mutationFn: run,
    onSuccess: async (outcome) => {
      onDone?.();
      await refresh();
      toast.success(outcome.message);
    },
    onError: (error: unknown) =>
      toast.error(error instanceof Error ? error.message : "That did not work."),
  });
}
