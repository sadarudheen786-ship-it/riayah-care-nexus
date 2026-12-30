import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Printer } from "lucide-react";
import { InvoiceDocument } from "@/components/finance/InvoiceDocument";
import { QUOTATION_FONTS, quotationFontsReady } from "@/components/quotation/quotation-fonts";
import { Button } from "@/components/ui/button";
import type { InvoiceDocument as Invoice } from "@/lib/finance";
import { getPrintInvoice } from "@/lib/finance.functions";

/** One invoice, opened by the PDF maker or by the admin, with a short-lived key after the "#". */
export const Route = createFileRoute("/invoice-print")({
  head: () => ({
    meta: [
      { title: "RiayahCare" },
      { name: "description", content: "RiayahCare" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: [QUOTATION_FONTS],
  }),
  component: InvoicePrintPage,
});

function InvoicePrintPage() {
  const fetchInvoice = useServerFn(getPrintInvoice);
  /** Undefined while loading. */
  const [invoice, setInvoice] = useState<Invoice | null>();
  const [isReady, setIsReady] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void fetchInvoice({ data: { key: window.location.hash.slice(1) } })
      .then(setInvoice)
      .catch(() => setInvoice(null));
  }, [fetchInvoice]);

  useEffect(() => {
    if (!invoice) return;
    let isCurrent = true;
    document.title = `RiayahCare-Invoice-${invoice.number}`;
    void (async () => {
      await pageRef.current
        ?.querySelector("img")
        ?.decode()
        .catch(() => null);
      await quotationFontsReady();
      if (isCurrent) setIsReady(true);
    })();
    return () => {
      isCurrent = false;
    };
  }, [invoice]);

  if (invoice === undefined) return null;
  if (!invoice) {
    return (
      <p className="p-6 text-sm">
        This link is no longer valid. Open the invoice again in RiayahOS.
      </p>
    );
  }
  return (
    <div ref={pageRef} data-print-ready={isReady || undefined} className="inv-screen">
      <div className="mb-4 flex justify-center print:hidden">
        <Button className="h-11" disabled={!isReady} onClick={() => window.print()}>
          <Printer /> Print or save PDF
        </Button>
      </div>
      <InvoiceDocument invoice={invoice} />
    </div>
  );
}
