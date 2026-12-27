import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { z } from "zod";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { QuotationDocument } from "@/components/quotation/QuotationDocument";
import { sampleQuotation } from "@/components/quotation/sample-quotation";
import { getMyProfile } from "@/lib/me.functions";

const HOSPITAL_COUNTS = [1, 2, 3] as const;
/** 210 mm in CSS pixels. */
const A4_WIDTH = (210 / 25.4) * 96;

export const Route = createFileRoute("/quotations/preview")({
  validateSearch: z.object({
    hospitals: z.number().int().min(1).max(3).optional().catch(undefined),
  }),
  // Staff only, by the same roles that may work on a lead.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.canManageLeads) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Quotation preview — RiayahOS" },
      {
        name: "description",
        content: "Design preview of the patient quotation, with sample data.",
      },
      { name: "robots", content: "noindex" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600&family=Lora:wght@600&family=Noto+Naskh+Arabic:wght@700&display=swap",
      },
    ],
  }),
  component: QuotationPreviewPage,
});

function QuotationPreviewPage() {
  const { hospitals = 2 } = Route.useSearch();
  const quotation = useMemo(() => sampleQuotation(hospitals), [hospitals]);
  const frameRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);

  // Shrinks the A4 pages to fit narrow screens. Printing ignores this.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const observer = new ResizeObserver(([entry]) =>
      setZoom(Math.min(1, entry.contentRect.width / A4_WIDTH)),
    );
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  return (
    <div>
      <PageHeader
        className="print:hidden"
        eyebrow="Design preview"
        title="Patient quotation"
        subtitle="Made-up patient, hospitals and prices. Nothing here is saved or sent."
        actions={
          <Button size="sm" onClick={() => window.print()}>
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
      <div ref={frameRef} style={{ "--qd-zoom": zoom } as CSSProperties}>
        <QuotationDocument quotation={quotation} />
      </div>
    </div>
  );
}
