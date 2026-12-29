import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, Circle, HandHeart, Loader2 } from "lucide-react";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  SERVICE_PROOF,
  isPromised,
  percentOf,
  serviceLabel,
  servicePromise,
  type ServiceItem,
} from "@/lib/services";
import { getCaseServices, setCaseService } from "@/lib/services.functions";

function useCaseServices(caseId: string, stage: string) {
  const fetchServices = useServerFn(getCaseServices);
  return useQuery({
    queryKey: ["services", caseId, stage],
    queryFn: () => fetchServices({ data: { caseId } }),
    enabled: isPromised(stage),
  }).data;
}

/** The 11 services of the quotation, from the patient's confirmation on. */
export function ServicesCard({ caseId, stage }: { caseId: string; stage: string }) {
  const items = useCaseServices(caseId, stage);
  if (!items) return null;
  const done = items.filter((s) => s.isDone).length;
  return (
    <section aria-label="Promised services" className="surface-card min-w-0 space-y-3 p-4">
      <h2 className="flex flex-wrap items-center gap-2 font-medium">
        <HandHeart className="h-4 w-4 text-primary" aria-hidden />
        <span className="flex-1">Promised services</span>
        <span className="tabular text-sm text-muted-foreground">
          {done} of {items.length} ({percentOf(done)}%)
        </span>
      </h2>
      <ul className="divide-y divide-border">
        {items.map((item) => (
          <Service key={item.key} caseId={caseId} item={item} />
        ))}
      </ul>
    </section>
  );
}

function Service({ caseId, item }: { caseId: string; item: ServiceItem }) {
  const canManage = useCanManageLeads();
  const save = useServerFn(setCaseService);
  const [isOpen, setIsOpen] = useState(false);
  const [note, setNote] = useState("");
  const saving = useLeadMutation(
    (done: boolean) => save({ data: { caseId, service: item.key, done, note } }),
    () => {
      setIsOpen(false);
      setNote("");
    },
  );
  const proof = SERVICE_PROOF[item.key];
  const Icon = item.isDone ? CircleCheck : Circle;
  const id = `service-${item.key}`;
  return (
    <li className="space-y-2 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Icon
          className={`h-5 w-5 shrink-0 ${item.isDone ? "text-success" : "text-muted-foreground"}`}
          aria-label={item.isDone ? "Delivered" : "Not delivered yet"}
        />
        <div className="min-w-0 flex-1 basis-48">
          <p className="font-medium" title={servicePromise(item.key)}>
            {serviceLabel(item.key)}
          </p>
          <p className="break-words text-[13px] text-muted-foreground">
            {item.isProven ? (
              `Ticked by itself: ${proof ?? "proof is there"}`
            ) : item.tick ? (
              <>
                <bdi>{item.tick.note}</bdi> ({item.tick.by ?? "staff"},{" "}
                {new Date(item.tick.at).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "short",
                })}
                )
              </>
            ) : proof ? (
              `Ticks itself with ${proof}`
            ) : (
              "Staff tick this with a note"
            )}
          </p>
        </div>
        {!canManage || item.isProven ? null : item.tick ? (
          <Button
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={saving.isPending}
            onClick={() => saving.mutate(false)}
          >
            Remove tick
          </Button>
        ) : isOpen ? null : (
          <Button variant="outline" className="h-11 sm:h-9" onClick={() => setIsOpen(true)}>
            Tick
          </Button>
        )}
      </div>
      {isOpen && !item.isDone ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            saving.mutate(true);
          }}
        >
          <Label htmlFor={id}>What was done, and when?</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={id}
              dir="auto"
              autoFocus
              maxLength={500}
              className="min-w-0 flex-1 basis-48"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button className="h-11 sm:h-9" disabled={!note.trim() || saving.isPending}>
              {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-11 sm:h-9"
              onClick={() => setIsOpen(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

/** Right before "Journey completed": what the patient was promised and did not get. */
export function NotDelivered({ caseId, stage }: { caseId: string; stage: string }) {
  const items = useCaseServices(caseId, stage);
  const missing = items?.filter((s) => !s.isDone);
  if (!missing) return null;
  if (!missing.length) {
    return (
      <p className="flex items-start gap-2 text-sm">
        <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
        All 11 promised services were delivered.
      </p>
    );
  }
  return (
    <div className="rounded-2xl bg-warning-soft p-4 text-sm">
      <p className="font-medium text-warning">
        Before you complete the journey: {missing.length} promised{" "}
        {missing.length === 1 ? "service is" : "services are"} not ticked
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {missing.map((s) => (
          <li key={s.key}>{serviceLabel(s.key)}</li>
        ))}
      </ul>
      <p className="mt-2 text-[13px] text-muted-foreground">
        Tick what was done under “Promised services” below. What stays open lowers the service
        score.
      </p>
    </div>
  );
}
