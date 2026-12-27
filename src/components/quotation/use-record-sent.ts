import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useRefreshLeadViews } from "@/components/leads/lead-action-hooks";
import { recordQuotationSent } from "@/lib/case-journey.functions";

/** Notes on the lead that its quotation went out. Sending itself never waits for this. */
export function useRecordSent(quotationId: string) {
  const record = useServerFn(recordQuotationSent);
  const refresh = useRefreshLeadViews();
  return (method: "pdf" | "link") =>
    void record({ data: { quotationId, method } })
      .then(refresh)
      .catch((e: unknown) =>
        toast.error(
          `Not noted as sent: ${e instanceof Error ? e.message : "something went wrong."}`,
        ),
      );
}
