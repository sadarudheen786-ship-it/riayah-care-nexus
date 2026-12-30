import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronRight, HeartPulse } from "lucide-react";
import { listCareDrafts } from "@/lib/arrival.functions";

/** Command Center: driver details and discharge summaries that wait for approval. */
export function CareDraftsList() {
  const list = useServerFn(listCareDrafts);
  const { data } = useQuery({
    queryKey: ["care-drafts"],
    queryFn: () => list(),
    refetchInterval: 60_000,
  });
  if (!data?.length) return null;
  return (
    <section aria-label="Arrival and discharge messages" className="min-w-0 print:hidden">
      <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
        <HeartPulse className="h-[18px] w-[18px]" aria-hidden />
        <span className="flex-1">Arrival and discharge messages</span>
        <span className="tabular min-w-7 rounded-full bg-surface px-2 py-0.5 text-center text-sm">
          {data.length}
        </span>
      </h2>
      <ul className="surface-card divide-y divide-border px-4">
        {data.map((draft) => (
          <li key={draft.id}>
            <Link
              to="/case-workspace/$caseNumber"
              params={{ caseNumber: draft.leadId }}
              className="group flex min-h-11 items-center gap-4 py-3 text-sm"
            >
              <span className="min-w-0 flex-1">
                <bdi className="block w-fit max-w-full break-words font-medium group-hover:text-primary">
                  {draft.name}
                </bdi>
                <span className="text-[13px] text-muted-foreground">
                  {draft.leadId} · {draft.what}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
