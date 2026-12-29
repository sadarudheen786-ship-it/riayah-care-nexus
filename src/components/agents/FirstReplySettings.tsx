import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Loader2, Timer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  FIRST_REPLY_TEXTS,
  NEEDS_SALES_MIGRATION,
  TEXT_LIMITS,
  firstReplyProblem,
  type FirstReplyText,
} from "@/lib/first-reply";
import {
  getFirstReplySettings,
  saveFirstReplySettings,
  type FirstReplyPage,
} from "@/lib/first-reply.functions";

const KEY = ["first-reply-settings"];
const ALL_TEXTS = [...FIRST_REPLY_TEXTS, "consent"] as const;
const ABOUT: Record<FirstReplyText | "consent", { title: string; hint: string }> = {
  welcome: {
    title: "First reply",
    hint: "Goes to every new lead: thanks, and asks for the report.",
  },
  report_received: {
    title: "Report received",
    hint: "Once, when the first report arrives. When a lead starts with a report, this is the first reply.",
  },
  call_open: {
    title: "Added in your call hours",
    hint: "Stands under the first reply, with a button for a call.",
  },
  call_closed: {
    title: "Added outside your call hours",
    hint: "{time} becomes the start of your next call hours, in the patient's own time.",
  },
  consent: {
    title: "Consent to share the reports",
    hint: "Stands under “Report received”, with a button to agree. The answer yes is saved with the message as proof; before that, reports cannot go to a hospital.",
  },
};

export function FirstReplySettings() {
  const fetchSettings = useServerFn(getFirstReplySettings);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => fetchSettings() });
  return (
    <section className="surface-card p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <Timer className="h-4 w-4 text-primary" aria-hidden /> Speed-to-lead: the first reply
      </h2>
      {data ? (
        data.isReady ? (
          <TextsForm key={data.approvedAt} page={data} />
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">{NEEDS_SALES_MIGRATION}</p>
        )
      ) : error ? (
        <p className="mt-2 text-sm text-destructive">{error.message}</p>
      ) : (
        <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      )}
    </section>
  );
}

function TextsForm({ page }: { page: FirstReplyPage }) {
  const save = useServerFn(saveFirstReplySettings);
  const queryClient = useQueryClient();
  const [texts, setTexts] = useState({ ...page.texts, consent: page.consent });
  const [isOn, setIsOn] = useState(page.approvedAt ? page.isOn : true);
  const saving = useMutation({
    mutationFn: () => {
      const { consent, ...replies } = texts;
      return save({ data: { isOn, texts: replies, consent } });
    },
    onSuccess: async (done) => {
      await queryClient.invalidateQueries({ queryKey: KEY });
      toast.success(done.message);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const hasProblem = ALL_TEXTS.some(
    (name) => firstReplyProblem(name, texts[name].ar) || firstReplyProblem(name, texts[name].en),
  );
  return (
    <form
      className="mt-2 space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <div className="flex items-start gap-4">
        <p
          id="first-reply-about"
          className="min-w-0 max-w-3xl flex-1 text-sm text-muted-foreground"
        >
          Answers new WhatsApp leads by itself within seconds, day and night: in Arabic, or in
          English when the patient writes English. Only the texts below are sent, never AI text.
        </p>
        <span className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
          <span aria-hidden>{isOn ? "On" : "Off"}</span>
          <Switch
            aria-label="First reply"
            aria-describedby="first-reply-about"
            checked={isOn}
            onCheckedChange={setIsOn}
          />
        </span>
      </div>
      {page.approvedAt ? null : (
        <p className="rounded-xl bg-warning-soft p-3 text-sm text-warning">
          These texts are suggestions and are not sent yet.{" "}
          {page.isOn ? "Until you approve them, new leads get the older welcome text." : ""}
        </p>
      )}
      {page.approvedAt && !page.isConsentApproved ? (
        <p className="rounded-xl bg-warning-soft p-3 text-sm text-warning">
          New: the consent text at the end is a suggestion. Patients are not asked before you read
          it and press Save.
        </p>
      ) : null}
      {page.hasCallHours ? null : (
        <p className="text-sm text-muted-foreground">
          No call is offered as long as you have no{" "}
          <Link to="/settings/calls" className="text-primary underline underline-offset-2">
            call hours
          </Link>
          .
        </p>
      )}
      {ALL_TEXTS.map((name) => (
        <fieldset key={name} className="space-y-2">
          <legend className="font-medium">{ABOUT[name].title}</legend>
          <p className="text-[13px] text-muted-foreground">{ABOUT[name].hint}</p>
          <div className="grid gap-4 md:grid-cols-2">
            {(["ar", "en"] as const).map((language) => {
              const id = `first-reply-${name}-${language}`;
              const text = texts[name][language];
              const problem = firstReplyProblem(name, text);
              return (
                <div key={language} className="min-w-0 space-y-1.5">
                  <Label htmlFor={id}>{language === "ar" ? "Arabic" : "English"}</Label>
                  <Textarea
                    id={id}
                    dir={language === "ar" ? "rtl" : "ltr"}
                    lang={language}
                    rows={name.startsWith("call") || name === "consent" ? 5 : 8}
                    value={text}
                    disabled={saving.isPending}
                    aria-invalid={Boolean(problem)}
                    aria-describedby={`${id}-hint`}
                    onChange={(e) =>
                      setTexts({ ...texts, [name]: { ...texts[name], [language]: e.target.value } })
                    }
                  />
                  <p
                    id={`${id}-hint`}
                    className={
                      problem ? "text-xs text-destructive" : "text-xs text-muted-foreground"
                    }
                  >
                    {problem ?? `${text.length} of ${TEXT_LIMITS[name]} characters`}
                  </p>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      <Button type="submit" className="h-11 sm:h-9" disabled={saving.isPending || hasProblem}>
        {saving.isPending ? <Loader2 className="animate-spin" /> : <Check />}
        {page.approvedAt ? "Save" : "Approve and save"}
      </Button>
    </form>
  );
}
