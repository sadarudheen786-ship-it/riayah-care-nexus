import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { durationText, type FirstReplyLead, type WeekAverage } from "@/lib/first-reply";
import { getFirstReplies } from "@/lib/first-reply.functions";
import { cn } from "@/lib/utils";

const FEW = 5;
const value = (ms: number | null) => (ms === null ? "—" : durationText(ms));

/** Command Center: how fast new leads got a reply, one by one and on average. */
export function FirstReplyCard() {
  const fetchReplies = useServerFn(getFirstReplies);
  const [isLong, setIsLong] = useState(false);
  const { data, error } = useQuery({
    queryKey: ["first-replies"],
    queryFn: () => fetchReplies(),
    refetchInterval: 60_000,
  });
  if (!data) {
    return error ? (
      <p className="text-sm text-destructive">First reply time could not be loaded.</p>
    ) : null;
  }
  const { leads, thisWeek, lastWeek } = data;
  const shown = isLong ? leads : leads.slice(0, FEW);
  return (
    <section aria-label="First reply time" className="surface-card min-w-0 p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <Timer className="h-4 w-4 text-primary" aria-hidden /> First reply time
      </h2>
      <dl className="mt-3 grid grid-cols-2 gap-4">
        <Average label="Average this week" week={thisWeek} />
        <Average label="Average last week" week={lastWeek} />
      </dl>
      {thisWeek.waiting ? (
        <p className="mt-3 text-sm text-warning">
          {thisWeek.waiting} new {thisWeek.waiting === 1 ? "lead has" : "leads have"} no reply yet
          this week.
        </p>
      ) : null}
      {leads.length ? (
        <ul className="mt-3 divide-y divide-border border-t border-border">
          {shown.map((lead) => (
            <LeadRow key={lead.caseId} lead={lead} />
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">No new leads in these two weeks.</p>
      )}
      {leads.length > FEW ? (
        <Button variant="ghost" className="mt-1 w-full" onClick={() => setIsLong((on) => !on)}>
          {isLong ? "Show fewer" : `Show more (${leads.length - FEW})`}
        </Button>
      ) : null}
    </section>
  );
}

function Average({ label, week }: { label: string; week: WeekAverage }) {
  return (
    <div>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="tabular text-2xl font-medium">{value(week.firstMs)}</dd>
      <dd className="text-[13px] text-muted-foreground">
        By a person: {value(week.personMs)} · {week.leads} {week.leads === 1 ? "lead" : "leads"}
      </dd>
    </div>
  );
}

function LeadRow({ lead }: { lead: FirstReplyLead }) {
  return (
    <li>
      <Link
        to="/case-workspace/$caseNumber"
        params={{ caseNumber: lead.leadId }}
        className="group flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm"
      >
        <span className="min-w-0 flex-1 basis-40">
          <bdi className="block w-fit max-w-full break-words font-medium group-hover:text-primary">
            {lead.name}
          </bdi>
          <span className="text-[13px] text-muted-foreground">{lead.leadId}</span>
        </span>
        <span className="text-right">
          <span className={cn("block font-medium", lead.firstMs === null && "text-warning")}>
            {lead.firstMs === null
              ? "No reply yet"
              : `${durationText(lead.firstMs)}${lead.isAutomatic ? ", automatic" : ""}`}
          </span>
          {lead.isAutomatic ? (
            <span className="block text-[13px] text-muted-foreground">
              {lead.personMs === null ? "No person yet" : `Person: ${durationText(lead.personMs)}`}
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}
