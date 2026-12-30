import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronRight, FileText, Loader2, Paperclip, Plus, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { useIsAdmin, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import {
  EXPENSE_KEYS,
  EXPENSE_KINDS,
  MAX_RECEIPT_BYTES,
  formatMoney,
  inr,
  longDate,
  type ExpenseKind,
  type MoneyCurrency,
} from "@/lib/finance";
import {
  createInvoice,
  getCaseMoney,
  openReceipt,
  removeMoneyLine,
  saveExpense,
  saveFinalBill,
  saveServiceFee,
} from "@/lib/finance.functions";
import type { CaseMoney } from "@/lib/finance.server";
import { indiaDate } from "@/lib/india-week";
import { AmountField, CurrencyField, SelectField, TextField } from "./fields";
import { CommissionItem } from "./CommissionItem";
import { InvoiceItem } from "./InvoiceItem";

const BUTTON = "h-11 sm:h-9";
const FORM = "grid gap-3 rounded-xl bg-muted/60 p-3 sm:grid-cols-2";

/** Admin only: what this lead earns, its expenses, the commission and the invoices. */
export function CaseMoneyCard({ caseId }: { caseId: string }) {
  const isAdmin = useIsAdmin();
  const load = useServerFn(getCaseMoney);
  const { data } = useQuery({
    queryKey: ["case-money", caseId],
    queryFn: () => load({ data: { caseId } }),
    enabled: isAdmin,
  });
  if (!isAdmin || !data) return null;
  const { sums } = data;
  return (
    <details className="surface-card group min-w-0">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-[inherit] p-4 [&::-webkit-details-marker]:hidden">
        <Wallet className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Money (only for the admin)</span>
          <span className="block text-[13px] text-muted-foreground">
            Profit {inr(sums.profit)}, expected {inr(sums.expectedProfit)}
            {data.billCount && !data.ledger.commissions.length
              ? ". Enter the final bill amount"
              : ""}
          </span>
        </span>
        <ChevronRight
          className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
          aria-hidden
        />
      </summary>
      <div className="space-y-5 px-4 pb-4">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <Sum label="Service fee" value={sums.fee} />
          <Sum label="Commission received" value={sums.received} />
          <Sum label="Commission expected" value={sums.expected} />
          <Sum label="Expenses" value={sums.expenses} />
          <Sum label="Profit now" value={sums.profit} isStrong />
          <Sum label="Expected profit" value={sums.expectedProfit} isStrong />
        </dl>
        <FeeSection caseId={caseId} money={data} />
        <ExpenseSection caseId={caseId} money={data} />
        <BillSection caseId={caseId} money={data} />
        {data.ledger.invoices.length ? (
          <section className="border-t border-border pt-4">
            <h3 className="font-medium">Invoices</h3>
            <ul className="divide-y divide-border">
              {data.ledger.invoices.map((i) => (
                <InvoiceItem key={i.id} invoice={i} withLead={false} />
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </details>
  );
}

function Sum({ label, value, isStrong }: { label: string; value: number; isStrong?: boolean }) {
  return (
    <div>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className={`font-numeric ${isStrong ? "text-lg font-medium" : ""}`}>{inr(value)}</dd>
    </div>
  );
}

function FeeSection({ caseId, money }: { caseId: string; money: CaseMoney }) {
  const save = useServerFn(saveServiceFee);
  const make = useServerFn(createInvoice);
  const fee = money.ledger.fees[0];
  const [isEditing, setIsEditing] = useState(false);
  const [amount, setAmount] = useState(fee ? String(fee.amount) : "");
  const [currency, setCurrency] = useState<MoneyCurrency>(fee?.currency ?? "OMR");
  const [agreedOn, setAgreedOn] = useState(fee?.agreedOn ?? indiaDate(new Date()));
  const [part, setPart] = useState<string | null>(null);
  const saving = useLeadMutation(
    () => save({ data: { caseId, amount: parseFloat(amount), currency, agreedOn } }),
    () => setIsEditing(false),
  );
  const making = useLeadMutation(
    () => make({ data: { caseId, commissionId: null, amount: parseFloat(part ?? "") } }),
    () => setPart(null),
  );
  return (
    <section className="space-y-3 border-t border-border pt-4 text-sm">
      <h3 className="font-medium">Service fee agreed with the patient</h3>
      {fee && !isEditing ? (
        <p>
          {formatMoney(fee.amount, fee.currency)}, agreed on {longDate(fee.agreedOn)}
        </p>
      ) : null}
      {!fee || isEditing ? (
        <form
          className={FORM}
          onSubmit={(e) => {
            e.preventDefault();
            saving.mutate(undefined);
          }}
        >
          <AmountField label="Fee" value={amount} onChange={setAmount} />
          <CurrencyField value={currency} onChange={setCurrency} />
          <TextField
            label="Agreed on"
            type="date"
            required
            value={agreedOn}
            onChange={(e) => setAgreedOn(e.target.value)}
          />
          <div className="self-end">
            <Button className={BUTTON} disabled={saving.isPending}>
              {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save fee
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {money.feeToInvoice > 0 ? (
            <Button
              className={BUTTON}
              aria-expanded={part !== null}
              onClick={() => setPart(part === null ? String(money.feeToInvoice) : null)}
            >
              <FileText /> Make invoice
            </Button>
          ) : null}
          <Button variant="outline" className={BUTTON} onClick={() => setIsEditing(true)}>
            Change fee
          </Button>
        </div>
      )}
      {part !== null && fee ? (
        money.hasInvoiceSettings ? (
          <form
            className={FORM}
            onSubmit={(e) => {
              e.preventDefault();
              making.mutate(undefined);
            }}
          >
            <AmountField
              label={`Amount without tax (${fee.currency})`}
              max={money.feeToInvoice}
              value={part}
              onChange={setPart}
            />
            <div className="self-end">
              <Button className={BUTTON} disabled={making.isPending}>
                {making.isPending ? <Loader2 className="animate-spin" /> : null} Make this invoice
              </Button>
            </div>
          </form>
        ) : (
          <NeedsSettings />
        )
      ) : null}
    </section>
  );
}

function NeedsSettings() {
  return (
    <p className="text-[13px] text-muted-foreground">
      First enter your business details in{" "}
      <Link to="/settings/finance" className="text-primary underline underline-offset-2">
        Settings &gt; Finance and invoices
      </Link>
      .
    </p>
  );
}

function ExpenseSection({ caseId, money }: { caseId: string; money: CaseMoney }) {
  const remove = useServerFn(removeMoneyLine);
  const open = useServerFn(openReceipt);
  const [isAdding, setIsAdding] = useState(false);
  const removing = useLeadMutation((id: string) => remove({ data: { id } }));
  const opening = useMutation({
    mutationFn: async (id: string) => {
      const page = window.open("", "_blank");
      try {
        const { url } = await open({ data: { id } });
        if (page) page.location.href = url;
        else window.location.href = url;
      } catch (e) {
        page?.close();
        throw e;
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <section className="space-y-3 border-t border-border pt-4 text-sm">
      <h3 className="font-medium">Expenses</h3>
      <ul className="divide-y divide-border">
        {money.ledger.expenses.map((e) => (
          <li key={e.id} className="flex items-center gap-2 py-1.5">
            <span className="min-w-0 flex-1">
              {EXPENSE_KINDS[e.kind]}, {formatMoney(e.amount, e.currency)}
              <span className="block text-[13px] text-muted-foreground">
                {longDate(e.on)}
                {e.note ? (
                  <>
                    {" · "}
                    <bdi>{e.note}</bdi>
                  </>
                ) : null}
              </span>
            </span>
            {e.hasReceipt ? (
              <Button
                variant="ghost"
                className={BUTTON}
                disabled={opening.isPending}
                onClick={() => opening.mutate(e.id)}
              >
                <Paperclip /> Receipt
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11 sm:h-9 sm:w-9"
              aria-label={`Remove ${EXPENSE_KINDS[e.kind]} of ${longDate(e.on)}`}
              disabled={removing.isPending}
              onClick={() => {
                if (window.confirm("Remove this expense?")) removing.mutate(e.id);
              }}
            >
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
      {isAdding ? (
        <ExpenseForm caseId={caseId} onDone={() => setIsAdding(false)} />
      ) : (
        <Button variant="outline" className={BUTTON} onClick={() => setIsAdding(true)}>
          <Plus /> Add expense
        </Button>
      )}
    </section>
  );
}

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });

function ExpenseForm({ caseId, onDone }: { caseId: string; onDone: () => void }) {
  const save = useServerFn(saveExpense);
  const file = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<ExpenseKind>("pickup");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<MoneyCurrency>("INR");
  const [on, setOn] = useState(() => indiaDate(new Date()));
  const [note, setNote] = useState("");
  const saving = useLeadMutation(async () => {
    const receipt = file.current?.files?.[0];
    if (receipt && receipt.size > MAX_RECEIPT_BYTES) throw new Error("The receipt is over 8 MB.");
    return save({
      data: {
        caseId,
        kind,
        amount: parseFloat(amount),
        currency,
        on,
        note,
        receipt: receipt ? await toBase64(receipt) : null,
      },
    });
  }, onDone);
  return (
    <form
      className={FORM}
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      <SelectField
        label="What for"
        value={kind}
        onChange={(e) => setKind(e.target.value as ExpenseKind)}
      >
        {EXPENSE_KEYS.map((k) => (
          <option key={k} value={k}>
            {EXPENSE_KINDS[k]}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Date"
        type="date"
        required
        value={on}
        onChange={(e) => setOn(e.target.value)}
      />
      <AmountField value={amount} onChange={setAmount} />
      <CurrencyField value={currency} onChange={setCurrency} />
      <TextField
        label="Note (optional)"
        dir="auto"
        maxLength={300}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="space-y-1.5">
        <label className="text-sm font-medium" htmlFor="expense-receipt">
          Receipt photo (optional)
        </label>
        <input
          id="expense-receipt"
          ref={file}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="block min-h-11 w-full text-sm sm:min-h-9"
        />
      </div>
      <div className="flex gap-2 sm:col-span-2">
        <Button className={BUTTON} disabled={saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save expense
        </Button>
        <Button type="button" variant="ghost" className={BUTTON} onClick={onDone}>
          Close
        </Button>
      </div>
    </form>
  );
}

function BillSection({ caseId, money }: { caseId: string; money: CaseMoney }) {
  const save = useServerFn(saveFinalBill);
  const { commissions } = money.ledger;
  const [isOpen, setIsOpen] = useState(false);
  const [hospitalId, setHospitalId] = useState(
    commissions[0]?.hospitalId ?? money.hospitalId ?? "",
  );
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<MoneyCurrency>("INR");
  const [on, setOn] = useState(() => indiaDate(new Date()));
  const saving = useLeadMutation(
    () => save({ data: { caseId, hospitalId, amount: parseFloat(amount), currency, on } }),
    () => setIsOpen(false),
  );
  return (
    <section className="space-y-3 border-t border-border pt-4 text-sm">
      <h3 className="font-medium">Final bill and commission</h3>
      {commissions.length ? (
        <ul className="divide-y divide-border">
          {commissions.map((c) => (
            <CommissionItem key={c.id} item={c} withLead={false} />
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted-foreground">
          {money.billCount
            ? "The final bill is among the documents. Enter its amount: the commission is then calculated."
            : "No final bill is uploaded yet. You can also enter the amount before."}
        </p>
      )}
      {isOpen ? (
        <form
          className={FORM}
          onSubmit={(e) => {
            e.preventDefault();
            saving.mutate(undefined);
          }}
        >
          <SelectField
            label="Hospital"
            required
            value={hospitalId}
            onChange={(e) => setHospitalId(e.target.value)}
          >
            <option value="">Choose</option>
            {money.hospitals.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Date of the bill"
            type="date"
            required
            value={on}
            onChange={(e) => setOn(e.target.value)}
          />
          <AmountField label="Bill amount" value={amount} onChange={setAmount} />
          <CurrencyField value={currency} onChange={setCurrency} />
          <div className="flex gap-2 sm:col-span-2">
            <Button className={BUTTON} disabled={saving.isPending}>
              {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save bill
            </Button>
            <Button
              type="button"
              variant="ghost"
              className={BUTTON}
              onClick={() => setIsOpen(false)}
            >
              Close
            </Button>
          </div>
        </form>
      ) : (
        <Button
          variant={money.billCount && !commissions.length ? "default" : "outline"}
          className={BUTTON}
          onClick={() => setIsOpen(true)}
        >
          {commissions.length ? "Change or add a bill" : "Enter the final bill"}
        </Button>
      )}
    </section>
  );
}
