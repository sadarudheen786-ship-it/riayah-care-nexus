/**
 * What the AI made of a lead, and what staff decided about it: the brief, the priority with
 * its history, and every captured fact with its source. Shown in the Case Workspace.
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BrainCircuit, Loader2, RotateCcw, ShieldAlert, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useIsAdmin, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  generateTreatmentOptions,
  getLeadDetail,
  overrideLeadPriority,
  regenerateLeadBrief,
  reviewExtractedFact,
  type LeadAiBrief,
} from "@/lib/leads.functions";
import { cn } from "@/lib/utils";

const priorityTone: Record<string, string> = {
  critical: "bg-destructive/10 text-destructive border-destructive/20",
  high: "bg-warning-soft text-warning border-warning/20",
  medium: "bg-info/10 text-info border-info/20",
  low: "bg-muted text-muted-foreground border-border",
};
const seriousnessTone: Record<string, string> = {
  critical: "bg-destructive/10 text-destructive border-destructive/20",
  high: "bg-warning-soft text-warning border-warning/20",
  moderate: "bg-info/10 text-info border-info/20",
  low: "bg-success/10 text-success border-success/20",
};
const temperatureTone: Record<string, string> = {
  hot: "bg-destructive/10 text-destructive border-destructive/20",
  warm: "bg-warning-soft text-warning border-warning/20",
  cold: "bg-info/10 text-info border-info/20",
};

const titleCase = (value: string | null | undefined) =>
  value ? value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—";
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function useLeadDetail(caseId: string) {
  const fetchDetail = useServerFn(getLeadDetail);
  return useQuery({
    queryKey: ["lead-detail", caseId],
    queryFn: () => fetchDetail({ data: { caseId } }),
  });
}

const Loading = () => <Loader2 className="mx-auto h-4 w-4 animate-spin" aria-label="Loading" />;
const Failed = () => (
  <p className="text-sm text-destructive">Could not load the assessment. Reload the page.</p>
);

/** The AI brief, the recommended priority, the team's own decision and the history. */
export function LeadAssessment({ caseId }: { caseId: string }) {
  const detail = useLeadDetail(caseId);
  const isAdmin = useIsAdmin();
  const override = useServerFn(overrideLeadPriority);
  const [overrideReason, setOverrideReason] = useState("");
  const [overridePriority, setOverridePriority] = useState("high");
  const overrideMutation = useLeadMutation(
    async () => {
      await override({
        data: {
          caseId,
          priority: overridePriority as "low" | "medium" | "high" | "critical",
          reason: overrideReason,
        },
      });
      return { message: "Priority updated by human decision." };
    },
    () => setOverrideReason(""),
  );
  if (detail.isLoading) return <Loading />;
  if (!detail.data) return <Failed />;
  const currentTriage = detail.data.triage.find((t) => t.is_current);

  return (
    <div className="space-y-4">
      <AiCaseBriefPanel
        caseId={caseId}
        isAdmin={isAdmin}
        brief={detail.data.aiBriefHistory[0] ?? null}
        history={detail.data.aiBriefHistory}
      />
      <div className="surface-card p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <BrainCircuit className="h-4 w-4 text-primary" />
          Recommended priority
        </div>
        {currentTriage ? (
          <>
            <div className="mt-2 flex items-center gap-2">
              <Badge
                className={cn(
                  "border",
                  priorityTone[currentTriage.recommended_priority ?? "medium"],
                )}
              >
                {titleCase(currentTriage.recommended_priority)}
              </Badge>
              <span className="text-xs text-muted-foreground">
                decided by {currentTriage.decided_by_type === "human" ? "your team" : "AI"}
              </span>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              {currentTriage.reason ?? "No reason recorded."}
            </p>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">No assessment recorded yet.</p>
        )}
        <p className="mt-3 text-[11px] text-muted-foreground">
          AI output is a recommendation only. It is never a diagnosis and always requires human
          review.
        </p>
      </div>

      <div className="surface-card space-y-3 p-4">
        <div className="text-sm font-semibold">Human override</div>
        <Select value={overridePriority} onValueChange={setOverridePriority}>
          <SelectTrigger className="h-9" aria-label="Priority">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="critical">Critical</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="low">Low</SelectItem>
          </SelectContent>
        </Select>
        <Textarea
          rows={2}
          placeholder="Reason for the change (recorded in the audit trail)"
          value={overrideReason}
          onChange={(e) => setOverrideReason(e.target.value)}
        />
        <Button
          size="sm"
          onClick={() => overrideMutation.mutate(undefined)}
          disabled={overrideReason.trim().length < 3 || overrideMutation.isPending}
        >
          {overrideMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Apply override
        </Button>
      </div>

      {detail.data.triage.length > 1 && (
        <div className="surface-card p-4">
          <div className="text-sm font-semibold">Assessment history</div>
          <ul className="mt-2 space-y-2 text-xs text-muted-foreground">
            {detail.data.triage.map((t) => (
              <li key={t.id} className="flex justify-between gap-3">
                <span>
                  {titleCase(t.recommended_priority)} ·{" "}
                  {t.decided_by_type === "human" ? "human" : "AI"}
                </span>
                <span>{day(t.created_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Every captured detail with the words it came from, to confirm or reject. */
export function CapturedFacts({ caseId }: { caseId: string }) {
  const detail = useLeadDetail(caseId);
  const review = useServerFn(reviewExtractedFact);
  const reviewMutation = useLeadMutation(
    async (vars: { factId: string; decision: "confirmed" | "rejected" }) => {
      await review({ data: vars });
      return { message: vars.decision === "confirmed" ? "Confirmed." : "Rejected." };
    },
  );
  if (detail.isLoading) return <Loading />;
  if (!detail.data) return <Failed />;
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-foreground">Captured details</h3>
      {detail.data.facts.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No extracted information yet. Every captured field is stored with the exact patient
          statement or document it came from.
        </p>
      ) : (
        detail.data.facts.map((fact) => (
          <div key={fact.id} className="surface-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs uppercase tracking-wide text-muted-foreground">
                  {titleCase(fact.field_key)}
                </div>
                <div className="text-sm font-medium">{fact.value_text ?? "—"}</div>
              </div>
              <Badge
                variant="outline"
                className={cn(
                  fact.status === "conflicted" && "border-warning/30 text-warning",
                  fact.status === "confirmed" && "border-success/30 text-success",
                )}
              >
                {titleCase(fact.status)}
              </Badge>
            </div>
            {fact.source_quote && (
              <blockquote className="mt-2 border-l-2 border-border pl-3 text-xs italic text-muted-foreground">
                “{fact.source_quote}”
              </blockquote>
            )}
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[11px] text-muted-foreground">
                Source: {titleCase(fact.source)}
              </span>
              {fact.status !== "confirmed" && (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      reviewMutation.mutate({ factId: fact.id, decision: "confirmed" })
                    }
                  >
                    Confirm
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => reviewMutation.mutate({ factId: fact.id, decision: "rejected" })}
                  >
                    Reject
                  </Button>
                </div>
              )}
            </div>
          </div>
        ))
      )}
    </section>
  );
}

function BriefList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="mt-3">
      <h4 className="text-xs font-semibold text-foreground">{title}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {items.map((item, index) => (
          <li key={`${title}-${index}`}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/** The AI's internal brief, with everything it found and the earlier ones. */
function AiCaseBriefPanel({
  caseId,
  isAdmin,
  brief,
  history,
}: {
  caseId: string;
  isAdmin: boolean;
  brief: LeadAiBrief | null;
  history: LeadAiBrief[];
}) {
  const queryClient = useQueryClient();
  const regenerate = useServerFn(regenerateLeadBrief);
  const regenerateMutation = useMutation({
    mutationFn: () => regenerate({ data: { caseId } }),
    onSuccess: (result) => {
      toast.success(result.message);
      void queryClient.invalidateQueries({ queryKey: ["lead-detail", caseId] });
      void queryClient.invalidateQueries({ queryKey: ["case-workspace"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const runTreatmentOptions = useServerFn(generateTreatmentOptions);
  const treatmentMutation = useMutation({
    mutationFn: () => runTreatmentOptions({ data: { caseId } }),
    onSuccess: (result) => {
      if (result.updated > 0) toast.success(result.message);
      else toast.message(result.message);
      void queryClient.invalidateQueries({ queryKey: ["lead-detail", caseId] });
      void queryClient.invalidateQueries({ queryKey: ["case-workspace"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  return (
    <section className="surface-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">AI Case Brief — internal only</h3>
          <Badge className="mt-2 border border-warning/30 bg-warning-soft text-warning">
            Not for patient. Decision support only
          </Badge>
          {isAdmin && (
            <Button
              size="sm"
              variant="outline"
              className="mt-2 ml-2"
              disabled={regenerateMutation.isPending}
              onClick={() => regenerateMutation.mutate()}
              title="Rewrite the brief from all reports, voice notes and messages"
            >
              {regenerateMutation.isPending ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="mr-1.5 h-4 w-4" />
              )}
              Regenerate brief
            </Button>
          )}
        </div>
        {brief && (
          <div className="flex flex-wrap gap-2">
            <Badge
              className={cn(
                "border",
                seriousnessTone[brief.seriousness] ??
                  "bg-muted text-muted-foreground border-border",
              )}
            >
              {titleCase(brief.seriousness)} seriousness
            </Badge>
            <Badge
              className={cn(
                "border",
                temperatureTone[brief.temperature] ??
                  "bg-muted text-muted-foreground border-border",
              )}
            >
              {titleCase(brief.temperature)}
            </Badge>
            <Badge
              variant="outline"
              title="How ready the enquiry looks to proceed (not seriousness)"
            >
              Readiness {brief.score}
            </Badge>
          </div>
        )}
      </div>

      {!brief ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No AI case brief has been received for this lead.
        </p>
      ) : (
        <>
          <div className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 p-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
              <ShieldAlert className="h-4 w-4" /> Red flags
            </div>
            {brief.red_flags.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-destructive">
                {brief.red_flags.map((item, index) => (
                  <li key={`red-flag-${index}`}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-destructive">No red flags supplied.</p>
            )}
          </div>

          <div className="mt-4">
            <h4 className="text-xs font-semibold text-foreground">Summary</h4>
            <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
              {brief.summary}
            </p>
          </div>
          <div className="mt-3">
            <h4 className="text-xs font-semibold text-foreground">Seriousness reason</h4>
            <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
              {brief.seriousness_reason}
            </p>
          </div>
          <BriefList title="Key findings" items={brief.key_findings} />
          <BriefList
            title="Possible treatment options (AI background, internal only; the hospital decides)"
            items={brief.possible_treatments ?? []}
          />
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => treatmentMutation.mutate()}
            disabled={treatmentMutation.isPending}
          >
            {treatmentMutation.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="mr-2 h-4 w-4" />
            )}
            {(brief.possible_treatments ?? []).length
              ? "Refresh treatment options"
              : "Get possible treatment options"}
          </Button>
          <BriefList title="Missing information" items={brief.missing_info} />
          <BriefList title="Talking points" items={brief.talking_points} />
          <BriefList title="Questions to ask" items={brief.questions_to_ask} />
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Likely specialty</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {brief.likely_specialty || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Residence</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {brief.residence_confirmed ? "Confirmed" : "Not confirmed"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Language</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {brief.language === "ar" ? "Arabic" : "English"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Generated</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {new Date(brief.generated_at).toLocaleString()}
              </dd>
            </div>
          </dl>
          {history.length > 1 && (
            <details className="mt-4 border-t border-border pt-3">
              <summary className="cursor-pointer text-sm font-medium text-foreground">
                Earlier briefs ({history.length - 1})
              </summary>
              <div className="mt-3 space-y-3">
                {history.slice(1).map((previous) => (
                  <div key={previous.id} className="border-l-2 border-border pl-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        className={cn(
                          "border",
                          seriousnessTone[previous.seriousness] ??
                            "bg-muted text-muted-foreground border-border",
                        )}
                      >
                        {titleCase(previous.seriousness)}
                      </Badge>
                      <Badge
                        className={cn(
                          "border",
                          temperatureTone[previous.temperature] ??
                            "bg-muted text-muted-foreground border-border",
                        )}
                      >
                        {titleCase(previous.temperature)}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {new Date(previous.generated_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{previous.summary}</p>
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}
