import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, CircleCheck, CircleX, Loader2, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Widget } from "@/components/common/Widget";
import { Button } from "@/components/ui/button";
import { useSaving } from "@/hooks/use-saving";
import { shortDate } from "@/lib/india-week";
import { getMyProfile } from "@/lib/me.functions";
import { CHECKS, KEEP_DAYS, sizeText, timeInIndia } from "@/lib/system-health";
import { checkNow, getHealth } from "@/lib/system-health.functions";
import type { BackupNight, HealthPage } from "@/lib/system-health.server";
import { NEEDS_INTELLIGENCE_MIGRATION } from "@/lib/weekly-review";

export const Route = createFileRoute("/settings_/health")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "System health — Settings — RiayahOS" },
      { name: "description", content: "The hourly checks and the nightly backup." },
    ],
  }),
  component: SystemHealth,
});

const KEY = ["system-health"];

function SystemHealth() {
  const load = useServerFn(getHealth);
  const check = useServerFn(checkNow);
  const { data, error } = useQuery({
    queryKey: KEY,
    queryFn: () => load(),
    refetchInterval: 60_000,
  });
  const checking = useSaving(KEY, () => check());
  const page = data?.page;
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="System health"
        subtitle="Checked every hour. You get one email when something stops working, and one when it works again."
        actions={
          <>
            <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
              <Link to="/settings">
                <ArrowLeft /> Settings
              </Link>
            </Button>
            {page ? (
              <Button
                size="sm"
                className="h-11 sm:h-9"
                disabled={checking.isPending}
                onClick={() => checking.mutate()}
              >
                {checking.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check
                now
              </Button>
            ) : null}
          </>
        }
      />
      {!data ? (
        <PageState error={error} />
      ) : !page ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">
          {NEEDS_INTELLIGENCE_MIGRATION}
        </p>
      ) : (
        <>
          <Checks checks={page.checks} />
          <Backups page={page} />
        </>
      )}
    </div>
  );
}

function State({
  isOk,
  ok = "Works",
  bad = "Problem",
}: {
  isOk: boolean;
  ok?: string;
  bad?: string;
}) {
  return isOk ? (
    <span className="flex shrink-0 items-center gap-1.5 font-medium text-success">
      <CircleCheck className="h-4 w-4" aria-hidden /> {ok}
    </span>
  ) : (
    <span className="flex shrink-0 items-center gap-1.5 font-medium text-destructive">
      <CircleX className="h-4 w-4" aria-hidden /> {bad}
    </span>
  );
}

function Checks({ checks }: { checks: HealthPage["checks"] }) {
  return (
    <Widget
      title="Checks"
      description={checks.length ? `Last check: ${timeInIndia(checks[0].checkedAt)}` : undefined}
    >
      {checks.length ? (
        <ul className="divide-y divide-border">
          {checks.map((c) => (
            <li key={c.name} className="flex items-start justify-between gap-4 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{CHECKS[c.name]}</p>
                <p className="break-words text-muted-foreground">
                  {c.note}
                  {c.isOk ? "" : ` Problem since ${timeInIndia(c.since)}.`}
                </p>
              </div>
              <State isOk={c.isOk} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          The first check runs within an hour. Or use “Check now”.
        </p>
      )}
    </Widget>
  );
}

function Backups({ page }: { page: HealthPage }) {
  const last = page.backups.find((b) => b.status === "ok" || b.status === "failed");
  return (
    <Widget
      title="Nightly backup"
      description={`Between 02:00 and 06:00 India time the main tables are saved in a private place at Cloudflare. ${KEEP_DAYS} days are kept. Files such as reports and PDFs are not in it.`}
    >
      {!page.hasBackupPlace ? (
        <p className="rounded-xl bg-warning-soft p-4 text-sm">
          The backup is not running yet. Switch on R2 in your Cloudflare account first, then ask for
          the bucket to be connected.
        </p>
      ) : !page.backups.length ? (
        <p className="text-sm text-muted-foreground">The first backup is made tonight.</p>
      ) : null}
      {last ? <LastBackup night={last} /> : null}
      {page.backups.length ? (
        <ul className="mt-4 divide-y divide-border border-t border-border">
          {page.backups.map((night) => (
            <li key={night.day} className="flex justify-between gap-4 py-2.5 text-sm">
              <span className="min-w-0">
                {shortDate(night.day)}{" "}
                <span className="text-muted-foreground">
                  {night.tables} tables, {night.rows.toLocaleString("en-GB")} rows,{" "}
                  {sizeText(night.bytes)}
                </span>
              </span>
              {night.status === "ok" || night.status === "failed" ? (
                <State isOk={night.status === "ok"} ok="Good" bad="Failed" />
              ) : (
                <span className="shrink-0 text-muted-foreground">Not finished</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </Widget>
  );
}

function LastBackup({ night }: { night: BackupNight }) {
  const isOk = night.status === "ok";
  const facts: [string, string][] = [
    ["Last backup", night.finishedAt ? timeInIndia(night.finishedAt) : shortDate(night.day)],
    ["Size", sizeText(night.bytes)],
    [
      "Test restore",
      isOk
        ? `Good: all ${night.restored.toLocaleString("en-GB")} rows came back`
        : `Failed. ${night.note ?? ""}`,
    ],
  ];
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt className="text-[13px] text-muted-foreground">{label}</dt>
          <dd className="font-medium">{value}</dd>
        </div>
      ))}
      {isOk && night.note ? <p className="text-warning sm:col-span-3">{night.note}</p> : null}
    </dl>
  );
}
