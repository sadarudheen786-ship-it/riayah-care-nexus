import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, CircleDashed, Loader2, PlaneLanding, X } from "lucide-react";
import { MessageDraft, UnsureNote, type Contact } from "@/components/agents/MessageDraft";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  decideArrivalMessage,
  getArrival,
  markHospitalInformed,
  saveArrivalPlan,
} from "@/lib/arrival.functions";
import type { ArrivalCard as Arrival } from "@/lib/arrival.server";
import { indiaDate, shortDate } from "@/lib/india-week";
import { stageIndex } from "@/lib/lead-stages";

/** From the flight ticket until the patient lands: what must be ready, and the driver. */
export function ArrivalCard({
  caseId,
  stage,
  contact,
  isAsked,
}: {
  caseId: string;
  stage: string;
  contact: Contact;
  /** Opened from the Command Center for this card. */
  isAsked: boolean;
}) {
  const canManage = useCanManageLeads();
  const isBefore = stageIndex(stage) < stageIndex("arrival");
  const fetchArrival = useServerFn(getArrival);
  const { data: arrival } = useQuery({
    queryKey: ["arrival", caseId],
    queryFn: () => fetchArrival({ data: { caseId } }),
    enabled: canManage && isBefore,
    refetchInterval: 60_000,
  });
  const ref = useRef<HTMLElement>(null);
  const isShown = isBefore && Boolean(arrival);
  useEffect(() => {
    if (isAsked && isShown) ref.current?.scrollIntoView({ block: "start" });
  }, [isAsked, isShown]);
  if (!isBefore || !arrival) return null;
  return (
    <section
      ref={ref}
      aria-label="Arrival day"
      className="surface-card min-w-0 scroll-mt-20 space-y-4 p-4"
    >
      <h2 className="flex items-center gap-2 font-medium">
        <PlaneLanding className="h-4 w-4 text-primary" aria-hidden /> Arrival on{" "}
        {shortDate(arrival.flightOn)}
      </h2>
      <ul className="grid gap-2 text-sm sm:grid-cols-2">
        {arrival.checks.map((check) => {
          const Icon = check.isDone ? CircleCheck : CircleDashed;
          return (
            <li key={check.item} className="flex items-start gap-2">
              <Icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${check.isDone ? "text-success" : "text-warning"}`}
                aria-hidden
              />
              <span>
                {check.label}
                {check.isDone ? null : <span className="text-warning">: missing</span>}
              </span>
            </li>
          );
        })}
      </ul>
      <Informed caseId={caseId} arrival={arrival} />
      <Plan key={JSON.stringify(arrival.plan)} caseId={caseId} arrival={arrival} />
      <Message caseId={caseId} arrival={arrival} contact={contact} />
    </section>
  );
}

function Informed({ caseId, arrival }: { caseId: string; arrival: Arrival }) {
  const mark = useServerFn(markHospitalInformed);
  const marking = useLeadMutation(() => mark({ data: { caseId, flightOn: arrival.flightOn } }));
  const { informedAt, isChanged, canEmailHospital, hospitalName } = arrival;
  const line = () => {
    if (informedAt && !isChanged) {
      return `${arrival.informedHospital ?? "The hospital"} was informed on ${shortDate(indiaDate(informedAt))}.`;
    }
    if (!hospitalName) {
      return arrival.choices.length
        ? "Choose the hospital below, so that it gets the arrival details."
        : "No hospital request was sent from RiayahOS. Call the hospital, then press the button.";
    }
    if (!canEmailHospital) {
      return `There is no email thread with ${hospitalName}. Call them, then press the button.`;
    }
    return informedAt
      ? `The details changed. ${hospitalName} gets an update by email, from the day before the flight.`
      : `${hospitalName} gets the arrival details by email the day before the flight: as soon as the flight number and visit day are filled in, or at 16:00 India time without them.`;
  };
  return (
    <div className="space-y-2 text-sm text-muted-foreground">
      <p>{line()}</p>
      {informedAt && !isChanged ? null : (
        <Button
          variant="outline"
          className="h-11 sm:h-9"
          disabled={marking.isPending}
          onClick={() => marking.mutate(undefined)}
        >
          I informed the hospital myself
        </Button>
      )}
    </div>
  );
}

function Plan({ caseId, arrival }: { caseId: string; arrival: Arrival }) {
  const save = useServerFn(saveArrivalPlan);
  const { plan } = arrival;
  const [form, setForm] = useState({
    driverName: plan.driverName ?? "",
    driverPhone: plan.driverPhone ?? "",
    car: plan.car ?? "",
    meetingPoint: plan.meetingPoint ?? "",
    flightNumber: plan.flightNumber ?? "",
    visitOn: plan.visitOn ?? "",
    hospitalId: plan.hospitalId,
    isSimReady: plan.isSimReady,
  });
  const saving = useLeadMutation(() => save({ data: { caseId, plan: form } }));
  const field = (
    name: "driverName" | "driverPhone" | "car" | "meetingPoint" | "flightNumber" | "visitOn",
    label: string,
    more: React.ComponentProps<typeof Input> = {},
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={`arrival-${name}`}>{label}</Label>
      <Input
        id={`arrival-${name}`}
        dir="auto"
        value={form[name]}
        onChange={(e) => setForm({ ...form, [name]: e.target.value })}
        {...more}
      />
    </div>
  );
  return (
    <form
      className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      {field("driverName", "Driver's name", { maxLength: 80 })}
      {field("driverPhone", "Driver's phone", {
        type: "tel",
        dir: "ltr",
        placeholder: "+91 …",
        maxLength: 30,
      })}
      {field("car", "Car and plate", { maxLength: 80 })}
      {field("meetingPoint", "Meeting point (in Arabic)", { maxLength: 200 })}
      {field("flightNumber", "Flight number", { maxLength: 20 })}
      {field("visitOn", "First hospital visit", { type: "date", min: arrival.flightOn })}
      {arrival.choices.length > 1 ? (
        <div className="space-y-1.5">
          <Label htmlFor="arrival-hospital">Hospital</Label>
          <select
            id="arrival-hospital"
            className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm sm:h-9"
            value={form.hospitalId ?? ""}
            onChange={(e) => setForm({ ...form, hospitalId: e.target.value || null })}
          >
            <option value="">
              {arrival.hospitalName ? `${arrival.hospitalName} (from the lead)` : "Choose"}
            </option>
            {arrival.choices.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <Label className="flex min-h-11 items-center gap-2 font-normal">
        <Checkbox
          checked={form.isSimReady}
          onCheckedChange={(on) => setForm({ ...form, isSimReady: on === true })}
        />
        Indian SIM card is ready
      </Label>
      <div className="sm:col-span-2">
        <Button className="h-11 sm:h-9" disabled={saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save arrival plan
        </Button>
      </div>
    </form>
  );
}

function Message({
  caseId,
  arrival,
  contact,
}: {
  caseId: string;
  arrival: Arrival;
  contact: Contact;
}) {
  const decide = useServerFn(decideArrivalMessage);
  const { message } = arrival;
  const deciding = useLeadMutation(
    (decision: { kind: "send" | "phone"; text: string } | { kind: "skip" }) =>
      decide({ data: { caseId, id: message!.id, decision } }),
  );
  if (!message) {
    return (
      <p className="border-t border-border pt-4 text-sm text-muted-foreground">
        The message for the patient is prepared when the driver's name, phone, car and the meeting
        point are saved.
      </p>
    );
  }
  if (message.status !== "draft") {
    return (
      <p className="border-t border-border pt-4 text-sm text-muted-foreground">
        {message.status === "sent"
          ? "The patient has the driver details. If you change them, a new message is prepared."
          : "The message with the driver details was skipped."}
      </p>
    );
  }
  return (
    <div className="space-y-3 border-t border-border pt-4 text-sm">
      <p className="font-medium">Message to the patient: check and approve</p>
      {message.isUnsure ? <UnsureNote /> : null}
      <MessageDraft
        key={message.text.ar}
        id={`arrival-message-${message.id}`}
        label="Message"
        text={message.text.ar}
        english={message.text.en}
        contact={contact}
        isPending={deciding.isPending}
        onSend={(text) => deciding.mutate({ kind: "send", text })}
        onSentByPhone={(text) => deciding.mutate({ kind: "phone", text })}
      />
      <Button
        variant="ghost"
        className="h-11 sm:h-9"
        disabled={deciding.isPending}
        onClick={() => deciding.mutate({ kind: "skip" })}
      >
        <X /> Skip
      </Button>
    </div>
  );
}
