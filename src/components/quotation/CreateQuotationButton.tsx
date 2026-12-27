import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { FileText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createQuotation } from "@/lib/quotations.functions";

/** Starts a quotation from a lead and opens it, where the hospital's reply fills it in. */
export function CreateQuotationButton({ caseId }: { caseId: string }) {
  const create = useServerFn(createQuotation);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => create({ data: { caseId } }),
    onSuccess: ({ id }) => {
      void queryClient.invalidateQueries({ queryKey: ["quotations"] });
      void navigate({
        to: "/quotations/$quotationId",
        params: { quotationId: id },
        search: { fill: true },
      });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not create the quotation."),
  });
  return (
    <Button size="sm" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
      <FileText className="mr-1.5 h-4 w-4" />
      {mutation.isPending ? "Creating…" : "Create quotation"}
    </Button>
  );
}
