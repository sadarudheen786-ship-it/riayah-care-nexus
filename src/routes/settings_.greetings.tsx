import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowLeft,
  CalendarDays,
  CheckCheck,
  ChevronRight,
  Gift,
  Loader2,
  MessageSquareText,
  Plus,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { BrandNotes } from "@/components/common/BrandNotes";
import { CopyButton } from "@/components/common/CopyButton";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSaving } from "@/hooks/use-saving";
import {
  decideGreetingBatch,
  getGreetings,
  removeFromBatch,
  saveSpecialDays,
  saveTemplateState,
} from "@/lib/greetings.functions";
import type { Greeting, GreetingBatch } from "@/lib/greetings.server";
import { indiaDate } from "@/lib/india-week";
import { getMyProfile } from "@/lib/me.functions";
import {
  COUNTRY_KEYS,
  MOVING_DAYS,
  NEEDS_RETENTION_MIGRATION,
  PREPARE_DAYS,
  TEMPLATES,
  TEMPLATE_KEYS,
  dateWithYear,
  specialDaysProblem,
  type Country,
  type SpecialDays,
  type TemplateKey,
  type TemplateState,
  type TemplateStates,
} from "@/lib/retention";

export const Route = createFileRoute("/settings_/greetings")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Greetings — Settings — RiayahOS" },
      { name: "description", content: "Special days, greetings to approve, message templates." },
    ],
  }),
  component: GreetingsSettings,
});

const KEY = ["greetings"];
const SELECT = "h-11 w-full rounded-md border border-input bg-background px-3 text-sm sm:h-9";

function GreetingsSettings() {
  const fetchPage = useServerFn(getGreetings);
  const { data, error } = useQuery({
    queryKey: KEY,
    queryFn: () => fetchPage(),
    refetchInterval: 60_000,
  });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Greetings and message templates"
        subtitle={`Greetings are prepared ${PREPARE_DAYS} days before each day. Nothing goes out before you approve the batch.`}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to="/settings">
              <ArrowLeft /> Settings
            </Link>
          </Button>
        }
      />
      {!data ? (
        <PageState error={error} />
      ) : !data.batches ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">
          {NEEDS_RETENTION_MIGRATION}
        </p>
      ) : (
        <>
          <Batches batches={data.batches} />
          <Dates key={JSON.stringify(data.days)} saved={data.days} />
          <Templates states={data.templates} />
        </>
      )}
    </div>
  );
}

/* ---------- the batches ---------- */

function Batches({ batches }: { batches: GreetingBatch[] }) {
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 px-1.5 font-medium">
        <Gift className="h-4 w-4 text-primary" aria-hidden /> Greetings
      </h2>
      {batches.length ? (
        batches.map((batch) => <Batch key={batch.id} batch={batch} />)
      ) : (
        <p className="surface-card p-5 text-sm text-muted-foreground">
          Nothing to approve now. Enter the dates below: the messages are prepared by themselves.
        </p>
      )}
    </section>
  );
}

const BATCH_STATE = {
  draft: "Waits for you",
  approved: "Approved",
  skipped: "Not sent",
  done: "Finished",
} as const;

function Batch({ batch }: { batch: GreetingBatch }) {
  const decide = useServerFn(decideGreetingBatch);
  const deciding = useSaving(KEY, (decision: "approve" | "skip" | "undo") =>
    decide({ data: { id: batch.id, decision, seen: batch.greetings.map((g) => g.id) } }),
  );
  const count = (status: Greeting["status"]) =>
    batch.greetings.filter((g) => g.status === status).length;
  const waiting = batch.greetings.filter((g) => g.status === "waiting");
  const stuck = waiting.filter((g) => !g.canGoOut).length;
  const isDraft = batch.status === "draft";
  const isOpen = isDraft || batch.status === "approved";
  const isStarted = count("sent") > 0;
  return (
    <article className="surface-card min-w-0 space-y-4 p-4 text-sm sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-base font-medium">{batch.title}</h3>
        <span className="text-muted-foreground">{dateWithYear(batch.forDate)}</span>
        <Badge variant={isDraft ? "default" : "secondary"}>{BATCH_STATE[batch.status]}</Badge>
        <span className="text-muted-foreground">
          {[
            isOpen && waiting.length ? `${waiting.length} to send` : null,
            count("sent") ? `${count("sent")} sent` : null,
            count("not_sent") ? `${count("not_sent")} not sent` : null,
            count("removed") ? `${count("removed")} taken out` : null,
          ]
            .filter(Boolean)
            .join(" · ") || "Nobody"}
        </span>
      </div>
      {isOpen && stuck ? (
        <p className="rounded-xl bg-warning-soft p-3 text-warning">
          {stuck} of {waiting.length} wrote more than 24 hours ago. WhatsApp takes their message
          only once Meta approved the template and you marked it as approved below.
        </p>
      ) : null}
      <details className="group" open={isDraft && batch.greetings.length <= 5}>
        <summary className="flex min-h-11 cursor-pointer items-center gap-1 sm:min-h-9">
          <ChevronRight className="h-4 w-4 group-open:rotate-90" aria-hidden /> Messages and
          patients
        </summary>
        <ul className="divide-y divide-border">
          {batch.greetings.map((g) => (
            <GreetingRow key={g.id} greeting={g} isOpen={isOpen} />
          ))}
        </ul>
      </details>
      {/* One greeting stands for all: they differ only in the name. */}
      {isDraft && waiting.length ? <BrandNotes text={waiting[0].text.ar} /> : null}
      {isDraft ? (
        <div className="flex flex-wrap gap-2">
          <Button
            className="h-11 sm:h-9"
            disabled={deciding.isPending || !waiting.length}
            onClick={() => deciding.mutate("approve")}
          >
            {deciding.isPending ? <Loader2 className="animate-spin" /> : <CheckCheck />} Approve all{" "}
            {waiting.length}
          </Button>
          <Button
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={deciding.isPending}
            onClick={() => {
              if (window.confirm("Send this greeting to nobody?")) deciding.mutate("skip");
            }}
          >
            <X /> Send to nobody
          </Button>
        </div>
      ) : batch.status === "approved" ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-muted-foreground">
            They go out on {dateWithYear(batch.forDate)} from 11:00 India time.
          </p>
          <Button
            variant="outline"
            className="h-11 sm:h-9"
            disabled={deciding.isPending}
            onClick={() => deciding.mutate("undo")}
          >
            <Undo2 /> {isStarted ? "Stop sending" : "Take the approval back"}
          </Button>
        </div>
      ) : null}
    </article>
  );
}

function GreetingRow({ greeting: g, isOpen }: { greeting: Greeting; isOpen: boolean }) {
  const remove = useServerFn(removeFromBatch);
  const removing = useSaving(KEY, () =>
    remove({ data: { id: g.id, isRemoved: g.status !== "removed" } }),
  );
  const canChange = isOpen && (g.status === "waiting" || g.status === "removed");
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1">
          <Link
            to="/case-workspace/$caseNumber"
            params={{ caseNumber: g.leadId }}
            className="font-medium hover:text-primary"
          >
            <bdi className="break-words">{g.name}</bdi>
          </Link>{" "}
          <span className="text-[13px] text-muted-foreground">
            {g.leadId}
            {g.status === "sent" ? " · Sent" : null}
            {g.status === "removed" ? " · Taken out" : null}
          </span>
        </span>
        {canChange ? (
          <Button
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={removing.isPending}
            onClick={() => removing.mutate()}
          >
            {g.status === "removed" ? <Undo2 /> : <X />}
            {g.status === "removed" ? "Put back" : "Take out"}
          </Button>
        ) : null}
      </div>
      {g.note ? <p className="text-[13px] text-warning">{g.note}</p> : null}
      {g.status === "removed" ? null : (
        <div className="grid gap-3 md:grid-cols-2">
          <p
            dir="rtl"
            lang="ar"
            className="whitespace-pre-line break-words rounded-2xl bg-muted px-4 py-3 leading-relaxed"
          >
            {g.text.ar}
          </p>
          <p className="whitespace-pre-line break-words px-1 text-muted-foreground">{g.text.en}</p>
        </div>
      )}
    </li>
  );
}

/* ---------- the dates ---------- */

type Year = SpecialDays["years"][number];

function Dates({ saved }: { saved: SpecialDays }) {
  const save = useServerFn(saveSpecialDays);
  const thisYear = Number(indiaDate(new Date()).slice(0, 4));
  const [days, setDays] = useState<SpecialDays>(() => {
    const years = [...saved.years];
    for (const year of [thisYear, thisYear + 1]) {
      if (!years.some((y) => y.year === year)) {
        years.push({ year, ramadan: null, eid_fitr: null, eid_adha: null });
      }
    }
    return { ...saved, years: years.sort((a, b) => a.year - b.year) };
  });
  const saving = useSaving(KEY, () =>
    save({
      data: { ...days, years: days.years.filter((y) => MOVING_DAYS.some((d) => y[d] !== null)) },
    }),
  );
  const setYear = (year: number, change: Partial<Year>) =>
    setDays({
      ...days,
      years: days.years.map((y) => (y.year === year ? { ...y, ...change } : y)),
    });
  const setNational = (at: number, change: Partial<SpecialDays["national"][number]>) =>
    setDays({
      ...days,
      national: days.national.map((n, i) => (i === at ? { ...n, ...change } : n)),
    });
  const isNamed = days.national.every(
    (n) => /[\u0600-\u06ff]/.test(n.nameAr) && n.nameAr.trim().length > 2 && n.on,
  );
  const problem = specialDaysProblem(days);
  return (
    <section className="surface-card p-4 sm:p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <CalendarDays className="h-4 w-4 text-primary" aria-hidden /> Special days
      </h2>
      <p className="mb-4 mt-1 max-w-3xl text-sm text-muted-foreground">
        RiayahOS never works out these dates. If the moon is seen a day later, change the date here:
        the batch moves with it. The message “one year since your treatment” comes by itself, from
        the date of the discharge.
      </p>
      <form
        className="space-y-6 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          saving.mutate();
        }}
      >
        {days.years
          .filter((y) => y.year >= thisYear)
          .map((y) => (
            <fieldset key={y.year} className="grid max-w-3xl gap-3 sm:grid-cols-3">
              <legend className="mb-2 font-medium">{y.year}</legend>
              {MOVING_DAYS.map((name) => (
                <div key={name} className="space-y-1.5">
                  <Label htmlFor={`${name}-${y.year}`}>
                    {name === "ramadan" ? "Ramadan starts" : TEMPLATES[name].title}
                  </Label>
                  <Input
                    id={`${name}-${y.year}`}
                    type="date"
                    className="h-11 sm:h-9"
                    min={`${y.year}-01-01`}
                    max={`${y.year}-12-31`}
                    value={y[name] ?? ""}
                    onChange={(e) => setYear(y.year, { [name]: e.target.value || null })}
                  />
                </div>
              ))}
            </fieldset>
          ))}
        <fieldset className="max-w-3xl space-y-3">
          <legend className="mb-2 font-medium">National days (optional)</legend>
          <p className="text-muted-foreground">
            Only patients of that country get the message, on the same day every year.
          </p>
          {days.national.map((n, i) => (
            <div key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_1.4fr_1fr_auto]">
              <div className="space-y-1.5">
                <Label htmlFor={`country-${i}`}>Country</Label>
                <select
                  id={`country-${i}`}
                  className={SELECT}
                  value={n.country}
                  onChange={(e) => setNational(i, { country: e.target.value as Country })}
                >
                  {COUNTRY_KEYS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`day-name-${i}`}>Name of the day in Arabic</Label>
                <Input
                  id={`day-name-${i}`}
                  dir="rtl"
                  lang="ar"
                  className="h-11 sm:h-9"
                  maxLength={60}
                  placeholder="اليوم الوطني"
                  value={n.nameAr}
                  onChange={(e) => setNational(i, { nameAr: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`day-on-${i}`}>Date (any year)</Label>
                <Input
                  id={`day-on-${i}`}
                  type="date"
                  className="h-11 sm:h-9"
                  value={n.on ? `${thisYear}-${n.on}` : ""}
                  onChange={(e) => setNational(i, { on: e.target.value.slice(5) })}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                className="h-11 sm:h-9"
                onClick={() =>
                  setDays({ ...days, national: days.national.filter((_, at) => at !== i) })
                }
              >
                <Trash2 /> Delete
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            className="h-11 sm:h-9"
            onClick={() =>
              setDays({
                ...days,
                national: [...days.national, { country: "Oman", nameAr: "", on: "" }],
              })
            }
          >
            <Plus /> Add a national day
          </Button>
        </fieldset>
        {problem ? <p className="text-destructive">{problem}</p> : null}
        <Button className="h-11 sm:h-9" disabled={saving.isPending || Boolean(problem) || !isNamed}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save dates
        </Button>
      </form>
    </section>
  );
}

/* ---------- the templates ---------- */

const STATE_LABEL: Record<TemplateState, string> = {
  not_submitted: "Not sent to Meta yet",
  submitted: "Waiting for Meta",
  approved: "Approved by Meta",
  rejected: "Refused by Meta",
};

function Templates({ states }: { states: TemplateStates }) {
  return (
    <section className="surface-card p-4 sm:p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <MessageSquareText className="h-4 w-4 text-primary" aria-hidden /> Message templates for
        Meta
      </h2>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
        WhatsApp takes a message to somebody who last wrote more than 24 hours ago only as a
        template that Meta approved. Meta charges for these messages.
      </p>
      <ol className="mb-2 mt-3 max-w-3xl list-decimal space-y-1 pl-5 text-sm">
        <li>Open WhatsApp Manager, Message templates, and press “Create template”.</li>
        <li>Choose the category, the language Arabic, and copy the name from here.</li>
        <li>
          Copy the Arabic text into the body. Change nothing, also not the numbers in brackets.
        </li>
        <li>Give the examples for the gaps, and submit it.</li>
        <li>When Meta says “Active”, choose “Approved by Meta” here.</li>
      </ol>
      <ul className="divide-y divide-border">
        {TEMPLATE_KEYS.map((key) => (
          <TemplateRow key={key} name={key} state={states[key]} />
        ))}
      </ul>
    </section>
  );
}

function TemplateRow({ name: key, state }: { name: TemplateKey; state: TemplateState }) {
  const save = useServerFn(saveTemplateState);
  const saving = useSaving(KEY, (next: TemplateState) => save({ data: { key, state: next } }));
  const template = TEMPLATES[key];
  return (
    <li className="space-y-3 py-4 text-sm last:pb-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="font-medium">{template.title}</h3>
          <p className="break-all text-muted-foreground">
            {template.name} · {template.category} · Arabic
          </p>
        </div>
        <div className="w-full sm:w-56">
          <Label htmlFor={`state-${key}`} className="sr-only">
            Where {template.title} stands
          </Label>
          <select
            id={`state-${key}`}
            className={SELECT}
            value={state}
            disabled={saving.isPending}
            onChange={(e) => saving.mutate(e.target.value as TemplateState)}
          >
            {(Object.keys(STATE_LABEL) as TemplateState[]).map((s) => (
              <option key={s} value={s}>
                {STATE_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <p
          dir="rtl"
          lang="ar"
          className="whitespace-pre-line break-words rounded-2xl bg-muted px-4 py-3 leading-relaxed"
        >
          {template.ar}
        </p>
        <div className="space-y-3">
          <p className="whitespace-pre-line break-words px-1 text-muted-foreground">
            {template.en}
          </p>
          <ul className="px-1">
            {template.gaps.map((gap, i) => (
              <li key={gap}>
                <span className="tabular">{`{{${i + 1}}}`}</span> {gap}, example:{" "}
                <bdi lang="ar">{template.samples[i]}</bdi>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={template.name} label="Copy name" />
        <CopyButton text={template.ar} label="Copy Arabic text" />
      </div>
    </li>
  );
}
