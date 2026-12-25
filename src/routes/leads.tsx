import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  Eye,
  FileText,
  Inbox,
  Loader2,
  Mail,
  MessageCircle,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { StatCard } from "@/components/common/StatCard";
import { Widget } from "@/components/common/Widget";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  listHospitalContacts,
  listLeadHospitalEmails,
  markHospitalReplied,
  remindHospitalNow,
  sendLeadToHospitals,
} from "@/lib/hospital-referral.functions";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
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
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  createManualLead,
  getLeadDashboard,
  getLeadDetail,
  getLeadReportSignedUrl,
  assignLeadCoordinator,
  generateTreatmentOptions,
  listCoordinators,
  markLeadLost,
  overrideLeadPriority,
  reopenLead,
  retryLeadAttachment,
  updateLeadStage,
  reviewExtractedFact,
  type LeadAiBrief,
  type LeadIntakeAttachment,
  type LeadRow,
} from "@/lib/leads.functions";
import { getMyProfile } from "@/lib/me.functions";
import {
  LOST_REASONS,
  STAGE_CHOICES,
  stageLabel,
  type LostReason,
  type WorkflowStage,
} from "@/lib/lead-stages";
import {
  attachmentBadges,
  canRetryAttachment,
  isAttachmentStored,
  type AttachmentBadge,
} from "@/lib/whatsapp/attachment-status";

const priorityTone: Record<string, string> = {
  critical: "bg-destructive/10 text-destructive border-destructive/20",
  high: "bg-warning/10 text-warning border-warning/20",
  medium: "bg-info/10 text-info border-info/20",
  low: "bg-muted text-muted-foreground border-border",
};

const seriousnessTone: Record<string, string> = {
  critical: "bg-destructive/10 text-destructive border-destructive/20",
  high: "bg-warning/10 text-warning border-warning/20",
  moderate: "bg-info/10 text-info border-info/20",
  low: "bg-success/10 text-success border-success/20",
};

const temperatureTone: Record<string, string> = {
  hot: "bg-destructive/10 text-destructive border-destructive/20",
  warm: "bg-warning/10 text-warning border-warning/20",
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

function parseMessageAttachments(value: unknown): Array<{ url: string; type: string }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
    const attachment = item as Record<string, unknown>;
    if (typeof attachment.url !== "string" || typeof attachment.type !== "string") return [];
    try {
      const url = new URL(attachment.url);
      if (url.protocol !== "https:" && url.protocol !== "http:") return [];
      return [{ url: url.toString(), type: attachment.type }];
    } catch {
      return [];
    }
  });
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
  const [selected, setSelected] = useState<LeadRow | null>(null);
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

  const k = data?.kpis;
  const maxFunnel = Math.max(1, ...(data?.funnel ?? []).map((f) => f.count));

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["lead-dashboard"] });

  return (
    <div>
      <PageHeader
        eyebrow="Module 2.1"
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
        <StatCard label="Total Leads" value={String(k?.totalLeads ?? 0)} icon={Users} />
        <StatCard
          label="New Today"
          value={String(k?.newLeads ?? 0)}
          icon={Sparkles}
          tone="info"
          hint="Arrived today"
        />
        <StatCard
          label="Uncontacted"
          value={String(k?.uncontacted ?? 0)}
          icon={MessageCircle}
          tone="warning"
        />
        <StatCard
          label="Reports Pending"
          value={String(k?.reportsPending ?? 0)}
          icon={FileText}
          tone="warning"
          hint="No report sent yet"
        />
        <StatCard
          label="Medical Review"
          value={String(k?.medicalReviewPending ?? 0)}
          icon={Stethoscope}
          hint="Report with hospital, under 24h"
        />
        <StatCard
          label="Opinion Pending"
          value={String(k?.hospitalOpinionPending ?? 0)}
          icon={ClipboardList}
          tone="warning"
          hint="Hospital over 24h, chase them"
        />
        <StatCard
          label="Plan Received"
          value={String(k?.planReceived ?? 0)}
          icon={FileText}
          hint="Hospital plan and cost in"
        />
        <StatCard
          label="Quotation Sent"
          value={String(k?.quotationSent ?? 0)}
          icon={FileText}
          hint="Our quotation with the patient"
        />
        <StatCard
          label="Converted"
          value={String(k?.converted ?? 0)}
          icon={CheckCircle2}
          tone="success"
        />
        <StatCard label="Lost" value={String(k?.lost ?? 0)} icon={XCircle} />
        <StatCard
          label="Unassigned"
          value={String(k?.unassigned ?? 0)}
          icon={Users}
          tone="warning"
          hint="Awaiting coordinator"
        />
        <StatCard
          label="Possible Duplicates"
          value={String(k?.needsIdentityReview ?? 0)}
          icon={Copy}
          tone="warning"
          hint="Human review required"
        />
        <StatCard
          label="Conflicting Info"
          value={String(k?.conflictingFacts ?? 0)}
          icon={AlertTriangle}
          tone="warning"
          hint="Both versions preserved"
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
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
                      <TableHead>Stage</TableHead>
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
                        onClick={() => setSelected(lead)}
                      >
                        <TableCell>
                          <div className="font-medium text-foreground">{lead.name}</div>
                          <div className="text-xs text-muted-foreground">
                            <span className="font-mono">{lead.leadId}</span> ·{" "}
                            {lead.whatsapp ?? lead.phone ?? "No contact number"}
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
                        <TableCell className="text-sm">{titleCase(lead.source)}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{lead.stage}</Badge>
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
                      onClick={() => setSelected(lead)}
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

      <LeadDetailSheet
        lead={selected ? (leads.find((l) => l.caseId === selected.caseId) ?? selected) : null}
        onClose={() => setSelected(null)}
        onChanged={refresh}
      />
      <NewLeadDialog open={newLeadOpen} onOpenChange={setNewLeadOpen} onCreated={refresh} />
    </div>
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

/* ------------------------------------------------------------------ */

function LeadDetailSheet({
  lead,
  onClose,
  onChanged,
}: {
  lead: LeadRow | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const fetchDetail = useServerFn(getLeadDetail);
  const getReportLink = useServerFn(getLeadReportSignedUrl);
  const override = useServerFn(overrideLeadPriority);
  const review = useServerFn(reviewExtractedFact);
  const retryAttachment = useServerFn(retryLeadAttachment);
  const fetchProfile = useServerFn(getMyProfile);
  const moveStage = useServerFn(updateLeadStage);
  const markLost = useServerFn(markLeadLost);
  const reopen = useServerFn(reopenLead);
  const [nextStage, setNextStage] = useState<string>("");
  const [stageNote, setStageNote] = useState("");
  const fetchCoordinators = useServerFn(listCoordinators);
  const assign = useServerFn(assignLeadCoordinator);
  const coordinators = useQuery({
    queryKey: ["coordinators"],
    queryFn: () => fetchCoordinators(),
    staleTime: 5 * 60_000,
  });
  const [lostReason, setLostReason] = useState<string>("");
  const [overrideReason, setOverrideReason] = useState("");
  const [overridePriority, setOverridePriority] = useState("high");
  const [openingReportId, setOpeningReportId] = useState<string | null>(null);

  const detail = useQuery({
    queryKey: ["lead-detail", lead?.caseId],
    queryFn: () => fetchDetail({ data: { caseId: lead!.caseId } }),
    enabled: Boolean(lead),
  });
  const profile = useQuery({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
    staleTime: 5 * 60_000,
  });

  const retryMutation = useMutation({
    mutationFn: (attachmentId: string) => retryAttachment({ data: { attachmentId } }),
    onSuccess: (outcome) => {
      if (outcome.ok) toast.success(outcome.message);
      else toast.error(outcome.message);
      detail.refetch();
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const stageDone = (outcome: { message: string }) => {
    toast.success(outcome.message);
    setNextStage("");
    setStageNote("");
    setLostReason("");
    detail.refetch();
    onChanged();
  };
  const stageMutation = useMutation({
    mutationFn: () =>
      moveStage({
        data: {
          caseId: lead!.caseId,
          stage: nextStage as WorkflowStage,
          note: stageNote.trim() || undefined,
        },
      }),
    onSuccess: stageDone,
    onError: (e: Error) => toast.error(e.message),
  });
  const lostMutation = useMutation({
    mutationFn: () =>
      markLost({
        data: {
          caseId: lead!.caseId,
          reason: lostReason as LostReason,
          note: stageNote.trim() || undefined,
        },
      }),
    onSuccess: stageDone,
    onError: (e: Error) => toast.error(e.message),
  });
  const reopenMutation = useMutation({
    mutationFn: () => reopen({ data: { caseId: lead!.caseId } }),
    onSuccess: stageDone,
    onError: (e: Error) => toast.error(e.message),
  });
  const assignMutation = useMutation({
    mutationFn: (coordinatorId: string | null) =>
      assign({ data: { caseId: lead!.caseId, coordinatorId } }),
    onSuccess: (outcome) => {
      toast.success(outcome.message);
      detail.refetch();
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const isLost = lead?.status === "lost" || lead?.status === "cancelled";
  const stageBusy = stageMutation.isPending || lostMutation.isPending || reopenMutation.isPending;

  const overrideMutation = useMutation({
    mutationFn: () =>
      override({
        data: {
          caseId: lead!.caseId,
          priority: overridePriority as "low" | "medium" | "high" | "critical",
          reason: overrideReason,
        },
      }),
    onSuccess: () => {
      toast.success("Priority updated by human decision.");
      setOverrideReason("");
      detail.refetch();
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reviewMutation = useMutation({
    mutationFn: (vars: { factId: string; decision: "confirmed" | "rejected" }) =>
      review({ data: vars }),
    onSuccess: () => {
      detail.refetch();
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openReport = async (attachmentId: string, download: boolean) => {
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setOpeningReportId(attachmentId);
    try {
      const signedUrl = await getReportLink({ data: { attachmentId, download } });
      if (tab) tab.location.assign(signedUrl);
      else window.location.assign(signedUrl);
    } catch {
      tab?.close();
      toast.error("This private report could not be opened.");
    } finally {
      setOpeningReportId(null);
    }
  };

  const currentTriage = detail.data?.triage.find((t) => t.is_current);
  const conversationItems = [
    ...(detail.data?.communications ?? []).map((message) => ({
      id: `communication:${message.id}`,
      source: titleCase(message.channel),
      direction: titleCase(message.direction),
      occurredAt: message.occurred_at,
      text: message.body,
      attachments: [] as Array<{ url: string; type: string }>,
    })),
    ...(detail.data?.leadMessages ?? []).map((message) => ({
      id: `lead-message:${message.id}`,
      source: titleCase(message.source),
      direction: titleCase(message.direction),
      occurredAt: message.received_at,
      text: message.text,
      attachments: parseMessageAttachments(message.attachments),
    })),
  ].sort(
    (left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime(),
  );

  return (
    <Sheet open={Boolean(lead)} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="w-full overflow-hidden p-0 sm:max-w-xl">
        <SheetHeader className="border-b border-border px-6 py-4">
          <SheetTitle>{lead?.name ?? "Lead"}</SheetTitle>
          {lead && <p className="font-mono text-xs text-muted-foreground">{lead.leadId}</p>}
          <p className="text-xs text-muted-foreground">
            {titleCase(lead?.source)} · {lead?.country ?? "Country not stated"} · {lead?.stage}
          </p>
        </SheetHeader>

        <ScrollArea className="h-[calc(100vh-5rem)]">
          <div className="space-y-6 px-6 py-5">
            {lead && (
              <section className="surface-card space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold">Lead stage</div>
                  <Badge variant="outline">
                    {isLost ? "Lost" : stageLabel(lead.workflowStage)}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-24 text-xs text-muted-foreground">Coordinator</span>
                  <Select
                    value={lead.coordinatorId ?? "none"}
                    onValueChange={(value) =>
                      assignMutation.mutate(value === "none" ? null : value)
                    }
                    disabled={assignMutation.isPending}
                  >
                    <SelectTrigger className="h-9 min-w-[12rem] flex-1">
                      <SelectValue placeholder="Assign a coordinator…" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Unassigned</SelectItem>
                      {(coordinators.data ?? []).map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                          {c.isMe ? " (me)" : c.jobTitle ? ` · ${c.jobTitle}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {assignMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                </div>
                {isLost ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={stageBusy}
                    onClick={() => reopenMutation.mutate()}
                  >
                    {reopenMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Reopen lead
                  </Button>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <Select value={nextStage} onValueChange={setNextStage}>
                        <SelectTrigger className="h-9 min-w-[12rem] flex-1">
                          <SelectValue placeholder="Move to stage…" />
                        </SelectTrigger>
                        <SelectContent>
                          {STAGE_CHOICES.filter((c) => c.value !== lead.workflowStage).map((c) => (
                            <SelectItem key={c.value} value={c.value}>
                              {c.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        size="sm"
                        className="h-9"
                        disabled={!nextStage || stageBusy}
                        onClick={() => stageMutation.mutate()}
                      >
                        {stageMutation.isPending && (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        )}
                        Move
                      </Button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Select value={lostReason} onValueChange={setLostReason}>
                        <SelectTrigger className="h-9 min-w-[12rem] flex-1">
                          <SelectValue placeholder="Mark as lost / not a patient…" />
                        </SelectTrigger>
                        <SelectContent>
                          {LOST_REASONS.map((r) => (
                            <SelectItem key={r.value} value={r.value}>
                              {r.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9"
                        disabled={!lostReason || stageBusy}
                        onClick={() => lostMutation.mutate()}
                      >
                        {lostMutation.isPending && (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        )}
                        Mark lost
                      </Button>
                    </div>
                  </>
                )}
                {!isLost && (
                  <Input
                    className="h-9"
                    placeholder="Note (optional, saved in the lead's history)"
                    value={stageNote}
                    onChange={(e) => setStageNote(e.target.value)}
                  />
                )}
              </section>
            )}
            {lead && <SendToHospitalCard caseId={lead.caseId} leadId={lead.leadId} />}
            <Tabs defaultValue="ai">
              <TabsList className="w-full">
                <TabsTrigger value="ai" className="flex-1">
                  AI Assessment
                </TabsTrigger>
                <TabsTrigger value="evidence" className="flex-1">
                  Evidence
                </TabsTrigger>
                <TabsTrigger value="conversation" className="flex-1">
                  Conversation
                </TabsTrigger>
              </TabsList>

              <TabsContent value="ai" className="mt-4 space-y-4">
                {detail.isLoading ? (
                  <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <AiCaseBriefPanel
                      caseId={lead?.caseId ?? null}
                      brief={detail.data?.aiBriefHistory[0] ?? null}
                      history={detail.data?.aiBriefHistory ?? []}
                    />
                    <div className="surface-card p-4">
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        <BrainCircuit className="h-4 w-4 text-primary" />
                        Recommended priority
                      </div>
                      {currentTriage ? (
                        <>
                          <div className="mt-2 flex items-center gap-2">
                            <Badge
                              className={cn(
                                "border",
                                priorityTone[currentTriage.recommended_priority ?? "medium"],
                              )}
                            >
                              {titleCase(currentTriage.recommended_priority)}
                            </Badge>
                            <span className="text-xs text-muted-foreground">
                              decided by{" "}
                              {currentTriage.decided_by_type === "human" ? "your team" : "AI"}
                            </span>
                          </div>
                          <p className="mt-2 text-sm text-muted-foreground">
                            {currentTriage.reason ?? "No reason recorded."}
                          </p>
                        </>
                      ) : (
                        <p className="mt-2 text-sm text-muted-foreground">
                          No assessment recorded yet.
                        </p>
                      )}
                      <p className="mt-3 text-[11px] text-muted-foreground">
                        AI output is a recommendation only. It is never a diagnosis and always
                        requires human review.
                      </p>
                    </div>

                    <div className="surface-card space-y-3 p-4">
                      <div className="text-sm font-semibold">Human override</div>
                      <Select value={overridePriority} onValueChange={setOverridePriority}>
                        <SelectTrigger className="h-9">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="critical">Critical</SelectItem>
                          <SelectItem value="high">High</SelectItem>
                          <SelectItem value="medium">Medium</SelectItem>
                          <SelectItem value="low">Low</SelectItem>
                        </SelectContent>
                      </Select>
                      <Textarea
                        rows={2}
                        placeholder="Reason for the change (recorded in the audit trail)"
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                      />
                      <Button
                        size="sm"
                        onClick={() => overrideMutation.mutate()}
                        disabled={overrideReason.trim().length < 3 || overrideMutation.isPending}
                      >
                        {overrideMutation.isPending && (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        )}
                        Apply override
                      </Button>
                    </div>

                    {(detail.data?.triage.length ?? 0) > 1 && (
                      <div className="surface-card p-4">
                        <div className="text-sm font-semibold">Assessment history</div>
                        <ul className="mt-2 space-y-2 text-xs text-muted-foreground">
                          {detail.data?.triage.map((t) => (
                            <li key={t.id} className="flex justify-between gap-3">
                              <span>
                                {titleCase(t.recommended_priority)} ·{" "}
                                {t.decided_by_type === "human" ? "human" : "AI"}
                              </span>
                              <span>{relativeTime(t.created_at)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </TabsContent>

              <TabsContent value="evidence" className="mt-4 space-y-3">
                <IntakeReports
                  attachments={detail.data?.intakeAttachments ?? []}
                  openingReportId={openingReportId}
                  onOpenReport={openReport}
                  canRetry={profile.data?.isAdmin === true}
                  retryingId={retryMutation.isPending ? (retryMutation.variables ?? null) : null}
                  onRetry={(attachmentId) => retryMutation.mutate(attachmentId)}
                />
                {(detail.data?.facts.length ?? 0) === 0 ? (
                  <EmptyState
                    title="No extracted information yet"
                    hint="Every captured field is stored with the exact patient statement or document it came from."
                  />
                ) : (
                  detail.data?.facts.map((fact) => (
                    <div key={fact.id} className="surface-card p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs uppercase tracking-wide text-muted-foreground">
                            {titleCase(fact.field_key)}
                          </div>
                          <div className="text-sm font-medium">{fact.value_text ?? "—"}</div>
                        </div>
                        <Badge
                          variant="outline"
                          className={cn(
                            fact.status === "conflicted" && "border-warning/30 text-warning",
                            fact.status === "confirmed" && "border-success/30 text-success",
                          )}
                        >
                          {titleCase(fact.status)}
                        </Badge>
                      </div>
                      {fact.source_quote && (
                        <blockquote className="mt-2 border-l-2 border-border pl-3 text-xs italic text-muted-foreground">
                          “{fact.source_quote}”
                        </blockquote>
                      )}
                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-[11px] text-muted-foreground">
                          Source: {titleCase(fact.source)}
                        </span>
                        {fact.status !== "confirmed" && (
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                reviewMutation.mutate({ factId: fact.id, decision: "confirmed" })
                              }
                            >
                              Confirm
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                reviewMutation.mutate({ factId: fact.id, decision: "rejected" })
                              }
                            >
                              Reject
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </TabsContent>

              <TabsContent value="conversation" className="mt-4 space-y-3">
                {conversationItems.length === 0 ? (
                  <EmptyState
                    title="No messages recorded"
                    hint="Incoming and outgoing messages appear here once a channel is connected."
                  />
                ) : (
                  conversationItems.map((message) => (
                    <div key={message.id} className="surface-card p-3">
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>
                          {message.source} · {message.direction}
                        </span>
                        <span>{relativeTime(message.occurredAt)}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm">
                        {message.text ?? (message.attachments.length ? "Attachment received" : "—")}
                      </p>
                      {message.attachments.length > 0 && (
                        <ul className="mt-2 space-y-1 text-xs">
                          {message.attachments.map((attachment, index) => (
                            <li key={`${attachment.url}-${index}`}>
                              <a
                                className="font-medium text-primary underline underline-offset-2"
                                href={attachment.url}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {attachment.type}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))
                )}
              </TabsContent>
            </Tabs>
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}

function BriefList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="mt-3">
      <h4 className="text-xs font-semibold text-foreground">{title}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {items.map((item, index) => (
          <li key={`${title}-${index}`}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function AiCaseBriefPanel({
  caseId,
  brief,
  history,
}: {
  caseId: string | null;
  brief: LeadAiBrief | null;
  history: LeadAiBrief[];
}) {
  const queryClient = useQueryClient();
  const runTreatmentOptions = useServerFn(generateTreatmentOptions);
  const treatmentMutation = useMutation({
    mutationFn: () => runTreatmentOptions({ data: { caseId: caseId ?? undefined } }),
    onSuccess: (result) => {
      if (result.updated > 0) toast.success(result.message);
      else toast.message(result.message);
      void queryClient.invalidateQueries({ queryKey: ["lead-detail", caseId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  return (
    <section className="surface-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">AI Case Brief — internal only</h3>
          <Badge className="mt-2 border border-warning/30 bg-warning/10 text-warning">
            Not for patient. Decision support only
          </Badge>
        </div>
        {brief && (
          <div className="flex flex-wrap gap-2">
            <Badge
              className={cn(
                "border",
                seriousnessTone[brief.seriousness] ??
                  "bg-muted text-muted-foreground border-border",
              )}
            >
              {titleCase(brief.seriousness)} seriousness
            </Badge>
            <Badge
              className={cn(
                "border",
                temperatureTone[brief.temperature] ??
                  "bg-muted text-muted-foreground border-border",
              )}
            >
              {titleCase(brief.temperature)}
            </Badge>
            <Badge
              variant="outline"
              title="How ready the enquiry looks to proceed (not seriousness)"
            >
              Readiness {brief.score}
            </Badge>
          </div>
        )}
      </div>

      {!brief ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No AI case brief has been received for this lead.
        </p>
      ) : (
        <>
          <div className="mt-4 rounded-md border border-destructive/30 bg-destructive/5 p-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
              <ShieldAlert className="h-4 w-4" /> Red flags
            </div>
            {brief.red_flags.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-destructive">
                {brief.red_flags.map((item, index) => (
                  <li key={`red-flag-${index}`}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-destructive">No red flags supplied.</p>
            )}
          </div>

          <div className="mt-4">
            <h4 className="text-xs font-semibold text-foreground">Summary</h4>
            <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
              {brief.summary}
            </p>
          </div>
          <div className="mt-3">
            <h4 className="text-xs font-semibold text-foreground">Seriousness reason</h4>
            <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
              {brief.seriousness_reason}
            </p>
          </div>
          <BriefList title="Key findings" items={brief.key_findings} />
          <BriefList
            title="Possible treatment options (AI background, internal only; the hospital decides)"
            items={brief.possible_treatments ?? []}
          />
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => treatmentMutation.mutate()}
            disabled={!caseId || treatmentMutation.isPending}
          >
            {treatmentMutation.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="mr-2 h-4 w-4" />
            )}
            {(brief.possible_treatments ?? []).length
              ? "Refresh treatment options"
              : "Get possible treatment options"}
          </Button>
          <BriefList title="Missing information" items={brief.missing_info} />
          <BriefList title="Talking points" items={brief.talking_points} />
          <BriefList title="Questions to ask" items={brief.questions_to_ask} />
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Likely specialty</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {brief.likely_specialty || "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Residence</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {brief.residence_confirmed ? "Confirmed" : "Not confirmed"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Language</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {brief.language === "ar" ? "Arabic" : "English"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Generated</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {new Date(brief.generated_at).toLocaleString()}
              </dd>
            </div>
          </dl>
          {history.length > 1 && (
            <details className="mt-4 border-t border-border pt-3">
              <summary className="cursor-pointer text-sm font-medium text-foreground">
                Earlier briefs ({history.length - 1})
              </summary>
              <div className="mt-3 space-y-3">
                {history.slice(1).map((previous) => (
                  <div key={previous.id} className="border-l-2 border-border pl-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        className={cn(
                          "border",
                          seriousnessTone[previous.seriousness] ??
                            "bg-muted text-muted-foreground border-border",
                        )}
                      >
                        {titleCase(previous.seriousness)}
                      </Badge>
                      <Badge
                        className={cn(
                          "border",
                          temperatureTone[previous.temperature] ??
                            "bg-muted text-muted-foreground border-border",
                        )}
                      >
                        {titleCase(previous.temperature)}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {new Date(previous.generated_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{previous.summary}</p>
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

const attachmentBadgeTone: Record<AttachmentBadge["tone"], string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  warning: "border-warning/30 bg-warning/10 text-warning",
  danger: "border-destructive/30 bg-destructive/10 text-destructive",
  success: "border-success/30 bg-success/10 text-success",
};

function IntakeReports({
  attachments,
  openingReportId,
  onOpenReport,
  canRetry,
  retryingId,
  onRetry,
}: {
  attachments: LeadIntakeAttachment[];
  openingReportId: string | null;
  onOpenReport: (attachmentId: string, download: boolean) => void;
  canRetry: boolean;
  retryingId: string | null;
  onRetry: (attachmentId: string) => void;
}) {
  return (
    <section className="surface-card p-4">
      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <FileText className="h-4 w-4 text-primary" /> Private intake files
      </div>
      {attachments.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No private files have been received.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {attachments.map((attachment) => (
            <li
              key={attachment.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <div className="break-all text-sm font-medium text-foreground">
                  {attachment.file_name}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {titleCase(attachment.attachment_type)} · {attachment.mime_type}
                  {isAttachmentStored(attachment) &&
                    ` · ${Math.max(1, Math.round(attachment.size_bytes / 1024))} KB`}
                </div>
                {attachmentBadges(attachment).length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {attachmentBadges(attachment).map((badge) => (
                      <Badge
                        key={badge.label}
                        variant="outline"
                        className={cn("text-[11px]", attachmentBadgeTone[badge.tone])}
                      >
                        {badge.label}
                      </Badge>
                    ))}
                  </div>
                )}
                {attachment.status_note && (
                  <p className="mt-1 text-xs text-muted-foreground">{attachment.status_note}</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {canRetry && canRetryAttachment(attachment) && (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Retry ${attachment.file_name}`}
                    title={isAttachmentStored(attachment) ? "Read again with AI" : "Retry download"}
                    disabled={retryingId === attachment.id}
                    onClick={() => onRetry(attachment.id)}
                  >
                    {retryingId === attachment.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RotateCcw className="h-4 w-4" />
                    )}
                    <span className="ml-1.5">
                      {isAttachmentStored(attachment) ? "Retry AI" : "Retry download"}
                    </span>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`View ${attachment.file_name}`}
                  title="Open report"
                  disabled={openingReportId === attachment.id || !isAttachmentStored(attachment)}
                  onClick={() => onOpenReport(attachment.id, false)}
                >
                  {openingReportId === attachment.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                  <span className="ml-1.5">View</span>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Download ${attachment.file_name}`}
                  title="Download report"
                  disabled={openingReportId === attachment.id || !isAttachmentStored(attachment)}
                  onClick={() => onOpenReport(attachment.id, true)}
                >
                  <Download className="h-4 w-4" />
                  <span className="ml-1.5">Download</span>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function SendToHospitalCard({ caseId, leadId }: { caseId: string; leadId: string }) {
  const queryClient = useQueryClient();
  const fetchHospitals = useServerFn(listHospitalContacts);
  const fetchEmails = useServerFn(listLeadHospitalEmails);
  const send = useServerFn(sendLeadToHospitals);
  const remind = useServerFn(remindHospitalNow);
  const replied = useServerFn(markHospitalReplied);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState("");

  const hospitals = useQuery({
    queryKey: ["hospital-contacts"],
    queryFn: () => fetchHospitals(),
    staleTime: 5 * 60_000,
  });
  const emails = useQuery({
    queryKey: ["lead-hospital-emails", caseId],
    queryFn: () => fetchEmails({ data: { caseId } }),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["lead-hospital-emails", caseId] });
    void queryClient.invalidateQueries({ queryKey: ["lead-dashboard"] });
    void queryClient.invalidateQueries({ queryKey: ["lead-detail", caseId] });
  };

  const sendMutation = useMutation({
    mutationFn: () =>
      send({ data: { caseId, hospitalIds: chosen, note: note.trim() || undefined } }),
    onSuccess: (result) => {
      if (result.failed.length) toast.error(result.message);
      else toast.success(result.message);
      setOpen(false);
      setChosen([]);
      setNote("");
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const remindMutation = useMutation({
    mutationFn: (emailId: string) => remind({ data: { emailId } }),
    onSuccess: (result) => {
      toast.success(result.message);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const repliedMutation = useMutation({
    mutationFn: (emailId: string) => replied({ data: { emailId } }),
    onSuccess: (result) => {
      toast.success(result.message);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const allHospitals = hospitals.data ?? [];
  const withEmail = allHospitals.filter((h) => h.email);
  const toggle = (id: string) =>
    setChosen((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    );

  return (
    <section className="surface-card space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Mail className="h-4 w-4 text-primary" /> Send to hospital
        </div>
        {!open && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Send to hospital
          </Button>
        )}
      </div>

      {open && (
        <div className="space-y-3 rounded-md border border-border p-3">
          <p className="text-xs text-muted-foreground">
            Emails the case for {leadId} from your RiayahCare address with the AI summary and
            reports attached. The readiness score and AI treatment options are never included.
            Please check the AI summary in the AI Assessment tab first.
          </p>
          {hospitals.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
          {!hospitals.isLoading && withEmail.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No hospital has an email address yet. The admin can add them in Settings → Hospitals.
            </p>
          )}
          <div className="space-y-1.5">
            {allHospitals.map((h) => (
              <label
                key={h.id}
                className={`flex items-center gap-2 text-sm ${
                  h.email ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                }`}
              >
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  disabled={!h.email}
                  checked={Boolean(h.email) && chosen.includes(h.id)}
                  onChange={() => toggle(h.id)}
                />
                <span className="font-medium">{h.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {h.email ?? "No email yet"}
                </span>
              </label>
            ))}
          </div>
          <Textarea
            placeholder="Note to the hospital (optional), e.g. patient prefers robotic surgery"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="min-h-16 text-sm"
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={chosen.length === 0 || sendMutation.isPending}
              onClick={() => sendMutation.mutate()}
            >
              {sendMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Mail className="mr-2 h-4 w-4" />
              )}
              Send to {chosen.length || ""} hospital{chosen.length === 1 ? "" : "s"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {(emails.data ?? []).length > 0 && (
        <ul className="divide-y divide-border">
          {(emails.data ?? []).map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  {e.hospitalName}
                  {e.status === "replied" && <Badge variant="secondary">Replied</Badge>}
                  {e.status === "failed" && <Badge variant="destructive">Not sent</Badge>}
                  {e.status === "sent" && <Badge variant="outline">Waiting</Badge>}
                </div>
                <div className="text-xs text-muted-foreground">
                  Sent {timeAgo(e.sentAt)}
                  {e.reminderCount > 0 && ` · reminded ${timeAgo(e.lastReminderAt)}`}
                  {e.repliedAt && ` · replied ${timeAgo(e.repliedAt)}`}
                  {e.errorMessage && ` · ${e.errorMessage}`}
                </div>
              </div>
              {e.status === "sent" && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={remindMutation.isPending}
                    onClick={() => remindMutation.mutate(e.id)}
                  >
                    Remind now
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={repliedMutation.isPending}
                    onClick={() => repliedMutation.mutate(e.id)}
                  >
                    Mark replied
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
