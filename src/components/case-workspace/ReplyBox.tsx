import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Clock, Loader2, Send } from "lucide-react";
import { BrandNotes } from "@/components/common/BrandNotes";
import { ChannelIcon } from "@/components/common/ChannelIcon";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { sendPatientReply } from "@/lib/case-journey.functions";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";
import {
  CHANNEL_LABELS,
  messageParts,
  timeLeft,
  type PatientChannel,
  type ReplyWindow,
} from "@/lib/social/channels";
import { cn } from "@/lib/utils";
import type { UsedSuggestion } from "./ReplyCoach";
import { WhatsAppButton } from "./WhatsAppButton";

export const REPLY_BOX_ID = "patient-reply";

/** The time now, a few times a minute, so that a closed window closes on the screen too. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Writes to the patient in the chat they used, while Meta allows it (24 hours). */
export function ReplyBox({
  ws,
  text,
  onText,
  coach,
  onSent,
}: {
  ws: CaseWorkspace;
  text: string;
  onText: (text: string) => void;
  /** The Reply coach's suggestion the text began with. */
  coach: UsedSuggestion | null;
  onSent?: () => void;
}) {
  const canManage = useCanManageLeads();
  const now = useNow();
  const [chosen, setChosen] = useState<PatientChannel | null>(null);
  const send = useServerFn(sendPatientReply);
  const mutation = useLeadMutation(
    (channel: PatientChannel) =>
      send({ data: { caseId: ws.caseId, text, channel, ...(coach ? { coach } : {}) } }),
    () => {
      onText("");
      onSent?.();
    },
  );
  if (!canManage) return null;
  const windows = ws.replyWindows;
  const isOpen = (w: ReplyWindow) => w.until !== null && timeLeft(w.until, now) !== null;
  const current =
    windows.find((w) => w.channel === chosen) ?? windows.find(isOpen) ?? windows[0] ?? null;
  const left = current?.until ? timeLeft(current.until, now) : null;
  const number = ws.patient.whatsapp ?? ws.patient.phone;
  const isEnding = current?.until
    ? Date.parse(current.until) - now.getTime() < 2 * 3_600_000
    : false;
  const parts =
    current && current.channel !== "whatsapp" ? messageParts(text, current.channel).length : 1;

  return (
    <div className="space-y-2">
      {windows.length > 1 ? (
        <div role="group" aria-label="Where to reply" className="flex flex-wrap gap-2">
          {windows.map((w) => (
            <Button
              key={w.channel}
              size="sm"
              className="h-11 sm:h-9"
              variant={w === current ? "secondary" : "outline"}
              aria-pressed={w === current}
              disabled={mutation.isPending}
              onClick={() => setChosen(w.channel)}
            >
              <ChannelIcon channel={w.channel} /> {CHANNEL_LABELS[w.channel]}
              {isOpen(w) ? null : " (closed)"}
            </Button>
          ))}
        </div>
      ) : null}
      {!current || !left ? (
        <section className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted p-4">
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">
            {!current || current.channel === "whatsapp"
              ? "WhatsApp allows a reply from here only within 24 hours of the patient's last message. Write from your phone or WhatsApp instead."
              : `The time to reply on ${CHANNEL_LABELS[current.channel]} is over, so Meta takes no message from here until the patient writes again.`}
          </p>
          <WhatsAppButton number={number} />
        </section>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate(current.channel);
          }}
        >
          <Label htmlFor={REPLY_BOX_ID} className="flex items-center gap-1.5">
            <ChannelIcon channel={current.channel} className="text-primary" />
            Reply on {CHANNEL_LABELS[current.channel]}
          </Label>
          <Textarea
            id={REPLY_BOX_ID}
            dir="auto"
            rows={3}
            maxLength={4000}
            placeholder="Write to the patient…"
            value={text}
            disabled={mutation.isPending}
            onChange={(e) => onText(e.target.value)}
          />
          {coach ? <BrandNotes text={text} /> : null}
          {current.isHumanAgent ? (
            <p className="text-[13px] text-muted-foreground">
              The 24 hours are over. Only an answer that you write yourself to the patient&apos;s
              question may go out now: no offers and no greetings.
            </p>
          ) : null}
          {parts > 1 ? (
            <p className="text-[13px] text-muted-foreground">
              This is long for {CHANNEL_LABELS[current.channel]}: it goes out as {parts} messages.
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p
              className={cn(
                "flex items-center gap-1.5 text-[13px] text-muted-foreground",
                isEnding && "font-medium text-warning",
              )}
            >
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden /> {left} left to reply
            </p>
            <Button
              type="submit"
              size="sm"
              className="h-11 px-5 sm:h-9"
              disabled={!text.trim() || mutation.isPending}
            >
              {mutation.isPending ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Send className="mr-1.5 h-4 w-4" />
              )}
              Send
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
