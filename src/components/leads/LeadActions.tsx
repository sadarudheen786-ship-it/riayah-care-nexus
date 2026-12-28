/**
 * Lead actions that can be done wherever a lead is shown (Case Workspace,
 * Command Center): assign a coordinator, move the stage, mark lost, reopen.
 * Each one calls the same Leads server functions, so the
 * database's permissions and the audit trail are identical. Shown only to
 * roles that may change leads (profile.canManageLeads).
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Loader2, RotateCcw } from "lucide-react";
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
import { useLeadMutation } from "./lead-action-hooks";
import { listedStage } from "@/lib/case-journey";
import { nextStageChoice } from "@/lib/case-workspace";
import {
  assignLeadCoordinator,
  listCoordinators,
  markLeadLost,
  reopenLead,
  setLeadSource,
  updateLeadStage,
} from "@/lib/leads.functions";
import { LEAD_SOURCES, SOURCE_LABELS, type LeadOrigin, type LeadSource } from "@/lib/lead-origin";
import {
  LOST_REASONS,
  STAGE_CHOICES,
  lostNoteMissing,
  stageLabel,
  type LostReason,
  type WorkflowStage,
} from "@/lib/lead-stages";

/** Coordinator dropdown: every active staff member. */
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
          className={cn(
            compact ? "h-11 w-[11rem] text-sm sm:h-9 sm:text-xs" : "h-9 min-w-[10rem] flex-1",
          )}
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

/** One-click "Move to <stage>". The database refuses it while the proof is missing. */
export function MoveStageButton({
  caseId,
  stage,
  disabled,
  className,
}: {
  caseId: string;
  stage: WorkflowStage;
  disabled?: boolean;
  className?: string;
}) {
  const moveStage = useServerFn(updateLeadStage);
  const mutation = useLeadMutation(() => moveStage({ data: { caseId, stage } }));
  return (
    <Button
      size="sm"
      className={className}
      disabled={disabled || mutation.isPending}
      onClick={() => mutation.mutate(undefined)}
    >
      {mutation.isPending ? (
        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
      ) : (
        <ArrowRight className="mr-1.5 h-3.5 w-3.5" />
      )}
      Move to {stageLabel(stage)}
    </Button>
  );
}

/** Reopens a lost lead at the stage it had reached. */
export function ReopenLeadButton({ caseId, className }: { caseId: string; className?: string }) {
  const reopen = useServerFn(reopenLead);
  const mutation = useLeadMutation(() => reopen({ data: { caseId } }));
  return (
    <Button
      size="sm"
      variant="outline"
      className={className}
      disabled={mutation.isPending}
      onClick={() => mutation.mutate(undefined)}
    >
      {mutation.isPending ? (
        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
      ) : (
        <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
      )}
      Reopen lead
    </Button>
  );
}

/** Where the lead came from. Staff can correct it; "Automatic" is what RiayahOS worked out. */
export function SourcePicker({ caseId, origin }: { caseId: string; origin: LeadOrigin }) {
  const save = useServerFn(setLeadSource);
  const mutation = useLeadMutation((source: LeadSource | null) =>
    save({ data: { caseId, source } }),
  );
  return (
    <Select
      value={origin.isSetByStaff ? origin.source : "auto"}
      disabled={mutation.isPending}
      onValueChange={(value) => mutation.mutate(value === "auto" ? null : (value as LeadSource))}
    >
      <SelectTrigger className="h-11 w-52 text-sm sm:h-9" aria-label="Where the lead came from">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">
          {origin.isSetByStaff ? "Automatic" : `Automatic: ${SOURCE_LABELS[origin.source]}`}
        </SelectItem>
        {LEAD_SOURCES.map((source) => (
          <SelectItem key={source} value={source}>
            {SOURCE_LABELS[source]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** "Mark as lost / not a patient", at any stage, with a reason and an optional note. */
export function MarkLost({ caseId }: { caseId: string }) {
  const markLost = useServerFn(markLeadLost);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const mutation = useLeadMutation(
    () =>
      markLost({ data: { caseId, reason: reason as LostReason, note: note.trim() || undefined } }),
    () => {
      setReason("");
      setNote("");
    },
  );
  return (
    <div className="flex flex-wrap gap-2">
      <Select value={reason} onValueChange={setReason}>
        <SelectTrigger className="h-9 w-64 text-xs" aria-label="Mark as lost">
          <SelectValue placeholder="Mark as lost: why?" />
        </SelectTrigger>
        <SelectContent>
          {LOST_REASONS.map((r) => (
            <SelectItem key={r.value} value={r.value}>
              {r.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {reason ? (
        <Input
          className="h-9 w-64 text-xs"
          aria-label="Note about the lost lead"
          placeholder={reason === "other" ? "Why? (needed)" : "Note (optional)"}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      ) : null}
      <Button
        size="sm"
        variant="outline"
        className="h-9"
        disabled={!reason || lostNoteMissing(reason, note) || mutation.isPending}
        onClick={() => mutation.mutate(undefined)}
      >
        {mutation.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
        Mark lost
      </Button>
    </div>
  );
}

/**
 * Admins only: the next stage without its proof, or back to an earlier stage. Both need a
 * reason, which the Timeline shows.
 */
export function AdminStageMove({
  caseId,
  workflowStage,
}: {
  caseId: string;
  workflowStage: string;
}) {
  const moveStage = useServerFn(updateLeadStage);
  const [stage, setStage] = useState("");
  const [reason, setReason] = useState("");
  const mutation = useLeadMutation(
    () => moveStage({ data: { caseId, stage: stage as WorkflowStage, note: reason.trim() } }),
    () => {
      setStage("");
      setReason("");
    },
  );
  const next = nextStageChoice(workflowStage);
  const here = listedStage(workflowStage);
  const earlier = STAGE_CHOICES.slice(
    0,
    STAGE_CHOICES.findIndex((c) => c.value === here),
  );
  return (
    <div className="flex flex-wrap gap-2">
      <Select value={stage} onValueChange={setStage}>
        <SelectTrigger className="h-9 w-64 text-xs" aria-label="Move as admin">
          <SelectValue placeholder="Admin: move without proof, or back…" />
        </SelectTrigger>
        <SelectContent>
          {next ? (
            <SelectItem value={next}>On to {stageLabel(next)}, without proof</SelectItem>
          ) : null}
          {earlier.map((c) => (
            <SelectItem key={c.value} value={c.value}>
              Back to {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {stage ? (
        <Input
          className="h-9 w-64 text-xs"
          aria-label="Reason for the move"
          placeholder="Reason (needed, shown in the Timeline)"
          maxLength={1000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      ) : null}
      <Button
        size="sm"
        variant="outline"
        className="h-9"
        disabled={!stage || reason.trim().length < 3 || mutation.isPending}
        onClick={() => mutation.mutate(undefined)}
      >
        {mutation.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
        Move
      </Button>
    </div>
  );
}
