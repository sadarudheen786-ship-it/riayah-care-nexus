import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Circle } from "lucide-react";
import { useIsAdmin, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { TRAVEL_ITEMS } from "@/lib/case-journey";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";
import { setTravelItem } from "@/lib/case-journey.functions";
import { cn } from "@/lib/utils";
import { UploadButton } from "./UploadProof";

const day = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/** From the passport to the airport. Uploaded files tick their own line. */
export function TravelChecklist({ ws }: { ws: CaseWorkspace }) {
  const save = useServerFn(setTravelItem);
  const isAdmin = useIsAdmin();
  const mutation = useLeadMutation((tick: { item: string; done: boolean }) =>
    save({ data: { caseId: ws.caseId, ...tick } }),
  );
  const ticks = new Map(ws.travel.map((t) => [t.item, t]));
  return (
    <section aria-label="Travel checklist">
      <h4 className="text-xs font-semibold text-foreground">Travel checklist</h4>
      <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
        {TRAVEL_ITEMS.map(({ item, label, upload }) => {
          const tick = ticks.get(item);
          const done = tick?.done === true;
          return (
            <li key={item} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
              {done ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-label="Done" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-label="Not done" />
              )}
              <div className="min-w-0 flex-1 basis-48">
                <p className={cn("text-sm", done ? "text-foreground" : "font-medium")}>{label}</p>
                {done && tick?.at ? (
                  <p className="text-xs text-muted-foreground">
                    {[tick.by, day(tick.at)].filter(Boolean).join(" · ")}
                  </p>
                ) : null}
              </div>
              {upload ? (
                done ? null : (
                  <UploadButton caseId={ws.caseId} type={upload} />
                )
              ) : done && item === "pickup_confirmed" && !isAdmin ? null : (
                <Button
                  size="sm"
                  variant={done ? "ghost" : "outline"}
                  aria-label={`${done ? "Undo" : "Done"}: ${label}`}
                  disabled={mutation.isPending}
                  onClick={() => mutation.mutate({ item, done: !done })}
                >
                  {done ? "Undo" : "Done"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
