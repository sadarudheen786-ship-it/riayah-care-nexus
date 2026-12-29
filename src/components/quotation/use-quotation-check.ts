import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getQuotationCheck } from "@/lib/quotation-check.functions";

/** Checks one saved version; after every save there is a new one. */
export function useQuotationCheck(id: string, version: string, isComplete: boolean) {
  const fetchCheck = useServerFn(getQuotationCheck);
  const query = useQuery({
    queryKey: ["quotation-check", id, version],
    queryFn: () => fetchCheck({ data: { id } }),
    enabled: isComplete,
    retry: 1,
  });
  const check = query.data;
  const reason = !isComplete
    ? null
    : query.isError
      ? "The quotation could not be checked. Reload the page."
      : !check
        ? "Checking the quotation…"
        : check.isEnforced && check.problems.length && !check.exception
          ? "Fix the problems above first."
          : null;
  return { check, reason };
}
