import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  ChevronDown,
  Copy,
  Loader2,
  Phone,
  PenLine,
  RefreshCw,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  TriangleAlert,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BrandNotes } from "@/components/common/BrandNotes";
import { OfferCallButton } from "@/components/calls/CallCard";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";
import {
  STYLE_LABELS,
  type Mood,
  type Readiness,
  type ReplyStyle,
  type SuggestedReply,
} from "@/lib/reply-coach";
import {
  getReplyCoach,
  handleUrgentAlerts,
  noteCopiedReply,
  prepareReplyCoach,
  rateReplyCoach,
} from "@/lib/reply-coach.functions";
import { cn } from "@/lib/utils";

/** The suggestion a reply began with, so that the timeline can say whether it was changed. */
export type UsedSuggestion = { style: ReplyStyle; text: string };

const MOOD_LABEL: Record<Mood, string> = {
  worried: "Worried",
  positive: "Positive",
  hesitant: "Hesitant",
  angry: "Angry",
  urgent: "Urgent",
};
const MOOD_TONE: Record<Mood, string> = {
  worried: "bg-warning-soft text-warning",
  positive: "bg-success/10 text-success",
  hesitant: "bg-warning-soft text-warning",
  angry: "bg-destructive/10 text-destructive",
  urgent: "bg-destructive/10 text-destructive",
};
const READINESS_LABEL: Record<Readiness, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };

const time = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * Helps staff answer the patient's latest message. It never sends: "Use this" puts a
 * reply in the box, where a person reads it, changes it and presses Send.
 */
export function ReplyCoach({
  ws,
  onUse,
}: {
  ws: CaseWorkspace;
  onUse: (suggestion: UsedSuggestion) => void;
}) {
  const canManage = useCanManageLeads();
  const fetchCard = useServerFn(getReplyCoach);
  const prepare = useServerFn(prepareReplyCoach);
  const rate = useServerFn(rateReplyCoach);
  const noteCopied = useServerFn(noteCopiedReply);
  const handle = useServerFn(handleUrgentAlerts);
  const queryClient = useQueryClient();
  const queryKey = ["reply-coach", ws.caseId];
  const { data: card, error } = useQuery({
    queryKey,
    queryFn: () => fetchCard({ data: { caseId: ws.caseId } }),
    enabled: canManage,
    refetchInterval: (query) => (query.state.data?.state === "working" ? 4_000 : 60_000),
  });
  const reload = () => queryClient.invalidateQueries({ queryKey });

  const asking = useMutation({
    mutationFn: (isRefresh: boolean) => prepare({ data: { caseId: ws.caseId, isRefresh } }),
    onSettled: reload,
  });
  const rating = useMutation({
    mutationFn: (vars: { id: string; feedback: "up" | "down" | null }) =>
      rate({ data: { caseId: ws.caseId, ...vars } }),
    onSuccess: (done) => toast.success(done.message),
    onError: () => toast.error("That did not work. Try again."),
    onSettled: reload,
  });
  const handled = useLeadMutation((until: string) =>
    handle({ data: { caseId: ws.caseId, until } }),
  );

  // A message that has no suggestion yet gets one, once, while somebody looks at it.
  const { mutate: ask } = asking;
  const asked = useRef<string | null>(null);
  const missing = card?.state === "missing" && !card.isAnswered ? card.messageKey : null;
  useEffect(() => {
    if (!missing || asked.current === missing) return;
    asked.current = missing;
    ask(false);
  }, [missing, ask]);
  // The chat was refreshed and has a newer message: look for its suggestion now.
  const newestId = ws.conversation[0]?.id;
  const seen = useRef(newestId);
  useEffect(() => {
    if (seen.current === newestId) return;
    seen.current = newestId;
    void queryClient.invalidateQueries({ queryKey: ["reply-coach", ws.caseId] });
  }, [newestId, queryClient, ws.caseId]);

  // Folded on a phone until asked for, but open for an emergency.
  const [isOpened, setIsOpened] = useState<boolean | null>(null);
  const isOpen = isOpened ?? card?.coaching?.isUrgent ?? false;
  const [picked, setPicked] = useState<ReplyStyle | null>(null);

  if (!canManage || error || !card || (card.state === "none" && !card.alerts.length)) return null;

  const { coaching, alerts } = card;
  const isWorking = asking.isPending || card.state === "working";
  const phone = (ws.patient.phone ?? ws.patient.whatsapp)?.replace(/[^\d+]/g, "") || null;
  const replies = coaching?.replies ?? [];
  const isDimmed = isWorking && !coaching?.isUrgent;
  const reply = replies.find((r) => r.style === picked) ?? replies[0];
  const canReplyHere = Boolean(ws.replyUntil);
  const use = async (suggestion: SuggestedReply) => {
    if (canReplyHere) return onUse({ style: suggestion.style, text: suggestion.ar });
    try {
      await navigator.clipboard.writeText(suggestion.ar);
    } catch {
      toast.error("Could not copy. Select the text and copy it.");
      return;
    }
    toast.success("Copied. Paste it in WhatsApp.");
    // Only a note for the timeline: the copy itself has worked.
    await noteCopied({ data: { caseId: ws.caseId, style: suggestion.style } }).catch(() => null);
  };

  return (
    <section
      aria-label="Reply coach"
      className="min-w-0 shrink-0 space-y-3 rounded-2xl border border-border bg-secondary/40 p-3 wrap-anywhere xl:max-h-[46vh] xl:overflow-y-auto"
    >
      {alerts.length ? (
        <div role="alert" className="space-y-2.5 rounded-xl bg-destructive/10 p-3 text-destructive">
          <p className="flex items-start gap-2 text-sm font-medium">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              Watch out: the patient wrote about{" "}
              {[...new Set(alerts.flatMap((a) => a.words))].join(", ")}. Call now.
              <span className="block text-[13px] font-normal">
                Message of {time(alerts[0].at)}. Found by words, so read the message first.
              </span>
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {phone ? (
              <Button asChild size="sm" variant="destructive" className="h-11 sm:h-9">
                <a href={`tel:${phone}`}>
                  <Phone /> Call the patient
                </a>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              className="h-11 text-foreground sm:h-9"
              disabled={handled.isPending}
              onClick={() => handled.mutate(alerts[0].at)}
            >
              {handled.isPending ? <Loader2 className="animate-spin" /> : <Check />} Handled
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <h3 className="min-w-0 flex-1 text-sm font-medium">Reply coach</h3>
        <Button
          size="icon"
          variant="ghost"
          className="h-11 w-11 sm:h-9 sm:w-9"
          aria-label="Refresh the suggestions"
          title="Refresh"
          disabled={isWorking || card.state === "none" || card.state === "waiting_voice"}
          onClick={() => asking.mutate(true)}
        >
          <RefreshCw className={cn(isWorking && "animate-spin")} />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="h-11 w-11 md:hidden"
          aria-expanded={isOpen}
          aria-label={isOpen ? "Hide the suggestions" : "Show the suggestions"}
          onClick={() => setIsOpened(!isOpen)}
        >
          <ChevronDown className={cn("transition-transform", isOpen && "rotate-180")} />
        </Button>
      </div>

      <p aria-live="polite" className="text-sm empty:hidden">
        {isWorking ? (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden /> Reading the
            conversation…
          </span>
        ) : asking.isError ? (
          <span className="text-destructive">That did not work. Press refresh to try again.</span>
        ) : card.state === "waiting_voice" ? (
          <span className="text-muted-foreground">
            Waiting for the words of the voice note. Listen to it in the meantime.
          </span>
        ) : card.state === "failed" ? (
          <span className="text-muted-foreground">{card.note}</span>
        ) : card.state === "missing" ? (
          <span className="text-muted-foreground">Press refresh to get suggestions.</span>
        ) : null}
      </p>

      {coaching ? (
        <div className={cn("space-y-1.5", isDimmed && "opacity-60")}>
          {card.isAnswered ? (
            <p className="flex items-center gap-1.5 text-[13px] text-success">
              <Check className="h-3.5 w-3.5" aria-hidden /> You already answered this message.
            </p>
          ) : null}
          {coaching.wants ? (
            <p className="text-sm" dir="auto">
              <span className="text-muted-foreground">Wants: </span>
              {coaching.wants}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-1.5 text-[13px] font-medium">
            {coaching.mood ? (
              <span className={cn("rounded-full px-2.5 py-0.5", MOOD_TONE[coaching.mood])}>
                Mood: {MOOD_LABEL[coaching.mood]}
              </span>
            ) : null}
            {coaching.isUrgent ? (
              <span className="rounded-full bg-muted px-2.5 py-0.5">
                Readiness: —, urgent medical message
              </span>
            ) : coaching.readiness ? (
              <span className="rounded-full bg-muted px-2.5 py-0.5">
                Readiness: {READINESS_LABEL[coaching.readiness]}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className={cn("space-y-3", !isOpen && "hidden md:block", isDimmed && "opacity-60")}>
        {coaching ? (
          <>
            {coaching.reason ? (
              <p className="text-[13px] text-muted-foreground" dir="auto">
                {coaching.reason}
              </p>
            ) : null}
            <Points title="Say this" points={coaching.say} icon={Check} tone="text-success" />
            <Points title="Avoid" points={coaching.avoid} icon={X} tone="text-destructive" />
            {coaching.callReason ? (
              <div className="rounded-xl bg-warning-soft p-3 text-sm text-warning">
                <p className="flex items-center gap-2 font-medium">
                  <Phone className="h-4 w-4 shrink-0" aria-hidden />
                  {phone && !alerts.length ? (
                    <a href={`tel:${phone}`} className="py-1 underline underline-offset-2">
                      Call the patient
                    </a>
                  ) : (
                    "Call the patient"
                  )}
                </p>
                <p dir="auto">{coaching.callReason}</p>
              </div>
            ) : null}
          </>
        ) : null}

        {reply ? (
          <div className="space-y-2.5 rounded-xl bg-surface p-3">
            <div role="group" aria-label="Suggested replies" className="flex flex-wrap gap-1.5">
              {replies.map((r) => (
                <Button
                  key={r.style}
                  size="sm"
                  variant={r.style === reply.style ? "secondary" : "ghost"}
                  aria-pressed={r.style === reply.style}
                  className="h-11 px-3 sm:h-8"
                  onClick={() => setPicked(r.style)}
                >
                  {STYLE_LABELS[r.style]}
                </Button>
              ))}
            </div>
            <p dir="rtl" lang="ar" className="whitespace-pre-line text-base leading-relaxed">
              {reply.ar}
            </p>
            <p lang="en" className="whitespace-pre-line text-[13px] text-muted-foreground">
              {reply.en}
            </p>
            <BrandNotes text={reply.ar} />
            <Button className="h-11 w-full sm:h-9" onClick={() => void use(reply)}>
              {canReplyHere ? <PenLine /> : <Copy />}
              {canReplyHere ? "Use this" : "Copy for WhatsApp"}
            </Button>
          </div>
        ) : null}

        <OfferCallButton caseId={ws.caseId} className="w-full" />

        {card.state === "ready" && card.id ? (
          <div className="flex items-center gap-1 text-[13px] text-muted-foreground">
            <span className="flex-1">Written by AI. Check it before you send.</span>
            {(["up", "down"] as const).map((value) => {
              const Icon = value === "up" ? ThumbsUp : ThumbsDown;
              const isOn = card.feedback === value;
              return (
                <Button
                  key={value}
                  size="icon"
                  variant={isOn ? "secondary" : "ghost"}
                  aria-pressed={isOn}
                  aria-label={value === "up" ? "Good suggestion" : "Bad suggestion"}
                  className="h-11 w-11 sm:h-9 sm:w-9"
                  disabled={rating.isPending}
                  onClick={() =>
                    rating.mutate({ id: card.id as string, feedback: isOn ? null : value })
                  }
                >
                  <Icon className={cn(isOn && "text-primary")} />
                </Button>
              );
            })}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Points({
  title,
  points,
  icon: Icon,
  tone,
}: {
  title: string;
  points: string[];
  icon: typeof Check;
  tone: string;
}) {
  if (!points.length) return null;
  return (
    <div className="text-sm">
      <h4 className="mb-1 font-medium">{title}</h4>
      <ul className="space-y-1">
        {points.map((point) => (
          <li key={point} className="flex gap-2">
            <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone)} aria-hidden />
            <span dir="auto">{point}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
