import {
  BadgeCheck,
  Building2,
  FileText,
  Lock,
  MapPin,
  MessageSquareReply,
  Stethoscope,
} from "lucide-react";
import {
  AdminStageMove,
  CoordinatorPicker,
  MarkLost,
  MoveStageButton,
  ReopenLeadButton,
} from "@/components/leads/LeadActions";
import { useCanManageLeads, useIsAdmin } from "@/components/leads/lead-action-hooks";
import { SendToHospitalCard } from "@/components/leads/SendToHospitalCard";
import { CreateQuotationButton } from "@/components/quotation/CreateQuotationButton";
import { Button } from "@/components/ui/button";
import { journeyStep, NEEDS_JOURNEY_MIGRATION, type StepPart } from "@/lib/case-journey";
import { latestHospitalReply, nextStageChoice, waitingHint } from "@/lib/case-workspace";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";
import { ActionTarget } from "./ActionTarget";
import { ConfirmMessage } from "./ConfirmMessage";
import { FeedbackForm } from "./FeedbackForm";
import { HospitalIdForm } from "./HospitalIds";
import { QuotationStatus } from "./QuotationTab";
import { NotDelivered } from "./ServicesCard";
import { TravelChecklist } from "./TravelChecklist";
import { UploadButton } from "./UploadProof";

export type StepActions = {
  onReply: () => void;
  onTab: (tab: "medical" | "conversation" | "hospitals") => void;
  onQuotation: (id: string, fill: boolean) => void;
};

/** Where the patient is, what to do now, what is still missing, and the buttons to do it. */
export function CurrentStepCard({ ws, actions }: { ws: CaseWorkspace; actions: StepActions }) {
  const canManage = useCanManageLeads();
  const isAdmin = useIsAdmin();
  if (ws.isLost) {
    return (
      <section
        aria-label="Current step"
        className="surface-card flex flex-wrap items-center gap-3 p-5"
      >
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-lg font-medium">This lead is lost</h2>
          <p className="text-sm text-muted-foreground">
            Reopen it if the patient comes back. It was at: {ws.stageLabel}.
          </p>
        </div>
        {canManage ? <ReopenLeadButton caseId={ws.caseId} /> : null}
      </section>
    );
  }

  const step = journeyStep(ws.workflowStage);
  const next = ws.journey ? ws.journey.next : nextStageChoice(ws.workflowStage);
  const missing = ws.journey?.missing ?? [];
  const has = (part: StepPart) => step.parts.includes(part);
  const latestQuotation = ws.quotations[0];
  const reply = has("hospital_reply")
    ? latestHospitalReply(ws.hospitalRequests, ws.repliesByRequest)
    : null;
  // The conversation is newest first.
  const fromPatient = ws.conversation.filter(
    (m) => m.kind !== "email" && m.direction !== "outgoing" && m.direction !== "outbound",
  );
  const answer = fromPatient.find((m) => m.isConfirmation) ?? fromPatient[0];

  // With the proof there, moving on is the thing to do; otherwise it says what is missing.
  const isReady = ws.journey !== null && next !== null && missing.length === 0;
  const moveBox = next ? (
    <ActionTarget actions={["move"]} className="space-y-3">
      {next === "closed" ? <NotDelivered caseId={ws.caseId} stage={ws.workflowStage} /> : null}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted px-4 py-3">
        <div className="min-w-0 flex-1 basis-60 text-sm" role="status">
          {missing.length ? (
            <p className="flex items-start gap-2">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                <strong className="font-medium">Still missing:</strong> {missing.join("; ")}
              </span>
            </p>
          ) : ws.journey ? (
            <p className="flex items-start gap-2">
              <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
              <span>The proof is there. You can move to the next step.</span>
            </p>
          ) : (
            <p className="text-muted-foreground">{NEEDS_JOURNEY_MIGRATION}</p>
          )}
        </div>
        {canManage ? (
          <MoveStageButton caseId={ws.caseId} stage={next} disabled={missing.length > 0} />
        ) : null}
      </div>
    </ActionTarget>
  ) : null;

  return (
    <section aria-label="Current step" className="surface-card space-y-4 p-5 sm:p-6 print:hidden">
      <div>
        <p className="inline-flex items-center gap-1.5 rounded-full bg-warning-soft px-3 py-1 text-[13px] font-medium text-warning">
          <MapPin className="h-3.5 w-3.5" aria-hidden /> What to do now
        </p>
        <h2 className="mt-3 text-xl font-medium leading-snug text-foreground">{step.todo}</h2>
      </div>

      {isReady ? moveBox : null}

      {canManage ? (
        <div className="flex flex-wrap items-end gap-2">
          {has("reply") ? (
            <Button size="sm" variant={isReady ? "outline" : "default"} onClick={actions.onReply}>
              <MessageSquareReply className="mr-1.5 h-3.5 w-3.5" /> Reply to the patient
            </Button>
          ) : null}
          {has("reports") ? (
            <Button size="sm" variant="outline" onClick={() => actions.onTab("medical")}>
              <Stethoscope className="mr-1.5 h-3.5 w-3.5" /> See reports ({ws.reports.length})
            </Button>
          ) : null}
          {has("hospital_reply") ? (
            <Button size="sm" variant="outline" onClick={() => actions.onTab("hospitals")}>
              <Building2 className="mr-1.5 h-3.5 w-3.5" /> Hospital requests
            </Button>
          ) : null}
          {has("quotation") ? (
            latestQuotation ? (
              <Button size="sm" onClick={() => actions.onQuotation(latestQuotation.id, false)}>
                <FileText className="mr-1.5 h-3.5 w-3.5" />{" "}
                {latestQuotation.isUnchecked ? "Check the ready quotation" : "Open quotation"}
              </Button>
            ) : (
              <CreateQuotationButton caseId={ws.caseId} onOpen={actions.onQuotation} />
            )
          ) : null}
          {ws.journey
            ? step.uploads.map((type) => <UploadButton key={type} caseId={ws.caseId} type={type} />)
            : null}
        </div>
      ) : null}

      {isReady ? null : moveBox}

      {ws.waitingHours !== null && !has("reply") ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm font-medium text-warning">{waitingHint(ws.waitingHours)}</p>
          <Button size="sm" variant="outline" onClick={actions.onReply}>
            <MessageSquareReply className="mr-1.5 h-3.5 w-3.5" /> Reply
          </Button>
        </div>
      ) : null}

      {reply ? (
        <div className="rounded-2xl bg-muted p-4">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              Latest reply from{" "}
              <span className="font-medium text-foreground">{reply.hospitalName}</span>
            </span>
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
              onClick={() => actions.onTab("hospitals")}
            >
              All replies
            </button>
          </div>
          <p className="max-h-60 overflow-y-auto whitespace-pre-line text-sm text-foreground">
            {reply.text || "The reply has no text. See its attachments in your inbox."}
          </p>
        </div>
      ) : null}

      {has("quotation") && latestQuotation ? (
        <div className="space-y-1 text-sm">
          <p className="font-medium">Quotation {latestQuotation.number}</p>
          <QuotationStatus quotation={latestQuotation} isTracked={ws.journey !== null} />
        </div>
      ) : null}

      {has("confirmation") && answer && ws.journey ? (
        <div className="rounded-2xl bg-muted p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {answer.isConfirmation ? "The patient said yes" : "The patient's last message"}
            </span>
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
              onClick={() => actions.onTab("conversation")}
            >
              All messages
            </button>
          </div>
          <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap text-sm" dir="auto">
            {answer.voice?.english ?? answer.voice?.transcript ?? answer.text ?? "Attachment"}
          </p>
          <ConfirmMessage message={answer} canMark />
        </div>
      ) : null}

      {canManage ? (
        <>
          {has("hospitals") ? <SendToHospitalCard caseId={ws.caseId} leadId={ws.leadId} /> : null}
          {has("travel") && ws.journey ? <TravelChecklist ws={ws} /> : null}
          {has("hospital_ids") && ws.journey ? (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-foreground">
                The hospital&apos;s number for this patient
              </h4>
              <HospitalIdForm
                // Starts again with the saved numbers after every save.
                key={ws.hospitalIds.map((k) => `${k.id}${k.uhid}${k.ipNumber}`).join()}
                caseId={ws.caseId}
                known={ws.hospitalIds.length === 1 ? ws.hospitalIds[0] : undefined}
              />
            </div>
          ) : null}
          {has("feedback") && ws.journey ? <FeedbackForm caseId={ws.caseId} /> : null}
          {ws.coordinator ? null : (
            <ActionTarget actions={["assign"]} className="flex flex-wrap items-center gap-3">
              <p className="text-sm font-medium text-warning">Nobody owns this lead yet.</p>
              <CoordinatorPicker caseId={ws.caseId} coordinatorId={null} compact />
            </ActionTarget>
          )}
          <details
            className="border-t border-border pt-3"
            open={ws.workflowStage === "patient_decision"}
          >
            <summary className="cursor-pointer py-1 text-[13px] max-sm:py-3 font-medium text-muted-foreground">
              Mark lost{isAdmin ? ", or move the stage as admin" : ""}
            </summary>
            <div className="mt-3 space-y-3">
              <MarkLost caseId={ws.caseId} />
              {isAdmin ? (
                <AdminStageMove caseId={ws.caseId} workflowStage={ws.workflowStage} />
              ) : null}
            </div>
          </details>
        </>
      ) : null}
    </section>
  );
}
