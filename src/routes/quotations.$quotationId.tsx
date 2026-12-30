import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { QuotationEditor } from "@/components/quotation/QuotationEditor";
import { requireLeadManager } from "@/lib/require-lead-manager";

/** A quotation on its own page, for saved links. The CRM opens it inside the lead's workspace. */
export const Route = createFileRoute("/quotations/$quotationId")({
  validateSearch: (search: Record<string, unknown>): { fill?: true } =>
    search.fill === true ? { fill: true } : {},
  beforeLoad: requireLeadManager,
  head: () => ({
    meta: [{ title: "Riayahcare quotation" }, { name: "robots", content: "noindex" }],
    links: [QUOTATION_FONTS],
  }),
  component: QuotationPage,
});

function QuotationPage() {
  const { quotationId } = Route.useParams();
  const { fill } = Route.useSearch();
  return (
    <QuotationEditor
      quotationId={quotationId}
      fill={fill === true}
      leading={(stored) => (
        <Button asChild variant="ghost" size="sm">
          <Link
            to="/case-workspace/$caseNumber"
            params={{ caseNumber: stored.leadId }}
            search={{ tab: "quotation", quotation: stored.id }}
          >
            Open lead {stored.leadId}
          </Link>
        </Button>
      )}
    />
  );
}
