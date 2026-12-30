import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  CircleCheck,
  CircleDashed,
  Hospital,
  Loader2,
  Phone,
  PhoneCall,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { MessageDraft, UnsureNote, type Contact } from "@/components/agents/MessageDraft";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PROTOCOL_STEPS, STEP_KEYS, UPDATE_HOURS, type ProtocolStep } from "@/lib/complication";
import {
  addHospitalUpdate,
  callOwnerNow,
  closeComplication,
  decideFamilyMessage,
  getProtocol,
  setStep,
} from "@/lib/complication.functions";
import type { ProtocolCard as Protocol } from "@/lib/complication.server";
import { StartProtocol } from "./StartProtocol";

type Open = NonNullable<Protocol["open"]>;
const BUTTON = "h-11 sm:h-9";
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
const tel = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

/** A serious complication in India: the button to start, then who did what and when. */
export function ProtocolCard({ caseId, contact }: { caseId: string; contact: Contact }) {
  const canManage = useCanManageLeads();
  const load = useServerFn(getProtocol);
  const { data } = useQuery({
    queryKey: ["protocol", caseId],
    queryFn: () => load({ data: { caseId } }),
    enabled: canManage,
    refetchInterval: 60_000,
  });
  if (!data) return null;
  return (
    <>
      {data.open ? (
        <Checklist caseId={caseId} protocol={data.open} contact={contact} />
      ) : data.canStart ? (
        <StartProtocol caseId={caseId} from="staff" />
      ) : null}
      {data.closed.length ? (
        <details className="surface-card p-4 text-sm">
          <summary className="min-h-6 cursor-pointer font-medium">
            Earlier complications ({data.closed.length})
          </summary>
          <ul className="mt-3 space-y-3">
            {data.closed.map((p) => (
              <li key={p.id}>
                <span className="text-[13px] text-muted-foreground">
                  {when(p.startedAt)} until {when(p.closedAt)}
                </span>
                <p dir="auto" className="whitespace-pre-line">
                  {p.summary}
                </p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

function Checklist({
  caseId,
  protocol,
  contact,
}: {
  caseId: string;
  protocol: Open;
  contact: Contact;
}) {
  const left = STEP_KEYS.filter((s) => !protocol.steps[s]).length;
  return (
    <section
      aria-label="Serious complication"
      className="min-w-0 space-y-4 rounded-[1.375rem] border-2 border-destructive bg-surface p-4"
    >
      <div>
        <h2 className="flex items-center gap-2 font-medium text-destructive">
          <TriangleAlert className="h-5 w-5 shrink-0" aria-hidden /> Serious complication
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Started {when(protocol.startedAt)} India time
          {protocol.startedBy ? (
            <>
              {" by "}
              <bdi>{protocol.startedBy}</bdi>
            </>
          ) : null}
          . {left ? `${left} of ${STEP_KEYS.length} steps left.` : "All steps are done."}
        </p>
        {protocol.reason ? (
          <p className="mt-1 text-sm" dir="auto">
            {protocol.reason}
          </p>
        ) : null}
        <p className="mt-1 text-[13px] text-muted-foreground">
          The hospital decides about the treatment. Here you only write down who did what.
        </p>
      </div>
      <ol className="divide-y divide-border border-y border-border">
        <Step protocol={protocol} step="owner_called">
          <CallOwner caseId={caseId} id={protocol.id} />
        </Step>
        <Step protocol={protocol} step="doctor_contacted">
          <HospitalPhones hospital={protocol.hospital} />
        </Step>
        <Step protocol={protocol} step="family_informed">
          <FamilyMessage caseId={caseId} protocol={protocol} contact={contact} />
        </Step>
        <Step protocol={protocol} step="embassy_contacted">
          <EmbassyContacts embassy={protocol.embassy} />
        </Step>
        <Step protocol={protocol} step="documents_saved">
          <p className="text-[13px] text-muted-foreground">
            Upload every report, bill and hospital paper under Documents.{" "}
            {protocol.newDocuments === 1
              ? "1 file was added since the start."
              : `${protocol.newDocuments} files were added since the start.`}
          </p>
        </Step>
      </ol>
      <Updates protocol={protocol} />
      <Close id={protocol.id} left={left} />
    </section>
  );
}

function Step({
  protocol,
  step,
  children,
}: {
  protocol: Open;
  step: ProtocolStep;
  children: ReactNode;
}) {
  const save = useServerFn(setStep);
  const [note, setNote] = useState("");
  const done = protocol.steps[step];
  const saving = useLeadMutation((state: "done" | "not_needed" | null) =>
    save({ data: { id: protocol.id, step, state, note: state ? note : "" } }),
  );
  if (done) {
    return (
      <li className="flex items-start gap-2 py-3 text-sm">
        <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {PROTOCOL_STEPS[step]}
            {done.state === "not_needed" ? ": not needed" : ""}
          </p>
          <p className="text-[13px] text-muted-foreground">
            {when(done.at)}
            {done.by ? (
              <>
                {", "}
                <bdi>{done.by}</bdi>
              </>
            ) : null}
            {done.note ? (
              <>
                {". "}
                <bdi>{done.note}</bdi>
              </>
            ) : null}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 sm:h-9 sm:w-9"
          aria-label={`Take back: ${PROTOCOL_STEPS[step]}`}
          title="Take back"
          disabled={saving.isPending}
          onClick={() => saving.mutate(null)}
        >
          <Undo2 />
        </Button>
      </li>
    );
  }
  return (
    <li className="space-y-3 py-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <CircleDashed className="h-5 w-5 shrink-0 text-warning" aria-hidden />
        {PROTOCOL_STEPS[step]}
      </p>
      {children}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="h-11 min-w-40 flex-1 sm:h-9"
          dir="auto"
          maxLength={500}
          aria-label={`Note for: ${PROTOCOL_STEPS[step]}`}
          placeholder={step === "doctor_contacted" ? "Who did you speak to?" : "Note (optional)"}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <Button
          className={BUTTON}
          // The message above has the main button.
          variant={step === "family_informed" ? "outline" : "default"}
          disabled={saving.isPending}
          onClick={() => saving.mutate("done")}
        >
          {saving.isPending ? <Loader2 className="animate-spin" /> : <Check />} Done
        </Button>
        {step === "embassy_contacted" ? (
          <Button
            variant="outline"
            className={BUTTON}
            disabled={saving.isPending}
            onClick={() => saving.mutate("not_needed")}
          >
            Not needed
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function CallOwner({ caseId, id }: { caseId: string; id: string }) {
  const call = useServerFn(callOwnerNow);
  const calling = useLeadMutation(() => call({ data: { caseId, id } }));
  return (
    <Button
      variant="outline"
      className={BUTTON}
      disabled={calling.isPending}
      onClick={() => calling.mutate(undefined)}
    >
      {calling.isPending ? <Loader2 className="animate-spin" /> : <PhoneCall />} Ring the owner's
      phone
    </Button>
  );
}

function HospitalPhones({ hospital }: { hospital: Open["hospital"] }) {
  if (!hospital) {
    return (
      <p className="text-[13px] text-warning">
        It is not clear which hospital treats this patient. Choose it on the arrival card, or look
        under Hospitals.
      </p>
    );
  }
  const phone = hospital.emergencyPhone ?? hospital.phone;
  return (
    <div className="space-y-2">
      <p>
        <bdi>{hospital.name}</bdi>
        {hospital.desk ? (
          <span className="block text-[13px] text-muted-foreground">
            International desk: <bdi>{hospital.desk}</bdi>
          </span>
        ) : null}
      </p>
      {phone ? (
        <Button asChild variant="destructive" className="h-11">
          <a href={tel(phone)}>
            <Hospital /> {hospital.emergencyPhone ? "Emergency" : "General number"}: {phone}
          </a>
        </Button>
      ) : (
        <p className="text-[13px] text-warning">No phone number is saved for this hospital.</p>
      )}
    </div>
  );
}

function FamilyMessage({
  caseId,
  protocol,
  contact,
}: {
  caseId: string;
  protocol: Open;
  contact: Contact;
}) {
  const decide = useServerFn(decideFamilyMessage);
  const { message } = protocol;
  const deciding = useLeadMutation((decision: { kind: "send" | "phone"; text: string }) =>
    decide({ data: { caseId, id: message!.id, decision } }),
  );
  if (!message || message.status !== "draft") return null;
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-muted-foreground">
        It goes to the patient's WhatsApp chat. Does the family use another number? Call them, or
        send it from your phone. After sending, this step is ticked by itself.
      </p>
      {message.isUnsure ? <UnsureNote /> : null}
      <MessageDraft
        id={`family-${message.id}`}
        label="Message to the family"
        text={message.text}
        english={message.english}
        contact={contact}
        isPending={deciding.isPending}
        onSend={(text) => deciding.mutate({ kind: "send", text })}
        onSentByPhone={(text) => deciding.mutate({ kind: "phone", text })}
      />
    </div>
  );
}

function EmbassyContacts({ embassy }: { embassy: Open["embassy"] }) {
  if (!embassy.contacts.length) {
    return (
      <p className="text-[13px] text-muted-foreground">
        {embassy.country
          ? `No embassy contact is saved for ${embassy.country}. The admin adds it in Settings > Embassy contacts.`
          : "The patient's country is not known."}
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {embassy.contacts.map((e) => (
        <li key={`${e.name}${e.phone}`} className="space-y-1">
          <p>
            <bdi>{e.name}</bdi>
            {e.note ? (
              <span className="block text-[13px] text-muted-foreground">{e.note}</span>
            ) : null}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {e.phone ? (
              <Button asChild variant="outline" className={BUTTON}>
                <a href={tel(e.phone)}>
                  <Phone /> {e.phone}
                </a>
              </Button>
            ) : null}
            {e.email ? (
              <a
                href={`mailto:${e.email}`}
                className="break-all text-primary underline underline-offset-2"
              >
                {e.email}
              </a>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Updates({ protocol }: { protocol: Open }) {
  const add = useServerFn(addHospitalUpdate);
  const [body, setBody] = useState("");
  const [saidBy, setSaidBy] = useState("");
  const adding = useLeadMutation(
    () => add({ data: { id: protocol.id, body, saidBy } }),
    () => setBody(""),
  );
  const isLate = Date.parse(protocol.nextUpdateAt) <= Date.now();
  return (
    <div className="space-y-3 text-sm">
      <div>
        <h3 className="font-medium">News from the hospital</h3>
        <p className={isLate ? "font-medium text-destructive" : "text-muted-foreground"}>
          {isLate
            ? `Call the hospital now. The last news is more than ${UPDATE_HOURS} hours old.`
            : `At least every ${UPDATE_HOURS} hours. Next by ${when(protocol.nextUpdateAt)}.`}
        </p>
      </div>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          adding.mutate(undefined);
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="protocol-news">What did the hospital say?</Label>
          <Textarea
            id="protocol-news"
            dir="auto"
            rows={2}
            required
            minLength={3}
            maxLength={2000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            className="h-11 min-w-40 flex-1 sm:h-9"
            dir="auto"
            maxLength={120}
            aria-label="Who said it"
            placeholder="Who said it?"
            value={saidBy}
            onChange={(e) => setSaidBy(e.target.value)}
          />
          <Button className={BUTTON} disabled={adding.isPending}>
            {adding.isPending ? <Loader2 className="animate-spin" /> : null} Save news
          </Button>
        </div>
      </form>
      {protocol.updates.length ? (
        <ul className="space-y-2">
          {protocol.updates.map((u) => (
            <li key={u.id} className="border-l-2 border-border pl-3">
              <p dir="auto" className="whitespace-pre-line break-words">
                {u.body}
              </p>
              <p className="text-[13px] text-muted-foreground">
                {when(u.at)}
                {u.saidBy ? (
                  <>
                    {". Said by "}
                    <bdi>{u.saidBy}</bdi>
                  </>
                ) : null}
                {u.by ? (
                  <>
                    {". Written by "}
                    <bdi>{u.by}</bdi>
                  </>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Close({ id, left }: { id: string; left: number }) {
  const close = useServerFn(closeComplication);
  const [isOpen, setIsOpen] = useState(false);
  const [summary, setSummary] = useState("");
  const closing = useLeadMutation(() => close({ data: { id, summary } }));
  if (!isOpen) {
    return (
      <Button variant="outline" className={BUTTON} onClick={() => setIsOpen(true)}>
        Close the protocol
      </Button>
    );
  }
  return (
    <form
      className="space-y-3 border-t border-border pt-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        closing.mutate(undefined);
      }}
    >
      {left ? (
        <p className="rounded-xl bg-warning-soft p-3 text-warning">
          {left === 1 ? "1 step is" : `${left} steps are`} not ticked. The review will show this.
        </p>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="protocol-summary">Short summary: what happened, and how did it end?</Label>
        <Textarea
          id="protocol-summary"
          dir="auto"
          rows={3}
          required
          minLength={10}
          maxLength={2000}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className={BUTTON} disabled={closing.isPending}>
          {closing.isPending ? <Loader2 className="animate-spin" /> : null} Close and save
        </Button>
        <Button type="button" variant="ghost" className={BUTTON} onClick={() => setIsOpen(false)}>
          Not yet
        </Button>
      </div>
    </form>
  );
}
