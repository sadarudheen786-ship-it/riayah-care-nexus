/**
 * Lead actions that can be done wherever a lead is shown (Case Workspace,
 * Command Center): assign a coordinator, move the stage, mark lost, reopen.
 * Each one calls the same Leads server function as the Leads panel, so the
 * database's permissions and the audit trail are identical. Shown only to
 * roles that may change leads (profile.canManageLeads).
 */

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useRefreshLeadViews } from "./lead-action-hooks";
import {
  assignLeadCoordinator,
  listCoordinators,
  markLeadLost,
  reopenLead,
  updateLeadStage,
} from "@/lib/leads.functions";
import {
  LOST_REASONS,
  STAGE_CHOICES,
  type LostReason,
  type WorkflowStage,
} from "@/lib/lead-stages";

type Outcome = { message: string };

function useLeadMutation<V>(run: (vars: V) => Promise<Outcome>, onDone?: () => void) {
  const refresh = useRefreshLeadViews();
  return useMutation({
    mutationFn: run,
    onSuccess: async (outcome) => {
      await refresh();
      toast.success(outcome.message);
      onDone?.();
    },
    onError: (error: unknown) =>
      toast.error(error instanceof Error ? error.message : "That did not work."),
  });
}

/** Coordinator dropdown: the same staff list and server function as the Leads panel. */
export function CoordinatorPicker({
  caseId,
  coordinatorId,
  className,
  compact,
}: {
  caseId: string;
  coordinatorId: string | null;
  className?: string;
  compact?: boolean;
}) {
  const fetchCoordinators = useServerFn(listCoordinators);
  const assign = useServerFn(assignLeadCoordinator);
  const coordinators = useQuery({
    queryKey: ["coordinators"],
    queryFn: () => fetchCoordinators(),
    staleTime: 5 * 60_000,
  });
  const mutation = useLeadMutation((id: string | null) =>
    assign({ data: { caseId, coordinatorId: id } }),
  );
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <Select
        value={coordinatorId ?? "none"}
        onValueChange={(value) => mutation.mutate(value === "none" ? null : value)}
        disabled={mutation.isPending}
      >
        <SelectTrigger
          className={cn(compact ? "h-8 w-[11rem] text-xs" : "h-9 min-w-[10rem] flex-1")}
          aria-label="Coordinator"
        >
          <SelectValue placeholder="Assign a coordinator…" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{compact ? "Assign…" : "Unassigned"}</SelectItem>
          {(coordinators.data ?? []).map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.name}
              {c.isMe ? " (me)" : c.jobTitle ? ` · ${c.jobTitle}` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
    </div>
  );
}

/** One-click "Move to <stage>". */
export function MoveStageButton({
  caseId,
  stage,
  label,
  size = "sm",
}: {
  caseId: string;
  stage: WorkflowStage;
  label: string;
  size?: "sm" | "xs";
}) {
  const moveStage = useServerFn(updateLeadStage);
  const mutation = useLeadMutation(() => moveStage({ data: { caseId, stage } }));
  return (
    <Button
      size="sm"
      variant="outline"
      className={cn(size === "xs" && "h-8 px-2.5 text-xs")}
      disabled={mutation.isPending}
      onClick={() => mutation.mutate(undefined)}
    >
      {mutation.isPending ? (
        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
      ) : (
        <ArrowRight className="mr-1.5 h-3.5 w-3.5" />
      )}
      {label}
    </Button>
  );
}

/** Reopens a lost lead at the stage it had reached. */
export function ReopenLeadButton({
  caseId,
  label = "Reopen lead",
}: {
  caseId: string;
  label?: string;
}) {
  const reopen = useServerFn(reopenLead);
  const mutation = useLeadMutation(() => reopen({ data: { caseId } }));
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={mutation.isPending}
      onClick={() => mutation.mutate(undefined)}
    >
      {mutation.isPending ? (
        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
      ) : (
        <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
      )}
      {label}
    </Button>
  );
}

/** "Move to stage" with an optional note, and "Mark as lost / not a patient" with a reason. */
export function LeadStageControls({
  caseId,
  workflowStage,
  isLost,
}: {
  caseId: string;
  workflowStage: string;
  isLost: boolean;
}) {
  const moveStage = useServerFn(updateLeadStage);
  const markLost = useServerFn(markLeadLost);
  const [nextStage, setNextStage] = useState("");
  const [lostReason, setLostReason] = useState("");
  const [note, setNote] = useState("");
  const reset = () => {
    setNextStage("");
    setLostReason("");
    setNote("");
  };
  const stageMutation = useLeadMutation(
    () =>
      moveStage({
        data: { caseId, stage: nextStage as WorkflowStage, note: note.trim() || undefined },
      }),
    reset,
  );
  const lostMutation = useLeadMutation(
    () =>
      markLost({
        data: { caseId, reason: lostReason as LostReason, note: note.trim() || undefined },
      }),
    reset,
  );
  const busy = stageMutation.isPending || lostMutation.isPending;

  if (isLost) return <ReopenLeadButton caseId={caseId} />;
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Select value={nextStage} onValueChange={setNextStage}>
          <SelectTrigger className="h-9 min-w-0 flex-1 text-xs" aria-label="Move to stage">
            <SelectValue placeholder="Move to stage…" />
          </SelectTrigger>
          <SelectContent>
            {STAGE_CHOICES.filter((c) => c.value !== workflowStage).map((c) => (
              <SelectItem key={c.value} value={c.value}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          className="h-9"
          disabled={!nextStage || busy}
          onClick={() => stageMutation.mutate(undefined)}
        >
          {stageMutation.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          Move
        </Button>
      </div>
      <div className="flex gap-2">
        <Select value={lostReason} onValueChange={setLostReason}>
          <SelectTrigger className="h-9 min-w-0 flex-1 text-xs" aria-label="Mark as lost">
            <SelectValue placeholder="Mark as lost / not a patient…" />
          </SelectTrigger>
          <SelectContent>
            {LOST_REASONS.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          variant="outline"
          className="h-9"
          disabled={!lostReason || busy}
          onClick={() => lostMutation.mutate(undefined)}
        >
          {lostMutation.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          Mark lost
        </Button>
      </div>
      <Input
        className="h-9 text-xs"
        placeholder="Note (optional, saved in the lead's history)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    </div>
  );
}
