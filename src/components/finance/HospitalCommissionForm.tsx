import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSaving } from "@/hooks/use-saving";
import type { MoneyCurrency } from "@/lib/finance";
import { getHospitalRule, saveHospitalRule } from "@/lib/finance.functions";
import type { HospitalRule } from "@/lib/finance.server";
import { AmountField, CurrencyField, SelectField, TextField } from "./fields";

/** What a hospital pays us, on its settings page. Only admins can open it. */
export function HospitalCommissionForm({ hospitalId }: { hospitalId: string }) {
  const load = useServerFn(getHospitalRule);
  const key = ["hospital-rule", hospitalId];
  const { data } = useQuery({ queryKey: key, queryFn: () => load({ data: { id: hospitalId } }) });
  // Null before migration 0029.
  if (!data) return null;
  return <RuleForm key={JSON.stringify(data)} hospitalId={hospitalId} saved={data} />;
}

function RuleForm({ hospitalId, saved }: { hospitalId: string; saved: HospitalRule }) {
  const save = useServerFn(saveHospitalRule);
  const { rule } = saved;
  const [kind, setKind] = useState<"" | "percent" | "fixed">(rule?.kind ?? "");
  const [percent, setPercent] = useState(rule?.kind === "percent" ? String(rule.percent) : "");
  const [amount, setAmount] = useState(rule?.kind === "fixed" ? String(rule.amount) : "");
  const [currency, setCurrency] = useState<MoneyCurrency>(
    rule?.kind === "fixed" ? rule.currency : "INR",
  );
  const [accountsEmail, setAccountsEmail] = useState(saved.accountsEmail ?? "");
  const saving = useSaving(["hospital-rule", hospitalId], () =>
    save({
      data: {
        id: hospitalId,
        rule:
          kind === "percent"
            ? { kind, percent: parseFloat(percent) }
            : kind === "fixed"
              ? { kind, amount: parseFloat(amount), currency }
              : null,
        accountsEmail: accountsEmail.trim(),
      },
    }),
  );
  return (
    <form
      className="space-y-4 rounded-lg border border-border bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <div>
        <h2 className="text-base font-semibold">Commission (only for the admin)</h2>
        <p className="text-sm text-muted-foreground">
          Staff never see this. It is used when you enter a patient's final bill.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="This hospital pays"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          <option value="">Not agreed yet</option>
          <option value="percent">A percent of the final bill</option>
          <option value="fixed">A fixed amount for each patient</option>
        </SelectField>
        {kind === "percent" ? (
          <AmountField label="Percent (%)" max="100" value={percent} onChange={setPercent} />
        ) : null}
        {kind === "fixed" ? (
          <>
            <AmountField value={amount} onChange={setAmount} />
            <CurrencyField value={currency} onChange={setCurrency} />
          </>
        ) : null}
        <TextField
          label="Accounts email"
          hint="For commission invoices and payment reminders."
          type="email"
          maxLength={200}
          value={accountsEmail}
          onChange={(e) => setAccountsEmail(e.target.value)}
        />
      </div>
      <div className="flex justify-end">
        <Button className="h-11 sm:h-9" disabled={saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save commission
        </Button>
      </div>
    </form>
  );
}
