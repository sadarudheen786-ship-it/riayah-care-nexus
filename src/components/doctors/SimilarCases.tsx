import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Widget } from "@/components/common/Widget";
import { daysText, spanText } from "@/lib/doctor-opinions";
import { getSimilarCases } from "@/lib/doctors.functions";
import { OpinionList } from "./OpinionList";

/** What doctors answered for earlier patients with a condition like this one. */
export function SimilarCases({ caseId }: { caseId: string }) {
  const fetchSimilar = useServerFn(getSimilarCases);
  const similar = useQuery({
    queryKey: ["similar-cases", caseId],
    queryFn: () => fetchSimilar({ data: { caseId } }),
  });
  const data = similar.data;
  const expected = data?.expected;
  return (
    <Widget
      title="Similar past cases"
      description="What doctors answered for earlier patients. For your own planning: only a doctor can decide this patient's treatment."
    >
      {similar.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : similar.error || !data ? (
        <p className="text-sm text-destructive">Could not load past cases. Reload the page.</p>
      ) : !data.condition ? (
        <p className="text-sm text-muted-foreground">
          This lead has no condition written yet, so there is nothing to compare.
        </p>
      ) : !data.opinions.length ? (
        <p className="text-sm text-muted-foreground">
          No doctor has answered for a condition like this yet.
        </p>
      ) : (
        <div className="space-y-5">
          {expected?.count ? (
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm">
              <p className="font-medium">
                What to expect, from {expected.count} checked{" "}
                {expected.count === 1 ? "answer" : "answers"}
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {expected.plans.length ? <li>Plan: {expected.plans.join("; or ")}</li> : null}
                {expected.costUsd ? <li>Cost: about USD {spanText(expected.costUsd)}</li> : null}
                {expected.hospitalDays ? (
                  <li>In hospital: {daysText(expected.hospitalDays)}</li>
                ) : null}
                {expected.indiaDays ? <li>In India: {daysText(expected.indiaDays)}</li> : null}
              </ul>
            </div>
          ) : null}
          <OpinionList opinions={data.opinions} showDoctor />
        </div>
      )}
    </Widget>
  );
}
