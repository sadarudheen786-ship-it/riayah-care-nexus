import { ArrowLeft, Eye, Send } from "lucide-react";
import { useCanManageLeads } from "@/components/leads/lead-action-hooks";
import { CreateQuotationButton } from "@/components/quotation/CreateQuotationButton";
import { QuotationEditor } from "@/components/quotation/QuotationEditor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CaseQuotation } from "@/lib/case-journey.server";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";

const day = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** When it went to the patient, and whether the link was opened. */
export function QuotationStatus({
  quotation,
  isTracked,
}: {
  quotation: CaseQuotation;
  /** False until migration 0019 is applied: nothing is noted before that. */
  isTracked: boolean;
}) {
  if (!isTracked) return null;
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1">
        <Send className="h-3.5 w-3.5" aria-hidden />
        {quotation.sentAt
          ? `Sent ${day(quotation.sentAt)} as a ${quotation.sentAs === "link" ? "link" : "PDF"}`
          : "Not sent yet"}
      </span>
      {quotation.openedAt || quotation.sentAs === "link" ? (
        <span className="inline-flex items-center gap-1">
          <Eye className="h-3.5 w-3.5" aria-hidden />
          {quotation.openedAt
            ? `Opened by the patient ${day(quotation.openedAt)}`
            : "Link not opened yet"}
        </span>
      ) : null}
    </span>
  );
}

/** This lead's quotations; one of them open in the same place. */
export function QuotationTab({
  ws,
  openId,
  fill,
  onOpen,
  onClose,
}: {
  ws: CaseWorkspace;
  openId: string | null;
  fill: boolean;
  onOpen: (id: string, fill: boolean) => void;
  onClose: () => void;
}) {
  const canManage = useCanManageLeads();
  if (!canManage) {
    return <p className="text-sm text-muted-foreground">Your role cannot open quotations.</p>;
  }
  if (openId) {
    return (
      <QuotationEditor
        key={openId}
        quotationId={openId}
        fill={fill}
        leading={() => (
          <Button variant="ghost" size="sm" onClick={onClose}>
            <ArrowLeft className="mr-1 h-4 w-4" /> All quotations
          </Button>
        )}
      />
    );
  }
  return (
    <section className="surface-card space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-foreground">Quotations for this patient</h3>
        <CreateQuotationButton caseId={ws.caseId} onOpen={onOpen} />
      </div>
      {ws.quotations.length ? (
        <ul className="divide-y divide-border">
          {ws.quotations.map((quotation) => (
            <li
              key={quotation.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0 space-y-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {quotation.number}
                  {quotation.isUnchecked ? <Badge>Ready to check</Badge> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {quotation.hospitals.join(", ") || "No hospital yet"} · Changed{" "}
                  {day(quotation.updatedAt)}
                </p>
                <QuotationStatus quotation={quotation} isTracked={ws.journey !== null} />
              </div>
              <Button size="sm" variant="outline" onClick={() => onOpen(quotation.id, false)}>
                Open
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No quotation yet.</p>
      )}
    </section>
  );
}
