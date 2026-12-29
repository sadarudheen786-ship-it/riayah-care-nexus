import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CircleDollarSign,
  Loader2,
  Mail,
  Megaphone,
  ShieldCheck,
  TrendingDown,
} from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { ServiceScores } from "@/components/ServiceScores";
import { StatCard } from "@/components/common/StatCard";
import { Widget } from "@/components/common/Widget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useSaving } from "@/hooks/use-saving";
import {
  ENOUGH_LEADS,
  FUNNEL_STEPS,
  money,
  trustLine,
  type AdCurrency,
  type Funnel,
  type FunnelRow,
} from "@/lib/funnel";
import { getFunnel, sendFunnelEmailNow, type Choice } from "@/lib/funnel.functions";
import { addDays, indiaDate } from "@/lib/india-week";
import { LEAD_SOURCES, NEEDS_GROWTH_MIGRATION, SOURCE_LABELS } from "@/lib/lead-origin";
import { getMyProfile } from "@/lib/me.functions";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/funnel")({
  // Admin only, because of the costs. The server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Funnel — RiayahOS" },
      { name: "description", content: "How far leads get, what ads cost and why leads are lost." },
    ],
  }),
  component: FunnelPage,
});

const PRESETS = [30, 90, 365];
const lastDays = (days: number) => {
  const to = indiaDate(new Date());
  return { from: addDays(to, 1 - days), to };
};
const ALL = "all";

function FunnelPage() {
  const fetchFunnel = useServerFn(getFunnel);
  const sendEmail = useServerFn(sendFunnelEmailNow);
  const [period, setPeriod] = useState(() => lastDays(PRESETS[1]));
  const [country, setCountry] = useState<string | null>(null);
  const [ad, setAd] = useState<string | null>(null);
  const [coordinator, setCoordinator] = useState<string | null>(null);
  const isPeriod = Boolean(period.from && period.to && period.from <= period.to);
  const { data, error, isFetching } = useQuery({
    queryKey: ["funnel", period, country, ad, coordinator],
    queryFn: () => fetchFunnel({ data: { period, country, ad, coordinator } }),
    placeholderData: keepPreviousData,
    enabled: isPeriod,
  });
  const sending = useSaving(["funnel"], () => sendEmail());

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Funnel"
        subtitle="The leads that came in during a period, and how far they are by now."
        actions={
          <>
            <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
              <Link to="/settings/ads">
                <Megaphone /> Ad costs
              </Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-11 sm:h-9"
              disabled={sending.isPending}
              onClick={() => sending.mutate()}
            >
              {sending.isPending ? <Loader2 className="animate-spin" /> : <Mail />} Email me the
              week
            </Button>
          </>
        }
      />

      <section aria-label="Filters" className="surface-card flex flex-wrap items-end gap-3 p-4">
        <DateField
          id="funnel-from"
          label="From"
          value={period.from}
          max={period.to}
          onChange={(from) => setPeriod({ ...period, from })}
        />
        <DateField
          id="funnel-to"
          label="To"
          value={period.to}
          min={period.from}
          onChange={(to) => setPeriod({ ...period, to })}
        />
        <div role="group" aria-label="Period" className="flex gap-1">
          {PRESETS.map((days) => {
            const isOn = lastDays(days).from === period.from && lastDays(days).to === period.to;
            return (
              <Button
                key={days}
                size="sm"
                variant={isOn ? "secondary" : "ghost"}
                aria-pressed={isOn}
                className="h-11 px-3 sm:h-9"
                onClick={() => setPeriod(lastDays(days))}
              >
                {days === 365 ? "1 year" : `${days} days`}
              </Button>
            );
          })}
        </div>
        <Filter
          label="Country"
          every="All countries"
          value={country}
          onChange={setCountry}
          choices={(data?.countries ?? []).map((c) => ({ value: c, label: c }))}
        />
        <Filter
          label="Ad or source"
          every="All ads and sources"
          value={ad}
          onChange={setAd}
          choices={[
            ...(data?.ads ?? []),
            { value: "source:ad", label: "All ads" },
            ...LEAD_SOURCES.filter((source) => source !== "ad").map((source) => ({
              value: `source:${source}`,
              label: SOURCE_LABELS[source],
            })),
          ]}
        />
        <Filter
          label="Coordinator"
          every="All coordinators"
          value={coordinator}
          onChange={setCoordinator}
          choices={data?.coordinators ?? []}
        />
        {isFetching && data ? (
          <Loader2
            className="mb-2.5 h-4 w-4 animate-spin text-muted-foreground"
            aria-label="Loading"
          />
        ) : null}
      </section>

      {!isPeriod ? (
        <p className="text-sm text-destructive">Choose a start and an end date.</p>
      ) : !data || error ? (
        <PageState error={error} />
      ) : (
        <>
          {!data.hasSpendTable ? (
            <p className="surface-card p-4 text-sm text-muted-foreground">
              Ad costs: {NEEDS_GROWTH_MIGRATION}
            </p>
          ) : null}
          <Steps funnel={data.funnel} />
          <CostTiles funnel={data.funnel} currency={data.currency} />
          <div className="grid grid-cols-1 items-start gap-6">
            <Widget
              title="By ad and source"
              description="Cost per lead counts only the leads that came from ads, also those through the second opinion page."
            >
              <Rows
                rows={data.funnel.ads}
                first="Ad or source"
                currency={data.currency}
                empty="No leads in this period."
              />
            </Widget>
            <LostReasons funnel={data.funnel} />
          </div>
          <Widget title="By week" description="The week in which the lead came in, India time.">
            <Rows
              rows={data.funnel.weeks}
              first="Week"
              currency={data.currency}
              empty="No weeks."
            />
          </Widget>
          <ServiceScores period={period} />
        </>
      )}
    </div>
  );
}

function DateField(props: {
  id: string;
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
}) {
  const { id, label, onChange, ...input } = props;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="date"
        className="h-11 w-40 sm:h-9"
        {...input}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function Filter({
  label,
  every,
  value,
  choices,
  onChange,
}: {
  label: string;
  every: string;
  value: string | null;
  choices: Choice[];
  onChange: (value: string | null) => void;
}) {
  // What was chosen stays in the list, also when this period has none of it.
  const shown =
    value && !choices.some((c) => c.value === value)
      ? [...choices, { value, label: value.replace(/^\w+:/, "") }]
      : choices;
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? null : v)}>
        <SelectTrigger className="h-11 w-52 text-sm sm:h-9" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{every}</SelectItem>
          {shown.map((c) => (
            <SelectItem key={c.value} value={c.value}>
              <bdi>{c.label}</bdi>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Steps({ funnel }: { funnel: Funnel }) {
  const { counts, rates, biggestDrop } = funnel;
  const most = Math.max(counts[0], 1);
  return (
    <Widget
      title="From lead to travel"
      description="The percentage says how many went on from the step before. New leads are still on their way."
    >
      <ol className="space-y-3">
        {FUNNEL_STEPS.map((label, i) => {
          const isDrop = biggestDrop === i;
          return (
            <li
              key={label}
              className={cn(
                "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 rounded-xl px-3 py-2 md:grid-cols-[11rem_minmax(0,1fr)_11rem]",
                isDrop && "bg-warning-soft",
              )}
            >
              <span className="text-sm font-medium">{label}</span>
              <span className="order-last col-span-2 h-6 md:order-none md:col-span-1" aria-hidden>
                <span
                  title={`${label}: ${counts[i]}`}
                  className="block h-full min-w-0.5 rounded-r bg-chart-1"
                  style={{ width: `${(100 * counts[i]) / most}%` }}
                />
              </span>
              <span className="flex items-baseline justify-end gap-3 whitespace-nowrap">
                <span className="font-numeric text-xl font-medium">{counts[i]}</span>
                <span className="w-24 text-right text-[13px] text-muted-foreground">
                  {rates[i] === null ? "" : `${rates[i]}% go on`}
                </span>
              </span>
              {isDrop ? (
                <span className="col-span-full flex items-center gap-1.5 text-[13px] font-medium text-warning">
                  <TrendingDown className="h-4 w-4 shrink-0" aria-hidden /> Biggest drop: most leads
                  stop between “{FUNNEL_STEPS[i - 1]}” and “{label}”.
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
      {biggestDrop === null ? (
        <p className="mt-3 text-[13px] text-muted-foreground">
          The biggest drop is shown once a step has at least {ENOUGH_LEADS} leads.
        </p>
      ) : null}
      <p className="mt-3 flex items-start gap-2 border-t border-border pt-3 text-sm">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
        {trustLine(funnel.trust)}
      </p>
    </Widget>
  );
}

function CostTiles({ funnel, currency }: { funnel: Funnel; currency: AdCurrency }) {
  const { costs, costNote } = funnel;
  if (!costs) {
    return (
      <p className="surface-card flex items-start gap-3 p-4 text-sm text-muted-foreground">
        <CircleDollarSign className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span>
          {costNote}{" "}
          <Link to="/settings/ads" className="text-primary underline underline-offset-2">
            Enter ad costs
          </Link>
        </span>
      </p>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
      <StatCard label="Ad spend" value={money(costs.spend, currency)} />
      <StatCard label="Cost per lead from ads" value={money(costs.perLead, currency)} />
      <StatCard label="Cost per report received" value={money(costs.perReport, currency)} />
      <StatCard label="Cost per booked patient" value={money(costs.perBooked, currency)} />
    </div>
  );
}

function Rows({
  rows,
  first,
  currency,
  empty,
}: {
  rows: FunnelRow[];
  first: string;
  currency: AdCurrency;
  empty: string;
}) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const hasCosts = rows.some((r) => r.costs);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="min-w-40">{first}</TableHead>
          {FUNNEL_STEPS.map((step) => (
            <TableHead key={step} className="text-right">
              {step}
            </TableHead>
          ))}
          {hasCosts ? (
            <>
              <TableHead className="text-right">Spend</TableHead>
              <TableHead className="text-right">Per lead</TableHead>
              <TableHead className="text-right">Per report</TableHead>
              <TableHead className="text-right">Per booked</TableHead>
            </>
          ) : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell className="font-medium">
              <bdi>{r.label}</bdi>
            </TableCell>
            {r.counts.map((count, i) => (
              <TableCell key={FUNNEL_STEPS[i]} className="text-right font-numeric tabular-nums">
                {count}
              </TableCell>
            ))}
            {hasCosts
              ? [r.costs?.spend, r.costs?.perLead, r.costs?.perReport, r.costs?.perBooked].map(
                  (amount, i) => (
                    <TableCell
                      key={i}
                      className="whitespace-nowrap text-right font-numeric tabular-nums"
                    >
                      {money(amount ?? null, currency)}
                    </TableCell>
                  ),
                )
              : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function LostReasons({ funnel }: { funnel: Funnel }) {
  const most = Math.max(...funnel.lost.map((l) => l.count), 1);
  return (
    <Widget title="Why leads were lost" description={`${funnel.lostTotal} lost in this period`}>
      {funnel.lost.length ? (
        <ul className="space-y-3 text-sm">
          {funnel.lost.map((l) => (
            <li key={l.reason}>
              <div className="flex justify-between gap-3">
                <span>{l.label}</span>
                <span className="font-numeric font-medium">{l.count}</span>
              </div>
              <span
                aria-hidden
                title={`${l.label}: ${l.count}`}
                className="mt-1 block h-2 rounded-r bg-chart-1"
                style={{ width: `${(100 * l.count) / most}%` }}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No lost leads.</p>
      )}
    </Widget>
  );
}
