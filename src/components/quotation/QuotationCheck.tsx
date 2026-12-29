import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import { useIsAdmin, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { QuotationFix } from "@/lib/quotation-check";
import type { QuotationCheck } from "@/lib/quotation-check.server";
import { allowQuotationAnyway } from "@/lib/quotation-check.functions";

/** What is wrong with the saved quotation, each with a way to fix it. */
export function QuotationCheckList({
  quotationId,
  version,
  check,
  isChanged,
  onFix,
}: {
  quotationId: string;
  version: string;
  check: QuotationCheck | undefined;
  isChanged: boolean;
  onFix: (fix: QuotationFix) => void;
}) {
  const isAdmin = useIsAdmin();
  const allow = useServerFn(allowQuotationAnyway);
  const [reason, setReason] = useState("");
  const allowing = useLeadMutation(
    () => allow({ data: { id: quotationId, version, reason } }),
    () => setReason(""),
  );
  if (!check) return null;
  const { problems, exception } = check;
  if (!problems.length) {
    return (
      <p className="flex items-start gap-2 text-sm" role="status">
        <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
        Checked: amounts, exchange rate, names, both languages, no service fee, and the date.
      </p>
    );
  }
  const canAllow = isAdmin && check.isEnforced && !exception && !problems.some((p) => p.isFinal);
  return (
    <section
      aria-label="Quotation check"
      className="space-y-3 rounded-lg border border-warning/30 bg-warning-soft p-4 text-sm"
    >
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <TriangleAlert className="h-4 w-4 shrink-0 text-warning" aria-hidden />
        {problems.length === 1 ? "1 problem" : `${problems.length} problems`} in the saved quotation
      </h2>
      <ul className="divide-y divide-warning/20">
        {problems.map((problem) => (
          <li key={problem.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <span className="min-w-0 flex-1 basis-60 break-words">
              <bdi>{problem.text}</bdi>
            </span>
            <Button
              type="button"
              variant="outline"
              className="h-11 sm:h-9"
              onClick={() => onFix(problem.fix)}
            >
              {problem.fix.kind === "rate"
                ? "Fix: use today's rate"
                : problem.fix.kind === "reply"
                  ? "Fix: read the reply"
                  : "Fix"}
            </Button>
          </li>
        ))}
      </ul>
      {isChanged ? <p>Save your changes, then it is checked again.</p> : null}
      {exception ? (
        <p>
          <strong className="font-medium">{exception.by ?? "An admin"} allowed it:</strong>{" "}
          <bdi>{exception.reason}</bdi>
        </p>
      ) : canAllow ? (
        <form
          className="space-y-2 border-t border-warning/20 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            allowing.mutate(undefined);
          }}
        >
          <Label htmlFor="quotation-exception">Send it anyway (admin): why?</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="quotation-exception"
              dir="auto"
              maxLength={500}
              className="min-w-0 flex-1 basis-60 bg-surface"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button
              variant="outline"
              className="h-11 sm:h-9"
              disabled={reason.trim().length < 3 || isChanged || allowing.isPending}
            >
              {allowing.isPending ? <Loader2 className="animate-spin" /> : null} Allow this version
            </Button>
          </div>
        </form>
      ) : check.isEnforced ? (
        <p className="text-muted-foreground">
          Fix these before you send it. If it has to go out as it is, ask the admin.
        </p>
      ) : null}
    </section>
  );
}
