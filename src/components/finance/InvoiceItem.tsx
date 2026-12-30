import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Ban,
  ChevronRight,
  CheckCheck,
  Download,
  Eye,
  HandCoins,
  Loader2,
  Mail,
  MessageCircle,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { UnsureNote } from "@/components/agents/MessageDraft";
import { useLeadMutation } from "@/components/leads/lead-action-hooks";
import { BrandNotes } from "@/components/common/BrandNotes";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney, longDate } from "@/lib/finance";
import {
  approveInvoice,
  cancelInvoiceNow,
  createInvoicePdf,
  getInvoiceDraft,
  viewInvoice,
} from "@/lib/finance.functions";
import type { Invoice } from "@/lib/finance.server";
import { indiaDate } from "@/lib/india-week";
import type { SendWay } from "@/lib/invoices.server";
import { TextField } from "./fields";
import { PaymentForm, PaymentLines } from "./PaymentForm";
import { StateBadge } from "./StateBadge";

const WAYS: Record<string, string> = {
  whatsapp: "by WhatsApp",
  email: "by email",
  phone: "by you",
};
const BUTTON = "h-11 sm:h-9";

/** One invoice: look at it, approve it, write down the payment, or cancel it. */
export function InvoiceItem({ invoice, withLead }: { invoice: Invoice; withLead: boolean }) {
  const [panel, setPanel] = useState<"send" | "pay" | "cancel" | null>(null);
  const view = useServerFn(viewInvoice);
  const makePdf = useServerFn(createInvoicePdf);
  const onError = (e: Error) => toast.error(e.message);
  const viewing = useMutation({
    mutationFn: async () => {
      // Opened at once: a browser blocks a window that opens after waiting.
      const page = window.open("", "_blank");
      try {
        const { path } = await view({ data: { id: invoice.id } });
        if (page) page.location.href = path;
        else window.location.href = path;
      } catch (e) {
        page?.close();
        throw e;
      }
    },
    onError,
  });
  const downloading = useMutation({
    mutationFn: async () => {
      const { base64, fileName } = await makePdf({ data: { id: invoice.id } });
      const link = document.createElement("a");
      link.href = `data:application/pdf;base64,${base64}`;
      link.download = fileName;
      link.click();
    },
    onError,
  });
  const { state } = invoice;
  const isOpen = state === "unpaid" || state === "part_paid";
  const toggle = (next: typeof panel) => setPanel(panel === next ? null : next);
  return (
    <li className="space-y-3 py-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">
            {invoice.number} · {formatMoney(invoice.total, invoice.currency)}
          </p>
          <p className="text-[13px] text-muted-foreground">
            {invoice.kind === "service_fee" ? "Service fee" : "Commission"} to{" "}
            <bdi>{invoice.receiver}</bdi>, {longDate(invoice.issuedOn)}
            {invoice.sentAt
              ? `. Sent ${WAYS[invoice.method ?? ""] ?? ""} on ${longDate(indiaDate(invoice.sentAt))}`
              : ""}
            {withLead ? (
              <>
                {". "}
                <Link
                  to="/case-workspace/$caseNumber"
                  params={{ caseNumber: invoice.leadId }}
                  className="text-primary underline-offset-2 hover:underline"
                >
                  {invoice.leadId}
                </Link>
              </>
            ) : null}
          </p>
          {state === "part_paid" ? (
            <p className="text-[13px]">
              Still open: {formatMoney(invoice.total - invoice.paid, invoice.currency)}
            </p>
          ) : null}
          {invoice.cancelReason ? (
            <p className="text-[13px] text-muted-foreground">
              Cancelled: <bdi>{invoice.cancelReason}</bdi>
            </p>
          ) : null}
        </div>
        <StateBadge state={state} />
      </div>
      <PaymentLines payments={invoice.payments} />
      <div className="flex flex-wrap gap-2">
        {state === "draft" ? (
          <Button
            className={BUTTON}
            aria-expanded={panel === "send"}
            onClick={() => toggle("send")}
          >
            <Send /> Check and send
          </Button>
        ) : null}
        {isOpen ? (
          <Button className={BUTTON} aria-expanded={panel === "pay"} onClick={() => toggle("pay")}>
            <HandCoins /> Payment came
          </Button>
        ) : null}
        <Button
          variant="outline"
          className={BUTTON}
          disabled={viewing.isPending}
          onClick={() => viewing.mutate()}
        >
          <Eye /> View
        </Button>
        <Button
          variant="outline"
          className={BUTTON}
          disabled={downloading.isPending}
          onClick={() => downloading.mutate()}
        >
          {downloading.isPending ? <Loader2 className="animate-spin" /> : <Download />} PDF
        </Button>
        {state === "cancelled" || invoice.payments.length ? null : (
          <Button
            variant="ghost"
            className={BUTTON}
            aria-expanded={panel === "cancel"}
            onClick={() => toggle("cancel")}
          >
            <Ban /> Cancel invoice
          </Button>
        )}
      </div>
      {panel === "send" && state === "draft" ? <SendInvoice invoice={invoice} /> : null}
      {panel === "pay" && isOpen ? (
        <PaymentForm
          invoiceId={invoice.id}
          commissionId={invoice.commissionId}
          open={Math.round((invoice.total - invoice.paid) * 100) / 100}
          currency={invoice.currency}
          onDone={() => setPanel(null)}
        />
      ) : null}
      {panel === "cancel" ? <CancelInvoice id={invoice.id} onDone={() => setPanel(null)} /> : null}
    </li>
  );
}

function SendInvoice({ invoice }: { invoice: Invoice }) {
  const load = useServerFn(getInvoiceDraft);
  const { data, error } = useQuery({
    queryKey: ["case-money", "invoice", invoice.id],
    queryFn: () => load({ data: { id: invoice.id } }),
  });
  if (!data) {
    return (
      <p className="text-[13px] text-muted-foreground" role="status">
        {error ? error.message : "Loading…"}
      </p>
    );
  }
  return <SendForm key={data.text} invoice={invoice} draft={data} />;
}

function SendForm({
  invoice,
  draft,
}: {
  invoice: Invoice;
  draft: Awaited<ReturnType<typeof getInvoiceDraft>>;
}) {
  const approve = useServerFn(approveInvoice);
  const [text, setText] = useState(draft.text);
  const sending = useLeadMutation((way: SendWay) =>
    approve({ data: { id: invoice.id, way, text } }),
  );
  const isBusy = sending.isPending || !text.trim();
  return (
    <div className="space-y-3 rounded-xl bg-muted/60 p-3">
      {draft.isUnsure ? <UnsureNote /> : null}
      <p className="text-[13px] text-muted-foreground">
        Open “View” first and check the invoice. The PDF goes out with this text:
      </p>
      <div className="space-y-1.5">
        <Label htmlFor={`invoice-text-${invoice.id}`}>
          {draft.isForPatient ? "Message to the patient" : "Email to the hospital"}
        </Label>
        <Textarea
          id={`invoice-text-${invoice.id}`}
          dir="auto"
          rows={draft.isForPatient ? 5 : 10}
          maxLength={4000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <BrandNotes text={text} />
      {draft.english ? (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-[13px] text-muted-foreground sm:min-h-9">
            <ChevronRight className="h-4 w-4 group-open:rotate-90" aria-hidden /> In English
            {text === draft.text ? "" : " (before your changes)"}
          </summary>
          <p className="text-muted-foreground">{draft.english}</p>
        </details>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {draft.isForPatient ? (
          <Button className={BUTTON} disabled={isBusy} onClick={() => sending.mutate("whatsapp")}>
            {sending.isPending ? <Loader2 className="animate-spin" /> : <MessageCircle />} Approve
            and send by WhatsApp
          </Button>
        ) : null}
        {draft.email ? (
          <Button
            className={BUTTON}
            variant={draft.isForPatient ? "outline" : "default"}
            disabled={isBusy}
            onClick={() => sending.mutate("email")}
          >
            <Mail /> Approve and send by email
          </Button>
        ) : null}
        <Button
          variant="outline"
          className={BUTTON}
          disabled={isBusy}
          onClick={() => sending.mutate("phone")}
        >
          <CheckCheck /> I sent it myself
        </Button>
      </div>
      <p className="text-[13px] text-muted-foreground">
        {draft.email
          ? `The email goes to ${draft.email}.`
          : draft.isForPatient
            ? "This patient has no email address."
            : "This hospital has no accounts email yet: add it in Settings > Hospitals."}{" "}
        {draft.isForPatient
          ? "More than 24 hours after the patient's last message, WhatsApp takes nothing from here: download the PDF and send it from your phone."
          : ""}
      </p>
    </div>
  );
}

function CancelInvoice({ id, onDone }: { id: string; onDone: () => void }) {
  const cancel = useServerFn(cancelInvoiceNow);
  const [reason, setReason] = useState("");
  const cancelling = useLeadMutation(() => cancel({ data: { id, reason } }), onDone);
  return (
    <form
      className="space-y-3 rounded-xl bg-muted/60 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        cancelling.mutate(undefined);
      }}
    >
      <TextField
        label="Why is it cancelled?"
        hint="The invoice stays in the list with its number. Nothing is sent to the receiver."
        required
        minLength={3}
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Button variant="destructive" className={BUTTON} disabled={cancelling.isPending}>
        Cancel this invoice
      </Button>
    </form>
  );
}
