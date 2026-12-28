import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, CalendarCheck, CalendarX, Clock, Link2, Loader2, Unlink } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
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
import { useSaving } from "@/hooks/use-saving";
import { CALL_LENGTHS, WEEKDAYS, type CallHours } from "@/lib/calls";
import {
  disconnectGoogle,
  finishGoogleConnect,
  getCallSettings,
  saveCallSettings,
  startGoogleConnect,
  type CallSettingsPage as PageData,
} from "@/lib/calls.functions";
import { NEEDS_GROWTH_MIGRATION } from "@/lib/lead-origin";
import { getMyProfile } from "@/lib/me.functions";

const word = z.string().optional().catch(undefined);

export const Route = createFileRoute("/settings_/calls")({
  // Google comes back to this page with a code.
  validateSearch: z.object({ code: word, state: word, error: word }),
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Calls — Settings — RiayahOS" },
      { name: "description", content: "Your call hours and Google Calendar." },
      // The code from Google stays out of other websites' logs.
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: CallSettingsPage,
});

const KEY = ["call-settings"];

function CallSettingsPage() {
  const fetchSettings = useServerFn(getCallSettings);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => fetchSettings() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Calls and Google Calendar"
        subtitle="When patients can book a call with you."
        actions={
          <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
            <Link to="/settings">
              <ArrowLeft /> Settings
            </Link>
          </Button>
        }
      />
      {!data || error ? (
        <PageState error={error} />
      ) : !data.isReady ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">{NEEDS_GROWTH_MIGRATION}</p>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <Hours settings={data} />
          <Calendar settings={data} />
        </div>
      )}
    </div>
  );
}

function Hours({ settings }: { settings: PageData }) {
  const save = useServerFn(saveCallSettings);
  const [hours, setHours] = useState<CallHours>(settings.hours);
  const [minutes, setMinutes] = useState(settings.minutes);
  const saving = useSaving(KEY, () => save({ data: { hours, minutes } }));
  const change = (day: number, value: CallHours[number]) =>
    setHours((all) => all.map((old, i) => (i === day ? value : old)));
  return (
    <section className="surface-card p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <Clock className="h-4 w-4 text-primary" aria-hidden /> My call hours
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        India time. Patients see the times in their own time zone, and only between 08:00 and 21:00
        there.
      </p>
      <ul className="mt-3 divide-y divide-border">
        {WEEKDAYS.map((name, day) => {
          const value = hours[day];
          return (
            <li key={name} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 py-2">
              <Label className="flex min-h-11 w-36 items-center gap-3 font-normal sm:min-h-0">
                <Switch
                  checked={Boolean(value)}
                  onCheckedChange={(on) => change(day, on ? { from: "10:00", to: "18:00" } : null)}
                />
                {name}
              </Label>
              {value ? (
                <span className="flex items-center gap-2 text-sm">
                  <Input
                    type="time"
                    aria-label={`${name}, from`}
                    className="h-11 w-32 sm:h-9"
                    value={value.from}
                    onChange={(e) => change(day, { ...value, from: e.target.value })}
                  />
                  to
                  <Input
                    type="time"
                    aria-label={`${name}, to`}
                    className="h-11 w-32 sm:h-9"
                    value={value.to}
                    onChange={(e) => change(day, { ...value, to: e.target.value })}
                  />
                </span>
              ) : (
                <span className="text-sm text-muted-foreground">No calls</span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="call-length">Length of a call</Label>
          <Select value={String(minutes)} onValueChange={(v) => setMinutes(Number(v))}>
            <SelectTrigger id="call-length" className="h-11 w-36 sm:h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CALL_LENGTHS.map((m) => (
                <SelectItem key={m} value={String(m)}>
                  {m} minutes
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button className="h-11 sm:h-9" disabled={saving.isPending} onClick={() => saving.mutate()}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save hours
        </Button>
      </div>
    </section>
  );
}

function Calendar({ settings }: { settings: PageData }) {
  const { code, state, error } = Route.useSearch();
  const navigate = Route.useNavigate();
  const start = useServerFn(startGoogleConnect);
  const finish = useServerFn(finishGoogleConnect);
  const disconnect = useServerFn(disconnectGoogle);
  const [isLeaving, setIsLeaving] = useState(false);
  const finishing = useSaving(KEY, (data: { code: string; state: string }) => finish({ data }));
  const disconnecting = useSaving(KEY, () => disconnect());

  // A code from Google works once: it leaves the address before it is used.
  const { mutate } = finishing;
  const used = useRef<string | null>(null);
  useEffect(() => {
    if (!code && !error) return;
    void navigate({ search: {}, replace: true });
    if (code && state && used.current !== code) {
      used.current = code;
      mutate({ code, state });
    } else if (error) {
      toast.error("Google Calendar was not connected.");
    }
  }, [code, state, error, navigate, mutate]);

  const connect = async () => {
    setIsLeaving(true);
    try {
      window.location.assign((await start()).url);
    } catch (e) {
      setIsLeaving(false);
      toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
    }
  };
  const { state: calendar, email } = settings.calendar;
  const isBusy = isLeaving || finishing.isPending;
  return (
    <section className="surface-card space-y-3 p-5 text-sm">
      <h2 className="flex items-center gap-2 text-base font-medium">
        {calendar === "on" ? (
          <CalendarCheck className="h-4 w-4 text-success" aria-hidden />
        ) : (
          <CalendarX className="h-4 w-4 text-warning" aria-hidden />
        )}
        Google Calendar
      </h2>
      {calendar === "on" ? (
        <p>
          Connected{email ? ": " : "."}
          {email ? <bdi className="font-medium">{email}</bdi> : null}
        </p>
      ) : calendar === "broken" ? (
        <p className="text-warning">Google ended the connection. Connect again.</p>
      ) : calendar === "off" ? (
        <p>Not connected.</p>
      ) : (
        <>
          <p>Not set up yet. Calls can be booked without it; you then get an email for each one.</p>
          <p className="text-muted-foreground">
            It needs a Google Cloud “Web application” client. Enter this address there as
            “Authorized redirect URI”:
          </p>
          <code className="block break-all rounded-xl bg-muted px-3 py-2">
            {settings.redirectUri}
          </code>
          <p className="text-muted-foreground">
            Then save GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET as Worker secrets.
          </p>
        </>
      )}
      <p className="text-muted-foreground">
        RiayahOS sees only when you are busy, and adds the calls that patients book.
      </p>
      <div className="flex flex-wrap gap-2">
        {calendar === "off" || calendar === "broken" ? (
          <Button className="h-11 sm:h-9" disabled={isBusy} onClick={() => void connect()}>
            {isBusy ? <Loader2 className="animate-spin" /> : <Link2 />} Connect Google Calendar
          </Button>
        ) : null}
        {calendar === "on" || calendar === "broken" ? (
          <Button
            variant="outline"
            className="h-11 sm:h-9"
            disabled={disconnecting.isPending}
            onClick={() => {
              if (window.confirm("Disconnect Google Calendar? Calls stay booked here.")) {
                disconnecting.mutate();
              }
            }}
          >
            <Unlink /> Disconnect
          </Button>
        ) : null}
      </div>
    </section>
  );
}
