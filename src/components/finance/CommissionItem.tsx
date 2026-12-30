import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { FileText, HandCoins, Loader2, MailCheck, Undo2 } from "lucide-react";
import { useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { daysSince, formatMoney, longDate } from "@/lib/finance";
import { createInvoice, setInvoiced } from "@/lib/finance.functions";
import type { Commission } from "@/lib/finance.server";
import { indiaDate } from "@/lib/india-week";
import { PaymentForm, PaymentLines } from "./PaymentForm";
import { StateBadge } from "./StateBadge";

const BUTTON = "h-11 sm:h-9";

/** One commission: the bill it comes from, its state, and what to do next. */
export function CommissionItem({ item, withLead }: { item: Commission; withLead: boolean }) {
  const make = useServerFn(createInvoice);
  const mark = useServerFn(setInvoiced);
  const [isPaying, setIsPaying] = useState(false);
  const making = useLeadMutation(() =>
    make({ data: { caseId: item.caseId, commissionId: item.id, amount: item.expected } }),
  );
  const today = indiaDate(new Date());
  const marking = useLeadMutation((on: string | null) => mark({ data: { id: item.id, on } }));
  const canInvoice = !item.invoice && !item.payments.length && !item.isSettled;
  return (
    <li className="space-y-3 py-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">
            <bdi>{item.hospital}</bdi> · {formatMoney(item.expected, item.currency)}
          </p>
          <p className="text-[13px] text-muted-foreground">
            Bill {formatMoney(item.bill.amount, item.bill.currency)} of {longDate(item.bill.on)}.{" "}
            {item.rule}.
            {withLead ? (
              <>
                {" "}
                <Link
                  to="/case-workspace/$caseNumber"
                  params={{ caseNumber: item.leadId }}
                  className="text-primary underline-offset-2 hover:underline"
                >
                  {item.leadId} <bdi>{item.patient}</bdi>
                </Link>
              </>
            ) : null}
          </p>
          {item.invoicedOn && !item.isSettled ? (
            <p className="text-[13px]">
              Invoiced on {longDate(item.invoicedOn)}
              {item.state === "overdue" ? `, ${daysSince(item.invoicedOn, today)} days ago` : ""}.
              Open: {formatMoney(item.open, item.currency)}
            </p>
          ) : null}
        </div>
        <StateBadge state={item.state} />
      </div>
      <PaymentLines payments={item.payments} />
      {item.isSettled ? null : (
        <div className="flex flex-wrap gap-2">
          {canInvoice ? (
            <Button
              className={BUTTON}
              disabled={making.isPending}
              onClick={() => making.mutate(undefined)}
            >
              {making.isPending ? <Loader2 className="animate-spin" /> : <FileText />} Make invoice
            </Button>
          ) : null}
          {item.invoice ? (
            <p className="text-[13px] text-muted-foreground">
              Invoice {item.invoice.number}. Send it, and write payments down, at the invoice.
            </p>
          ) : (
            <Button
              variant="outline"
              className={BUTTON}
              aria-expanded={isPaying}
              onClick={() => setIsPaying(!isPaying)}
            >
              <HandCoins /> Payment came
            </Button>
          )}
          {canInvoice ? (
            <Button
              variant="ghost"
              className={BUTTON}
              disabled={marking.isPending}
              onClick={() => marking.mutate(item.invoicedOn ? null : today)}
            >
              {item.invoicedOn ? <Undo2 /> : <MailCheck />}
              {item.invoicedOn ? "Not invoiced" : "Invoiced outside RiayahOS"}
            </Button>
          ) : null}
        </div>
      )}
      {isPaying && !item.invoice && !item.isSettled ? (
        <PaymentForm
          commissionId={item.id}
          open={item.open}
          currency={item.currency}
          onDone={() => setIsPaying(false)}
        />
      ) : null}
    </li>
  );
}
