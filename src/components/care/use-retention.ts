import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCanManageLeads } from "@/components/leads/lead-action-hooks";
import { getRetention } from "@/lib/retention.functions";

/** Follow-ups, family notes and marks of one patient. Null as long as migration 0028 is missing. */
export function useRetention(caseId: string) {
  const canManage = useCanManageLeads();
  const fetchCard = useServerFn(getRetention);
  return useQuery({
    queryKey: ["retention", caseId],
    queryFn: () => fetchCard({ data: { caseId } }),
    enabled: canManage,
    refetchInterval: 60_000,
  }).data;
}
