import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NegotiationDocument } from "@/components/hospitals/NegotiationDocument";
import { QUOTATION_FONTS, quotationFontsReady } from "@/components/quotation/quotation-fonts";
import type { Pack } from "@/lib/negotiation";
import { getPrintPack } from "@/lib/negotiation.functions";

/** One negotiation pack, opened by the PDF maker with a short-lived key after the "#". */
export const Route = createFileRoute("/negotiation-print")({
  head: () => ({
    meta: [
      { title: "RiayahCare" },
      { name: "description", content: "RiayahCare" },
      { name: "robots", content: "noindex, nofollow" },
    ],
    links: [QUOTATION_FONTS],
  }),
  component: NegotiationPrintPage,
});

function NegotiationPrintPage() {
  const fetchPack = useServerFn(getPrintPack);
  /** Undefined while loading. */
  const [pack, setPack] = useState<Pack | null>();
  const [isReady, setIsReady] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void fetchPack({ data: { key: window.location.hash.slice(1) } })
      .then(setPack)
      .catch(() => setPack(null));
  }, [fetchPack]);

  useEffect(() => {
    if (!pack) return;
    let isCurrent = true;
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
  }, [pack]);

  if (pack === undefined) return null;
  if (!pack) {
    return <p className="p-6 text-sm">This link is no longer valid. Make the PDF again.</p>;
  }
  return (
    <div ref={pageRef} data-print-ready={isReady || undefined} className="inv-screen">
      <NegotiationDocument pack={pack} />
    </div>
  );
}
