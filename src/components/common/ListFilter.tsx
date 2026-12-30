import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ALL = "all";

/** One filter above a list: everything, or one of the choices. */
export function ListFilter({
  label,
  every,
  value,
  choices,
  onChange,
}: {
  label: string;
  every: string;
  value: string | null;
  choices: { value: string; label: string }[];
  onChange: (value: string | null) => void;
}) {
  // What was chosen stays in the list, also when this period has none of it.
  const shown =
    value && !choices.some((c) => c.value === value)
      ? [...choices, { value, label: value.replace(/^\w+:/, "") }]
      : choices;
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? null : v)}>
        <SelectTrigger className="h-11 w-52 text-sm sm:h-9" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{every}</SelectItem>
          {shown.map((c) => (
            <SelectItem key={c.value} value={c.value}>
              <bdi>{c.label}</bdi>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
