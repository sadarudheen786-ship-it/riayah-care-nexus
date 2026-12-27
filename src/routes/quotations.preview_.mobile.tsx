import { useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { PREVIEW_DEFAULTS, previewSearch } from "@/components/quotation/preview-options";
import { PreviewSwitches } from "@/components/quotation/PreviewSwitches";
import { QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { QuotationPhone } from "@/components/quotation/QuotationPhone";
import { sampleQuotation } from "@/components/quotation/sample-quotation";
import { requireLeadManager } from "@/lib/require-lead-manager";

export const Route = createFileRoute("/quotations/preview_/mobile")({
  validateSearch: previewSearch,
  // Staff only, by the same roles that may work on a lead.
  beforeLoad: requireLeadManager,
  head: () => ({
    meta: [
      { title: "Quotation on a phone — RiayahOS" },
      {
        name: "description",
        content: "Design preview of the patient quotation on a phone, with sample data.",
      },
      { name: "robots", content: "noindex" },
    ],
    links: [QUOTATION_FONTS],
  }),
  component: QuotationPhonePreviewPage,
});

/** Shown without the RiayahOS menus (see __root.tsx), the way a patient will see it. */
function QuotationPhonePreviewPage() {
  const { hospitals = PREVIEW_DEFAULTS.hospitals, lang = PREVIEW_DEFAULTS.lang } =
    Route.useSearch();
  const quotation = useMemo(() => sampleQuotation(hospitals, lang), [hospitals, lang]);

  return (
    <div className="min-h-dvh bg-muted">
      <div className="mx-auto max-w-5xl p-4">
        <PreviewSwitches view="/quotations/preview/mobile" options={{ hospitals, lang }} />
      </div>
      <QuotationPhone quotation={quotation} />
    </div>
  );
}
