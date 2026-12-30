import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2, Plus, Trash2 } from "lucide-react";
import { TextField } from "@/components/finance/fields";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Widget } from "@/components/common/Widget";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useSaving } from "@/hooks/use-saving";
import { HELP, type Asker } from "@/lib/assistant";
import { getAssistantPage, saveAskers } from "@/lib/assistant.functions";
import type { AskedQuestion } from "@/lib/assistant.server";
import { getMyProfile } from "@/lib/me.functions";
import { formatPhoneInternational } from "@/lib/phone-country";
import { NEEDS_INTELLIGENCE_MIGRATION } from "@/lib/weekly-review";

export const Route = createFileRoute("/settings_/assistant")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Assistant numbers — Settings — RiayahOS" },
      { name: "description", content: "Who may ask the CRM on WhatsApp, and what was asked." },
    ],
  }),
  component: AssistantSettings,
});

const KEY = ["assistant"];

function AssistantSettings() {
  const load = useServerFn(getAssistantPage);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => load() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Assistant numbers"
        subtitle="These phones can ask the CRM questions on our WhatsApp number. Their messages never become a lead, also when the number has a lead already."
        actions={
          <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
            <Link to="/settings">
              <ArrowLeft /> Settings
            </Link>
          </Button>
        }
      />
      {!data ? (
        <PageState error={error} />
      ) : !data.log ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">
          {NEEDS_INTELLIGENCE_MIGRATION}
        </p>
      ) : (
        <>
          <NumbersForm key={JSON.stringify(data.numbers)} saved={data.numbers} />
          <Widget title="What they can ask">
            <p className="whitespace-pre-line text-sm">{HELP}</p>
          </Widget>
          <Widget title="Questions and answers" description="The last 100, also from the Ask box.">
            {data.log.length ? (
              <ul className="divide-y divide-border">
                {data.log.map((entry) => (
                  <Entry key={entry.id} entry={entry} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Nobody has asked yet.</p>
            )}
          </Widget>
        </>
      )}
    </div>
  );
}

const EMPTY: Asker = { name: "", phone: "", isAdmin: false };

function NumbersForm({ saved }: { saved: Asker[] }) {
  const save = useServerFn(saveAskers);
  const [list, setList] = useState<Asker[]>(
    saved.length
      ? saved.map((a) => ({ ...a, phone: formatPhoneInternational(a.phone) ?? `+${a.phone}` }))
      : [EMPTY],
  );
  const saving = useSaving(KEY, () => save({ data: list }));
  const set = (i: number, change: Partial<Asker>) =>
    setList(list.map((a, n) => (n === i ? { ...a, ...change } : a)));
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      {list.map((asker, i) => (
        <fieldset key={i} className="surface-card grid gap-4 p-5 sm:grid-cols-2">
          <legend className="sr-only">{asker.name || "New number"}</legend>
          <TextField
            label="Name"
            required
            maxLength={80}
            value={asker.name}
            onChange={(e) => set(i, { name: e.target.value })}
          />
          <TextField
            label="WhatsApp number, with the country code"
            type="tel"
            required
            maxLength={30}
            placeholder="+91 …"
            value={asker.phone}
            onChange={(e) => set(i, { phone: e.target.value })}
          />
          <div className="flex min-h-11 items-center gap-3">
            <Switch
              id={`money-${i}`}
              checked={asker.isAdmin}
              onCheckedChange={(isAdmin) => set(i, { isAdmin })}
            />
            <Label htmlFor={`money-${i}`}>Admin: may also see money</Label>
          </div>
          <Button
            type="button"
            variant="ghost"
            className="h-11 justify-self-start sm:h-9"
            onClick={() => setList(list.filter((_, n) => n !== i))}
          >
            <Trash2 /> Remove
          </Button>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button className="h-11 sm:h-9" disabled={saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save numbers
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 sm:h-9"
          disabled={list.length >= 10}
          onClick={() => setList([...list, EMPTY])}
        >
          <Plus /> Add a number
        </Button>
      </div>
    </form>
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

function Entry({ entry }: { entry: AskedQuestion }) {
  return (
    <li className="py-3 text-sm first:pt-0 last:pb-0">
      <p className="text-[13px] text-muted-foreground">
        {entry.askedBy}, {entry.channel === "whatsapp" ? "WhatsApp" : "Ask box"}, {when(entry.at)}
        {entry.status === "answered"
          ? ""
          : entry.status === "failed"
            ? ", did not work"
            : ", not finished"}
      </p>
      <p dir="auto" className="font-medium">
        {entry.question}
      </p>
      {entry.answer ? (
        <p dir="auto" className="mt-1 whitespace-pre-line break-words">
          {entry.answer}
        </p>
      ) : null}
    </li>
  );
}
