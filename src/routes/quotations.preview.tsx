import { useMemo } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { z } from "zod";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { printQuotation, QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { QuotationFrame } from "@/components/quotation/QuotationFrame";
import { sampleQuotation } from "@/components/quotation/sample-quotation";
import { requireLeadManager } from "@/lib/require-lead-manager";

const HOSPITAL_COUNTS = [1, 2, 3] as const;

export const Route = createFileRoute("/quotations/preview")({
  validateSearch: z.object({
    hospitals: z.number().int().min(1).max(3).optional().catch(undefined),
  }),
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
  const { hospitals = 2 } = Route.useSearch();
  const quotation = useMemo(() => sampleQuotation(hospitals), [hospitals]);

  return (
    <div>
      <PageHeader
        className="grid-cols-1 print:hidden"
        eyebrow="Design preview"
        title="Patient quotation"
        subtitle="Made-up patient, hospitals and prices. Nothing here is saved or sent."
        actions={
          <Button size="sm" onClick={() => void printQuotation()}>
            <Printer className="mr-1 h-4 w-4" /> Print or save PDF
          </Button>
        }
      />
      <nav aria-label="Number of hospitals" className="mb-6 flex flex-wrap gap-2 print:hidden">
        {HOSPITAL_COUNTS.map((count) => (
          <Button
            key={count}
            asChild
            size="sm"
            variant={count === hospitals ? "secondary" : "outline"}
          >
            <Link
              to="/quotations/preview"
              search={{ hospitals: count }}
              aria-current={count === hospitals ? "page" : undefined}
            >
              {count} {count === 1 ? "hospital" : "hospitals"}
            </Link>
          </Button>
        ))}
      </nav>
      <QuotationFrame quotation={quotation} />
    </div>
  );
}
