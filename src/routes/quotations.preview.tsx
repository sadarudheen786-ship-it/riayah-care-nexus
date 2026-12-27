import { useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { PREVIEW_DEFAULTS, previewSearch } from "@/components/quotation/preview-options";
import { PreviewSwitches } from "@/components/quotation/PreviewSwitches";
import { printQuotation, QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { QuotationFrame } from "@/components/quotation/QuotationFrame";
import { sampleQuotation } from "@/components/quotation/sample-quotation";
import { requireLeadManager } from "@/lib/require-lead-manager";

export const Route = createFileRoute("/quotations/preview")({
  validateSearch: previewSearch,
  // Staff only, by the same roles that may work on a lead.
  beforeLoad: requireLeadManager,
  head: () => ({
    meta: [
      { title: "Quotation preview — RiayahOS" },
      {
        name: "description",
        content: "Design preview of the patient quotation, with sample data.",
      },
      { name: "robots", content: "noindex" },
    ],
    links: [QUOTATION_FONTS],
  }),
  component: QuotationPreviewPage,
});

function QuotationPreviewPage() {
  const { hospitals = PREVIEW_DEFAULTS.hospitals, lang = PREVIEW_DEFAULTS.lang } =
    Route.useSearch();
  const quotation = useMemo(() => sampleQuotation(hospitals, lang), [hospitals, lang]);

  return (
    <div className="space-y-6">
      <PageHeader
        className="grid-cols-1 print:hidden"
        eyebrow="Design preview"
        title="Patient quotation"
        subtitle="Made-up patient, hospitals and prices. Nothing here is saved or sent."
        actions={
          <Button size="sm" onClick={() => void printQuotation(quotation.number)}>
            <Printer className="mr-1 h-4 w-4" /> Print or save PDF
          </Button>
        }
      />
      <PreviewSwitches view="/quotations/preview" options={{ hospitals, lang }} />
      <QuotationFrame quotation={quotation} />
    </div>
  );
}
