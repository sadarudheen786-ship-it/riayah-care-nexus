import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { FileText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createQuotation, getUncheckedQuotation } from "@/lib/quotations.functions";

/**
 * Opens the quotation that was prepared from the hospital's reply, or starts a new
 * one, where the reply fills it in.
 */
export function CreateQuotationButton({
  caseId,
  onOpen,
}: {
  caseId: string;
  /** "fill" is for a new quotation: read the hospital's reply at once. */
  onOpen: (quotationId: string, fill: boolean) => void;
}) {
  const create = useServerFn(createQuotation);
  const fetchPrepared = useServerFn(getUncheckedQuotation);
  const prepared = useQuery({
    queryKey: ["quotations", "unchecked", caseId],
    queryFn: () => fetchPrepared({ data: { caseId } }),
  });
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => create({ data: { caseId } }),
    onSuccess: ({ id, isPrepared }) => {
      void queryClient.invalidateQueries({ queryKey: ["quotations"] });
      void queryClient.invalidateQueries({ queryKey: ["case-workspace"] });
      onOpen(id, !isPrepared);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not create the quotation."),
  });
  return (
    <Button size="sm" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
      <FileText className="mr-1.5 h-4 w-4" />
      {mutation.isPending
        ? "Opening…"
        : prepared.data
          ? "Check the ready quotation"
          : "Create quotation"}
    </Button>
  );
}
