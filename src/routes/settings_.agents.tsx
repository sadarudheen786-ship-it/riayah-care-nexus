import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Bot, CircleHelp, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FirstReplySettings } from "@/components/agents/FirstReplySettings";
import { ReviewSettings } from "@/components/agents/ReviewSettings";
import { NightAlertSettings } from "@/components/care/NightAlertSettings";
import { PageHeader } from "@/components/common/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { AGENT_LABELS, type AgentName } from "@/lib/agent-timeline";
import { getMyProfile } from "@/lib/me.functions";
import { NEEDS_AGENTS_MIGRATION, readFollowUpDays, type FaqAnswer } from "@/lib/agents";
import {
  deleteFaqAnswer,
  getAgentSettings,
  saveAgentSettings,
  saveFaqAnswer,
  type AgentSettings,
} from "@/lib/agents.functions";

export const Route = createFileRoute("/settings_/agents")({
  // Admin only, as Finance: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Agents — Settings — RiayahOS" },
      { name: "description", content: "Switches for the agents, and the answers they may use." },
    ],
  }),
  component: AgentSettingsPage,
});

const SETTINGS_KEY = ["agent-settings"];

/** Saves something on this page, then shows the saved state. */
function useSettingsMutation<V>(
  run: (vars: V) => Promise<{ message: string }>,
  onDone?: () => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async (done) => {
      await queryClient.invalidateQueries({ queryKey: SETTINGS_KEY });
      onDone?.();
      toast.success(done.message);
    },
    onError: (error: Error) => toast.error(error.message),
  });
}

function AgentSettingsPage() {
  const fetchSettings = useServerFn(getAgentSettings);
  const settings = useQuery({ queryKey: SETTINGS_KEY, queryFn: () => fetchSettings() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Agents"
        subtitle="Agents prepare work for you. Patients get a message only after a person approves it; only the fixed texts that you approved here go out by themselves."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to="/settings">
              <ArrowLeft /> Settings
            </Link>
          </Button>
        }
      />
      {settings.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : !settings.data ? (
        <p className="text-sm text-destructive">{settings.error?.message}</p>
      ) : !settings.data.isReady ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">{NEEDS_AGENTS_MIGRATION}</p>
      ) : (
        <>
          <FirstReplySettings />
          <Switches settings={settings.data} />
          <Answers faq={settings.data.faq} />
          <ReviewSettings />
          <NightAlertSettings />
        </>
      )}
    </div>
  );
}

const ABOUT: Record<AgentName, string> = {
  hospital_chaser:
    "Emails a hospital one polite reminder when it has not replied for 24 hours, in the same email thread and never between 21:00 and 08:00 India time. After 48 hours the hospital is on the Command Center and in the daily brief, and nothing more is sent by itself.",
  follow_up:
    "Drafts a short Arabic message when a patient with a quotation is silent. The day 1 message is ready after 20 hours, while WhatsApp still allows a free reply from here. After the last day it asks you: mark lost, or keep waiting. It stops when the patient writes or the lead moves on.",
};

function Switches({ settings }: { settings: AgentSettings }) {
  const save = useServerFn(saveAgentSettings);
  const toggle = useSettingsMutation((data: { agent: AgentName; isOn: boolean }) => save({ data }));
  return (
    <section className="surface-card p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <Bot className="h-4 w-4 text-primary" aria-hidden /> Switches
      </h2>
      <ul className="mt-2 divide-y divide-border">
        {(Object.keys(ABOUT) as AgentName[]).map((agent) => (
          <li key={agent} className="py-4 last:pb-0">
            <div className="flex items-start gap-4">
              <div className="min-w-0 flex-1">
                <Label htmlFor={`agent-${agent}`} className="text-base font-medium">
                  {AGENT_LABELS[agent]}
                </Label>
                <p id={`about-${agent}`} className="mt-1 max-w-3xl text-sm text-muted-foreground">
                  {ABOUT[agent]}
                </p>
              </div>
              <span className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
                <span aria-hidden>{settings.isOn[agent] ? "On" : "Off"}</span>
                <Switch
                  id={`agent-${agent}`}
                  aria-describedby={`about-${agent}`}
                  checked={settings.isOn[agent]}
                  disabled={toggle.isPending}
                  onCheckedChange={(isOn) => toggle.mutate({ agent, isOn })}
                />
              </span>
            </div>
            {agent === "follow_up" ? <FollowUpDays days={settings.followUpDays} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function FollowUpDays({ days }: { days: number[] }) {
  const save = useServerFn(saveAgentSettings);
  const [text, setText] = useState(days.join(", "));
  const read = readFollowUpDays(text);
  const mutation = useSettingsMutation((followUpDays: number[]) =>
    save({ data: { agent: "follow_up", followUpDays } }),
  );
  return (
    <form
      className="mt-4 max-w-md space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (read) mutation.mutate(read);
      }}
    >
      <Label htmlFor="follow-up-days">Follow up after this many silent days</Label>
      <div className="flex gap-2">
        <Input
          id="follow-up-days"
          inputMode="numeric"
          value={text}
          aria-invalid={!read}
          aria-describedby="follow-up-days-hint"
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" disabled={!read || mutation.isPending || read.join() === days.join()}>
          Save
        </Button>
      </div>
      <p
        id="follow-up-days-hint"
        className={read ? "text-xs text-muted-foreground" : "text-xs text-destructive"}
      >
        {read
          ? "One to five days, for example 1, 3, 7."
          : "Use whole days from 1 to 60, e.g. 1, 3, 7."}
      </p>
    </form>
  );
}

const NEW_ANSWER: FaqAnswer = {
  id: "",
  questionEn: "",
  questionAr: "",
  answerEn: "",
  answerAr: "",
  isChecked: false,
};

function Answers({ faq }: { faq: FaqAnswer[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  const unchecked = faq.filter((f) => !f.isChecked).length;
  return (
    <section className="surface-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-medium">
          <CircleHelp className="h-4 w-4 text-primary" aria-hidden /> Answers for patients (FAQ)
        </h2>
        <Button size="sm" variant="outline" onClick={() => setEditing("")}>
          <Plus /> Add answer
        </Button>
      </div>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
        The Follow-up agent answers a patient&apos;s question only with a checked answer, word for
        word.
        {unchecked ? ` ${unchecked} of ${faq.length} still need your check.` : ""}
      </p>
      <ul className="mt-2 divide-y divide-border">
        {editing === "" ? (
          <li className="py-4">
            <AnswerForm answer={NEW_ANSWER} onClose={() => setEditing(null)} />
          </li>
        ) : null}
        {faq.map((answer) => (
          <li key={answer.id} className="py-4 last:pb-0">
            {editing === answer.id ? (
              <AnswerForm answer={answer} onClose={() => setEditing(null)} />
            ) : (
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1 basis-72 space-y-3">
                  <div className="flex flex-wrap items-center gap-2 font-medium">
                    {answer.questionEn}
                    {answer.isChecked ? (
                      <Badge variant="secondary">Checked</Badge>
                    ) : (
                      <Badge variant="outline">Draft: not used yet</Badge>
                    )}
                  </div>
                  <div className="grid gap-x-8 gap-y-3 text-sm md:grid-cols-2">
                    <p>{answer.answerEn}</p>
                    <div dir="rtl" lang="ar" className="space-y-1">
                      <p className="font-medium">{answer.questionAr}</p>
                      <p>{answer.answerAr}</p>
                    </div>
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => setEditing(answer.id)}>
                  <Pencil /> {answer.isChecked ? "Edit" : "Check or edit"}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {!faq.length && editing === null ? (
        <p className="mt-3 text-sm text-muted-foreground">No answers yet.</p>
      ) : null}
    </section>
  );
}

function AnswerForm({ answer, onClose }: { answer: FaqAnswer; onClose: () => void }) {
  const save = useServerFn(saveFaqAnswer);
  const remove = useServerFn(deleteFaqAnswer);
  const [form, setForm] = useState(answer);
  const saving = useSettingsMutation(
    () => save({ data: { ...form, id: answer.id || null } }),
    onClose,
  );
  const removing = useSettingsMutation(() => remove({ data: { id: answer.id } }), onClose);
  const isBusy = saving.isPending || removing.isPending;
  const field = (key: "questionEn" | "questionAr" | "answerEn" | "answerAr", label: string) => {
    const props = {
      id: `faq-${answer.id}-${key}`,
      dir: key.endsWith("Ar") ? "rtl" : "ltr",
      value: form[key],
      required: true,
      disabled: isBusy,
      onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
    };
    return (
      <div className="space-y-1.5">
        <Label htmlFor={props.id}>{label}</Label>
        {key.startsWith("question") ? (
          <Input maxLength={200} {...props} />
        ) : (
          <Textarea rows={4} maxLength={800} {...props} />
        )}
      </div>
    );
  };
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      <div className="grid gap-4 md:grid-cols-2">
        {field("questionEn", "Question in English")}
        {field("questionAr", "Question in Arabic")}
        {field("answerEn", "Answer in English")}
        {field("answerAr", "Answer in Arabic (this is what the patient gets)")}
      </div>
      <Label className="flex min-h-11 items-center gap-3 font-normal sm:min-h-0">
        <Checkbox
          checked={form.isChecked}
          disabled={isBusy}
          onCheckedChange={(on) => setForm({ ...form, isChecked: on === true })}
        />
        I checked this answer. The agent may use it.
      </Label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isBusy}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
        </Button>
        <Button type="button" variant="outline" disabled={isBusy} onClick={onClose}>
          Cancel
        </Button>
        {answer.id ? (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            disabled={isBusy}
            onClick={() => {
              if (window.confirm("Delete this answer?")) removing.mutate(undefined);
            }}
          >
            <Trash2 /> Delete
          </Button>
        ) : null}
      </div>
    </form>
  );
}
