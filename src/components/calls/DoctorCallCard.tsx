import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CalendarCheck,
  CalendarClock,
  Check,
  ChevronRight,
  CircleHelp,
  Frown,
  Hourglass,
  Loader2,
  Smile,
  Video,
  X,
} from "lucide-react";
import { MessageDraft, UnsureNote, type Contact } from "@/components/agents/MessageDraft";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";
import { DOCTOR_CALL_OUTCOMES, type DoctorCallOutcome } from "@/lib/doctor-calls";
import {
  approveDoctorCallMessage,
  approveDoctorRequest,
  confirmDoctorCallTime,
  endDoctorCall,
  listDoctorCalls,
  prepareDoctorCall,
  saveDoctorCallOutcome,
  saveDoctorCallTime,
} from "@/lib/doctor-calls.functions";
import type { DoctorCall } from "@/lib/doctor-calls.server";
import { stageIndex } from "@/lib/lead-stages";
import { cn } from "@/lib/utils";

/** Null as long as migration 0023 is missing. */
function useDoctorCalls(caseId: string | null) {
  const canManage = useCanManageLeads();
  const fetchCalls = useServerFn(listDoctorCalls);
  return useQuery({
    queryKey: ["doctor-calls", caseId],
    queryFn: () => fetchCalls({ data: { caseId } }),
    enabled: canManage,
    refetchInterval: 60_000,
  }).data;
}

/** The video calls of one lead with the doctors of its hospitals. */
export function DoctorCallCard({ ws, contact }: { ws: CaseWorkspace; contact: Contact }) {
  const calls = useDoctorCalls(ws.caseId);
  if (!calls) return null;
  const isTime =
    !ws.isLost && stageIndex(ws.workflowStage) >= stageIndex("hospital_opinion_received");
  if (!isTime && !calls.length) return null;
  const open = calls.filter((call) => call.status !== "done");
  const done = calls.filter((call) => call.status === "done");
  // The newest request to each hospital, unless a call with it is on its way already.
  const hospitals = ws.hospitalRequests.filter(
    (request, i, all) =>
      (request.status === "replied" || request.status === "sent") &&
      all.findIndex(
        (r) =>
          r.hospitalName === request.hospitalName &&
          r.status !== "failed" &&
          r.status !== "cancelled",
      ) === i &&
      !open.some((call) => call.hospital === request.hospitalName),
  );
  return (
    <section aria-label="Doctor video call" className="surface-card min-w-0 space-y-4 p-4">
      <h2 className="flex items-center gap-2 font-medium">
        <Video className="h-4 w-4 text-primary" aria-hidden /> Doctor video call
      </h2>
      {open.map((call) => (
        <CallView key={`${call.id}-${call.status}`} call={call} contact={contact} />
      ))}
      {isTime && hospitals.length ? (
        <div className="space-y-2">
          {open.length ? null : (
            <p className="text-sm text-muted-foreground">
              Prepares an email that asks the hospital for a 10-minute video call with the treating
              doctor. You approve it before it is sent.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {hospitals.map((request) => (
              <RequestButton
                key={request.id}
                caseId={ws.caseId}
                requestId={request.id}
                hospital={hospitals.length > 1 || open.length ? request.hospitalName : null}
              />
            ))}
          </div>
        </div>
      ) : null}
      {isTime && !hospitals.length && !calls.length ? (
        <p className="text-sm text-muted-foreground">
          Send the case to a hospital from the Hospitals tab first.
        </p>
      ) : null}
      {done.map((call) => (
        <p key={call.id} className="text-sm">
          {call.india}, {call.hospital}:{" "}
          <span className="font-medium">
            {call.outcome ? DOCTOR_CALL_OUTCOMES[call.outcome] : "done"}
          </span>
        </p>
      ))}
    </section>
  );
}

function RequestButton({
  caseId,
  requestId,
  hospital,
}: {
  caseId: string;
  requestId: string;
  hospital: string | null;
}) {
  const prepare = useServerFn(prepareDoctorCall);
  const preparing = useLeadMutation(() => prepare({ data: { caseId, requestId, slots: null } }));
  return (
    <Button
      variant="outline"
      className="h-auto min-h-11 whitespace-normal sm:min-h-9"
      disabled={preparing.isPending}
      onClick={() => preparing.mutate(undefined)}
    >
      {preparing.isPending ? <Loader2 className="animate-spin" /> : <Video />} Request doctor video
      call{hospital ? `: ${hospital}` : ""}
    </Button>
  );
}

const STATUS: Record<Exclude<DoctorCall["status"], "done">, { text: string; tone: string }> = {
  draft: { text: "Email: check and approve", tone: "bg-info/10 text-info" },
  asked: { text: "Waiting for the hospital", tone: "bg-muted text-muted-foreground" },
  ready: { text: "Hospital replied", tone: "bg-info/10 text-info" },
  confirmed: { text: "Patient knows", tone: "bg-success/10 text-success" },
};
const stateOf = (call: DoctorCall) =>
  call.status === "done"
    ? { text: "Done", tone: "bg-muted text-muted-foreground" }
    : call.status === "confirmed" && call.hasStarted
      ? { text: "How did it go?", tone: "bg-warning-soft text-warning" }
      : call.status === "confirmed" && call.note
        ? { text: "Hospital wrote again", tone: "bg-warning-soft text-warning" }
        : STATUS[call.status];

function StatusPill({ call }: { call: DoctorCall }) {
  const { text, tone } = stateOf(call);
  return (
    <span className={cn("w-fit rounded-full px-2.5 py-0.5 text-[13px] font-medium", tone)}>
      {text}
    </span>
  );
}

function CallView({ call, contact }: { call: DoctorCall; contact: Contact }) {
  const [isChanging, setIsChanging] = useState(false);
  const ids = { caseId: call.caseId, callId: call.id };
  const approve = useServerFn(approveDoctorRequest);
  const tell = useServerFn(approveDoctorCallMessage);
  const end = useServerFn(endDoctorCall);
  const asking = useLeadMutation((text: string) => approve({ data: { ...ids, text } }));
  const telling = useLeadMutation((data: { text: string; how: "send" | "phone" }) =>
    tell({ data: { ...ids, ...data } }),
  );
  const confirm = useServerFn(confirmDoctorCallTime);
  const confirming = useLeadMutation(() => confirm({ data: ids }));
  const ending = useLeadMutation(() => end({ data: ids }));
  const isOver = call.hasStarted && call.status === "ready";
  const needsTime = call.status === "ready" && (!call.message || isOver);
  return (
    <div className="space-y-3 border-t border-border pt-4 text-sm first-of-type:border-0 first-of-type:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 font-medium">
          {call.hospital}
          {call.doctor ? (
            <span className="block text-[13px] font-normal text-muted-foreground">
              {call.doctor}
            </span>
          ) : null}
        </p>
        <StatusPill call={call} />
      </div>
      {call.isUnsure ? <UnsureNote /> : null}
      {call.note ? (
        <div className="space-y-3 rounded-xl bg-warning-soft p-3 text-warning">
          <p>{call.note} The patient gets no reminder until you confirm the time.</p>
          <Button
            variant="outline"
            className="h-11 text-foreground sm:h-9"
            disabled={confirming.isPending}
            onClick={() => confirming.mutate(undefined)}
          >
            <Check /> The time is still right
          </Button>
        </div>
      ) : null}

      {call.status === "draft" ? (
        <>
          {isChanging ? (
            <SlotsForm call={call} onDone={() => setIsChanging(false)} />
          ) : (
            <MessageDraft
              key={call.emailText}
              id={`doctor-email-${call.id}`}
              label="Email to the hospital (keep the lines with times)"
              text={call.emailText}
              isArabic={false}
              contact={null}
              isPending={asking.isPending}
              onSend={(text) => asking.mutate(text)}
            />
          )}
        </>
      ) : null}

      {call.status === "asked" ? (
        <div className="space-y-2 text-muted-foreground">
          <p className="flex items-start gap-2">
            <Hourglass className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Asked for:{" "}
            {call.slots.map((slot) => slot.india).join("; ")} (India time). The answer appears here
            by itself.
          </p>
        </div>
      ) : null}

      {call.hospitalWords && call.status !== "draft" ? (
        <details className="group" open={needsTime || Boolean(call.note)}>
          <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-[13px] text-muted-foreground sm:min-h-9">
            <ChevronRight className="h-4 w-4 group-open:rotate-90" aria-hidden />
            What the hospital wrote
          </summary>
          <p
            dir="auto"
            className="whitespace-pre-line break-words rounded-2xl border border-border px-4 py-3"
          >
            {call.hospitalWords}
          </p>
        </details>
      ) : null}

      {call.india && call.status !== "draft" && call.status !== "asked" ? (
        <div className="flex items-start gap-2">
          <CalendarCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
          <div className="min-w-0">
            <p className="font-medium">{call.india}, India time</p>
            <p className="text-[13px] text-muted-foreground">
              Patient: {call.patientTime}
              {call.isPlaceKnown ? "" : " (the patient's time zone is not known from the number)"}
            </p>
            {call.meetingUrl ? (
              <a
                href={call.meetingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center break-all text-primary underline underline-offset-2 sm:min-h-0"
              >
                {call.meetingUrl}
              </a>
            ) : null}
            {call.reminder ? (
              <p className="text-[13px] text-muted-foreground">
                {call.reminder === "not_possible"
                  ? "The patient could not be reminded. Write from your phone."
                  : `The patient was reminded ${call.reminder === "email" ? "by email" : "on WhatsApp"}.`}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {needsTime || (isChanging && call.status !== "draft") ? (
        <TimeForm call={call} onDone={() => setIsChanging(false)} />
      ) : call.status === "ready" && call.message ? (
        <>
          <p className="text-[13px] text-muted-foreground">
            Check the time and the link with what the hospital wrote, then approve.
          </p>
          <MessageDraft
            key={call.message.ar}
            id={`doctor-message-${call.id}`}
            label="Message to the patient (keep the time and the link)"
            text={call.message.ar}
            english={call.message.en}
            contact={contact}
            isPending={telling.isPending}
            onSend={(text) => telling.mutate({ text, how: "send" })}
            onSentByPhone={(text) => telling.mutate({ text, how: "phone" })}
          />
        </>
      ) : null}

      {call.status === "confirmed" && call.hasStarted ? <OutcomeButtons call={call} /> : null}

      <div className="flex flex-wrap gap-2">
        {isChanging || needsTime || (call.status === "confirmed" && call.hasStarted) ? null : (
          <Button variant="outline" className="h-11 sm:h-9" onClick={() => setIsChanging(true)}>
            <CalendarClock />
            {call.status === "draft"
              ? "Other times"
              : call.status === "asked"
                ? "Enter the time myself"
                : "Change time or link"}
          </Button>
        )}
        <Button
          variant="ghost"
          className="h-11 sm:h-9"
          disabled={ending.isPending}
          onClick={() => {
            const isDraft = call.status === "draft";
            if (isDraft || window.confirm("Close this doctor call? Nobody gets a message.")) {
              ending.mutate(undefined);
            }
          }}
        >
          <X /> {call.status === "draft" ? "Delete draft" : "Close"}
        </Button>
      </div>
    </div>
  );
}

/** Other times for the hospital: the email is written again with them. */
function SlotsForm({ call, onDone }: { call: DoctorCall; onDone: () => void }) {
  const prepare = useServerFn(prepareDoctorCall);
  const [slots, setSlots] = useState(call.slots.map((slot) => slot.clock));
  const saving = useLeadMutation(
    () => prepare({ data: { caseId: call.caseId, requestId: call.requestId, slots } }),
    onDone,
  );
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      <p className="text-[13px] text-muted-foreground">
        Three times to offer, India time. The email is written again with them.
      </p>
      {slots.map((slot, i) => (
        <div key={i} className="space-y-1.5">
          <Label htmlFor={`slot-${call.id}-${i}`}>Time {i + 1}</Label>
          <Input
            id={`slot-${call.id}-${i}`}
            type="datetime-local"
            required
            className="w-full max-w-64"
            value={slot}
            onChange={(e) => setSlots(slots.map((s, n) => (n === i ? e.target.value : s)))}
          />
        </div>
      ))}
      <FormButtons isPending={saving.isPending} label="Use these times" onCancel={onDone} />
    </form>
  );
}

function TimeForm({ call, onDone }: { call: DoctorCall; onDone: () => void }) {
  const save = useServerFn(saveDoctorCallTime);
  const [startsAt, setStartsAt] = useState(call.startsClock ?? "");
  const [meetingUrl, setMeetingUrl] = useState(call.meetingUrl ?? "");
  const saving = useLeadMutation(
    () => save({ data: { caseId: call.caseId, callId: call.id, startsAt, meetingUrl } }),
    onDone,
  );
  const missing = !call.india ? "time" : !call.meetingUrl ? "meeting link" : null;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      {call.status === "ready" ? (
        <p className="text-warning">
          {missing
            ? `No clear ${missing} was found in the hospital's email. Read it and fill it in.`
            : call.hasStarted
              ? "This time is over. Enter the new one."
              : null}
        </p>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor={`time-${call.id}`}>Time of the call, India time</Label>
        <Input
          id={`time-${call.id}`}
          type="datetime-local"
          required
          className="w-full max-w-64"
          value={startsAt}
          onChange={(e) => setStartsAt(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`link-${call.id}`}>Meeting link</Label>
        <Input
          id={`link-${call.id}`}
          type="url"
          required
          placeholder="https://"
          value={meetingUrl}
          onChange={(e) => setMeetingUrl(e.target.value)}
        />
      </div>
      <FormButtons
        isPending={saving.isPending}
        label="Write the message"
        onCancel={call.status === "ready" && !call.message ? null : onDone}
      />
    </form>
  );
}

function FormButtons({
  isPending,
  label,
  onCancel,
}: {
  isPending: boolean;
  label: string;
  onCancel: (() => void) | null;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" className="h-11 sm:h-9" disabled={isPending}>
        {isPending ? <Loader2 className="animate-spin" /> : null} {label}
      </Button>
      {onCancel ? (
        <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={onCancel}>
          Cancel
        </Button>
      ) : null}
    </div>
  );
}

const OUTCOME_ICONS = { very_positive: Smile, has_questions: CircleHelp, not_convinced: Frown };

function OutcomeButtons({ call }: { call: DoctorCall }) {
  const save = useServerFn(saveDoctorCallOutcome);
  const saving = useLeadMutation((outcome: DoctorCallOutcome) =>
    save({ data: { caseId: call.caseId, callId: call.id, outcome } }),
  );
  return (
    <div role="group" aria-label="How did the doctor call go?" className="space-y-1.5 text-sm">
      <p className="font-medium">How did the doctor call go?</p>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(OUTCOME_ICONS) as DoctorCallOutcome[]).map((outcome) => {
          const Icon = OUTCOME_ICONS[outcome];
          return (
            <Button
              key={outcome}
              variant="outline"
              className="h-11 sm:h-9"
              disabled={saving.isPending}
              onClick={() => saving.mutate(outcome)}
            >
              <Icon /> {DOCTOR_CALL_OUTCOMES[outcome]}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/** Command Center: doctor calls that are booked, or that wait for staff. */
export function DoctorCallsList() {
  const calls = useDoctorCalls(null);
  if (!calls?.length) return null;
  return (
    <section aria-label="Doctor video calls" className="min-w-0 print:hidden">
      <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
        <Video className="h-[18px] w-[18px]" aria-hidden />
        <span className="flex-1">Doctor video calls</span>
        <span className="tabular min-w-7 rounded-full bg-surface px-2 py-0.5 text-center text-sm">
          {calls.length}
        </span>
      </h2>
      <ul className="surface-card divide-y divide-border px-4">
        {calls.map((call) => (
          <li key={call.id} className="space-y-2 py-3 text-sm">
            <Link
              to="/case-workspace/$caseNumber"
              params={{ caseNumber: call.leadId }}
              className="group flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1"
            >
              <span className="min-w-0 flex-1 basis-48">
                <bdi className="block w-fit max-w-full break-words font-medium group-hover:text-primary">
                  {call.name}
                </bdi>
                <span className="text-[13px] text-muted-foreground">
                  {call.leadId} · {call.hospital}
                  {call.india ? ` · ${call.india}, India time` : ""}
                </span>
              </span>
              <StatusPill call={call} />
            </Link>
            {call.status === "confirmed" && call.hasStarted ? <OutcomeButtons call={call} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
