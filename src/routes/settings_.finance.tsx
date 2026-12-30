import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2 } from "lucide-react";
import { TextField } from "@/components/finance/fields";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSaving } from "@/hooks/use-saving";
import {
  DEFAULT_PREFIX,
  MONEY_CURRENCIES,
  NEEDS_FINANCE_MIGRATION,
  invoiceNumber,
  type InvoiceSettings,
  type MoneyCurrency,
  type Rates,
} from "@/lib/finance";
import { getFinanceSettings, saveInvoiceSettings, saveRates } from "@/lib/finance.functions";
import { indiaDate } from "@/lib/india-week";
import { getMyProfile } from "@/lib/me.functions";

export const Route = createFileRoute("/settings_/finance")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Finance and invoices — Settings — RiayahOS" },
      { name: "description", content: "Exchange rates and what is printed on invoices." },
    ],
  }),
  component: FinanceSettingsPage,
});

const KEY = ["finance-settings"];
const FOREIGN = MONEY_CURRENCIES.filter((c) => c !== "INR");

function FinanceSettingsPage() {
  const fetchSettings = useServerFn(getFinanceSettings);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => fetchSettings() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Finance and invoices"
        subtitle="Only admins see this. Each hospital's commission is on the hospital's own page in Settings."
        actions={
          <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
            <Link to="/settings">
              <ArrowLeft /> Settings
            </Link>
          </Button>
        }
      />
      {!data ? (
        <PageState error={error} />
      ) : !data.isReady ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">{NEEDS_FINANCE_MIGRATION}</p>
      ) : (
        <>
          <InvoiceForm key={JSON.stringify(data.invoice)} saved={data.invoice} />
          <RatesForm key={JSON.stringify(data.rates)} saved={data.rates} />
        </>
      )}
    </div>
  );
}

function InvoiceForm({ saved }: { saved: InvoiceSettings | null }) {
  const save = useServerFn(saveInvoiceSettings);
  const [form, setForm] = useState({
    name: saved?.name ?? "",
    address: saved?.address ?? "",
    taxNumber: saved?.taxNumber ?? "",
    bank: saved?.bank ?? "",
    prefix: saved?.prefix ?? DEFAULT_PREFIX,
    taxRate: saved?.taxRate ? String(saved.taxRate) : "",
  });
  const saving = useSaving(KEY, () =>
    save({ data: { ...form, taxRate: form.taxRate ? parseFloat(form.taxRate) : null } }),
  );
  const bind = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });
  const year = Number(indiaDate(new Date()).slice(0, 4));
  return (
    <form
      className="surface-card space-y-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <div>
        <h2 className="font-medium">What is printed on your invoices</h2>
        <p className="text-[13px] text-muted-foreground">
          Invoices that are made already keep their old details.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Business name" required maxLength={120} {...bind("name")} />
        <TextField label="Tax number (optional)" maxLength={60} {...bind("taxNumber")} />
        <LongField label="Address" maxLength={400} {...bind("address")} />
        <LongField label="Bank details" maxLength={600} {...bind("bank")} />
        <TextField
          label="Invoice number starts with"
          hint={`The first one of a year is ${invoiceNumber(form.prefix || DEFAULT_PREFIX, year, 1)}. A number is never used twice.`}
          required
          maxLength={20}
          {...bind("prefix")}
        />
        <TextField
          label="Tax rate in % (optional)"
          hint="Empty: no tax line on the invoice."
          type="number"
          inputMode="decimal"
          min="0"
          max="100"
          step="0.01"
          {...bind("taxRate")}
        />
      </div>
      <Button className="h-11 sm:h-9" disabled={saving.isPending}>
        {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save invoice details
      </Button>
    </form>
  );
}

function LongField({ label, ...props }: { label: string } & React.ComponentProps<typeof Textarea>) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} rows={4} dir="auto" required {...props} />
    </div>
  );
}

function RatesForm({ saved }: { saved: Rates }) {
  const save = useServerFn(saveRates);
  const [rates, setRates] = useState<Partial<Record<MoneyCurrency, string>>>(
    Object.fromEntries(FOREIGN.map((c) => [c, saved[c] ? String(saved[c]) : ""])),
  );
  const saving = useSaving(KEY, () =>
    save({
      data: Object.fromEntries(
        FOREIGN.filter((c) => rates[c]).map((c) => [c, parseFloat(rates[c]!)]),
      ),
    }),
  );
  return (
    <form
      className="surface-card space-y-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <div>
        <h2 className="font-medium">Exchange rates</h2>
        <p className="text-[13px] text-muted-foreground">
          How many rupees is 1 unit? The report counts in INR. What you entered before keeps its old
          rate.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {FOREIGN.map((c) => (
          <TextField
            key={c}
            label={`1 ${c} in INR`}
            type="number"
            inputMode="decimal"
            min="0"
            step="0.0001"
            value={rates[c]}
            onChange={(e) => setRates({ ...rates, [c]: e.target.value })}
          />
        ))}
      </div>
      <Button className="h-11 sm:h-9" disabled={saving.isPending}>
        {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save rates
      </Button>
    </form>
  );
}
