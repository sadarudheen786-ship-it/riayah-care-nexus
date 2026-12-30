import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSaving } from "@/hooks/use-saving";
import {
  NEEDS_PROTOCOL_MIGRATION,
  PROTOCOL_STEPS,
  UPDATE_HOURS,
  duration,
} from "@/lib/complication";
import { getIncidents, reviewIncident } from "@/lib/complication.functions";
import type { Incident } from "@/lib/complication.server";
import { monthLabel } from "@/lib/finance";
import { getMyProfile } from "@/lib/me.functions";

export const Route = createFileRoute("/incidents")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Incident review — RiayahOS" },
      { name: "description", content: "Serious complications, month by month." },
    ],
  }),
  component: IncidentsPage,
});

const KEY = ["incidents"];

function IncidentsPage() {
  const fetchIncidents = useServerFn(getIncidents);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => fetchIncidents() });
  const months = [...new Set(data?.incidents?.map((i) => i.month))];
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Incident review"
        subtitle="Every closed protocol for a serious complication. Read them once a month: how fast were we, and what can be better?"
      />
      {!data ? (
        <PageState error={error} />
      ) : !data.incidents ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">{NEEDS_PROTOCOL_MIGRATION}</p>
      ) : !months.length ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">
          No incidents. A record appears here when a protocol is closed.
        </p>
      ) : (
        months.map((month) => {
          const own = data.incidents!.filter((i) => i.month === month);
          const left = own.filter((i) => !i.reviewedAt).length;
          return (
            <section key={month} className="space-y-3">
              <h2 className="px-1.5 font-medium">
                {monthLabel(month)}{" "}
                <span className="text-[13px] font-normal text-muted-foreground">
                  {own.length} {own.length === 1 ? "incident" : "incidents"}
                  {left ? `, ${left} to review` : ", all reviewed"}
                </span>
              </h2>
              {own.map((incident) => (
                <Record key={incident.id} incident={incident} />
              ))}
            </section>
          );
        })
      )}
    </div>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });

function Record({ incident }: { incident: Incident }) {
  const review = useServerFn(reviewIncident);
  const [note, setNote] = useState(incident.reviewNote ?? "");
  const saving = useSaving(KEY, () => review({ data: { id: incident.id, note } }));
  const after = (minutes: number | null) =>
    minutes === null ? "Not done" : `After ${duration(minutes)}`;
  const isGapLong = incident.longestGapMinutes > UPDATE_HOURS * 60;
  const facts: [string, string, boolean][] = [
    ["Owner called", after(incident.ownerMinutes), incident.ownerMinutes === null],
    ["Doctor or desk contacted", after(incident.doctorMinutes), incident.doctorMinutes === null],
    ["Family informed", after(incident.familyMinutes), incident.familyMinutes === null],
    ["News from the hospital", `${incident.updateCount} written down`, incident.updateCount === 0],
    ["Longest time without news", duration(incident.longestGapMinutes), isGapLong],
  ];
  return (
    <article className="surface-card space-y-4 p-5 text-sm">
      <header>
        <h3 className="font-medium">
          <Link
            to="/case-workspace/$caseNumber"
            params={{ caseNumber: incident.leadId }}
            className="text-primary underline-offset-2 hover:underline"
          >
            {incident.leadId} <bdi>{incident.name}</bdi>
          </Link>
        </h3>
        <p className="text-[13px] text-muted-foreground">
          {when(incident.startedAt)} until {when(incident.closedAt)}, India time
        </p>
      </header>
      <p dir="auto" className="whitespace-pre-line">
        {incident.summary}
      </p>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {facts.map(([label, value, isBad]) => (
          <div key={label}>
            <dt className="text-[13px] text-muted-foreground">{label}</dt>
            <dd className={isBad ? "font-medium text-warning" : "font-medium"}>{value}</dd>
          </div>
        ))}
      </dl>
      {incident.missing.length ? (
        <p className="text-warning">
          Not ticked: {incident.missing.map((step) => PROTOCOL_STEPS[step]).join(", ")}
        </p>
      ) : null}
      <form
        className="space-y-3 border-t border-border pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          saving.mutate();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor={`review-${incident.id}`}>What do we do better next time?</Label>
          <Textarea
            id={`review-${incident.id}`}
            dir="auto"
            rows={2}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            className="h-11 sm:h-9"
            variant={incident.reviewedAt ? "outline" : "default"}
            disabled={saving.isPending}
          >
            {saving.isPending ? <Loader2 className="animate-spin" /> : <CircleCheck />}
            {incident.reviewedAt ? "Save note" : "Mark as reviewed"}
          </Button>
          {incident.reviewedAt ? (
            <span className="text-[13px] text-muted-foreground">
              Reviewed on {when(incident.reviewedAt)}
            </span>
          ) : null}
        </div>
      </form>
    </article>
  );
}
