import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  ChevronDown,
  ChevronRight,
  Building2,
  Loader2,
  Mail,
  MessageCircle,
  Newspaper,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Widget } from "@/components/common/Widget";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CoordinatorPicker } from "@/components/leads/LeadActions";
import { LeadActionSheet, type SheetAction } from "@/components/leads/LeadActionSheet";
import { useCanManageLeads } from "@/components/leads/lead-action-hooks";
import { cn } from "@/lib/utils";
import { getMyProfile } from "@/lib/me.functions";
import { getCommandCenter, sendDailyBriefNow } from "@/lib/command-center.functions";
import {
  DAY_COUNT_LABELS,
  actionForItem,
  formatAge,
  groupActionItems,
  readBriefText,
  type ActionEntry,
  type ActionItem,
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

const SEVERITY_TONE: Record<number, string> = {
  1: "border-destructive/30 bg-destructive/5 text-destructive",
  2: "border-warning/30 bg-warning/10 text-warning",
  3: "border-info/30 bg-info/10 text-info",
  4: "border-border bg-muted text-muted-foreground",
};
const SEVERITY_LABEL: Record<number, string> = { 1: "Now", 2: "Today", 3: "Chase", 4: "Assign" };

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
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Workspace"
        title="Command Center"
        subtitle="What needs action now, today's numbers and live activity, from real leads."
        actions={
          <div className="flex items-center gap-2">
            {profile.data?.isAdmin && (
              <Button
                size="sm"
                variant="outline"
                disabled={sendMutation.isPending}
                onClick={() => sendMutation.mutate()}
                title="Build today's brief now and email it (for testing)"
              >
                {sendMutation.isPending ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Mail className="mr-1.5 h-4 w-4" />
                )}
                Send brief now
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={data.isFetching}
              onClick={() => void data.refetch()}
              aria-label="Refresh"
            >
              <RefreshCw className={cn("h-4 w-4", data.isFetching && "animate-spin")} />
            </Button>
          </div>
        }
      />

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
          <Widget
            title="Daily brief"
            description={
              d.latestBrief
                ? `For ${d.latestBrief.briefDate} · Generated at ${when(d.latestBrief.createdAt)}${
                    d.latestBrief.emailedAt
                      ? " · emailed"
                      : d.latestBrief.emailError
                        ? " · email not sent"
                        : ""
                  }`
                : "Sent every morning after 08:00 India time"
            }
            actions={<Newspaper className="h-4 w-4 text-primary" />}
          >
            {!d.briefsReady ? (
              <EmptyState text="Daily briefs are saved once migration 0015 (daily_briefs) is applied." />
            ) : d.latestBrief ? (
              <BriefText body={d.latestBrief.bodyText} />
            ) : (
              <EmptyState text="No brief yet. The first one is written after 08:00 India time." />
            )}
          </Widget>

          <Widget
            title="Needs action now"
            description={`${d.actions.length} item${d.actions.length === 1 ? "" : "s"} · most urgent first, then oldest`}
            actions={<AlertTriangle className="h-4 w-4 text-warning" />}
            contentClassName="p-0"
          >
            {d.actions.length ? (
              <ul className="divide-y divide-border">
                {groupActionItems(d.actions).map((entry) =>
                  entry.kind === "item" ? (
                    <ActionRow key={entry.key} item={entry.item} onAction={setAction} />
                  ) : (
                    <ActionGroupRow key={entry.key} entry={entry} onAction={setAction} />
                  ),
                )}
              </ul>
            ) : (
              <div className="p-5">
                <EmptyState text="Nothing needs action right now." />
              </div>
            )}
          </Widget>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Widget title="Today in numbers" description={`India day ${d.today.date}`}>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {DAY_COUNT_LABELS.map(([key, label]) => (
                  <div key={key} className="rounded-lg border border-border p-3">
                    <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      {label}
                    </dt>
                    <dd className="mt-1 font-display text-2xl font-semibold text-foreground">
                      {d.today.counts[key]}
                    </dd>
                    <dd className="text-[11px] text-muted-foreground">
                      Yesterday {d.yesterday.counts[key]}
                    </dd>
                  </div>
                ))}
              </dl>
            </Widget>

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
        </>
      )}
      <LeadActionSheet action={action} onClose={() => setAction(null)} />
    </div>
  );
}

function SeverityBadge({ severity }: { severity: number }) {
  return (
    <Badge
      variant="outline"
      className={cn("w-16 justify-center text-[11px]", SEVERITY_TONE[severity])}
    >
      {SEVERITY_LABEL[severity]}
    </Badge>
  );
}

/** Low-priority items of one kind on one line, e.g. "6 leads have no coordinator"; click to expand. */
function ActionGroupRow({
  entry,
  onAction,
}: {
  entry: Extract<ActionEntry, { kind: "group" }>;
  onAction: (action: SheetAction) => void;
}) {
  const [open, setOpen] = useState(false);
  const preview = entry.items.slice(0, 6).map((i) => i.leadId);
  const oldest = entry.items.reduce((max, i) => Math.max(max, i.ageHours), 0);
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-muted/50"
      >
        <SeverityBadge severity={entry.severity} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-sm font-medium text-foreground">
            {open ? (
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
            )}
            {entry.text}
          </p>
          {!open && (
            <p className="truncate font-mono text-xs text-muted-foreground">
              {preview.join(", ")}
              {entry.items.length > preview.length
                ? ` and ${entry.items.length - preview.length} more`
                : ""}
            </p>
          )}
        </div>
        <span className="text-xs text-muted-foreground" title="Oldest">
          {formatAge(oldest)}
        </span>
      </button>
      {open && (
        <ul className="divide-y divide-border border-t border-border bg-muted/20 pl-6">
          {entry.items.map((item) => (
            <ActionRow key={item.key} item={item} onAction={onAction} />
          ))}
        </ul>
      )}
    </li>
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
  if (kind === "assign") {
    return <CoordinatorPicker caseId={item.caseId} coordinatorId={null} compact />;
  }
  if (kind === "move") {
    // The workspace shows the proof next to the button.
    return (
      <Button asChild size="sm" variant="outline" className="h-11 sm:h-9">
        <Link
          to="/case-workspace/$caseNumber"
          params={{ caseNumber: item.leadId }}
          search={{ action: "move" }}
        >
          <ArrowRight className="mr-1.5 h-4 w-4" /> {label}
        </Link>
      </Button>
    );
  }
  const Icon = kind === "reply" ? MessageCircle : Building2;
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-11 sm:h-9"
      onClick={() => onAction({ lead: item, kind })}
    >
      <Icon className="mr-1.5 h-4 w-4" /> {label}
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

function ActionRow({
  item,
  onAction,
}: {
  item: ActionItem;
  onAction: (action: SheetAction) => void;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3">
      <SeverityBadge severity={item.severity} />
      <Link
        to="/case-workspace/$caseNumber"
        params={{ caseNumber: item.leadId }}
        className="group min-w-0 flex-1"
      >
        <p className="text-sm font-medium text-foreground group-hover:text-primary">{item.text}</p>
        <p className="text-xs text-muted-foreground">
          <span className="font-mono">{item.leadId}</span> · {item.name}
          {item.condition ? ` · ${item.condition}` : ""}
        </p>
      </Link>
      <span className="text-xs text-muted-foreground" title={`Since ${when(item.sinceAt)}`}>
        {formatAge(item.ageHours)}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <QuickAction item={item} onAction={onAction} />
        <Button asChild size="sm" variant="ghost" className="h-8 px-2.5 text-xs">
          <Link to="/case-workspace/$caseNumber" params={{ caseNumber: item.leadId }}>
            Open <ChevronRight className="ml-0.5 h-3.5 w-3.5" />
          </Link>
        </Button>
      </div>
    </li>
  );
}
