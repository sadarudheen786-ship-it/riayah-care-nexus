import { LIFECYCLE_STEPS, journeyPercent, lifecycleIndex } from "@/lib/case-workspace";
import { cn } from "@/lib/utils";

/** How much of the patient's journey is completed, as a bar with its percentage. */
export function JourneyProgress({ stage, className }: { stage: string; className?: string }) {
  const percent = journeyPercent(stage);
  return (
    <div className={cn("flex items-center gap-2.5 text-[13px]", className)}>
      <div
        role="progressbar"
        aria-label={`Journey completed, step ${lifecycleIndex(stage) + 1} of ${LIFECYCLE_STEPS.length}`}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-border"
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
      </div>
      <span className="tabular shrink-0 font-medium text-foreground">{percent}%</span>
    </div>
  );
}
