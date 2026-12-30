import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarHeart, ChevronRight } from "lucide-react";
import { PageState } from "@/components/common/PageState";
import { addDays, indiaDate } from "@/lib/india-week";
import { NEEDS_RETENTION_MIGRATION, dateWithYear, repeatLabel } from "@/lib/retention";
import { listUpcoming } from "@/lib/retention.functions";
import type { UpcomingFollowUp } from "@/lib/retention.server";

/** On the Command Center, only what comes up in these days. */
const SHORT_DAYS = 30;

/** The hospital follow-ups of all patients, the nearest first. */
export function UpcomingFollowUps({ isShort = false }: { isShort?: boolean }) {
  const list = useServerFn(listUpcoming);
  const { data, error, isPending } = useQuery({
    queryKey: ["upcoming-follow-ups"],
    queryFn: () => list(),
    refetchInterval: 60_000,
  });
  const today = indiaDate(new Date());
  if (isShort) {
    const soon = data?.upcoming.filter((f) => (f.dueOn ?? "") <= addDays(today, SHORT_DAYS)) ?? [];
    const shown = [...(data?.toConfirm ?? []), ...soon];
    if (!shown.length) return null;
    return (
      <section aria-label="Upcoming follow-ups" className="min-w-0 print:hidden">
        <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
          <CalendarHeart className="h-[18px] w-[18px]" aria-hidden />
          <span className="flex-1">Hospital follow-ups, next {SHORT_DAYS} days</span>
          <Link to="/patients" className="text-sm font-normal text-primary hover:underline">
            See all
          </Link>
          <span className="tabular min-w-7 rounded-full bg-surface px-2 py-0.5 text-center text-sm">
            {shown.length}
          </span>
        </h2>
        <List items={shown.slice(0, 8)} today={today} />
      </section>
    );
  }
  if (isPending || error) return <PageState error={error} />;
  if (!data) {
    return (
      <p className="surface-card p-5 text-sm text-muted-foreground">{NEEDS_RETENTION_MIGRATION}</p>
    );
  }
  return (
    <div className="space-y-6">
      {data.toConfirm.length ? (
        <section className="space-y-3">
          <h2 className="px-1.5 font-medium text-warning">
            To confirm: {data.toConfirm.length} found in hospital papers
          </h2>
          <List items={data.toConfirm} today={today} />
        </section>
      ) : null}
      <section className="space-y-3">
        <h2 className="px-1.5 font-medium">Upcoming hospital follow-ups</h2>
        {data.upcoming.length ? (
          <List items={data.upcoming} today={today} />
        ) : (
          <p className="surface-card p-5 text-sm text-muted-foreground">
            None yet. They come from the discharge summaries, once staff confirm them on the
            patient&apos;s page.
          </p>
        )}
      </section>
    </div>
  );
}

function List({ items, today }: { items: UpcomingFollowUp[]; today: string }) {
  return (
    <ul className="surface-card divide-y divide-border px-4">
      {items.map((f) => {
        const isPast = f.dueOn !== null && f.dueOn < today;
        return (
          <li key={f.id}>
            <Link
              to="/case-workspace/$caseNumber"
              params={{ caseNumber: f.leadId }}
              className="group flex min-h-11 items-center gap-4 py-3 text-sm"
            >
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span className="min-w-0">
                    <bdi className="break-words font-medium group-hover:text-primary">{f.name}</bdi>{" "}
                    <span className="text-[13px] text-muted-foreground">{f.leadId}</span>
                  </span>
                  <span className={isPast ? "text-warning" : undefined}>
                    {f.dueOn
                      ? `${isPast ? "Was due " : ""}${dateWithYear(f.dueOn)}`
                      : "No date yet"}
                  </span>
                </span>
                <span className="block break-words text-muted-foreground" dir="auto">
                  {f.sourceLine}
                </span>
                <span className="block text-[13px] text-muted-foreground">
                  {[
                    f.state === "suggested" ? "Confirm or delete it" : null,
                    f.repeatMonths ? repeatLabel(f.repeatMonths) : null,
                    f.isReminded ? "Reminder sent" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
