import { useId, type ComponentProps, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MONEY_CURRENCIES, type MoneyCurrency } from "@/lib/finance";
import { cn } from "@/lib/utils";

/** The forms of the money pages: a label, and a control big enough for a thumb. */
export function TextField({
  label,
  hint,
  className,
  ...input
}: { label: string; hint?: string } & ComponentProps<typeof Input>) {
  const id = useId();
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className="h-11 sm:h-9" aria-describedby={`${id}-hint`} {...input} />
      {hint ? (
        <p id={`${id}-hint`} className="text-[13px] text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function SelectField({
  label,
  className,
  children,
  ...select
}: { label: string; children: ReactNode } & ComponentProps<"select">) {
  const id = useId();
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm sm:h-9"
        {...select}
      >
        {children}
      </select>
    </div>
  );
}

export function CurrencyField({
  value,
  onChange,
  label = "Currency",
  disabled,
}: {
  value: MoneyCurrency;
  onChange: (currency: MoneyCurrency) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <SelectField
      label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as MoneyCurrency)}
    >
      {MONEY_CURRENCIES.map((c) => (
        <option key={c}>{c}</option>
      ))}
    </SelectField>
  );
}

export function AmountField({
  label = "Amount",
  value,
  onChange,
  ...input
}: { label?: string; value: string; onChange: (value: string) => void } & Omit<
  ComponentProps<typeof Input>,
  "value" | "onChange"
>) {
  return (
    <TextField
      label={label}
      type="number"
      inputMode="decimal"
      min="0"
      step="0.01"
      required
      value={value}
      onChange={(e) => onChange(e.target.value)}
      {...input}
    />
  );
}
