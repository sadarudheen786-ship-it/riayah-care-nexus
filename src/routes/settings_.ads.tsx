import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2, Megaphone, Pencil, Plus, Trash2, Wallet } from "lucide-react";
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
import { useSaving } from "@/hooks/use-saving";
import { CURRENCIES, money, type AdCurrency } from "@/lib/funnel";
import {
  deleteSpend,
  getAdSettings,
  saveAd,
  saveAdCurrency,
  saveSpend,
  type AdSettings,
} from "@/lib/funnel.functions";
import { indiaDate, shortDate } from "@/lib/india-week";
import { NEEDS_GROWTH_MIGRATION } from "@/lib/lead-origin";
import { getMyProfile } from "@/lib/me.functions";

export const Route = createFileRoute("/settings_/ads")({
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Ad costs — Settings — RiayahOS" },
      { name: "description", content: "What each ad or campaign costs a day." },
    ],
  }),
  component: AdSettingsPage,
});

const KEY = ["ad-settings"];

function AdSettingsPage() {
  const fetchSettings = useServerFn(getAdSettings);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => fetchSettings() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Ad costs"
        subtitle="Enter what you spent. The Funnel then shows the cost of a lead, a report and a booked patient."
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
        <>
          <SpendSection settings={data} />
          <AdsSection settings={data} />
        </>
      )}
    </div>
  );
}

function SpendSection({ settings }: { settings: AdSettings }) {
  const save = useServerFn(saveSpend);
  const remove = useServerFn(deleteSpend);
  const saveCurrency = useServerFn(saveAdCurrency);
  const today = indiaDate(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [target, setTarget] = useState("");
  const [campaign, setCampaign] = useState("");
  const [amount, setAmount] = useState("");
  const isNew = target === "new";
  const [kind, ...rest] = target.split(":");
  const key = isNew ? campaign.trim() : rest.join(":");
  const value = Number(amount);
  const isFull = Boolean(from && to && from <= to && key && amount.trim() && value >= 0);
  const saving = useSaving(
    KEY,
    () =>
      save({
        data: {
          period: { from, to },
          target: isNew || kind === "campaign" ? "campaign" : "ad",
          key,
          amount: value,
        },
      }),
    () => {
      setAmount("");
      if (isNew) setTarget(`campaign:${key}`);
    },
  );
  const removing = useSaving(KEY, (id: string) => remove({ data: { id } }));
  const currency = useSaving(KEY, (c: AdCurrency) => saveCurrency({ data: { currency: c } }));
  const label = (s: { target: string; key: string }) =>
    s.target === "campaign"
      ? `Campaign: ${s.key}`
      : (settings.ads.find((a) => a.adId === s.key)?.name ?? `Ad ${s.key}`);

  return (
    <section className="surface-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-medium">
          <Wallet className="h-4 w-4 text-primary" aria-hidden /> Daily spend
        </h2>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Currency</span>
          <Select
            value={settings.currency}
            disabled={currency.isPending}
            onValueChange={(c) => currency.mutate(c as AdCurrency)}
          >
            <SelectTrigger className="h-11 w-24 sm:h-9" aria-label="Currency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <form
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (isFull) saving.mutate();
        }}
      >
        <Field id="spend-from" label="From" type="date" value={from} onChange={setFrom} />
        <Field id="spend-to" label="To" type="date" value={to} onChange={setTo} />
        <div className="space-y-1.5">
          <Label>Ad or campaign</Label>
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger className="h-11 w-64 sm:h-9" aria-label="Ad or campaign">
              <SelectValue placeholder="Choose…" />
            </SelectTrigger>
            <SelectContent>
              {settings.campaigns.map((c) => (
                <SelectItem key={`campaign:${c}`} value={`campaign:${c}`}>
                  Campaign: <bdi>{c}</bdi>
                </SelectItem>
              ))}
              {settings.ads.map((ad) => (
                <SelectItem key={ad.adId} value={`ad:${ad.adId}`}>
                  <bdi>{ad.name ?? `Ad ${ad.adId}`}</bdi>
                </SelectItem>
              ))}
              <SelectItem value="new">Another campaign…</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {isNew ? (
          <Field
            id="spend-campaign"
            label="Campaign name"
            value={campaign}
            maxLength={200}
            onChange={setCampaign}
          />
        ) : null}
        <Field
          id="spend-amount"
          label={`Cost of one day (${settings.currency})`}
          type="number"
          min={0}
          step="0.01"
          inputMode="decimal"
          value={amount}
          onChange={setAmount}
        />
        <Button type="submit" className="h-11 sm:h-9" disabled={!isFull || saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
        </Button>
      </form>
      <p className="mt-3 text-[13px] text-muted-foreground">
        For several days, enter the cost of one day: it is saved for each day. Entering a day again
        replaces it. Enter each cost once: for the ad or for its campaign, not for both.
      </p>
      {settings.spend.length ? (
        <ul className="mt-4 max-h-96 divide-y divide-border overflow-y-auto text-sm">
          {settings.spend.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-1">
              <span className="w-16 shrink-0 text-muted-foreground">{shortDate(s.date)}</span>
              <span className="min-w-0 flex-1 break-words">
                <bdi>{label(s)}</bdi>
              </span>
              <span className="font-numeric">{money(s.amount, settings.currency)}</span>
              <Button
                size="icon"
                variant="ghost"
                className="h-11 w-11 sm:h-9 sm:w-9"
                aria-label={`Delete the cost of ${shortDate(s.date)}`}
                disabled={removing.isPending}
                onClick={() => removing.mutate(s.id)}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">No costs entered yet.</p>
      )}
    </section>
  );
}

function AdsSection({ settings }: { settings: AdSettings }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section className="surface-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-medium">
          <Megaphone className="h-4 w-4 text-primary" aria-hidden /> Ads
        </h2>
        <Button size="sm" variant="outline" className="h-11 sm:h-9" onClick={() => setEditing("")}>
          <Plus /> Add ad
        </Button>
      </div>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
        An ad appears here by itself when a patient writes from it. Give it a name you know and its
        campaign, so that the costs find the right leads.
      </p>
      <ul className="mt-2 divide-y divide-border">
        {editing === "" ? (
          <li className="py-4">
            <AdForm
              ad={{ adId: "", name: null, campaign: null }}
              onClose={() => setEditing(null)}
            />
          </li>
        ) : null}
        {settings.ads.map((ad) => (
          <li key={ad.adId} className="py-3">
            {editing === ad.adId ? (
              <AdForm ad={ad} onClose={() => setEditing(null)} />
            ) : (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-medium">
                    <bdi>{ad.name ?? "Without a name"}</bdi>
                  </p>
                  <p className="break-words text-[13px] text-muted-foreground">
                    ID {ad.adId} · {ad.campaign ? <bdi>{ad.campaign}</bdi> : "no campaign"} ·{" "}
                    {ad.leads} {ad.leads === 1 ? "lead" : "leads"}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-11 sm:h-9"
                  onClick={() => setEditing(ad.adId)}
                >
                  <Pencil /> Edit
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {!settings.ads.length && editing === null ? (
        <p className="mt-3 text-sm text-muted-foreground">No ads yet.</p>
      ) : null}
    </section>
  );
}

function AdForm({
  ad,
  onClose,
}: {
  ad: { adId: string; name: string | null; campaign: string | null };
  onClose: () => void;
}) {
  const save = useServerFn(saveAd);
  const [adId, setAdId] = useState(ad.adId);
  const [name, setName] = useState(ad.name ?? "");
  const [campaign, setCampaign] = useState(ad.campaign ?? "");
  const saving = useSaving(KEY, () => save({ data: { adId, name, campaign } }), onClose);
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      {ad.adId ? null : (
        <Field
          id="ad-id"
          label="Ad ID (from Meta)"
          value={adId}
          maxLength={100}
          onChange={setAdId}
        />
      )}
      <Field id="ad-name" label="Name" value={name} maxLength={200} onChange={setName} />
      <Field
        id="ad-campaign"
        label="Campaign"
        value={campaign}
        maxLength={200}
        onChange={setCampaign}
      />
      <Button type="submit" className="h-11 sm:h-9" disabled={!adId.trim() || saving.isPending}>
        {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
      </Button>
      <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={onClose}>
        Cancel
      </Button>
    </form>
  );
}

function Field({
  id,
  label,
  onChange,
  ...input
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
} & Omit<React.ComponentProps<"input">, "onChange" | "value">) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        dir="auto"
        className="h-11 w-44 sm:h-9"
        {...input}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
