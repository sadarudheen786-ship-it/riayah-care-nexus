import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQueries } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Building2, ChevronRight, Hourglass, MessageSquareReply } from "lucide-react";
import { CoordinatorPicker, MoveStageButton, ReopenLeadButton } from "./LeadActions";
import { LeadActionSheet, type SheetAction } from "./LeadActionSheet";
import { useCanManageLeads } from "./lead-action-hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { JOURNEYS_PER_CALL, listedStage, type Journey } from "@/lib/case-journey";
import { getLeadJourneys } from "@/lib/case-journey.functions";
import { leadAction } from "@/lib/case-workspace";
import { WITH_HOSPITAL } from "@/lib/command-center";
import { countryFlag } from "@/lib/flags";
import { isLostStatus, leadsFor, waitingText, type LeadFilter } from "@/lib/lead-filters";
import { stageLabel } from "@/lib/lead-stages";
import type { LeadRow } from "@/lib/leads.functions";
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
        <ul className="space-y-3">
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
  const hospital = WITH_HOSPITAL.has(lead.workflowStage)
    ? "remind"
    : listedStage(lead.workflowStage) === "reports_received"
      ? "hospital"
      : null;
  return (
    <li className="surface-card space-y-3 p-4" data-lead={lead.leadId}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <p className="flex items-center gap-2 font-medium text-foreground">
            <span role="img" aria-label={lead.country ?? "Country not known"}>
              {countryFlag(lead.country ?? "")}
            </span>
            <span className="min-w-0 break-words" dir="auto">
              {lead.name}
            </span>
            <span className="font-mono text-xs font-normal text-muted-foreground">
              {lead.leadId}
            </span>
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground" dir="auto">
            {lead.condition ?? "Condition not stated yet"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{isLost ? "Lost" : stageLabel(lead.workflowStage)}</Badge>
          <span
            className={cn(
              "text-sm",
              waiting.isLate && !isLost ? "font-medium text-warning" : "text-muted-foreground",
            )}
          >
            {waiting.text}
          </span>
        </div>
      </div>

      {!isLost && journey?.next && journey.missing.length ? (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Hourglass className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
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
              <Button size="sm" variant="outline" className={TAP} onClick={() => onAction("reply")}>
                <MessageSquareReply className="mr-1.5 h-4 w-4" /> Reply on WhatsApp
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
