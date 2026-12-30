import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronRight, TriangleAlert } from "lucide-react";
import { listOpenProtocols } from "@/lib/complication.functions";

/** Command Center: the serious complications that are not closed yet. */
export function OpenProtocols() {
  const list = useServerFn(listOpenProtocols);
  const { data } = useQuery({
    queryKey: ["open-protocols"],
    queryFn: () => list(),
    refetchInterval: 60_000,
  });
  if (!data?.length) return null;
  return (
    <section
      aria-label="Serious complications"
      className="min-w-0 rounded-[1.375rem] border-2 border-destructive bg-surface p-4 print:hidden"
    >
      <h2 className="flex items-center gap-2 font-medium text-destructive">
        <TriangleAlert className="h-5 w-5" aria-hidden /> Serious complications ({data.length})
      </h2>
      <ul className="mt-2 divide-y divide-border text-sm">
        {data.map((p) => {
          const isLate = Date.parse(p.nextUpdateAt) <= Date.now();
          const next = new Date(p.nextUpdateAt).toLocaleTimeString("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "Asia/Kolkata",
          });
          return (
            <li key={p.id}>
              <Link
                to="/case-workspace/$caseNumber"
                params={{ caseNumber: p.leadId }}
                className="group flex min-h-11 items-center gap-4 py-3"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-medium group-hover:text-primary">
                    <bdi>{p.name}</bdi> ({p.leadId})
                  </span>
                  <span className={isLate ? "text-destructive" : "text-muted-foreground"}>
                    {isLate
                      ? "Call the hospital now: no news for more than 6 hours."
                      : `Next news from the hospital by ${next}.`}
                    {p.stepsLeft ? ` ${p.stepsLeft} steps left.` : ""}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
