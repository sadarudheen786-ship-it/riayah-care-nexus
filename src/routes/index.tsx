import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo } from "react";
import { formatDistanceToNow } from "date-fns";
import {
  AlertTriangle,
  CalendarClock,
  Inbox,
  MessageSquareQuote,
  RefreshCw,
  UserPlus,
  Users,
} from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { StatCard } from "@/components/common/StatCard";
import { Widget } from "@/components/common/Widget";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { countryFlag } from "@/lib/flags";
import { cn } from "@/lib/utils";
import { getDashboardOverview } from "@/lib/dashboard.functions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Dashboard — RiayahOS" },
      {
        name: "description",
        content:
          "Live overview of RiayahCare leads, active cases, hospital opinions and follow-ups.",
      },
    ],
  }),
  component: Dashboard,
});

const CARD_LINK =
  "block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&>*]:h-full";

/** `dayKey` is a local `Date#toDateString()` value, e.g. "Fri Dec 18 2026". */
function endOfDayIso(dayKey: string): string {
  const d = new Date(dayKey);
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

function EmptyState({
  icon: Icon,
  title,
  hint,
}: {
  icon: typeof Inbox;
  title: string;
  hint: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <div className="grid h-10 w-10 place-items-center rounded-xl bg-muted text-muted-foreground">
        <Icon className="h-5 w-5" />
      </div>
      <div className="text-sm font-medium text-foreground">{title}</div>
      <p className="max-w-xs text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function Dashboard() {
  const fetchOverview = useServerFn(getDashboardOverview);
  // Recompute "end of today" per calendar day so the due-today bucket follows the user's clock.
  const dayKey = new Date().toDateString();
  const dayEnd = useMemo(() => endOfDayIso(dayKey), [dayKey]);

  const overview = useQuery({
    queryKey: ["dashboard-overview", dayKey],
    queryFn: () => fetchOverview({ data: { dayEnd } }),
    refetchInterval: 60_000,
  });

  const data = overview.data;
  const k = data?.kpis;
  const loading = overview.isLoading;
  const num = (n: number | undefined) => (loading || n === undefined ? "—" : n.toLocaleString());
  const maxPipeline = Math.max(1, ...(data?.pipeline ?? []).map((p) => p.count));
  const pipelineTotal = (data?.pipeline ?? []).reduce((sum, p) => sum + p.count, 0);

  return (
    <>
      <PageHeader
        eyebrow="Overview"
        title="Operations Dashboard"
        subtitle="Live numbers from RiayahOS: leads, active cases, hospital opinions and follow-ups."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void overview.refetch()}
              disabled={overview.isFetching}
            >
              <RefreshCw className={cn("h-4 w-4", overview.isFetching && "animate-spin")} /> Refresh
            </Button>
            <Button size="sm" asChild>
              <Link to="/leads">
                <UserPlus className="h-4 w-4" /> Leads
              </Link>
            </Button>
          </>
        }
      />

      {overview.isError && (
        <div className="mb-6 flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          The dashboard couldn't load. Check your connection and try Refresh.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link to="/leads" search={{ filter: "active_leads" }} className={CARD_LINK}>
          <StatCard
            label="Active Leads"
            value={num(k?.activeLeads)}
            hint="open enquiries before confirmation"
            icon={UserPlus}
            tone="primary"
          />
        </Link>
        <Link to="/leads" search={{ filter: "active_cases" }} className={CARD_LINK}>
          <StatCard
            label="Active Cases"
            value={num(k?.activeCases)}
            hint="confirmed patients in the journey"
            icon={Users}
            tone="info"
          />
        </Link>
        <Link to="/leads" search={{ filter: "with_hospital" }} className={CARD_LINK}>
          <StatCard
            label="Opinions Pending"
            value={num(k?.opinionsPending)}
            hint="awaiting a hospital reply"
            icon={MessageSquareQuote}
            tone="accent"
          />
        </Link>
        <Link to="/follow-ups" className={CARD_LINK}>
          <StatCard
            label="Follow-ups Due Today"
            value={num(k?.followUpsDueToday)}
            hint={
              loading || !k
                ? "overdue: —"
                : k.followUpsOverdue > 0
                  ? `${k.followUpsOverdue.toLocaleString()} overdue`
                  : "none overdue"
            }
            icon={CalendarClock}
            tone={k && k.followUpsOverdue > 0 ? "warning" : "success"}
          />
        </Link>
      </div>

      <div className="mt-6 grid gap-4 xl:grid-cols-3">
        <Widget
          title="Patient Pipeline"
          description="Open leads and cases by journey stage"
          className="xl:col-span-2"
          actions={
            <Button variant="ghost" size="sm" asChild>
              <Link to="/leads">Open leads</Link>
            </Button>
          }
        >
          {loading ? (
            <div className="space-y-5">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-full" />
              ))}
            </div>
          ) : pipelineTotal === 0 ? (
            <EmptyState
              icon={Inbox}
              title="No open leads or cases yet"
              hint="New enquiries from WhatsApp, Meta, the website and n8n will appear here."
            />
          ) : (
            <div className="space-y-5">
              {(data?.pipeline ?? []).map((row) => (
                <div key={row.key}>
                  <div className="mb-1.5 flex items-center justify-between text-sm">
                    <span className="font-medium text-foreground">{row.label}</span>
                    <span className="font-numeric text-muted-foreground">{row.count}</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all duration-700"
                      style={{ width: `${(row.count / maxPipeline) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Widget>

        <Widget
          title="Follow-ups Needing Action"
          description="Overdue and due today"
          contentClassName="p-0"
          actions={
            <Button variant="ghost" size="sm" asChild>
              <Link to="/follow-ups">View all</Link>
            </Button>
          }
        >
          {loading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : (data?.followUps ?? []).length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title="Nothing due today"
              hint="No follow-ups are overdue or scheduled for the rest of today."
            />
          ) : (
            <ul className="divide-y divide-border">
              {(data?.followUps ?? []).map((f) => (
                <li key={f.id} className="flex items-start gap-3 px-5 py-3">
                  <span aria-hidden className="mt-0.5 text-base leading-none">
                    {f.country ? countryFlag(f.country) : "🏳️"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-foreground">
                      {f.patientName}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {[f.purpose, f.channel].filter(Boolean).join(" · ") || "Follow-up"}
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    className={cn(
                      "h-5 shrink-0 px-2 text-[11px] font-semibold",
                      f.bucket === "overdue"
                        ? "border-destructive/20 bg-destructive/10 text-destructive"
                        : "border-warning/30 bg-warning/10 text-warning",
                    )}
                  >
                    {f.bucket === "overdue"
                      ? `${formatDistanceToNow(new Date(f.dueAt))} late`
                      : new Date(f.dueAt).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Widget>
      </div>

      <div className="mt-6">
        <Widget
          title="Newest Leads"
          description="Most recent open enquiries"
          contentClassName="p-0"
          actions={
            <Button variant="ghost" size="sm" asChild>
              <Link to="/leads">See all</Link>
            </Button>
          }
        >
          {loading ? (
            <div className="space-y-3 p-5">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : (data?.recentLeads ?? []).length === 0 ? (
            <EmptyState
              icon={Inbox}
              title="No open leads"
              hint="When a new enquiry arrives it will show up here."
            />
          ) : (
            <ul className="divide-y divide-border">
              {(data?.recentLeads ?? []).map((lead) => (
                <li key={lead.caseId} className="flex items-center gap-3 px-5 py-3">
                  <span aria-hidden className="text-base leading-none">
                    {lead.country ? countryFlag(lead.country) : "🏳️"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-foreground">
                      {lead.patientName}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {[lead.caseNumber, lead.country, lead.source?.replace(/_/g, " ")]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatDistanceToNow(new Date(lead.createdAt), { addSuffix: true })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Widget>
      </div>
    </>
  );
}
