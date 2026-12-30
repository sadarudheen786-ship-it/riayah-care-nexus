import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CalendarCheck,
  CalendarClock,
  Check,
  Hourglass,
  Loader2,
  MessageCircle,
  Pencil,
  Phone,
  RefreshCw,
  Send,
  ThumbsDown,
  TriangleAlert,
  X,
} from "lucide-react";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { BrandNotes } from "@/components/common/BrandNotes";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CALL_OUTCOMES, type CallOutcome } from "@/lib/calls";
import {
  cancelBookedCall,
  decideOffer,
  listCalls,
  offerCall,
  saveCallOutcome,
} from "@/lib/calls.functions";
import type { BookedCall, CallListItem, CallOffer } from "@/lib/calls.server";
import { whatsappChatUrl } from "@/lib/case-workspace";
import { cn } from "@/lib/utils";

/** Null as long as migration 0022 is missing. */
function useCalls(caseId: string | null) {
  const canManage = useCanManageLeads();
  const fetchCalls = useServerFn(listCalls);
  return useQuery({
    queryKey: ["calls", caseId],
    queryFn: () => fetchCalls({ data: { caseId } }),
    enabled: canManage,
    refetchInterval: 60_000,
  }).data;
}

/** Prepares an offer with three free times. It is not sent before somebody approves it. */
export function OfferCallButton({
  caseId,
  label = "Offer a call",
  className,
}: {
  caseId: string;
  label?: string;
  className?: string;
}) {
  const offer = useServerFn(offerCall);
  const offering = useLeadMutation(() => offer({ data: { caseId } }));
  return (
    <Button
      variant="outline"
      className={cn("h-11 sm:h-9", className)}
      disabled={offering.isPending}
      onClick={() => offering.mutate(undefined)}
    >
      {offering.isPending ? <Loader2 className="animate-spin" /> : <CalendarClock />} {label}
    </Button>
  );
}

type Contact = { phone: string | null; whatsapp: string | null; replyUntil: string | null };

/** The call of one lead: offer, booked time, and what came out of it. */
export function CallCard({ caseId, contact }: { caseId: string; contact: Contact }) {
  const calls = useCalls(caseId);
  if (!calls) return null;
  const item = calls[0];
  const { offer = null, call = null } = item ?? {};
  const isUpcoming = call && !call.outcome;
  return (
    <section aria-label="Call with the patient" className="surface-card min-w-0 space-y-3 p-4">
      <h2 className="flex items-center gap-2 font-medium">
        <Phone className="h-4 w-4 text-primary" aria-hidden /> Call with the patient
      </h2>
      {call ? <CallView caseId={caseId} call={call} phone={contact.phone} /> : null}
      {offer ? <OfferView key={offer.id} caseId={caseId} offer={offer} contact={contact} /> : null}
      {!offer && !isUpcoming ? (
        <>
          <p className="text-sm text-muted-foreground">
            Prepares a message with three free times. You approve it before it is sent.
          </p>
          <OfferCallButton caseId={caseId} />
        </>
      ) : null}
    </section>
  );
}

function OfferView({
  caseId,
  offer,
  contact,
}: {
  caseId: string;
  offer: CallOffer;
  contact: Contact;
}) {
  const decide = useServerFn(decideOffer);
  const [text, setText] = useState(offer.textAr);
  const [isEditing, setIsEditing] = useState(false);
  const deciding = useLeadMutation((decision: { kind: "send"; text: string } | { kind: "close" }) =>
    decide({ data: { caseId, offerId: offer.id, decision } }),
  );
  const isDraft = offer.status === "draft";
  const fieldId = `offer-${offer.id}`;
  const chatUrl = whatsappChatUrl(contact.whatsapp);
  return (
    <div className="space-y-3 text-sm">
      {offer.status === "problem" ? (
        <p className="flex items-start gap-2 rounded-xl bg-warning-soft p-3 text-warning">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {offer.note}
        </p>
      ) : offer.status === "sent" ? (
        <p className="flex items-start gap-2">
          <Hourglass className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden /> Sent. The call is
          booked by itself when the patient answers 1, 2 or 3.
        </p>
      ) : isDraft ? (
        <p className="w-fit rounded-full bg-info/10 px-2.5 py-0.5 text-[13px] font-medium text-info">
          Draft: check and approve
        </p>
      ) : (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> One moment…
        </p>
      )}
      {offer.status === "problem" ? null : (
        <ol className="space-y-1.5">
          {offer.slots.map((slot, i) => (
            <li key={slot.india} className="flex gap-2">
              <span className="font-numeric font-medium">{i + 1}.</span>
              <span>
                <span className="font-medium">{slot.india}</span> India time
                {offer.place === "India time" ? null : (
                  <span className="block text-[13px] text-muted-foreground">
                    {slot.patient}, {offer.place}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      {isDraft ? (
        <>
          {offer.note ? <p className="text-[13px] text-warning">{offer.note}</p> : null}
          {offer.place === "India time" ? (
            <p className="text-[13px] text-warning">
              The patient&apos;s time zone is not known from the number, so the message shows India
              time.
            </p>
          ) : null}
          {isEditing ? (
            <div className="space-y-1.5">
              <Label htmlFor={fieldId}>Message to the patient (keep the lines with times)</Label>
              <Textarea
                id={fieldId}
                dir="rtl"
                lang="ar"
                rows={10}
                maxLength={1000}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
          ) : (
            <p
              dir="rtl"
              lang="ar"
              className="whitespace-pre-line break-words rounded-2xl bg-muted px-4 py-3 text-[15px] leading-relaxed"
            >
              {text}
            </p>
          )}
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-[13px] text-muted-foreground sm:min-h-9">
              In English{text === offer.textAr ? "" : " (before your changes)"}
            </summary>
            <p className="whitespace-pre-line text-muted-foreground">{offer.textEn}</p>
          </details>
          <BrandNotes text={text} />
          {contact.replyUntil ? null : (
            <p className="text-[13px] text-muted-foreground">
              The patient last wrote more than 24 hours ago, so WhatsApp does not let RiayahOS send
              this. Write from your phone first; when the patient answers, you can send it here.
              {chatUrl ? (
                <a
                  href={chatUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 flex min-h-11 w-fit items-center gap-1.5 text-primary underline underline-offset-2 sm:min-h-0"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden /> Open WhatsApp
                </a>
              ) : null}
            </p>
          )}
        </>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {isDraft ? (
          <>
            <Button
              className="h-11 sm:h-9"
              disabled={deciding.isPending || !text.trim() || !contact.replyUntil}
              onClick={() => deciding.mutate({ kind: "send", text })}
            >
              {deciding.isPending ? <Loader2 className="animate-spin" /> : <Send />} Approve and
              send
            </Button>
            <Button
              variant="outline"
              className="h-11 sm:h-9"
              onClick={() => setIsEditing((on) => !on)}
            >
              {isEditing ? <Check /> : <Pencil />} {isEditing ? "Done editing" : "Edit"}
            </Button>
          </>
        ) : null}
        {offer.status === "sending" || offer.status === "booking" ? null : (
          <>
            <OfferTimesAgain caseId={caseId} />
            <Button
              variant="ghost"
              className="h-11 sm:h-9"
              disabled={deciding.isPending}
              onClick={() => deciding.mutate({ kind: "close" })}
            >
              <X /> Close offer
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function OfferTimesAgain({ caseId }: { caseId: string }) {
  const offer = useServerFn(offerCall);
  const again = useLeadMutation(() => offer({ data: { caseId } }));
  return (
    <Button
      variant="outline"
      className="h-11 sm:h-9"
      disabled={again.isPending}
      onClick={() => again.mutate(undefined)}
    >
      <RefreshCw className={cn(again.isPending && "animate-spin")} /> Other times
    </Button>
  );
}

const REMINDER: Record<NonNullable<BookedCall["reminder"]>, string> = {
  sent: "The patient was reminded on WhatsApp.",
  email: "The patient was reminded by email.",
  not_possible: "The patient could not be reminded. Write from your phone.",
};

function CallView({
  caseId,
  call,
  phone,
}: {
  caseId: string;
  call: BookedCall;
  phone: string | null;
}) {
  const cancel = useServerFn(cancelBookedCall);
  const cancelling = useLeadMutation(() => cancel({ data: { caseId, callId: call.id } }));
  const number = phone?.replace(/[^\d+]/g, "");
  return (
    <div className="space-y-3 text-sm">
      <div className="flex items-start gap-2">
        <CalendarCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
        <div>
          <p className="font-medium">{call.india}, India time</p>
          <p className="text-[13px] text-muted-foreground">Patient: {call.patient}</p>
          {call.outcome ? (
            <p className="mt-1">After the call: {CALL_OUTCOMES[call.outcome]}</p>
          ) : (
            <p className="mt-1 text-[13px] text-muted-foreground">
              {call.isInCalendar ? "In your Google Calendar." : "Not in Google Calendar."}{" "}
              {call.reminder ? REMINDER[call.reminder] : ""}
            </p>
          )}
        </div>
      </div>
      {call.outcome ? null : (
        <div className="flex flex-wrap gap-2">
          {number ? (
            <Button asChild className="h-11 sm:h-9">
              <a href={`tel:${number}`}>
                <Phone /> Call
              </a>
            </Button>
          ) : null}
          {call.hasStarted ? null : (
            <Button
              variant="outline"
              className="h-11 sm:h-9"
              disabled={cancelling.isPending}
              onClick={() => {
                if (window.confirm("Cancel this call? The patient gets no message about it.")) {
                  cancelling.mutate(undefined);
                }
              }}
            >
              <X /> Cancel call
            </Button>
          )}
        </div>
      )}
      {call.hasStarted ? <OutcomeButtons caseId={caseId} call={call} /> : null}
    </div>
  );
}

const OUTCOME_ICONS = { booked: Check, thinking: Hourglass, not_interested: ThumbsDown };
const OUTCOME_SHORT: Record<CallOutcome, string> = {
  booked: "Booked",
  thinking: "Thinking",
  not_interested: "Not interested",
};

function OutcomeButtons({ caseId, call }: { caseId: string; call: BookedCall }) {
  const save = useServerFn(saveCallOutcome);
  const saving = useLeadMutation((outcome: CallOutcome) =>
    save({ data: { caseId, callId: call.id, outcome } }),
  );
  return (
    <div role="group" aria-label="How did the call go?" className="space-y-1.5 text-sm">
      <p className="font-medium">How did the call go?</p>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(OUTCOME_SHORT) as CallOutcome[]).map((outcome) => {
          const Icon = OUTCOME_ICONS[outcome];
          const isOn = call.outcome === outcome;
          return (
            <Button
              key={outcome}
              variant={isOn ? "secondary" : "outline"}
              aria-pressed={isOn}
              className="h-11 sm:h-9"
              disabled={saving.isPending || isOn}
              onClick={() => saving.mutate(outcome)}
            >
              <Icon /> {OUTCOME_SHORT[outcome]}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

function stateOf(item: CallListItem): { text: string; tone: string } {
  if (item.offer?.status === "problem") {
    return { text: "Offer other times", tone: "bg-warning-soft text-warning" };
  }
  if (item.offer) return { text: "Check and approve", tone: "bg-info/10 text-info" };
  if (item.call?.hasStarted) {
    return { text: "How did it go?", tone: "bg-warning-soft text-warning" };
  }
  return { text: "Booked", tone: "bg-success/10 text-success" };
}

/** Command Center: calls that are booked, or that wait for staff. Hidden when there are none. */
export function CallsList() {
  const calls = useCalls(null);
  if (!calls?.length) return null;
  return (
    <section aria-label="Calls" className="min-w-0 print:hidden">
      <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
        <Phone className="h-[18px] w-[18px]" aria-hidden />
        <span className="flex-1">Calls</span>
        <span className="tabular min-w-7 rounded-full bg-surface px-2 py-0.5 text-center text-sm">
          {calls.length}
        </span>
      </h2>
      <ul className="surface-card divide-y divide-border px-4">
        {calls.map((item) => {
          const state = stateOf(item);
          return (
            <li key={item.caseId} className="space-y-2 py-3 text-sm">
              <Link
                to="/case-workspace/$caseNumber"
                params={{ caseNumber: item.leadId }}
                className="group flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1"
              >
                <span className="min-w-0 flex-1 basis-48">
                  <bdi className="block w-fit max-w-full break-words font-medium group-hover:text-primary">
                    {item.name}
                  </bdi>
                  <span className="text-[13px] text-muted-foreground">
                    {item.leadId}
                    {item.call && !item.offer ? ` · ${item.call.india}, India time` : ""}
                  </span>
                </span>
                <span
                  className={cn("rounded-full px-2.5 py-0.5 text-[13px] font-medium", state.tone)}
                >
                  {state.text}
                </span>
              </Link>
              {item.call?.hasStarted && !item.offer ? (
                <OutcomeButtons caseId={item.caseId} call={item.call} />
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
