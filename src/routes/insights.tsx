import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  ChevronRight,
  CircleHelp,
  Clock,
  Lightbulb,
  Loader2,
  MessageSquareQuote,
  Play,
  X,
} from "lucide-react";
import { BrandNotes } from "@/components/common/BrandNotes";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Widget } from "@/components/common/Widget";
import { Badge } from "@/components/ui/badge";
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
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useSaving } from "@/hooks/use-saving";
import {
  ENOUGH_CASES,
  SILENT_DAYS,
  formatMinutes,
  type Insights,
  type Pattern,
  type Timing,
} from "@/lib/insights";
import {
  continueInsightsNow,
  decidePlaybookItem,
  getInsights,
  setInsightsOn,
  startInsightsNow,
  type InsightsPage as PageData,
  type PlaybookItem,
} from "@/lib/insights.functions";
import { NEEDS_GROWTH_MIGRATION } from "@/lib/lead-origin";
import { getMyProfile } from "@/lib/me.functions";

export const Route = createFileRoute("/insights")({
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Patient insights — RiayahOS" },
      { name: "description", content: "What patients ask, what worries them and what helps." },
    ],
  }),
  component: InsightsPage,
});

const KEY = ["insights"];
const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function InsightsPage() {
  const fetchPage = useServerFn(getInsights);
  const start = useServerFn(startInsightsNow);
  const [days, setDays] = useState("30");
  const { data, error } = useQuery({
    queryKey: KEY,
    queryFn: () => fetchPage(),
    refetchInterval: 60_000,
  });
  const starting = useSaving(KEY, () => start({ data: { days: Number(days) } }));
  const isReading = Boolean(data?.current);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Patient insights"
        subtitle="What patients ask, what worries them, and which replies helped. Names stay out: first names only."
        actions={
          data?.isReady ? (
            <>
              <Select value={days} onValueChange={setDays}>
                <SelectTrigger className="h-11 w-36 text-sm sm:h-9" aria-label="Period">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["30", "60", "90", "180"].map((d) => (
                    <SelectItem key={d} value={d}>
                      Last {d} days
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="sm"
                className="h-11 sm:h-9"
                disabled={isReading || starting.isPending}
                onClick={() => starting.mutate()}
              >
                {isReading || starting.isPending ? <Loader2 className="animate-spin" /> : <Play />}{" "}
                Run now
              </Button>
            </>
          ) : null
        }
      />
      {!data || error ? (
        <PageState error={error} />
      ) : !data.isReady ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">{NEEDS_GROWTH_MIGRATION}</p>
      ) : (
        <>
          <Progress page={data} />
          {data.latest?.result ? (
            <Playbook page={data} result={data.latest.result} />
          ) : data.current ? null : (
            <p className="surface-card p-5 text-sm text-muted-foreground">
              Nothing was read yet. Press “Run now”, or wait for Monday 07:00 India time.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Goes on with the run while the page is open; the server does it slowly otherwise. */
function Progress({ page }: { page: PageData }) {
  const step = useServerFn(continueInsightsNow);
  const setOn = useServerFn(setInsightsOn);
  const queryClient = useQueryClient();
  const run = page.current;
  const [isPaused, setIsPaused] = useState(false);
  const stepping = useMutation({
    mutationFn: () => step(),
    onSuccess: async ({ outcome }) => {
      setIsPaused(outcome === "paused" || outcome === "busy");
      await queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: () => setIsPaused(true),
  });
  const { mutate, isPending } = stepping;
  const runId = run?.id;
  useEffect(() => {
    if (!runId || isPending) return;
    // After a pause it asks again now and then: the pause may be over.
    const timer = setTimeout(() => mutate(), isPaused ? 60_000 : 300);
    return () => clearTimeout(timer);
  }, [runId, run?.left, isPending, isPaused, mutate]);
  const switching = useSaving(KEY, (isOn: boolean) => setOn({ data: { isOn } }));
  const latest = page.latest;

  return (
    <section className="surface-card flex flex-wrap items-center gap-x-6 gap-y-3 p-4 text-sm">
      <div className="min-w-0 flex-1 basis-64" aria-live="polite">
        {run ? (
          <>
            <p className="flex items-center gap-2 font-medium">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden />
              {run.left
                ? `Reading: ${run.total - run.left} of ${run.total} conversations`
                : "Counting, and writing draft answers…"}
            </p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {run.note ?? "Leave this page open to finish sooner. It also goes on by itself."}
            </p>
          </>
        ) : latest ? (
          <p>
            <span className="font-medium">
              {date(latest.from)} to {date(latest.to)}:
            </span>{" "}
            {latest.result?.conversations} conversations, {latest.result?.booked} booked.
            {latest.unread ? ` ${latest.unread} could not be read by the AI.` : ""}
          </p>
        ) : (
          <p className="text-muted-foreground">No run yet.</p>
        )}
      </div>
      <Label className="flex min-h-11 items-center gap-3 font-normal sm:min-h-0">
        <Switch
          checked={page.isOn}
          disabled={switching.isPending}
          onCheckedChange={(isOn) => switching.mutate(isOn)}
        />
        Every Monday 07:00 (India)
      </Label>
    </section>
  );
}

function Playbook({ page, result }: { page: PageData; result: Insights }) {
  const waiting = page.playbook.filter((i) => !i.isApproved);
  const approved = page.playbook.filter((i) => i.isApproved);
  return (
    <>
      <section className="surface-card p-5">
        <h2 className="flex items-center gap-2 font-medium">
          <Lightbulb className="h-4 w-4 text-primary" aria-hidden /> Three fixes for this week
        </h2>
        <ol className="mt-3 grid gap-4 md:grid-cols-3">
          {result.fixes.map((fix, i) => (
            <li key={fix.title} className="rounded-2xl bg-secondary/50 p-4 text-sm">
              <p className="font-medium">
                {i + 1}. {fix.title}
              </p>
              <p className="mt-1 text-muted-foreground">{fix.why}</p>
              <p className="mt-2">{fix.todo}</p>
            </li>
          ))}
        </ol>
      </section>

      {page.draftAnswers ? (
        <Link
          to="/settings/agents"
          className="surface-card flex min-h-11 items-center gap-3 p-4 text-sm hover:text-primary"
        >
          <CircleHelp className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="font-medium">
              {page.draftAnswers} draft {page.draftAnswers === 1 ? "answer waits" : "answers wait"}{" "}
              for your check.
            </span>{" "}
            They answer questions that several patients asked.
          </span>
          <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
        </Link>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Widget
          title="Top questions"
          description={`In ${result.read} conversations that were read`}
        >
          <Bars
            items={result.questions.map((q) => ({
              key: q.topic,
              label: q.label,
              count: q.count,
              detail: q.examples.length ? <bdi>“{q.examples.join("”, “")}”</bdi> : null,
            }))}
            empty="No questions found."
          />
        </Widget>
        <Widget
          title="Top worries"
          description="And how many went a step forward within two weeks after our reply"
        >
          <Bars
            items={result.worries.map((w) => ({
              key: w.topic,
              label: w.label,
              count: w.count,
              detail: `We answered ${w.answered}; ${w.forward} went on.`,
            }))}
            empty="No worries found."
          />
        </Widget>
        <Widget
          title="Where patients stopped replying"
          description={`We wrote last, and nothing came for ${SILENT_DAYS} days or more`}
        >
          <Bars
            items={result.stops.map((s) => ({
              key: s.topic,
              label: s.label,
              count: s.count,
              detail: (
                <span className="flex flex-wrap gap-x-3">
                  {s.leads.map((lead) => (
                    <Link
                      key={lead.leadId}
                      to="/case-workspace/$caseNumber"
                      params={{ caseNumber: lead.leadId }}
                      className="inline-flex min-h-11 items-center text-primary underline underline-offset-2 sm:min-h-0"
                    >
                      <bdi>{lead.firstName ?? lead.leadId}</bdi>
                    </Link>
                  ))}
                </span>
              ),
            }))}
            empty="Nobody stopped replying."
          />
        </Widget>
        <Widget title="How fast we answer" description="The middle value: half were faster">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Patients</TableHead>
                <TableHead className="text-right">First answer</TableHead>
                <TableHead className="text-right">Every answer</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TimingRow label="Booked" timing={result.timing.booked} />
              <TimingRow label="Not booked" timing={result.timing.others} />
            </TableBody>
          </Table>
          <p className="mt-3 flex items-start gap-2 text-[13px] text-muted-foreground">
            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> Automatic replies do not
            count.
          </p>
        </Widget>
      </div>
      <section className="surface-card p-5">
        <h2 className="flex items-center gap-2 font-medium">
          <MessageSquareQuote className="h-4 w-4 text-primary" aria-hidden /> Replies that came
          before patients went on
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Approve the good ones. The Reply coach then learns from them, and the Follow-up agent may
          use one in a draft. You still approve every message.
        </p>
        {!page.playbook.length ? (
          <p className="mt-3 text-sm text-muted-foreground">
            None found yet. They appear when a patient went on after your reply to a worry.
          </p>
        ) : null}
        <ul className="mt-2 divide-y divide-border">
          {[...waiting, ...approved].map((item) => (
            <PlaybookCard key={item.id} item={item} />
          ))}
        </ul>
      </section>

      <Patterns title="By country" first="Country" patterns={result.countries} />
      <Patterns title="By condition" first="Condition" patterns={result.conditions} />
      <Patterns title="By ad and source" first="Source" patterns={result.sources} />
    </>
  );
}

function TimingRow({ label, timing }: { label: string; timing: Timing }) {
  return (
    <TableRow>
      <TableCell className="font-medium">
        {label} ({timing.count})
      </TableCell>
      <TableCell className="text-right font-numeric">{formatMinutes(timing.first)}</TableCell>
      <TableCell className="text-right font-numeric">{formatMinutes(timing.usual)}</TableCell>
    </TableRow>
  );
}

function Bars({
  items,
  empty,
}: {
  items: { key: string; label: string; count: number; detail: ReactNode }[];
  empty: string;
}) {
  if (!items.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const most = Math.max(...items.map((i) => i.count));
  return (
    <ul className="space-y-3 text-sm">
      {items.map((item) => (
        <li key={item.key}>
          <div className="flex justify-between gap-3">
            <span className="font-medium">{item.label}</span>
            <span className="font-numeric font-medium">{item.count}</span>
          </div>
          <span
            aria-hidden
            title={`${item.label}: ${item.count}`}
            className="mt-1 block h-2 rounded-r bg-chart-1"
            style={{ width: `${(100 * item.count) / most}%` }}
          />
          {item.detail ? (
            <div className="mt-1 text-[13px] text-muted-foreground">{item.detail}</div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Patterns({
  title,
  first,
  patterns,
}: {
  title: string;
  first: string;
  patterns: Pattern[];
}) {
  return (
    <Widget title={title} description={`Under ${ENOUGH_CASES} cases it is only an early sign.`}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-44">{first}</TableHead>
            <TableHead className="text-right">Cases</TableHead>
            <TableHead className="text-right">Got a quotation</TableHead>
            <TableHead className="text-right">Booked</TableHead>
            <TableHead className="min-w-44">Top question</TableHead>
            <TableHead className="min-w-44">Top worry</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {patterns.map((p) => (
            <TableRow key={p.name}>
              <TableCell className="font-medium">
                <bdi>{p.name}</bdi>{" "}
                {p.isEarly ? (
                  <Badge variant="outline" className="whitespace-nowrap">
                    Early sign
                  </Badge>
                ) : null}
              </TableCell>
              <TableCell className="text-right font-numeric">{p.count}</TableCell>
              <TableCell className="text-right font-numeric">{p.quoted}</TableCell>
              <TableCell className="text-right font-numeric">{p.booked}</TableCell>
              <TableCell>{p.topQuestion ?? "—"}</TableCell>
              <TableCell>{p.topWorry ?? "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Widget>
  );
}

function PlaybookCard({ item }: { item: PlaybookItem }) {
  const decide = useServerFn(decidePlaybookItem);
  const [situation, setSituation] = useState(item.situation);
  const [textAr, setTextAr] = useState(item.textAr);
  const [textEn, setTextEn] = useState(item.textEn);
  const deciding = useSaving(KEY, (decision: "approved" | "dismissed") =>
    decide({ data: { id: item.id, decision, situation, textAr, textEn } }),
  );
  const isChanged =
    situation !== item.situation || textAr !== item.textAr || textEn !== item.textEn;
  return (
    <li className="space-y-3 py-4 last:pb-0">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{item.worry}</span>
        <Badge variant={item.isApproved ? "secondary" : "outline"}>
          {item.isApproved ? "Approved" : "Waits for you"}
        </Badge>
        {item.leadId ? (
          <Link
            to="/case-workspace/$caseNumber"
            params={{ caseNumber: item.leadId }}
            className="inline-flex min-h-11 items-center text-[13px] text-primary underline underline-offset-2 sm:min-h-0"
          >
            {item.leadId}
          </Link>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`when-${item.id}`}>When it fits</Label>
        <Input
          id={`when-${item.id}`}
          value={situation}
          maxLength={300}
          onChange={(e) => setSituation(e.target.value)}
        />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`en-${item.id}`}>English</Label>
          <Textarea
            id={`en-${item.id}`}
            rows={4}
            maxLength={1200}
            value={textEn}
            onChange={(e) => setTextEn(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`ar-${item.id}`}>Arabic</Label>
          <Textarea
            id={`ar-${item.id}`}
            dir="rtl"
            lang="ar"
            rows={4}
            maxLength={1200}
            value={textAr}
            onChange={(e) => setTextAr(e.target.value)}
          />
        </div>
      </div>
      {!item.isApproved || isChanged ? <BrandNotes text={`${textAr}\n${textEn}`} /> : null}
      <div className="flex flex-wrap gap-2">
        {!item.isApproved || isChanged ? (
          <Button
            size="sm"
            className="h-11 sm:h-9"
            disabled={deciding.isPending}
            onClick={() => deciding.mutate("approved")}
          >
            <Check /> {item.isApproved ? "Save" : "Approve"}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          className="h-11 sm:h-9"
          disabled={deciding.isPending}
          onClick={() => deciding.mutate("dismissed")}
        >
          <X /> {item.isApproved ? "Stop using it" : "Not useful"}
        </Button>
      </div>
    </li>
  );
}
