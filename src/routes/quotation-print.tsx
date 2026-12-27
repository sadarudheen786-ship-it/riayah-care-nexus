import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { QuotationDocument } from "@/components/quotation/QuotationDocument";
import {
  pdfTitle,
  QUOTATION_FONTS,
  quotationFontsReady,
} from "@/components/quotation/quotation-fonts";
import type { Quotation } from "@/lib/quotation";
import { getPrintQuotation } from "@/lib/quotation-pdf.functions";

/** Opened only by the PDF maker (quotation-pdf.functions.ts), with a key after the "#". */
export const Route = createFileRoute("/quotation-print")({
  head: () => ({
    meta: [
      { title: "RiayahCare" },
      { name: "description", content: "RiayahCare" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: [QUOTATION_FONTS],
  }),
  component: QuotationPrintPage,
});

function QuotationPrintPage() {
  const fetchQuotation = useServerFn(getPrintQuotation);
  const [quotation, setQuotation] = useState<Quotation | null>(null);
  const [isReady, setIsReady] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void fetchQuotation({ data: { key: window.location.hash.slice(1) } })
      .then(setQuotation)
      .catch(() => setQuotation(null));
  }, [fetchQuotation]);

  useEffect(() => {
    if (!quotation) return;
    let isCurrent = true;
    document.title = pdfTitle(quotation.number);
    void (async () => {
      const images = [...(pageRef.current?.querySelectorAll("img") ?? [])];
      // A photo that fails or hangs must not stop the PDF.
      await Promise.race([
        Promise.allSettled(images.map((image) => image.decode())),
        new Promise((resolve) => setTimeout(resolve, 10_000)),
      ]);
      await quotationFontsReady();
      if (isCurrent) setIsReady(true);
    })();
    return () => {
      isCurrent = false;
    };
  }, [quotation]);

  if (!quotation) return null;
  return (
    <div ref={pageRef} data-print-ready={isReady || undefined}>
      <QuotationDocument quotation={quotation} />
    </div>
  );
}
