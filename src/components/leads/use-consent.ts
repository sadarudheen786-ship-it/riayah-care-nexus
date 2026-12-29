import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getConsent } from "@/lib/consent.functions";

/** `data` is null while migration 0024 is missing: then nothing is asked or blocked. */
export function useConsent(caseId: string) {
  const fetchConsent = useServerFn(getConsent);
  return useQuery({
    queryKey: ["consent", caseId],
    queryFn: () => fetchConsent({ data: { caseId } }),
    refetchInterval: 60_000,
  });
}
