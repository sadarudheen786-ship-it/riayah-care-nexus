import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BrainCircuit,
  CheckCircle2,
  ClipboardList,
  Copy,
  FileText,
  Inbox,
  Loader2,
  MessageCircle,
  Search,
  Sparkles,
  Stethoscope,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import { JourneyProgress } from "@/components/common/JourneyProgress";
import { ChannelIcon } from "@/components/common/ChannelIcon";
import { PageHeader } from "@/components/common/PageHeader";
import { LeadWorkList } from "@/components/leads/LeadWorkList";
import { StatCard } from "@/components/common/StatCard";
import { Widget } from "@/components/common/Widget";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { sourceChannel } from "@/lib/social/channels";
import { cn } from "@/lib/utils";
import {
  createManualLead,
  getLeadDashboard,
  generateTreatmentOptions,
  type LeadRow,
} from "@/lib/leads.functions";
import { LEAD_FILTERS, isLostStatus, readLeadFilter, type LeadFilter } from "@/lib/lead-filters";
import { formatPhoneInternational } from "@/lib/phone-country";

const priorityTone: Record<string, string> = {
  critical: "bg-destructive/10 text-destructive border-destructive/20",
  high: "bg-warning-soft text-warning border-warning/20",
  medium: "bg-info/10 text-info border-info/20",
  low: "bg-muted text-muted-foreground border-border",
};

const seriousnessTone: Record<string, string> = {
  critical: "bg-destructive/10 text-destructive border-destructive/20",
  high: "bg-warning-soft text-warning border-warning/20",
  moderate: "bg-info/10 text-info border-info/20",
  low: "bg-success/10 text-success border-success/20",
};

const temperatureTone: Record<string, string> = {
  hot: "bg-destructive/10 text-destructive border-destructive/20",
  warm: "bg-warning-soft text-warning border-warning/20",
  cold: "bg-info/10 text-info border-info/20",
};

function relativeTime(value: string | null) {
  if (!value) return "—";
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function titleCase(value: string | null | undefined) {
  if (!value) return "—";
  return value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
      <Inbox className="h-7 w-7 text-muted-foreground/60" />
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="max-w-sm text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

export const Route = createFileRoute("/leads")({
  head: () => ({
    meta: [
      { title: "Lead Management — RiayahOS" },
      {
        name: "description",
        content:
          "Live multi-channel patient enquiries with AI-assisted extraction, triage and coordinator routing.",
      },
      { property: "og:title", content: "Lead Management — RiayahOS" },
      {
        property: "og:description",
        content: "Real-time patient enquiry intake, AI triage and conversion tracking.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  // ?filter=uncontacted lists exactly the leads of that count card.
  validateSearch: (search: Record<string, unknown>): { filter?: LeadFilter } => {
    const filter = readLeadFilter(search.filter);
    return filter ? { filter } : {};
  },
  component: LeadManagement,
});

function LeadManagement() {
  const queryClient = useQueryClient();
  const runTreatmentOptions = useServerFn(generateTreatmentOptions);
  const treatmentAllMutation = useMutation({
    mutationFn: () => runTreatmentOptions({ data: {} }),
    onSuccess: (result) => {
      toast.success(result.message);
      void queryClient.invalidateQueries({ queryKey: ["lead-detail"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const fetchDashboard = useServerFn(getLeadDashboard);

  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [coordinatorFilter, setCoordinatorFilter] = useState("all");
  const [seriousnessFilter, setSeriousnessFilter] = useState("all");
  const [temperatureFilter, setTemperatureFilter] = useState("all");
  const { filter } = Route.useSearch();
  const navigate = useNavigate();
  const openLead = (lead: LeadRow) =>
    void navigate({ to: "/case-workspace/$caseNumber", params: { caseNumber: lead.leadId } });
  const [newLeadOpen, setNewLeadOpen] = useState(false);

  const dashboard = useQuery({
    queryKey: ["lead-dashboard"],
    queryFn: () => fetchDashboard(),
    refetchInterval: 60_000,
  });

  const data = dashboard.data;
  const leads = useMemo(() => data?.leads ?? [], [data]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return leads.filter((lead) => {
      if (stageFilter !== "all" && lead.stage !== stageFilter) return false;
      if (priorityFilter !== "all" && lead.urgency !== priorityFilter) return false;
      if (sourceFilter !== "all" && (lead.source ?? "unknown") !== sourceFilter) return false;
      if (coordinatorFilter === "none" && lead.coordinatorId) return false;
      if (
        coordinatorFilter !== "all" &&
        coordinatorFilter !== "none" &&
        lead.coordinatorId !== coordinatorFilter
      ) {
        return false;
      }
      if (seriousnessFilter !== "all" && lead.aiSeriousness !== seriousnessFilter) return false;
      if (temperatureFilter !== "all" && lead.aiTemperature !== temperatureFilter) return false;
      if (!term) return true;
      return [lead.leadId, lead.name, lead.country, lead.condition, lead.phone, lead.whatsapp]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(term));
    });
  }, [
    leads,
    search,
    stageFilter,
    priorityFilter,
    sourceFilter,
    coordinatorFilter,
    seriousnessFilter,
    temperatureFilter,
  ]);

  const counts = data?.counts;
  const maxFunnel = Math.max(1, ...(data?.funnel ?? []).map((f) => f.count));

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["lead-dashboard"] });

  if (filter) {
    return (
      <div>
        <PageHeader
          eyebrow="Leads"
          className="grid-cols-1"
          title={counts ? `${LEAD_FILTERS[filter]} (${counts[filter]})` : LEAD_FILTERS[filter]}
          subtitle="Do the next step for each lead right here."
          actions={
            <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
              <Link to="/leads">
                <ArrowLeft className="mr-1.5 h-4 w-4" /> Lead dashboard
              </Link>
            </Button>
          }
        />
        {counts ? <FilterBar current={filter} counts={counts} /> : null}
        {data ? (
          // Starts again at the top of the list for another card.
          <LeadWorkList key={filter} leads={leads} filter={filter} />
        ) : dashboard.isError ? (
          <p className="text-sm text-destructive">
            The leads could not be loaded. Check your connection and try again.
          </p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading the leads…
          </p>
        )}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Leads"
        title="Lead Management"
        subtitle="Every genuine enquiry received across WhatsApp, website, Messenger, Instagram, ads, email and referrals — structured and prioritised by AI, decided by your team."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={refresh} disabled={dashboard.isFetching}>
              {dashboard.isFetching ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Activity className="mr-2 h-4 w-4" />
              )}
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => treatmentAllMutation.mutate()}
              disabled={treatmentAllMutation.isPending}
              title="Adds AI possible treatment options to reports read before this feature existed"
            >
              {treatmentAllMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="mr-2 h-4 w-4" />
              )}
              Treatment options for old reports
            </Button>
            <Button size="sm" onClick={() => setNewLeadOpen(true)}>
              <UserPlus className="mr-2 h-4 w-4" />
              New Lead
            </Button>
          </>
        }
      />

      {dashboard.isError && (
        <div className="surface-card mb-6 flex items-center gap-3 border-destructive/30 p-4 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4" />
          Unable to load live lead data. Sign in with a staff account and try again.
        </div>
      )}

      {/* KPIs — real counts only */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 xl:grid-cols-6">
        <LeadCountCard label="Total Leads" filter="all" counts={counts} icon={Users} />
        <LeadCountCard
          label="New Today"
          filter="new_today"
          counts={counts}
          icon={Sparkles}
          tone="info"
          hint="Arrived today"
        />
        <LeadCountCard
          label="Uncontacted"
          filter="uncontacted"
          counts={counts}
          icon={MessageCircle}
          tone="warning"
        />
        <LeadCountCard
          label="Reports Pending"
          filter="reports_pending"
          counts={counts}
          icon={FileText}
          tone="warning"
          hint="No report sent yet"
        />
        <LeadCountCard
          label="Medical Review"
          filter="medical_review"
          counts={counts}
          icon={Stethoscope}
          hint="Report with hospital, under 24h"
        />
        <LeadCountCard
          label="Opinion Pending"
          filter="opinion_pending"
          counts={counts}
          icon={ClipboardList}
          tone="warning"
          hint="Hospital over 24h, chase them"
        />
        <LeadCountCard
          label="Plan Received"
          filter="plan_received"
          counts={counts}
          icon={FileText}
          hint="Hospital plan and cost in"
        />
        <LeadCountCard
          label="Quotation Sent"
          filter="quotation_sent"
          counts={counts}
          icon={FileText}
          hint="Our quotation with the patient"
        />
        <LeadCountCard
          label="Converted"
          filter="converted"
          counts={counts}
          icon={CheckCircle2}
          tone="success"
        />
        <LeadCountCard label="Lost" filter="lost" counts={counts} icon={XCircle} />
        <LeadCountCard
          label="Unassigned"
          filter="unassigned"
          counts={counts}
          icon={Users}
          tone="warning"
          hint="Awaiting coordinator"
        />
        <LeadCountCard
          label="Possible Duplicates"
          filter="duplicates"
          counts={counts}
          icon={Copy}
          tone="warning"
          hint="Human review required"
        />
        <LeadCountCard
          label="Conflicting Info"
          filter="conflicts"
          counts={counts}
          icon={AlertTriangle}
          tone="warning"
          hint="Both versions preserved"
        />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {/* Conversion funnel */}
          <Widget
            title="Lead Conversion Funnel"
            description="Live distribution of enquiries across the lead workflow."
          >
            {leads.length === 0 ? (
              <EmptyState
                title="No enquiries captured yet"
                hint="Leads appear here automatically the moment a genuine enquiry arrives from WhatsApp, the website, Messenger, Instagram, a lead ad, email or a manual entry."
              />
            ) : (
              <div className="grid gap-2">
                {data?.funnel.map((stage) => (
                  <div key={stage.stage} className="flex items-center gap-3">
                    <span className="w-36 shrink-0 text-xs font-medium text-muted-foreground">
                      {stage.stage}
                    </span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${(stage.count / maxFunnel) * 100}%` }}
                      />
                    </div>
                    <span className="w-8 text-right font-numeric text-sm font-semibold">
                      {stage.count}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Widget>

          {/* Lead table */}
          <Widget
            title="All Leads"
            description={`${filtered.length} of ${leads.length} enquiries`}
            contentClassName="p-0"
          >
            <div className="flex flex-wrap items-center gap-2 border-b border-border p-4">
              <div className="relative w-full min-w-0 sm:w-44">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search leads"
                  className="h-9 w-full pl-8"
                />
              </div>
              <Select value={stageFilter} onValueChange={setStageFilter}>
                <SelectTrigger className="h-9 w-36">
                  <SelectValue placeholder="Stage" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All stages</SelectItem>
                  {data?.funnel.map((f) => (
                    <SelectItem key={f.stage} value={f.stage}>
                      {f.stage}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                <SelectTrigger className="h-9 w-32">
                  <SelectValue placeholder="Priority" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All priority</SelectItem>
                  <SelectItem value="critical">Critical</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                </SelectContent>
              </Select>
              <Select value={seriousnessFilter} onValueChange={setSeriousnessFilter}>
                <SelectTrigger className="h-9 w-36">
                  <SelectValue placeholder="Seriousness" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All seriousness</SelectItem>
                  <SelectItem value="critical">Critical</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="moderate">Moderate</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                </SelectContent>
              </Select>
              <Select value={temperatureFilter} onValueChange={setTemperatureFilter}>
                <SelectTrigger className="h-9 w-40">
                  <SelectValue placeholder="Temperature" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All temperatures</SelectItem>
                  <SelectItem value="hot">Hot</SelectItem>
                  <SelectItem value="warm">Warm</SelectItem>
                  <SelectItem value="cold">Cold</SelectItem>
                </SelectContent>
              </Select>
              <Select value={sourceFilter} onValueChange={setSourceFilter}>
                <SelectTrigger className="h-9 w-36">
                  <SelectValue placeholder="Source" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All sources</SelectItem>
                  {data?.bySource.map((s) => (
                    <SelectItem key={s.source} value={s.source}>
                      {titleCase(s.source)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={coordinatorFilter} onValueChange={setCoordinatorFilter}>
                <SelectTrigger className="h-9 w-40">
                  <SelectValue placeholder="Coordinator" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All coordinators</SelectItem>
                  <SelectItem value="none">Unassigned</SelectItem>
                  {Array.from(
                    new Map(
                      leads
                        .filter((l) => l.coordinatorId && l.coordinator)
                        .map((l) => [l.coordinatorId as string, l.coordinator as string]),
                    ).entries(),
                  ).map(([id, name]) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {dashboard.isLoading ? (
              <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading live enquiries…
              </div>
            ) : filtered.length === 0 ? (
              <EmptyState
                title={leads.length === 0 ? "No leads yet" : "No leads match these filters"}
                hint={
                  leads.length === 0
                    ? "Connect a channel or add a lead manually. Nothing is simulated — this table only ever shows genuine enquiries."
                    : "Adjust the search or filters to see other enquiries."
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Patient</TableHead>
                      <TableHead>Country</TableHead>
                      <TableHead>Condition</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead>Stage and journey</TableHead>
                      <TableHead>Priority</TableHead>
                      <TableHead>Seriousness</TableHead>
                      <TableHead>Temperature</TableHead>
                      <TableHead>Coordinator</TableHead>
                      <TableHead>Last contact</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((lead) => (
                      <TableRow
                        key={lead.caseId}
                        className="cursor-pointer"
                        onClick={() => openLead(lead)}
                      >
                        <TableCell className="min-w-44">
                          <Link
                            to="/case-workspace/$caseNumber"
                            params={{ caseNumber: lead.leadId }}
                            className="font-medium text-foreground underline-offset-2 hover:underline"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {lead.name}
                          </Link>
                          <div className="text-xs text-muted-foreground">
                            <span className="font-mono">{lead.leadId}</span> ·{" "}
                            {formatPhoneInternational(lead.whatsapp ?? lead.phone) ??
                              "No contact number"}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">
                          {lead.country ?? "—"}
                          {lead.countryFromPhone && (
                            <div className="text-xs text-muted-foreground">from phone code</div>
                          )}
                        </TableCell>
                        <TableCell className="text-sm">
                          {lead.condition ?? (
                            <span className="text-muted-foreground">Not stated yet</span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm">
                          <span className="inline-flex items-center gap-1.5">
                            <ChannelIcon channel={sourceChannel(lead.source)} />
                            {titleCase(lead.source)}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{lead.stage}</Badge>
                          {isLostStatus(lead.status) ? null : (
                            <JourneyProgress stage={lead.workflowStage} className="mt-1.5" />
                          )}
                          {lead.opinionOverdue && (
                            <div className="mt-1 text-xs text-warning">
                              Hospital waiting over 24h
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <Badge className={cn("border", priorityTone[lead.urgency])}>
                              {titleCase(lead.urgency)}
                            </Badge>
                            {lead.aiPriority && !lead.humanConfirmed && (
                              <BrainCircuit className="h-3.5 w-3.5 text-muted-foreground" />
                            )}
                            {lead.hasConflicts && (
                              <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {lead.aiSeriousness ? (
                            <Badge className={cn("border", seriousnessTone[lead.aiSeriousness])}>
                              {titleCase(lead.aiSeriousness)}
                            </Badge>
                          ) : (
                            <span className="text-sm text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {lead.aiTemperature ? (
                            <Badge className={cn("border", temperatureTone[lead.aiTemperature])}>
                              {titleCase(lead.aiTemperature)}
                            </Badge>
                          ) : (
                            <span className="text-sm text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm">
                          {lead.coordinator ?? <span className="text-warning">Unassigned</span>}
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {relativeTime(lead.lastContactAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Widget>
        </div>

        {/* Side column */}
        <div className="space-y-6">
          <Widget title="Intake Health" description="Live status of the capture pipeline.">
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Events today</dt>
                <dd className="font-numeric font-semibold">
                  {data?.intakeHealth.receivedToday ?? 0}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Needs review</dt>
                <dd className="font-numeric font-semibold">
                  {data?.intakeHealth.needsReview ?? 0}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Failed</dt>
                <dd className="font-numeric font-semibold">{data?.intakeHealth.failed ?? 0}</dd>
              </div>
              <Separator />
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Last event</dt>
                <dd>{relativeTime(data?.intakeHealth.lastEventAt ?? null)}</dd>
              </div>
            </dl>
          </Widget>

          <Widget title="Enquiries by Source" description="Attribution from real captured events.">
            {(data?.bySource.length ?? 0) === 0 ? (
              <EmptyState
                title="No attribution yet"
                hint="Source data appears as enquiries arrive."
              />
            ) : (
              <ul className="space-y-2 text-sm">
                {data?.bySource.map((s) => (
                  <li key={s.source} className="flex items-center justify-between">
                    <span>{titleCase(s.source)}</span>
                    <span className="font-numeric font-semibold">{s.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </Widget>

          <Widget title="Recent Enquiries" description="Newest genuine leads first.">
            {leads.length === 0 ? (
              <EmptyState
                title="Nothing captured yet"
                hint="New enquiries will appear here instantly."
              />
            ) : (
              <ul className="space-y-3">
                {leads.slice(0, 6).map((lead) => (
                  <li key={lead.caseId}>
                    <button
                      className="w-full rounded-lg border border-border p-3 text-left transition-colors hover:bg-muted/50"
                      onClick={() => openLead(lead)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium">{lead.name}</span>
                        <span className="text-[11px] text-muted-foreground">
                          {relativeTime(lead.createdAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {titleCase(lead.source)} · {lead.stage}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Widget>
        </div>
      </div>

      <NewLeadDialog open={newLeadOpen} onOpenChange={setNewLeadOpen} onCreated={refresh} />
    </div>
  );
}

/** Every list with its number, to go from one to the next. */
function FilterBar({
  current,
  counts,
}: {
  current: LeadFilter;
  counts: Record<LeadFilter, number>;
}) {
  const here = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    here.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [current]);
  return (
    <nav
      aria-label="Lead lists"
      className="-mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-2 sm:mx-0 sm:flex-wrap sm:px-0"
    >
      {(Object.keys(LEAD_FILTERS) as LeadFilter[]).map((filter) => (
        <Link
          key={filter}
          ref={filter === current ? here : undefined}
          to="/leads"
          search={{ filter }}
          aria-current={filter === current ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm sm:min-h-9",
            filter === current
              ? "border-primary bg-primary font-medium text-primary-foreground"
              : "border-transparent bg-surface text-foreground hover:border-primary",
          )}
        >
          {LEAD_FILTERS[filter]} <span className="tabular font-medium">{counts[filter]}</span>
        </Link>
      ))}
    </nav>
  );
}

/** A count card that opens the list of exactly those leads. */
function LeadCountCard({
  filter,
  counts,
  ...card
}: {
  filter: LeadFilter;
  counts: Record<LeadFilter, number> | undefined;
} & Omit<ComponentProps<typeof StatCard>, "value">) {
  return (
    <Link
      to="/leads"
      search={{ filter }}
      className="block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&>*]:h-full"
    >
      <StatCard {...card} value={counts ? String(counts[filter]) : "—"} />
    </Link>
  );
}

/* ------------------------------------------------------------------ */

function NewLeadDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
}) {
  const create = useServerFn(createManualLead);
  const [form, setForm] = useState({
    name: "",
    phone: "",
    whatsapp: "",
    email: "",
    country: "",
    message: "",
  });

  const mutation = useMutation({
    mutationFn: () => create({ data: { ...form, channel: "manual" as const } }),
    onSuccess: () => {
      toast.success("Lead captured and sent through the intake pipeline.");
      onOpenChange(false);
      setForm({ name: "", phone: "", whatsapp: "", email: "", country: "", message: "" });
      onCreated();
    },
    onError: (error: Error) => toast.error(error.message || "Could not create the lead."),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New Lead</DialogTitle>
          <DialogDescription>
            Manually captured enquiries go through the same AI extraction, triage and routing as
            every other channel.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="lead-name">Patient / enquirer name</Label>
            <Input
              id="lead-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="lead-phone">Phone</Label>
              <Input
                id="lead-phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="lead-wa">WhatsApp</Label>
              <Input
                id="lead-wa"
                value={form.whatsapp}
                onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="lead-email">Email</Label>
              <Input
                id="lead-email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="lead-country">Country</Label>
              <Input
                id="lead-country"
                value={form.country}
                onChange={(e) => setForm({ ...form, country: e.target.value })}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="lead-message">What the patient said</Label>
            <Textarea
              id="lead-message"
              rows={4}
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
              placeholder="Paste the enquiry exactly as received. Only explicitly stated information is extracted."
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || form.name.trim().length === 0}
          >
            {mutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Capture Lead
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
