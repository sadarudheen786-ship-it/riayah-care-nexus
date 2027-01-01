import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, CircleCheck, CircleX, Copy, Loader2, PlugZap } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useSaving } from "@/hooks/use-saving";
import { getMyProfile } from "@/lib/me.functions";
import {
  connectPage,
  getSocialSettings,
  saveHumanAgent,
  type SocialSettings,
} from "@/lib/social/social.functions";

export const Route = createFileRoute("/settings_/social")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Instagram and Facebook — Settings — RiayahOS" },
      { name: "description", content: "The connection to the Instagram account and the Page." },
    ],
  }),
  component: SocialSettingsPage,
});

const KEY = ["social-settings"];

function SocialSettingsPage() {
  const load = useServerFn(getSocialSettings);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => load() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Instagram and Facebook"
        subtitle="Messages from both come into the same conversation as WhatsApp. Nothing is ever answered by itself there: a person writes or approves every reply."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to="/settings">
              <ArrowLeft /> Settings
            </Link>
          </Button>
        }
      />
      {data ? (
        <>
          <Connection settings={data} />
          {data.token ? <Token token={data.token} source={data.source} /> : null}
          <HumanAgent settings={data} />
        </>
      ) : (
        <PageState error={error} />
      )}
    </div>
  );
}

function Connection({ settings }: { settings: SocialSettings }) {
  const connect = useServerFn(connectPage);
  const connecting = useSaving(KEY, () => connect());
  const address =
    typeof window === "undefined" ? "" : `${window.location.origin}/api/public/webhooks/meta`;
  const lines = [
    {
      isDone: settings.hasAppSecret && settings.hasVerifyToken,
      yes: "The app secret and the verify token are set",
      no: "META_APP_SECRET or META_VERIFY_TOKEN is not set",
    },
    {
      isDone: settings.hasToken,
      yes:
        settings.source === "system_user"
          ? "The system user's token is set"
          : "The Page token is set",
      no: "META_SYSTEM_USER_TOKEN is not set",
    },
    {
      isDone: settings.page !== null,
      yes: `Facebook Page: ${settings.page}`,
      no: "Meta does not tell the name of the Facebook Page",
    },
    {
      isDone: settings.instagram !== null,
      yes: `Instagram account: @${settings.instagram}`,
      no: "RiayahOS cannot see the linked Instagram account",
    },
    {
      isDone: settings.isSubscribed,
      yes: "The Page sends its messages to RiayahOS",
      no: "The Page does not send its messages here yet: press the button",
    },
  ];
  const copy = () =>
    navigator.clipboard.writeText(address).then(
      () => toast.success("Address copied."),
      () => toast.error("Could not copy. Select the address and copy it."),
    );
  return (
    <section className="surface-card max-w-3xl space-y-4 p-5 text-sm">
      <h2 className="text-base font-medium">Connection</h2>
      <ul className="space-y-1.5">
        {lines.map(({ isDone, yes, no }) => {
          const Icon = isDone ? CircleCheck : CircleX;
          return (
            <li key={no} className="flex items-start gap-2">
              <Icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${isDone ? "text-success" : "text-warning"}`}
                aria-hidden
              />
              {isDone ? yes : no}
            </li>
          );
        })}
      </ul>
      {settings.problems.map((problem) => (
        <p key={problem} className="break-words text-destructive">
          {problem}
        </p>
      ))}
      <div>
        <p className="text-muted-foreground">Callback URL for the webhooks in the Meta app:</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <code className="min-w-0 break-all rounded-lg bg-muted px-3 py-2">{address}</code>
          <Button variant="outline" className="h-11 sm:h-9" onClick={() => void copy()}>
            <Copy /> Copy
          </Button>
        </div>
      </div>
      <Button
        className="h-11 sm:h-9"
        disabled={!settings.hasToken || connecting.isPending}
        onClick={() => connecting.mutate()}
      >
        {connecting.isPending ? <Loader2 className="animate-spin" /> : <PlugZap />}
        {settings.isSubscribed ? "Connect the Page again" : "Connect the Page"}
      </Button>
    </section>
  );
}

const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** What Meta says about the Page token. The token itself never leaves the server. */
function Token({
  token,
  source,
}: {
  token: NonNullable<SocialSettings["token"]>;
  source: SocialSettings["source"];
}) {
  const isPage = token.type === "PAGE";
  const used =
    source === "page"
      ? "META_PAGE_ACCESS_TOKEN"
      : isPage
        ? "META_SYSTEM_USER_TOKEN: RiayahOS gets the Page token with it"
        : "META_SYSTEM_USER_TOKEN: Meta gives no Page token with it yet";
  const rows = [
    ["Used", used],
    ["Valid", token.isValid ? "Yes" : "No: make a new token"],
    [
      "Type",
      isPage || source === "system_user"
        ? (token.type ?? "Not stated")
        : `${token.type ?? "Not stated"} (it must be PAGE)`,
    ],
    ["Page ID", token.pageId ?? "Not stated"],
    ["Expires", token.expiresAt ? date(token.expiresAt) : "Never"],
    ["Data access until", token.dataExpiresAt ? date(token.dataExpiresAt) : "No end date"],
    ["Permissions", token.scopes.join(", ") || "None"],
  ];
  return (
    <section className="surface-card max-w-3xl space-y-3 p-5 text-sm">
      <h2 className="text-base font-medium">Token check</h2>
      <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[10rem_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {token.missing.length ? (
        <p className="break-words text-warning">Missing for messages: {token.missing.join(", ")}</p>
      ) : null}
    </section>
  );
}

function HumanAgent({ settings }: { settings: SocialSettings }) {
  const save = useServerFn(saveHumanAgent);
  const saving = useSaving(KEY, (isApproved: boolean) => save({ data: { isApproved } }));
  return (
    <section className="surface-card flex max-w-3xl items-start gap-4 p-5 text-sm">
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor="human-agent" className="text-base font-medium">
          Meta approved “Human Agent”
        </Label>
        <p className="text-muted-foreground">
          Switch this on only after Meta has approved it in the app review. Staff can then answer a
          question by hand up to 7 days after the patient&apos;s last message. Prepared messages
          still stop after 24 hours.
        </p>
      </div>
      <Switch
        id="human-agent"
        checked={settings.hasHumanAgent}
        disabled={saving.isPending}
        onCheckedChange={(isOn) => saving.mutate(isOn)}
      />
    </section>
  );
}
