import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ChevronRight,
  Download,
  Loader2,
  Mail,
  Receipt,
  Send,
  Settings,
  TriangleAlert,
  X,
} from "lucide-react";
import { UnsureNote } from "@/components/agents/MessageDraft";
import { CommissionItem } from "@/components/finance/CommissionItem";
import { SelectField, TextField } from "@/components/finance/fields";
import { InvoiceItem } from "@/components/finance/InvoiceItem";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { StatCard } from "@/components/common/StatCard";
import { Widget } from "@/components/common/Widget";
import { useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  COMMISSION_STATES,
  GROUPS,
  GROUP_KEYS,
  INVOICE_STATES,
  NEEDS_FINANCE_MIGRATION,
  daysSince,
  formatMoney,
  inr,
  reportCsv,
  type CommissionState,
  type Group,
  type InvoiceState,
  type ReportRow,
} from "@/lib/finance";
import { decideCommissionReminder, getFinance, getFinanceReport } from "@/lib/finance.functions";
import type { FinancePage, Reminder } from "@/lib/finance.server";
import { addDays, indiaDate } from "@/lib/india-week";
import { getMyProfile } from "@/lib/me.functions";

export const Route = createFileRoute("/finance")({
  // Finance is admin only. Staff who open the address are sent to the dashboard.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Finance — RiayahOS" },
      { name: "description", content: "Profit, hospital commissions and invoices." },
    ],
  }),
  component: Finance,
});

const BUTTON = "h-11 sm:h-9";

function Finance() {
  const fetchPage = useServerFn(getFinance);
  const { data, error } = useQuery({ queryKey: ["finance"], queryFn: () => fetchPage() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Finance"
        subtitle="Profit, hospital commissions and invoices. Only admins see this page."
        actions={
          <Button asChild variant="outline" size="sm" className={BUTTON}>
            <Link to="/settings/finance">
              <Settings /> Rates and invoice details
            </Link>
          </Button>
        }
      />
      {data === undefined ? (
        <PageState error={error} />
      ) : data === null ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">{NEEDS_FINANCE_MIGRATION}</p>
      ) : (
        <>
          <Overdue page={data} />
          <BillsToEnter page={data} />
          <ReportSection />
          <Commissions page={data} />
          <Invoices page={data} />
        </>
      )}
    </div>
  );
}

/* ---------- what needs the admin ---------- */

function Overdue({ page }: { page: FinancePage }) {
  const today = indiaDate(new Date());
  const overdue = page.commissions
    .filter((c) => c.state === "overdue")
    .sort((a, b) => a.invoicedOn!.localeCompare(b.invoicedOn!));
  if (!overdue.length) return null;
  return (
    <section aria-label="Overdue commissions" className="surface-card space-y-1 p-5">
      <h2 className="flex items-center gap-2 font-medium text-destructive">
        <TriangleAlert className="h-4 w-4" aria-hidden /> Overdue commissions ({overdue.length})
      </h2>
      <ul className="divide-y divide-border text-sm">
        {overdue.map((c) => {
          const reminder = page.reminders.find((r) => r.commissionId === c.id);
          return (
            <li key={c.id} className="space-y-3 py-4">
              <p>
                <span className="font-medium">
                  <bdi>{c.hospital}</bdi> · {formatMoney(c.open, c.currency)}
                </span>
                <span className="block text-[13px] text-muted-foreground">
                  Invoiced {daysSince(c.invoicedOn!, today)} days ago.{" "}
                  <Link
                    to="/case-workspace/$caseNumber"
                    params={{ caseNumber: c.leadId }}
                    className="text-primary underline-offset-2 hover:underline"
                  >
                    {c.leadId} <bdi>{c.patient}</bdi>
                  </Link>
                </span>
              </p>
              {reminder ? (
                <ReminderDraft key={reminder.id} reminder={reminder} />
              ) : (
                <p className="text-[13px] text-muted-foreground">
                  The next reminder is prepared by itself, 30 days after the last one.
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ReminderDraft({ reminder }: { reminder: Reminder }) {
  const decide = useServerFn(decideCommissionReminder);
  const [body, setBody] = useState(reminder.body);
  const deciding = useLeadMutation((send: boolean) =>
    decide({ data: { id: reminder.id, body: send ? body : null } }),
  );
  return (
    <details className="group rounded-xl bg-muted/60 p-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium sm:min-h-8 [&::-webkit-details-marker]:hidden">
        <Mail className="h-4 w-4 text-primary" aria-hidden /> Reminder email to approve
        <ChevronRight className="h-4 w-4 text-muted-foreground group-open:rotate-90" aria-hidden />
      </summary>
      <div className="mt-2 space-y-3">
        {reminder.isUnsure ? <UnsureNote /> : null}
        <p className="text-[13px] text-muted-foreground">
          {reminder.toEmail ? (
            `To ${reminder.toEmail}. Subject: ${reminder.subject}`
          ) : (
            <>
              This hospital has no accounts email.{" "}
              <Link
                to="/settings/hospitals/$hospitalId"
                params={{ hospitalId: reminder.hospitalId }}
                className="text-primary underline underline-offset-2"
              >
                Add it
              </Link>
              , then approve the email.
            </>
          )}
        </p>
        <div className="space-y-1.5">
          <Label htmlFor={`reminder-${reminder.id}`}>Email</Label>
          <Textarea
            id={`reminder-${reminder.id}`}
            rows={12}
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            className={BUTTON}
            disabled={deciding.isPending || !reminder.toEmail || !body.trim()}
            onClick={() => deciding.mutate(true)}
          >
            {deciding.isPending ? <Loader2 className="animate-spin" /> : <Send />} Approve and send
          </Button>
          <Button
            variant="ghost"
            className={BUTTON}
            disabled={deciding.isPending}
            onClick={() => deciding.mutate(false)}
          >
            <X /> Skip
          </Button>
        </div>
      </div>
    </details>
  );
}

function BillsToEnter({ page }: { page: FinancePage }) {
  if (!page.billsToEnter.length) return null;
  return (
    <section aria-label="Final bills to enter" className="surface-card p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <Receipt className="h-4 w-4 text-primary" aria-hidden /> Final bills to enter (
        {page.billsToEnter.length})
      </h2>
      <p className="mt-1 text-[13px] text-muted-foreground">
        The bill is uploaded. Open the patient, then “Money”, and enter the amount.
      </p>
      <ul className="mt-2 divide-y divide-border text-sm">
        {page.billsToEnter.map((lead) => (
          <li key={lead.caseId}>
            <Link
              to="/case-workspace/$caseNumber"
              params={{ caseNumber: lead.leadId }}
              className="flex min-h-11 items-center gap-3 py-2 hover:text-primary"
            >
              <span className="flex-1">
                {lead.leadId} <bdi>{lead.patient}</bdi>
              </span>
              <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- the report ---------- */

const PERIODS = {
  month: "This month",
  quarter: "Last 90 days",
  year: "This year",
} as const;

function periodOf(key: keyof typeof PERIODS) {
  const to = indiaDate(new Date());
  if (key === "month") return { from: `${to.slice(0, 7)}-01`, to };
  return { from: key === "year" ? `${to.slice(0, 4)}-01-01` : addDays(to, -89), to };
}

function ReportSection() {
  const fetchReport = useServerFn(getFinanceReport);
  const [period, setPeriod] = useState(() => periodOf("year"));
  const [group, setGroup] = useState<Group>("month");
  const isPeriod = Boolean(period.from && period.to && period.from <= period.to);
  const { data, error, isFetching } = useQuery({
    queryKey: ["finance", "report", period, group],
    queryFn: async () => ({
      report: await fetchReport({ data: { ...period, group } }),
      // The rows belong to this group, also while the next one is loading.
      group,
    }),
    enabled: isPeriod,
    placeholderData: keepPreviousData,
  });
  const download = () => {
    if (!data) return;
    const url = URL.createObjectURL(
      new Blob([reportCsv(data.report, data.group)], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `RiayahCare-profit-by-${data.group}-${period.from}-to-${period.to}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const total = data?.report.total;
  return (
    <section aria-label="Profit" className="space-y-4">
      <div className="surface-card flex flex-wrap items-end gap-3 p-4">
        <TextField
          label="From"
          type="date"
          className="w-40"
          max={period.to}
          value={period.from}
          onChange={(e) => setPeriod({ ...period, from: e.target.value })}
        />
        <TextField
          label="To"
          type="date"
          className="w-40"
          min={period.from}
          value={period.to}
          onChange={(e) => setPeriod({ ...period, to: e.target.value })}
        />
        <div role="group" aria-label="Period" className="flex flex-wrap gap-1">
          {(Object.keys(PERIODS) as (keyof typeof PERIODS)[]).map((key) => {
            const own = periodOf(key);
            const isOn = own.from === period.from && own.to === period.to;
            return (
              <Button
                key={key}
                size="sm"
                variant={isOn ? "secondary" : "ghost"}
                aria-pressed={isOn}
                className="h-11 px-3 sm:h-9"
                onClick={() => setPeriod(own)}
              >
                {PERIODS[key]}
              </Button>
            );
          })}
        </div>
        <SelectField
          label="Show by"
          className="w-44"
          value={group}
          onChange={(e) => setGroup(e.target.value as Group)}
        >
          {GROUP_KEYS.map((key) => (
            <option key={key} value={key}>
              {GROUPS[key]}
            </option>
          ))}
        </SelectField>
        <Button variant="outline" className={BUTTON} disabled={!data} onClick={download}>
          <Download /> CSV
        </Button>
        {isFetching && data ? (
          <Loader2
            className="mb-2.5 h-4 w-4 animate-spin text-muted-foreground"
            aria-label="Loading"
          />
        ) : null}
      </div>
      {!isPeriod ? (
        <p className="text-sm text-destructive">Choose a start and an end date.</p>
      ) : !data || !total || error ? (
        <PageState error={error} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Profit" value={inr(total.profit)} tone="success" />
            <StatCard label="Expected profit" value={inr(total.expectedProfit)} />
            <StatCard
              label="Ad spend"
              value={total.adSpend === null ? "—" : inr(total.adSpend)}
              tone="info"
            />
            <StatCard
              label="Profit after ads"
              value={total.afterAds === null ? "—" : inr(total.afterAds)}
              tone="success"
            />
          </div>
          {data.report.adNote ? (
            <p className="surface-card p-4 text-sm text-warning">{data.report.adNote}</p>
          ) : null}
          <Widget
            title={`Profit by ${GROUPS[data.group].toLowerCase()}`}
            description="Profit is the service fee plus the commission received, minus the expenses, without tax. Each amount counts on its own day: the fee when it was agreed, the commission when it came."
          >
            <ReportTable
              group={data.group}
              rows={data.report.rows}
              total={data.report.total}
              hasAds={data.group === "month" || data.group === "source"}
            />
          </Widget>
        </>
      )}
    </section>
  );
}

function ReportTable({
  group,
  rows,
  total,
  hasAds,
}: {
  group: Group;
  rows: ReportRow[];
  total: ReportRow;
  hasAds: boolean;
}) {
  if (!rows.length) {
    return <p className="text-sm text-muted-foreground">Nothing was entered for this period.</p>;
  }
  const cells = (r: ReportRow) => [
    String(r.cases),
    inr(r.fee),
    inr(r.received),
    inr(r.expenses),
    inr(r.profit),
    inr(r.expectedProfit),
    ...(hasAds ? [r.adSpend === null ? "—" : inr(r.adSpend)] : []),
    ...(hasAds ? [r.afterAds === null ? "—" : inr(r.afterAds)] : []),
  ];
  const heads = [
    "Patients",
    "Fees",
    "Commission received",
    "Expenses",
    "Profit",
    "Expected profit",
    ...(hasAds ? ["Ad spend", "After ads"] : []),
  ];
  const number = "whitespace-nowrap text-right font-numeric";
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{GROUPS[group]}</TableHead>
          {heads.map((h) => (
            <TableHead key={h} className="whitespace-nowrap text-right">
              {h}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell className="min-w-40 font-medium">
              <bdi>{r.label}</bdi>
            </TableCell>
            {cells(r).map((value, i) => (
              <TableCell key={heads[i]} className={number}>
                {value}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell>Total</TableCell>
          {cells(total).map((value, i) => (
            <TableCell key={heads[i]} className={number}>
              {value}
            </TableCell>
          ))}
        </TableRow>
      </TableFooter>
    </Table>
  );
}

/* ---------- the lists ---------- */

const PAGE = 10;

/** A list with a filter by state, ten at a time. */
function StateList<T extends { id: string; state: S }, S extends string>({
  title,
  empty,
  items,
  states,
  render,
}: {
  title: string;
  empty: string;
  items: T[];
  states: Record<S, string>;
  render: (item: T) => React.ReactNode;
}) {
  const [state, setState] = useState("");
  const [count, setCount] = useState(PAGE);
  const found = state ? items.filter((i) => i.state === state) : items;
  return (
    <Widget
      title={`${title} (${items.length})`}
      actions={
        items.length ? (
          <select
            aria-label={`Show ${title.toLowerCase()}`}
            className="h-11 rounded-md border border-input bg-background px-3 text-sm sm:h-9"
            value={state}
            onChange={(e) => setState(e.target.value)}
          >
            <option value="">All</option>
            {(Object.keys(states) as S[]).map((key) => (
              <option key={key} value={key}>
                {states[key]} ({items.filter((i) => i.state === key).length})
              </option>
            ))}
          </select>
        ) : null
      }
    >
      {found.length ? (
        <ul className="divide-y divide-border">{found.slice(0, count).map(render)}</ul>
      ) : (
        <p className="text-sm text-muted-foreground">{items.length ? "None." : empty}</p>
      )}
      {found.length > count ? (
        <Button variant="ghost" className="mt-2 w-full" onClick={() => setCount(count + PAGE)}>
          Show more ({found.length - count} left)
        </Button>
      ) : null}
    </Widget>
  );
}

const Commissions = ({ page }: { page: FinancePage }) => (
  <StateList<FinancePage["commissions"][number], CommissionState>
    title="Commissions"
    empty="None yet. A commission starts when you enter a patient's final bill."
    items={page.commissions}
    states={COMMISSION_STATES}
    render={(item) => <CommissionItem key={item.id} item={item} withLead />}
  />
);

const Invoices = ({ page }: { page: FinancePage }) => (
  <StateList<FinancePage["invoices"][number], InvoiceState>
    title="Invoices"
    empty="None yet. Make one from a patient's page, under “Money”."
    items={page.invoices}
    states={INVOICE_STATES}
    render={(invoice) => <InvoiceItem key={invoice.id} invoice={invoice} withLead />}
  />
);
