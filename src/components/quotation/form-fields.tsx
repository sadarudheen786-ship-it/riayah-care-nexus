import { useId, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Bilingual, DayRange, QuotationPrice } from "@/lib/quotation";

/** The fields of the quotation form: English beside Arabic, prices, stays and lists. */

export function FormSection({
  id,
  title,
  hint,
  actions,
  children,
}: {
  /** For the quotation checker's "Fix". */
  id?: string;
  title: string;
  hint?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className="scroll-mt-24 space-y-4 rounded-lg border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function BilingualField({
  label,
  value,
  onChange,
  multiline = false,
}: {
  label: string;
  value: Bilingual;
  onChange: (value: Bilingual) => void;
  multiline?: boolean;
}) {
  const id = useId();
  const Control = multiline ? Textarea : Input;
  const maxLength = multiline ? 1500 : 300;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-en`}>{label}</Label>
        <Control
          id={`${id}-en`}
          value={value.en}
          maxLength={maxLength}
          onChange={(e) => onChange({ ...value, en: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-ar`}>{label} in Arabic</Label>
        <Control
          id={`${id}-ar`}
          lang="ar"
          dir="rtl"
          value={value.ar}
          maxLength={maxLength}
          onChange={(e) => onChange({ ...value, ar: e.target.value })}
        />
      </div>
    </div>
  );
}

export function BilingualList({
  label,
  itemLabel,
  items,
  max,
  onChange,
}: {
  label: string;
  /** One item, e.g. "Included item", for screen readers and the add button. */
  itemLabel: string;
  items: Bilingual[];
  max: number;
  onChange: (items: Bilingual[]) => void;
}) {
  const change = (index: number, item: Bilingual) =>
    onChange(items.map((old, i) => (i === index ? item : old)));
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      {items.map((item, index) => (
        <div key={index} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              aria-label={`${itemLabel} ${index + 1}`}
              placeholder="English"
              value={item.en}
              maxLength={300}
              onChange={(e) => change(index, { ...item, en: e.target.value })}
            />
            <Input
              aria-label={`${itemLabel} ${index + 1} in Arabic`}
              placeholder="العربية"
              lang="ar"
              dir="rtl"
              value={item.ar}
              maxLength={300}
              onChange={(e) => change(index, { ...item, ar: e.target.value })}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove ${itemLabel.toLowerCase()} ${index + 1}`}
            onClick={() => onChange(items.filter((_, i) => i !== index))}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}
      {items.length < max ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange([...items, { en: "", ar: "" }])}
        >
          <Plus className="mr-1 h-4 w-4" /> Add {itemLabel.toLowerCase()}
        </Button>
      ) : null}
    </fieldset>
  );
}

/** A whole number; 0 is shown as an empty box because it means "not filled in". */
export function NumberField({
  label,
  value,
  onChange,
  max,
  allowDecimals = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  max: number;
  allowDecimals?: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode={allowDecimals ? "decimal" : "numeric"}
        min={0}
        max={max}
        step={allowDecimals ? "any" : 1}
        value={value || ""}
        onChange={(e) => {
          const next = Math.min(max, Math.max(0, Number(e.target.value) || 0));
          onChange(allowDecimals ? next : Math.round(next));
        }}
      />
    </div>
  );
}

export function DaysField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: DayRange;
  onChange: (value: DayRange) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="grid grid-cols-2 gap-3">
        <NumberField
          label="Days, from"
          max={365}
          value={value.low}
          onChange={(low) => onChange({ ...value, low })}
        />
        <NumberField
          label="To (optional)"
          max={365}
          value={value.high ?? 0}
          onChange={(high) => onChange(high ? { low: value.low, high } : { low: value.low })}
        />
      </div>
    </fieldset>
  );
}

const PRICE_KINDS: { value: QuotationPrice["kind"]; label: string }[] = [
  { value: "fixed", label: "One price" },
  { value: "range", label: "From – to" },
  { value: "after_evaluation", label: "Final cost after evaluation" },
];
const MAX_AMOUNT = 100_000_000;

export function PriceField({
  label,
  currency,
  value,
  onChange,
}: {
  label: string;
  currency: string;
  value: QuotationPrice;
  onChange: (value: QuotationPrice) => void;
}) {
  const changeKind = (kind: QuotationPrice["kind"]) => {
    // Keeps the number already typed when switching between the two.
    const known = value.kind === "fixed" ? value.amount : value.kind === "range" ? value.low : 0;
    if (kind === "fixed") onChange({ kind, amount: known });
    else if (kind === "range") onChange({ kind, low: known, high: 0 });
    else onChange({ kind });
  };
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1.5 text-sm font-medium">
        {label} ({currency})
      </legend>
      <Select value={value.kind} onValueChange={(v) => changeKind(v as QuotationPrice["kind"])}>
        <SelectTrigger aria-label={`${label}: kind of price`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PRICE_KINDS.map((kind) => (
            <SelectItem key={kind.value} value={kind.value}>
              {kind.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value.kind === "fixed" ? (
        <NumberField
          label="Amount"
          max={MAX_AMOUNT}
          value={value.amount}
          onChange={(amount) => onChange({ kind: "fixed", amount })}
        />
      ) : null}
      {value.kind === "range" ? (
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label="From"
            max={MAX_AMOUNT}
            value={value.low}
            onChange={(low) => onChange({ ...value, low })}
          />
          <NumberField
            label="To"
            max={MAX_AMOUNT}
            value={value.high}
            onChange={(high) => onChange({ ...value, high })}
          />
        </div>
      ) : null}
    </fieldset>
  );
}
