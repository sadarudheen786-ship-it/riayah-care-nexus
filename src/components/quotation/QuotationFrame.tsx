import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Quotation } from "@/lib/quotation";
import { QuotationDocument } from "./QuotationDocument";

/** 210 mm in CSS pixels. */
const A4_WIDTH = (210 / 25.4) * 96;

/** The quotation's pages, shrunk to fit narrow screens. Printing ignores the shrinking. */
export function QuotationFrame({ quotation }: { quotation: Quotation }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);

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
    <div ref={frameRef} style={{ "--qd-zoom": zoom } as CSSProperties}>
      <QuotationDocument quotation={quotation} />
    </div>
  );
}
