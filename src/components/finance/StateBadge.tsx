import { CircleCheck, CircleDashed, Clock, TriangleAlert, X, type LucideIcon } from "lucide-react";
import {
  COMMISSION_STATES,
  INVOICE_STATES,
  type CommissionState,
  type InvoiceState,
} from "@/lib/finance";
import { cn } from "@/lib/utils";

const GOOD = "bg-success/10 text-success";
const WAITS = "bg-info/10 text-info";
const PLAIN = "bg-muted text-muted-foreground";
const LOOKS: Record<CommissionState | InvoiceState, [LucideIcon, string]> = {
  expected: [CircleDashed, PLAIN],
  invoiced: [Clock, WAITS],
  received: [CircleCheck, GOOD],
  overdue: [TriangleAlert, "bg-destructive/10 text-destructive"],
  draft: [CircleDashed, "bg-warning-soft text-warning"],
  unpaid: [Clock, WAITS],
  part_paid: [Clock, WAITS],
  paid: [CircleCheck, GOOD],
  cancelled: [X, PLAIN],
};

/** Every colour comes with a word and an icon. */
export function StateBadge({ state }: { state: CommissionState | InvoiceState }) {
  const [Icon, tone] = LOOKS[state];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-medium",
        tone,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {{ ...COMMISSION_STATES, ...INVOICE_STATES }[state]}
    </span>
  );
}
