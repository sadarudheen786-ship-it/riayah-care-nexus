import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CircleAlert, CircleCheck, ExternalLink, Link2 } from "lucide-react";
import { CopyButton } from "@/components/common/CopyButton";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Button } from "@/components/ui/button";
import { getMyProfile } from "@/lib/me.functions";
import { FORM_COUNTRIES, LINK_COUNTRIES, OPINION_PATH, trackedLink } from "@/lib/opinion";
import { AD_DRAFTS, type AdDraft } from "@/lib/opinion-ads";
import { getOpinionFormState } from "@/lib/opinion.functions";

export const Route = createFileRoute("/funnel-ads")({
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Funnel ads — RiayahOS" },
      { name: "description", content: "Ad texts and links for the free second opinion." },
    ],
  }),
  component: FunnelAdsPage,
});

function FunnelAdsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Funnel ads"
        subtitle="Texts and links for the free second opinion. Drafts only: you post them in Meta yourself."
        actions={
          <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
            <a href={OPINION_PATH} target="_blank" rel="noreferrer">
              <ExternalLink /> Open the page
            </a>
          </Button>
        }
      />
      <FormCheck />
      <Links />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-3">
        {AD_DRAFTS.map((draft) => (
          <Draft key={draft.name} draft={draft} />
        ))}
      </div>
    </div>
  );
}

function FormCheck() {
  const fetchState = useServerFn(getOpinionFormState);
  const { data, error } = useQuery({ queryKey: ["opinion-form"], queryFn: () => fetchState() });
  if (!data || error) return <PageState error={error} />;
  const parts = [
    {
      isDone: data.hasMigration,
      text: "Migration 0025 (0025_marketing.sql) is applied in Supabase",
    },
    { isDone: data.hasConsentText, text: "The consent text is approved in Settings, Agents" },
    {
      isDone: data.hasTurnstile,
      text: "The two Cloudflare Turnstile keys are set (TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY)",
    },
  ];
  const isOpen = parts.every((part) => part.isDone);
  return (
    <section className="surface-card p-5 text-sm">
      <h2 className="flex items-center gap-2 text-base font-medium">
        {isOpen ? (
          <CircleCheck className="h-4 w-4 shrink-0 text-success" aria-hidden />
        ) : (
          <CircleAlert className="h-4 w-4 shrink-0 text-warning" aria-hidden />
        )}
        {isOpen
          ? "The page takes requests by WhatsApp and with the form"
          : "The page works with the WhatsApp button only. The form is still hidden."}
      </h2>
      {isOpen ? null : (
        <ul className="mt-3 space-y-2">
          {parts.map((part) => (
            <li key={part.text} className="flex items-start gap-2">
              {part.isDone ? (
                <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Done" />
              ) : (
                <CircleAlert
                  className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                  aria-label="Missing"
                />
              )}
              {part.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Links() {
  return (
    <section className="surface-card p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <Link2 className="h-4 w-4 text-primary" aria-hidden /> A link for each country
      </h2>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
        Paste the whole link as the website address of the ad. Meta fills in the ad's number at the
        end, so the Funnel can show which ad a patient came from. When you enter what you spent in
        Settings, Ad costs, use the campaign name from the link, for example second_opinion_oman.
      </p>
      <ul className="mt-4 divide-y divide-border">
        {LINK_COUNTRIES.map((code) => {
          const link = trackedLink(window.location.origin, code);
          const country = FORM_COUNTRIES.find((c) => c.code === code)?.en;
          return (
            <li key={code} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
              <span className="w-28 font-medium">{country}</span>
              <code className="min-w-0 flex-1 basis-72 break-all text-[13px] text-muted-foreground">
                {link}
              </code>
              <CopyButton text={link} label="Copy link" />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const PARTS = [
  { key: "headline", label: "Headline" },
  { key: "text", label: "Primary text" },
  { key: "button", label: "Button" },
] as const;

function Draft({ draft }: { draft: AdDraft }) {
  return (
    <section className="surface-card space-y-5 p-5">
      <h2 className="font-medium">{draft.name}</h2>
      {PARTS.map(({ key, label }) => (
        <div key={key} className="space-y-2">
          <h3 className="text-[13px] font-medium text-muted-foreground">{label}</h3>
          <p lang="ar" dir="rtl" className="whitespace-pre-line leading-relaxed">
            {draft[key].ar}
          </p>
          <p className="whitespace-pre-line text-sm text-muted-foreground">{draft[key].en}</p>
          {key === "button" ? null : (
            <CopyButton text={draft[key].ar} label={`Copy ${label.toLowerCase()}`} />
          )}
        </div>
      ))}
    </section>
  );
}
