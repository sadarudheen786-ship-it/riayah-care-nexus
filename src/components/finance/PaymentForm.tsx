import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Trash2 } from "lucide-react";
import { useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatMoney, longDate, type MoneyCurrency } from "@/lib/finance";
import { removeMoneyLine, savePayment } from "@/lib/finance.functions";
import type { Payment } from "@/lib/finance.server";
import { indiaDate } from "@/lib/india-week";
import { AmountField, TextField } from "./fields";

/** Writes down money that came in, for an invoice or for a commission. */
export function PaymentForm({
  invoiceId = null,
  commissionId = null,
  open,
  currency,
  onDone,
}: {
  invoiceId?: string | null;
  commissionId?: string | null;
  /** What still has to come. */
  open: number;
  currency: MoneyCurrency;
  onDone: () => void;
}) {
  const save = useServerFn(savePayment);
  const [amount, setAmount] = useState(String(open));
  const [on, setOn] = useState(() => indiaDate(new Date()));
  const [isFinal, setIsFinal] = useState(false);
  const saving = useLeadMutation(
    () => save({ data: { invoiceId, commissionId, amount: parseFloat(amount), on, isFinal } }),
    onDone,
  );
  const isLess = commissionId !== null && parseFloat(amount) < open;
  return (
    <form
      className="grid gap-3 rounded-xl bg-muted/60 p-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      <AmountField label={`Amount that came (${currency})`} value={amount} onChange={setAmount} />
      <TextField
        label="Date"
        type="date"
        required
        max={indiaDate(new Date())}
        value={on}
        onChange={(e) => setOn(e.target.value)}
      />
      {isLess ? (
        <Label className="flex min-h-11 items-center gap-2 font-normal sm:col-span-2">
          <Checkbox checked={isFinal} onCheckedChange={(v) => setIsFinal(v === true)} />
          This is all that comes (for example after bank fees or tax)
        </Label>
      ) : null}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button className="h-11 sm:h-9" disabled={saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save payment
        </Button>
        <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={onDone}>
          Close
        </Button>
      </div>
    </form>
  );
}

export function PaymentLines({ payments }: { payments: Payment[] }) {
  const remove = useServerFn(removeMoneyLine);
  const removing = useLeadMutation((id: string) => remove({ data: { id } }));
  if (!payments.length) return null;
  return (
    <ul className="text-[13px] text-muted-foreground">
      {payments.map((p) => (
        <li key={p.id} className="flex items-center gap-2">
          <span>
            Received {formatMoney(p.amount, p.currency)} on {longDate(p.on)}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11 sm:h-8 sm:w-8"
            aria-label={`Remove the payment of ${longDate(p.on)}`}
            disabled={removing.isPending}
            onClick={() => {
              if (window.confirm("Remove this payment? Use this only for a mistake.")) {
                removing.mutate(p.id);
              }
            }}
          >
            <Trash2 />
          </Button>
        </li>
      ))}
    </ul>
  );
}
