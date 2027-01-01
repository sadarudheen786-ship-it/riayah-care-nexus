import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQueries } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Building2, ChevronRight, Hourglass, Lock, MessageSquareReply } from "lucide-react";
import { CoordinatorPicker, MoveStageButton, ReopenLeadButton } from "./LeadActions";
import { LeadActionSheet, type SheetAction } from "./LeadActionSheet";
import { useCanManageLeads } from "./lead-action-hooks";
import { ChannelIcon } from "@/components/common/ChannelIcon";
import { JourneyProgress } from "@/components/common/JourneyProgress";
import { PatientAvatar } from "@/components/common/PatientAvatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { JOURNEYS_PER_CALL, listedStage, type Journey } from "@/lib/case-journey";
import { getLeadJourneys } from "@/lib/case-journey.functions";
import { leadAction } from "@/lib/case-workspace";
import { WITH_HOSPITAL } from "@/lib/command-center";
import { isLostStatus, leadsFor, waitingText, type LeadFilter } from "@/lib/lead-filters";
import { stageLabel } from "@/lib/lead-stages";
import type { LeadRow } from "@/lib/leads.functions";
import { sourceChannel } from "@/lib/social/channels";
import { cn } from "@/lib/utils";

/** Easy to tap on a phone, compact on a computer. */
const TAP = "h-11 sm:h-9";

/** Exactly the leads behind a count card, each with the buttons to do the next thing. */
export function LeadWorkList({ leads, filter }: { leads: LeadRow[]; filter: LeadFilter }) {
  const canManage = useCanManageLeads();
  const [pages, setPages] = useState(1);
  const [action, setAction] = useState<SheetAction | null>(null);
  const rows = leadsFor(leads, filter);
  const shown = rows.slice(0, pages * JOURNEYS_PER_CALL);
  const journeys = useJourneys(canManage ? shown.map((lead) => lead.caseId) : []);

  return (
    <>
      {rows.length ? (
        <ul className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {shown.map((lead) => (
            <LeadItem
              key={lead.caseId}
              lead={lead}
              journey={journeys[lead.caseId]}
              canManage={canManage}
              onAction={(kind) => setAction({ lead, kind })}
            />
          ))}
        </ul>
      ) : (
        <p className="surface-card p-8 text-center text-sm text-muted-foreground">
          No leads here now.
        </p>
      )}
      {rows.length > shown.length ? (
        <Button
          variant="outline"
          className="mt-4 h-11 w-full"
          onClick={() => setPages((n) => n + 1)}
        >
          Show more ({rows.length - shown.length} left)
        </Button>
      ) : null}
      <LeadActionSheet action={action} onClose={() => setAction(null)} />
    </>
  );
}

function useJourneys(caseIds: string[]): Record<string, Journey> {
  const fetchJourneys = useServerFn(getLeadJourneys);
  const groups: string[][] = [];
  for (let i = 0; i < caseIds.length; i += JOURNEYS_PER_CALL) {
    groups.push(caseIds.slice(i, i + JOURNEYS_PER_CALL));
  }
  return useQueries({
    queries: groups.map((ids) => ({
      queryKey: ["lead-journeys", ids],
      queryFn: () => fetchJourneys({ data: { caseIds: ids } }),
      refetchInterval: 60_000,
    })),
    combine: (results) => Object.assign({}, ...results.map((r) => r.data ?? {})),
  });
}

function LeadItem({
  lead,
  journey,
  canManage,
  onAction,
}: {
  lead: LeadRow;
  journey: Journey | undefined;
  canManage: boolean;
  onAction: (kind: SheetAction["kind"]) => void;
}) {
  const isLost = isLostStatus(lead.status);
  const waiting = waitingText(lead);
  // The filled button is the next step: moving on once the proof is there.
  const canMove = Boolean(journey?.next && !journey.missing.length);
  const hospital = WITH_HOSPITAL.has(lead.workflowStage)
    ? "remind"
    : listedStage(lead.workflowStage) === "reports_received"
      ? "hospital"
      : null;
  return (
    <li className="surface-card space-y-3 p-4 sm:p-5" data-lead={lead.leadId}>
      <div className="flex items-center gap-3">
        <PatientAvatar name={lead.name} country={lead.country} />
        <div className="min-w-0 flex-1">
          <p className="w-fit max-w-full break-words font-medium" dir="auto">
            {lead.name}
          </p>
          <p className="break-words text-[13px] text-muted-foreground">
            <ChannelIcon
              channel={sourceChannel(lead.source)}
              isNamed
              className="mr-1.5 inline h-3.5 w-3.5"
            />
            {lead.leadId}, <bdi>{lead.condition ?? "condition not stated yet"}</bdi>
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium">
          {isLost ? "Lost" : stageLabel(lead.workflowStage)}
        </span>
        <Badge
          variant="outline"
          className={cn(
            "gap-1.5 border-transparent bg-muted text-[13px] font-normal text-muted-foreground",
            waiting.isLate && !isLost && "bg-warning-soft font-medium text-warning",
          )}
        >
          {waiting.isLate && !isLost ? <Hourglass className="h-3.5 w-3.5" aria-hidden /> : null}
          {waiting.text}
        </Badge>
      </div>
      {isLost ? null : <JourneyProgress stage={lead.workflowStage} />}

      {!isLost && journey?.next && journey.missing.length ? (
        <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
          <Lock className="mt-1 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            {stageLabel(journey.next)} is waiting for: {journey.missing.join("; ")}
          </span>
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {canManage ? (
          isLost ? (
            <ReopenLeadButton caseId={lead.caseId} className={TAP} />
          ) : (
            <>
              <Button
                size="sm"
                variant={canMove ? "outline" : "default"}
                className={TAP}
                onClick={() => onAction("reply")}
              >
                <MessageSquareReply className="mr-1.5 h-4 w-4" /> Reply
              </Button>
              {hospital ? (
                <Button
                  size="sm"
                  variant="outline"
                  className={TAP}
                  onClick={() => onAction(hospital)}
                >
                  <Building2 className="mr-1.5 h-4 w-4" />
                  {leadAction(hospital, lead.workflowStage).label}
                </Button>
              ) : null}
              <CoordinatorPicker caseId={lead.caseId} coordinatorId={lead.coordinatorId} compact />
              {journey?.next && !journey.missing.length ? (
                <MoveStageButton caseId={lead.caseId} stage={journey.next} className={TAP} />
              ) : null}
            </>
          )
        ) : (
          <span className="text-sm text-muted-foreground">
            Coordinator: {lead.coordinator ?? "nobody yet"}
          </span>
        )}
        <Button asChild size="sm" variant="ghost" className={TAP}>
          <Link to="/case-workspace/$caseNumber" params={{ caseNumber: lead.leadId }}>
            Open workspace <ChevronRight className="ml-0.5 h-4 w-4" />
          </Link>
        </Button>
      </div>
    </li>
  );
}
