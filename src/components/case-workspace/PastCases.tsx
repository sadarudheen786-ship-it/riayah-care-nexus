import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, Star, TriangleAlert } from "lucide-react";
import { Widget } from "@/components/common/Widget";
import { useCanManageLeads } from "@/components/leads/lead-action-hooks";
import { NOT_ENOUGH, type PastCase } from "@/lib/past-cases";
import { getPastCases } from "@/lib/past-cases.functions";

/** Up to five earlier patients like this one. For staff only. */
export function PastCases({ caseId }: { caseId: string }) {
  const isStaff = useCanManageLeads();
  const load = useServerFn(getPastCases);
  const { data, error } = useQuery({
    queryKey: ["past-cases", caseId],
    queryFn: () => load({ data: { caseId } }),
    enabled: isStaff,
  });
  if (!isStaff) return null;
  return (
    <Widget
      title="Past patients like this one"
      description="Only for staff. Do not tell a patient these prices or outcomes."
      className="mt-4 print:hidden"
    >
      {error ? (
        <p className="text-sm text-destructive">Could not load past cases. Reload the page.</p>
      ) : !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !data.length ? (
        <p className="text-sm text-muted-foreground">{NOT_ENOUGH}</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.map((past) => (
            <Past key={past.leadId} past={past} />
          ))}
        </ul>
      )}
    </Widget>
  );
}

function Past({ past }: { past: PastCase }) {
  const facts: [string, string | null][] = [
    ["Hospital", past.hospital],
    ["Quoted price", past.price],
    ["In hospital", past.stay],
  ];
  return (
    <li className="space-y-2 py-3 text-sm first:pt-0 last:pb-0">
      <div>
        <Link
          to="/case-workspace/$caseNumber"
          params={{ caseNumber: past.leadId }}
          className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline sm:min-h-0"
        >
          {past.leadId}
        </Link>
        <p dir="auto">{past.condition}</p>
        <p className="text-[13px] text-muted-foreground">
          {past.country ?? "Country not known"},{" "}
          {past.ageBand ? `age ${past.ageBand}` : "age not known"}
        </p>
      </div>
      <dl className="space-y-1">
        {facts.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right">{value ?? "Not known"}</dd>
          </div>
        ))}
      </dl>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-medium">
        {past.hadComplication ? (
          <span className="flex items-center gap-1.5 text-warning">
            <TriangleAlert className="h-4 w-4" aria-hidden /> Complication protocol opened
          </span>
        ) : (
          <span className="flex items-center gap-1.5 text-success">
            <CircleCheck className="h-4 w-4" aria-hidden /> Discharged OK
          </span>
        )}
        {past.score ? (
          <span className="flex items-center gap-1.5">
            <Star className="h-4 w-4" aria-hidden /> {past.score} of 5
          </span>
        ) : null}
      </p>
    </li>
  );
}
