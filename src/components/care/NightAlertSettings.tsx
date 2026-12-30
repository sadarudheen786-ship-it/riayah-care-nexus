import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BellRing, CircleCheck, CircleX, Loader2, Siren } from "lucide-react";
import { PageState } from "@/components/common/PageState";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSaving } from "@/hooks/use-saving";
import {
  EMERGENCY_TEXT_MAX,
  EMERGENCY_TEXT_MEANING,
  SUGGESTED_EMERGENCY_TEXT,
  emergencyTextProblem,
} from "@/lib/night-alert";
import {
  getNightAlertSettings,
  saveEmergencyText,
  sendTestAlert,
  type NightAlertSettings as Settings,
} from "@/lib/night-alert.functions";

const KEY = ["night-alert-settings"];

/** Admin: the fixed text for the patient, and whether the phone can ring. */
export function NightAlertSettings() {
  const fetchSettings = useServerFn(getNightAlertSettings);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => fetchSettings() });
  return (
    <section className="surface-card p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <Siren className="h-4 w-4 text-primary" aria-hidden /> Emergency alert at night
      </h2>
      <p className="mb-4 mt-1 max-w-3xl text-sm text-muted-foreground">
        For patients in India, from 21:00 to 08:00 India time. When a patient writes about something
        urgent, your phone rings up to 3 times, every 10 minutes, until you press “I'm on it” in the
        Command Center.
      </p>
      {data ? (
        <div className="grid max-w-3xl gap-6">
          <Phone settings={data} />
          <Text key={data.text} saved={data.text} />
        </div>
      ) : (
        <PageState error={error} />
      )}
    </section>
  );
}

function Phone({ settings }: { settings: Settings }) {
  const test = useServerFn(sendTestAlert);
  const testing = useSaving(KEY, () => test());
  const lines = [
    { isDone: settings.hasPhone, yes: "Your phone number is set", no: "OWNER_PHONE is not set" },
    {
      isDone: settings.hasProvider,
      yes: "The call provider is set up",
      no: "No call provider yet: you get WhatsApp and email instead of a call",
    },
  ];
  return (
    <div className="space-y-3 text-sm">
      <ul className="space-y-1.5">
        {lines.map(({ isDone, yes, no }) => {
          const Icon = isDone ? CircleCheck : CircleX;
          return (
            <li key={yes} className="flex items-start gap-2">
              <Icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${isDone ? "text-success" : "text-warning"}`}
                aria-hidden
              />
              {isDone ? yes : no}
            </li>
          );
        })}
      </ul>
      <p className="text-[13px] text-muted-foreground">
        A silent phone rings only when you save the calling number as a contact and allow it in Do
        Not Disturb (iPhone: Emergency Bypass). WhatsApp reaches you only if you wrote to our
        business number in the last 24 hours.
      </p>
      <Button
        variant="outline"
        className="h-11 sm:h-9"
        disabled={testing.isPending}
        onClick={() => testing.mutate()}
      >
        {testing.isPending ? <Loader2 className="animate-spin" /> : <BellRing />} Send me a test
      </Button>
    </div>
  );
}

function Text({ saved }: { saved: string | null }) {
  const save = useServerFn(saveEmergencyText);
  const [text, setText] = useState(saved ?? SUGGESTED_EMERGENCY_TEXT);
  const problem = emergencyTextProblem(text);
  const saving = useSaving(KEY, () => save({ data: { text } }));
  return (
    <form
      className="space-y-3 border-t border-border pt-5"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="emergency-text">What the patient gets at once (Arabic)</Label>
        <Textarea
          id="emergency-text"
          dir="rtl"
          lang="ar"
          rows={4}
          maxLength={EMERGENCY_TEXT_MAX}
          value={text}
          aria-invalid={problem !== null}
          onChange={(e) => setText(e.target.value)}
        />
        {problem ? <p className="text-[13px] text-destructive">{problem}</p> : null}
        <p className="text-[13px] text-muted-foreground">
          Meaning of the suggested text: {EMERGENCY_TEXT_MEANING}
        </p>
      </div>
      <p className="text-sm">
        {saved ? "Approved and in use." : "Not approved yet, so patients get nothing."}
      </p>
      <Button
        className="h-11 sm:h-9"
        disabled={problem !== null || saving.isPending || text.trim() === saved}
      >
        {saving.isPending ? <Loader2 className="animate-spin" /> : null} Approve and save
      </Button>
    </form>
  );
}
