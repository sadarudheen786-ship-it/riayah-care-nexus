import { CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

/** The patient's journey, step by step, driven by the lead's real stage. */
export function LifecycleTracker({
  steps,
  currentIndex,
  lost,
}: {
  steps: ReadonlyArray<{ value: string; label: string }>;
  currentIndex: number;
  lost: boolean;
}) {
  const pct = ((currentIndex + 1) / steps.length) * 100;
  const current = steps[currentIndex]?.label ?? "";
  return (
    <section className="surface-card p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-foreground">Patient journey</h3>
          <p className="text-xs text-muted-foreground">
            Step {currentIndex + 1} of {steps.length} · {current}
            {lost ? " · lead lost" : ""}
          </p>
        </div>
        {lost ? (
          <Badge
            variant="outline"
            className="border-destructive/30 bg-destructive/5 text-destructive"
          >
            Lost
          </Badge>
        ) : (
          <Badge variant="outline" className="border-primary/30 bg-primary/5 text-primary">
            {Math.round(pct)}% of the journey
          </Badge>
        )}
      </div>
      <Progress value={pct} className={cn("mb-4 h-1.5", lost && "opacity-40")} />
      <ScrollArea>
        <ol className={cn("flex min-w-max items-start gap-1 pb-2", lost && "opacity-60")}>
          {steps.map((step, i) => {
            const done = i < currentIndex;
            const active = i === currentIndex;
            return (
              <li key={step.value} className="flex items-start">
                <div className="flex w-[104px] flex-col items-center text-center">
                  <div
                    className={cn(
                      "grid h-7 w-7 place-items-center rounded-full border text-[11px] font-semibold",
                      done && "border-primary bg-primary text-primary-foreground",
                      active && "border-primary bg-primary/10 text-primary ring-4 ring-primary/15",
                      !done && !active && "border-border bg-muted text-muted-foreground",
                    )}
                  >
                    {done ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
                  </div>
                  <span
                    className={cn(
                      "mt-1.5 line-clamp-2 px-1 text-[10px] leading-tight",
                      active ? "font-semibold text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {step.label}
                  </span>
                </div>
                {i < steps.length - 1 && (
                  <div
                    className={cn(
                      "mt-3.5 h-[2px] w-4 shrink-0 rounded-full",
                      i < currentIndex ? "bg-primary" : "bg-border",
                    )}
                  />
                )}
              </li>
            );
          })}
        </ol>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>
    </section>
  );
}
