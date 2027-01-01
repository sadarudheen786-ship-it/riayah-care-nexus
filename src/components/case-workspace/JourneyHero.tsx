import type { ReactNode } from "react";
import { Check, ChevronRight, Lock, MapPin } from "lucide-react";
import { ChannelIcon } from "@/components/common/ChannelIcon";
import { PatientAvatar } from "@/components/common/PatientAvatar";
import {
  JOURNEY_CHAPTERS,
  LIFECYCLE_STEPS,
  journeyPercent,
  lifecycleIndex,
} from "@/lib/case-workspace";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";
import { sourceChannel } from "@/lib/social/channels";
import { cn } from "@/lib/utils";

type State = "done" | "here" | "ahead";
const ICON = { done: Check, here: MapPin, ahead: Lock };

function Dot({ state, small }: { state: State; small?: boolean }) {
  const Icon = ICON[state];
  return (
    <span
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full",
        small ? "h-6 w-6" : "h-8 w-8",
        state === "ahead" ? "bg-hero-line text-hero-muted" : "bg-accent text-accent-foreground",
        state === "here" && !small && "ring-4 ring-gold/35",
      )}
    >
      <Icon className={small ? "h-3 w-3" : "h-4 w-4"} aria-hidden />
    </span>
  );
}

/** Who the patient is, how much of the journey is completed, and where it stands now. */
export function JourneyHero({
  ws,
  place,
  actions,
}: {
  ws: CaseWorkspace;
  place: string;
  actions: ReactNode;
}) {
  const current = lifecycleIndex(ws.workflowStage);
  const percent = journeyPercent(ws.workflowStage);
  const isFinished = percent === 100;
  const stateOf = (first: number, last: number): State =>
    isFinished || current > last ? "done" : current >= first ? "here" : "ahead";
  return (
    <section className="rounded-[1.75rem] bg-hero p-5 text-hero-foreground sm:px-7 sm:py-6 print:hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-4">
        <PatientAvatar
          name={ws.patient.name}
          country={ws.patient.country}
          className="h-14 w-14 text-xl"
        />
        <div className="min-w-0 flex-1 basis-52">
          <h1
            className="w-fit max-w-full break-words text-2xl font-medium leading-snug tracking-normal sm:text-[28px]"
            dir="auto"
          >
            {ws.patient.name}
          </h1>
          <p className="break-words text-sm text-hero-muted">
            <ChannelIcon
              channel={ws.replyWindows[0]?.channel ?? sourceChannel(ws.source)}
              isNamed
              className="mr-1.5 inline h-4 w-4"
            />
            {ws.leadId}, {place || "country not stated"}
            {ws.condition ? (
              <>
                , <bdi>{ws.condition}</bdi>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>

      <div className={cn("mt-5", ws.isLost && "opacity-70")}>
        <div className="flex items-center gap-4">
          <p className="tabular text-4xl font-medium leading-none text-gold">{percent}%</p>
          <div className="min-w-0 flex-1">
            <p className="mb-2 text-sm">
              {isFinished ? "Journey completed" : "of the journey completed"}. Step {current + 1} of{" "}
              {LIFECYCLE_STEPS.length}: <strong className="font-medium">{ws.stageLabel}</strong>
              {ws.isLost ? " (lead lost)" : ""}
            </p>
            <div
              role="progressbar"
              aria-label="Journey completed"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-2.5 overflow-hidden rounded-full bg-hero-line"
            >
              <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
            </div>
          </div>
        </div>

        <ol className="mt-6 hidden grid-cols-6 md:grid" aria-label="Journey">
          {JOURNEY_CHAPTERS.map((chapter, i) => {
            const state = stateOf(chapter.first, chapter.last);
            const steps = chapter.last - chapter.first + 1;
            return (
              <li
                key={chapter.label}
                aria-current={state === "here" ? "step" : undefined}
                className="relative pr-3 text-sm"
              >
                {i < JOURNEY_CHAPTERS.length - 1 ? (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute left-8 right-0 top-[15px] h-0.5",
                      state === "done" ? "bg-accent" : "bg-hero-line",
                    )}
                  />
                ) : null}
                <Dot state={state} />
                <span className="mt-2 block font-medium">{chapter.label}</span>
                <span className="block text-[13px] text-hero-muted">
                  {state === "done"
                    ? "Done"
                    : state === "here"
                      ? `Step ${current - chapter.first + 1} of ${steps}`
                      : `${steps} steps`}
                </span>
              </li>
            );
          })}
        </ol>
        <details className="group mt-3 text-sm">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 rounded-lg pr-3 text-hero-muted hover:text-hero-foreground sm:min-h-9 [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="h-4 w-4 transition-transform group-open:rotate-90"
              aria-hidden
            />
            See all {LIFECYCLE_STEPS.length} steps
          </summary>
          <ol className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
            {LIFECYCLE_STEPS.map((step, i) => {
              const state = stateOf(i, i);
              return (
                <li
                  key={step.value}
                  className={cn(
                    "flex items-center gap-2.5",
                    state === "here" ? "font-medium" : "text-hero-muted",
                  )}
                >
                  <Dot state={state} small /> {i + 1}. {step.label}
                </li>
              );
            })}
          </ol>
        </details>
      </div>
    </section>
  );
}
