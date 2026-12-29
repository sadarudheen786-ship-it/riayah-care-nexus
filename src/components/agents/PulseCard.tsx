import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, Loader2, Smile, Star, TriangleAlert, X } from "lucide-react";
import { MessageDraft, UnsureNote, type Contact } from "@/components/agents/MessageDraft";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MOMENT_LABEL, isLow } from "@/lib/pulse";
import {
  decidePulseDraft,
  listPulses,
  solveLowRating,
  writeDownRating,
} from "@/lib/pulse.functions";
import type { PulseItem } from "@/lib/pulse.server";
import { cn } from "@/lib/utils";

/** Null as long as migration 0024 is missing. */
function usePulses(caseId: string | null) {
  const canManage = useCanManageLeads();
  const fetchPulses = useServerFn(listPulses);
  return useQuery({
    queryKey: ["pulses", caseId],
    queryFn: () => fetchPulses({ data: { caseId } }),
    enabled: canManage,
    refetchInterval: 60_000,
  }).data;
}

export function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="inline-flex" aria-hidden>
        {[1, 2, 3, 4, 5].map((n) => (
          <Star
            key={n}
            className={cn(
              "h-4 w-4",
              n <= Math.round(rating) ? "fill-gold text-gold" : "text-border",
            )}
          />
        ))}
      </span>
      <span className="tabular font-medium">{rating} of 5</span>
    </span>
  );
}

/** What the patient thinks: the question to approve, and the answers so far. */
export function PulseCard({ caseId, contact }: { caseId: string; contact: Contact }) {
  const pulses = usePulses(caseId);
  const shown = (pulses ?? []).filter((p) => p.status !== "skipped");
  if (!shown.length) return null;
  return (
    <section aria-label="Patient ratings" className="surface-card min-w-0 space-y-4 p-4">
      <h2 className="flex items-center gap-2 font-medium">
        <Smile className="h-4 w-4 text-primary" aria-hidden /> Patient ratings
      </h2>
      {shown.map((pulse) =>
        pulse.status === "draft" ? (
          <Draft key={pulse.id} pulse={pulse} contact={contact} />
        ) : (
          <Asked key={pulse.id} pulse={pulse} />
        ),
      )}
    </section>
  );
}

function Draft({ pulse, contact }: { pulse: PulseItem; contact: Contact }) {
  const decide = useServerFn(decidePulseDraft);
  const deciding = useLeadMutation(
    (decision: { kind: "send" | "phone"; text: string } | { kind: "skip" }) =>
      decide({ data: { caseId: pulse.caseId, pulseId: pulse.id, decision } }),
  );
  return (
    <div className="space-y-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{MOMENT_LABEL[pulse.moment]}</span>
        <span className="rounded-full bg-info/10 px-2.5 py-0.5 text-[13px] font-medium text-info">
          Draft: check and approve
        </span>
      </p>
      {pulse.isUnsure ? <UnsureNote /> : null}
      <MessageDraft
        id={`pulse-${pulse.id}`}
        label="Message to the patient"
        text={pulse.text.ar}
        english={pulse.text.en}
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

function Asked({ pulse }: { pulse: PulseItem }) {
  const low = isLow(pulse.rating);
  return (
    <div className="space-y-2 border-t border-border pt-3 text-sm first-of-type:border-t-0 first-of-type:pt-0">
      <p className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{MOMENT_LABEL[pulse.moment]}</span>
        {pulse.rating === null ? (
          <span className="text-muted-foreground">Asked, no rating yet</span>
        ) : (
          <Stars rating={pulse.rating} />
        )}
      </p>
      {pulse.words ? (
        <p className="break-words text-muted-foreground" dir="auto">
          “{pulse.words}”
        </p>
      ) : null}
      {pulse.rating === null ? <WriteRating pulse={pulse} /> : null}
      {low && !pulse.handledAt ? <Solve pulse={pulse} /> : null}
      {low && pulse.handledAt ? (
        <p className="flex items-start gap-2">
          <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
          <span className="min-w-0 break-words">
            Solved: <bdi>{pulse.handledNote}</bdi>
          </span>
        </p>
      ) : null}
    </div>
  );
}

function Solve({ pulse }: { pulse: PulseItem }) {
  const solve = useServerFn(solveLowRating);
  const [note, setNote] = useState("");
  const solving = useLeadMutation(() =>
    solve({ data: { caseId: pulse.caseId, pulseId: pulse.id, note } }),
  );
  return (
    <form
      className="space-y-2 rounded-2xl bg-destructive/10 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        solving.mutate(undefined);
      }}
    >
      <p className="flex items-center gap-2 font-medium text-destructive">
        <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden /> Low rating: call the patient
        today
      </p>
      <Label htmlFor={`solve-${pulse.id}`}>What was done?</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={`solve-${pulse.id}`}
          dir="auto"
          maxLength={500}
          className="min-w-0 flex-1 basis-48 bg-surface"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <Button className="h-11 sm:h-9" disabled={!note.trim() || solving.isPending}>
          {solving.isPending ? <Loader2 className="animate-spin" /> : <CircleCheck />} Mark solved
        </Button>
      </div>
    </form>
  );
}

/** For an answer in other words, or on the phone. */
function WriteRating({ pulse }: { pulse: PulseItem }) {
  const save = useServerFn(writeDownRating);
  const [rating, setRating] = useState<number | null>(null);
  const [words, setWords] = useState("");
  const saving = useLeadMutation(() =>
    save({ data: { caseId: pulse.caseId, pulseId: pulse.id, rating: rating ?? 0, words } }),
  );
  return (
    <details>
      <summary className="flex min-h-11 cursor-pointer items-center text-[13px] text-muted-foreground sm:min-h-9">
        Write down the rating yourself
      </summary>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          saving.mutate(undefined);
        }}
      >
        <div className="flex flex-wrap gap-2" role="group" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <Button
              key={n}
              type="button"
              className="h-11 w-11 sm:h-9 sm:w-9"
              variant={rating === n ? "default" : "outline"}
              aria-pressed={rating === n}
              aria-label={`${n} of 5`}
              onClick={() => setRating(n)}
            >
              {n}
            </Button>
          ))}
        </div>
        <Label htmlFor={`words-${pulse.id}`}>What the patient said (optional)</Label>
        <Input
          id={`words-${pulse.id}`}
          dir="auto"
          maxLength={500}
          value={words}
          onChange={(e) => setWords(e.target.value)}
        />
        <Button
          variant="outline"
          className="h-11 sm:h-9"
          disabled={rating === null || saving.isPending}
        >
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save rating
        </Button>
      </form>
    </details>
  );
}

/** Command Center: questions for a rating that wait for approval. */
export function PulsesList() {
  const pulses = usePulses(null);
  if (!pulses?.length) return null;
  return (
    <section aria-label="Ratings to ask for" className="min-w-0 print:hidden">
      <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
        <Smile className="h-[18px] w-[18px]" aria-hidden />
        <span className="flex-1">Ratings to ask for</span>
        <span className="tabular min-w-7 rounded-full bg-surface px-2 py-0.5 text-center text-sm">
          {pulses.length}
        </span>
      </h2>
      <ul className="surface-card divide-y divide-border px-4">
        {pulses.map((pulse) => (
          <li key={pulse.id}>
            <Link
              to="/case-workspace/$caseNumber"
              params={{ caseNumber: pulse.leadId }}
              className="group flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm"
            >
              <span className="min-w-0 flex-1 basis-48">
                <bdi className="block w-fit max-w-full break-words font-medium group-hover:text-primary">
                  {pulse.name}
                </bdi>
                <span className="text-[13px] text-muted-foreground">
                  {pulse.leadId} · {MOMENT_LABEL[pulse.moment]}
                </span>
              </span>
              <span className="rounded-full bg-info/10 px-2.5 py-0.5 text-[13px] font-medium text-info">
                Check and approve
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
