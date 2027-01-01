import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ArrowRight,
  BadgeCheck,
  Bot,
  Building2,
  ChevronRight,
  Clock,
  Flame,
  Hourglass,
  Loader2,
  Mail,
  MessageCircle,
  Newspaper,
  PlaneLanding,
  RefreshCw,
  TriangleAlert,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { DraftsToApprove } from "@/components/agents/DraftsToApprove";
import { ComplaintSteps } from "@/components/agents/ComplaintCard";
import { PulsesList } from "@/components/agents/PulseCard";
import { ReviewsList } from "@/components/agents/ReviewCard";
import { CareDraftsList } from "@/components/care/CareDraftsList";
import { GreetingsToApprove } from "@/components/care/GreetingsToApprove";
import { UpcomingFollowUps } from "@/components/care/UpcomingFollowUps";
import { OpenProtocols } from "@/components/care/OpenProtocols";
import { NightAlerts } from "@/components/care/NightAlerts";
import { TrustPacksList } from "@/components/agents/TrustPackCard";
import { DoctorCallsList } from "@/components/calls/DoctorCallCard";
import { FirstReplyCard } from "@/components/agents/FirstReplyCard";
import { CallsList } from "@/components/calls/CallCard";
import { ON_HERO } from "@/components/common/on-hero";
import { JourneyProgress } from "@/components/common/JourneyProgress";
import { PatientAvatar } from "@/components/common/PatientAvatar";
import { Widget } from "@/components/common/Widget";
import { Button } from "@/components/ui/button";
import { CoordinatorPicker } from "@/components/leads/LeadActions";
import { LeadActionSheet, type SheetAction } from "@/components/leads/LeadActionSheet";
import { useCanManageLeads } from "@/components/leads/lead-action-hooks";
import { ChannelIcon } from "@/components/common/ChannelIcon";
import { sourceChannel } from "@/lib/social/channels";
import { cn } from "@/lib/utils";
import { getMyProfile } from "@/lib/me.functions";
import { getCommandCenter, sendDailyBriefNow } from "@/lib/command-center.functions";
import {
  ACTION_LANES,
  DAY_COUNT_LABELS,
  actionForItem,
  formatAge,
  readBriefText,
  type ActionItem,
  type TodayProgress,
} from "@/lib/command-center";

export const Route = createFileRoute("/command-center")({
  head: () => ({
    meta: [
      { title: "Command Center — RiayahOS" },
      { name: "description", content: "What needs action now, today's numbers and live activity." },
    ],
  }),
  component: CommandCenterPage,
});

const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

/** Every colour comes with a word and an icon. */
const SEVERITY: Record<number, { label: string; icon: LucideIcon; tone: string }> = {
  0: { label: "Urgent", icon: TriangleAlert, tone: "bg-destructive text-destructive-foreground" },
  1: { label: "Now", icon: Flame, tone: "bg-destructive/10 text-destructive" },
  2: { label: "Today", icon: Clock, tone: "bg-warning-soft text-warning" },
  3: { label: "Chase", icon: Hourglass, tone: "bg-info/10 text-info" },
  4: { label: "Assign", icon: UserPlus, tone: "bg-muted text-muted-foreground" },
};

/** In the order of ACTION_LANES. */
const LANE_ICONS: LucideIcon[] = [MessageCircle, PlaneLanding, Building2, BadgeCheck, UserPlus];
const LANE_PAGE = 5;

function greetingFor(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
      {text}
    </div>
  );
}

function CommandCenterPage() {
  const fetchData = useServerFn(getCommandCenter);
  const fetchProfile = useServerFn(getMyProfile);
  const sendNow = useServerFn(sendDailyBriefNow);
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: ["command-center"],
    queryFn: () => fetchData(),
    refetchInterval: 60_000,
  });
  const profile = useQuery({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
    staleTime: 5 * 60_000,
  });
  const sendMutation = useMutation({
    mutationFn: () => sendNow(),
    onSuccess: async (outcome) => {
      // Refresh the Daily brief card first, so the toast and the new brief appear together.
      await queryClient.invalidateQueries({ queryKey: ["command-center"] });
      toast.success("Daily brief sent", { description: outcome.message });
    },
    onError: async (error: unknown) => {
      // A failed email still saves the brief with its error: show that too.
      await queryClient.invalidateQueries({ queryKey: ["command-center"] });
      toast.error("Daily brief not sent", {
        description: error instanceof Error ? error.message : "Something went wrong.",
      });
    },
  });

  const [action, setAction] = useState<SheetAction | null>(null);
  const d = data.data;
  const name = profile.data?.fullName || profile.data?.email?.split("@")[0];
  const firstName = name?.split(/\s+/)[0];
  return (
    <div className="space-y-6">
      <section className="rounded-[1.75rem] bg-hero p-5 text-hero-foreground sm:px-8 sm:py-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-medium leading-snug sm:text-[28px]">
              {/* The time of day is the reader's, so only once the browser has the page. */}
              {profile.data ? greetingFor(new Date().getHours()) : "Welcome"}
              {firstName ? <bdi>, {firstName}</bdi> : null}
            </h1>
            <p className="mt-1 text-hero-muted">{d ? workLeft(d.progress) : "Command Center"}</p>
          </div>
          <div className="flex items-center gap-2">
            {profile.data?.isAdmin && (
              <Button
                size="sm"
                variant="outline"
                className={ON_HERO}
                disabled={sendMutation.isPending}
                onClick={() => sendMutation.mutate()}
                title="Build today's brief now and email it (for testing)"
              >
                {sendMutation.isPending ? <Loader2 className="animate-spin" /> : <Mail />}
                Send brief now
              </Button>
            )}
            <Button
              size="icon"
              variant="outline"
              className={ON_HERO}
              disabled={data.isFetching}
              onClick={() => void data.refetch()}
              aria-label="Refresh"
            >
              <RefreshCw className={cn(data.isFetching && "animate-spin")} />
            </Button>
          </div>
        </div>
        {d ? (
          <>
            <DoneToday progress={d.progress} />
            <dl
              className="mt-6 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-hero-line pt-5 sm:grid-cols-3 xl:grid-cols-6"
              aria-label={`Today in numbers, India day ${d.today.date}`}
            >
              {DAY_COUNT_LABELS.map(([key, label]) => (
                <div key={key}>
                  <dt className="text-[13px] text-hero-muted">{label}</dt>
                  <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                    <span className="tabular text-2xl font-medium text-gold">
                      {d.today.counts[key]}
                    </span>
                    <span className="text-[13px] text-hero-muted">
                      Yesterday {d.yesterday.counts[key]}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          </>
        ) : null}
      </section>

      {data.isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : data.error || !d ? (
        <p className="text-sm text-destructive">
          {data.error instanceof Error ? data.error.message : "Could not load the Command Center."}
        </p>
      ) : (
        <>
          <NightAlerts />
          <OpenProtocols />
          <DraftsToApprove />
          <TrustPacksList />
          <PulsesList />
          <ReviewsList />
          <CareDraftsList />
          <GreetingsToApprove />
          <UpcomingFollowUps isShort />
          <CallsList />
          <DoctorCallsList />
          <div className="grid items-start gap-x-4 gap-y-6 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
            {ACTION_LANES.map((lane, i) => (
              <Lane
                key={lane.title}
                title={lane.title}
                icon={LANE_ICONS[i]}
                items={d.actions.filter((a) => lane.reasons.includes(a.reason))}
                onAction={setAction}
              />
            ))}
          </div>

          <div className="grid items-start gap-6 xl:grid-cols-2">
            <div className="space-y-6">
              <FirstReplyCard />
              <details className="surface-card group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-[inherit] px-5 py-4 [&::-webkit-details-marker]:hidden">
                  <Newspaper className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">Daily brief</span>
                    <span className="block text-[13px] text-muted-foreground">
                      {d.latestBrief
                        ? `For ${d.latestBrief.briefDate}, written ${when(d.latestBrief.createdAt)}${
                            d.latestBrief.emailedAt
                              ? ", emailed"
                              : d.latestBrief.emailError
                                ? ", email not sent"
                                : ""
                          }`
                        : "Sent every morning after 08:00 India time"}
                    </span>
                  </span>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                    aria-hidden
                  />
                </summary>
                <div className="px-5 pb-5">
                  {!d.briefsReady ? (
                    <EmptyState text="Daily briefs are saved once migration 0015 (daily_briefs) is applied." />
                  ) : d.latestBrief ? (
                    <BriefText body={d.latestBrief.bodyText} />
                  ) : (
                    <EmptyState text="No brief yet. The first one is written after 08:00 India time." />
                  )}
                </div>
              </details>
              <Widget title="Pipeline" description="Leads per stage">
                {d.pipeline.some((p) => p.count > 0) ? (
                  <ul className="space-y-1.5">
                    {d.pipeline.map((p) => {
                      const max = Math.max(...d.pipeline.map((x) => x.count), 1);
                      return (
                        <li
                          key={p.stage}
                          className="grid grid-cols-[minmax(0,11rem)_1fr_2.5rem] items-center gap-2 text-xs"
                        >
                          <span className="truncate text-muted-foreground">{p.label}</span>
                          <span className="h-2 rounded-full bg-muted">
                            <span
                              className={cn(
                                "block h-2 rounded-full",
                                p.stage === "lost" ? "bg-muted-foreground/40" : "bg-primary",
                              )}
                              style={{ width: `${(p.count / max) * 100}%` }}
                            />
                          </span>
                          <span className="text-right font-medium text-foreground">{p.count}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <EmptyState text="No leads yet." />
                )}
              </Widget>
            </div>
            <Widget title="Live activity" description="The latest 20 events across all leads">
              {d.activity.length ? (
                <ol className="relative space-y-4 border-l border-border pl-5">
                  {d.activity.map((e) => (
                    <li key={e.id} className="relative">
                      <span
                        className={cn(
                          "absolute -left-[26px] top-1 h-3 w-3 rounded-full border-2 border-background",
                          e.byAi ? "bg-accent" : "bg-primary",
                        )}
                      />
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-sm text-foreground">
                          {e.byAi && <Bot className="h-3.5 w-3.5 text-muted-foreground" />}
                          <span className="font-medium">{e.title}</span>
                          {e.leadId && (
                            <Link
                              to="/case-workspace/$caseNumber"
                              params={{ caseNumber: e.leadId }}
                              className="text-xs text-primary underline-offset-2 hover:underline"
                            >
                              {e.leadId} {e.name}
                            </Link>
                          )}
                        </p>
                        <span className="text-[11px] text-muted-foreground">{when(e.at)}</span>
                      </div>
                      {(e.detail || (e.by && !e.byAi)) && (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {[e.detail, e.by && !e.byAi ? `by ${e.by}` : null]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <EmptyState text="No activity yet." />
              )}
            </Widget>
          </div>
        </>
      )}
      <LeadActionSheet action={action} onClose={() => setAction(null)} />
    </div>
  );
}

function workLeft({ waiting }: TodayProgress): string {
  if (!waiting) return "Nobody is waiting. Everything is done for now.";
  return waiting === 1
    ? "1 patient needs something from you."
    : `${waiting} patients need something from you.`;
}

/** How much of today's work is done, as a number and a bar. */
function DoneToday({ progress }: { progress: TodayProgress }) {
  const { done, waiting, percent } = progress;
  return (
    <div className="mt-5 flex items-center gap-4">
      <p className="tabular text-4xl font-medium leading-none text-gold">{percent}%</p>
      <div className="min-w-0 max-w-xl flex-1">
        <p className="mb-2 text-sm">
          Done today: {done} of {done + waiting} {done + waiting === 1 ? "patient" : "patients"}
        </p>
        <div
          role="progressbar"
          aria-label="Done today"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-2.5 overflow-hidden rounded-full bg-hero-line"
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
        </div>
      </div>
    </div>
  );
}

/** One kind of job: the most urgent first, and the rest behind "Show more". */
function Lane({
  title,
  icon: Icon,
  items,
  onAction,
}: {
  title: string;
  icon: LucideIcon;
  items: ActionItem[];
  onAction: (action: SheetAction) => void;
}) {
  const [pages, setPages] = useState(1);
  const shown = items.slice(0, pages * LANE_PAGE);
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
        <Icon className="h-[18px] w-[18px]" aria-hidden />
        <span className="flex-1">{title}</span>
        <span className="tabular min-w-7 rounded-full bg-surface px-2 py-0.5 text-center text-sm">
          {items.length}
        </span>
      </h2>
      {items.length ? (
        <ul className="space-y-3">
          {shown.map((item) => (
            <JobCard key={item.key} item={item} onAction={onAction} />
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2 rounded-[1.375rem] border border-dashed border-input px-4 py-5 text-sm text-muted-foreground">
          <BadgeCheck className="h-4 w-4 text-success" aria-hidden /> All done here
        </p>
      )}
      {items.length > shown.length ? (
        <Button variant="ghost" className="mt-2 w-full" onClick={() => setPages((n) => n + 1)}>
          Show more ({items.length - shown.length} left)
        </Button>
      ) : null}
    </section>
  );
}

/** The action of an item, done right here where that is possible. */
function QuickAction({
  item,
  onAction,
}: {
  item: ActionItem;
  onAction: (action: SheetAction) => void;
}) {
  const canManage = useCanManageLeads();
  const { kind, label } = actionForItem(item);
  if (!canManage) return null;
  if (item.complaint) {
    return <ComplaintSteps caseId={item.caseId} phone={item.whatsapp} {...item.complaint} />;
  }
  if (kind === "assign") {
    return (
      <CoordinatorPicker
        caseId={item.caseId}
        coordinatorId={null}
        compact
        className="[&>button]:w-full"
      />
    );
  }
  if (kind === "move" || kind === "arrival") {
    // The workspace shows the proof, or the arrival plan, next to the button.
    return (
      <Button asChild className="h-auto min-h-10 w-full whitespace-normal py-2">
        <Link
          to="/case-workspace/$caseNumber"
          params={{ caseNumber: item.leadId }}
          search={{ action: kind }}
        >
          <ArrowRight /> {label}
        </Link>
      </Button>
    );
  }
  const Icon = kind === "reply" ? MessageCircle : Building2;
  return (
    <Button className="min-h-10 w-full" onClick={() => onAction({ lead: item, kind })}>
      <Icon /> {label}
    </Button>
  );
}

/** The saved brief, with its email buttons as buttons. */
function BriefText({ body }: { body: string }) {
  return (
    <div className="text-sm leading-relaxed text-foreground">
      {readBriefText(body).map((line, i) =>
        "path" in line ? (
          <div key={i} className="mb-2 ml-3 mt-1">
            <Button asChild size="sm" variant="outline" className="h-11 sm:h-8">
              <a href={line.path}>{line.label}</a>
            </Button>
          </div>
        ) : (
          <p key={i} className="min-h-[1lh]" dir="auto">
            {line.text}
          </p>
        ),
      )}
    </div>
  );
}

function JobCard({
  item,
  onAction,
}: {
  item: ActionItem;
  onAction: (action: SheetAction) => void;
}) {
  const { label, icon: Icon, tone } = SEVERITY[item.severity];
  return (
    <li className="surface-card p-4">
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium",
            tone,
          )}
        >
          <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
        </span>
        <span className="text-muted-foreground" title={`Since ${when(item.sinceAt)}`}>
          {formatAge(item.ageHours)}
        </span>
      </div>
      <Link
        to="/case-workspace/$caseNumber"
        params={{ caseNumber: item.leadId }}
        className="group mt-2.5 flex min-h-11 items-center gap-3 rounded-xl"
      >
        <PatientAvatar name={item.name} />
        <span className="min-w-0">
          <bdi className="block w-fit max-w-full break-words font-medium group-hover:text-primary">
            {item.name}
          </bdi>
          <span className="block break-words text-[13px] text-muted-foreground">
            <ChannelIcon
              channel={sourceChannel(item.source)}
              isNamed
              className="mr-1.5 inline h-3.5 w-3.5"
            />
            {item.leadId}
            {item.condition ? (
              <>
                , <bdi>{item.condition}</bdi>
              </>
            ) : null}
          </span>
        </span>
      </Link>
      {item.reason === "no_coordinator" ? null : <p className="mt-2.5 text-sm">{item.text}</p>}
      <JourneyProgress stage={item.workflowStage} className="mt-2.5" />
      <div className="mt-3 space-y-1">
        <QuickAction item={item} onAction={onAction} />
        <Button asChild size="sm" variant="ghost" className="w-full">
          <Link to="/case-workspace/$caseNumber" params={{ caseNumber: item.leadId }}>
            Open workspace <ChevronRight />
          </Link>
        </Button>
      </div>
    </li>
  );
}
