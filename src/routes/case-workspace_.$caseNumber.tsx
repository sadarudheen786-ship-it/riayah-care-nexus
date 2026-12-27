import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Activity,
  ArrowLeft,
  Bot,
  Building2,
  Download,
  Eye,
  FileText,
  FolderOpen,
  History,
  LayoutGrid,
  Loader2,
  Mail,
  MessageCircle,
  MessagesSquare,
  Mic,
  ShieldAlert,
  Sparkles,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Widget } from "@/components/common/Widget";
import { LifecycleTracker } from "@/components/case-workspace/LifecycleTracker";
import { CreateQuotationButton } from "@/components/quotation/CreateQuotationButton";
import { SimilarCases } from "@/components/doctors/SimilarCases";
import { SendToHospitalCard } from "@/components/leads/SendToHospitalCard";
import {
  CoordinatorPicker,
  LeadStageControls,
  MoveStageButton,
  ReopenLeadButton,
} from "@/components/leads/LeadActions";
import { useCanManageLeads } from "@/components/leads/lead-action-hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { countryFlag } from "@/lib/flags";
import { cn } from "@/lib/utils";
import {
  LIFECYCLE_STEPS,
  latestHospitalReply,
  lifecycleIndex,
  whatsappChatUrl,
  type CaseAction,
} from "@/lib/case-workspace";
import {
  getCaseDocumentSignedUrl,
  getCaseWorkspace,
  type CaseWorkspace,
  type WorkspaceMessage,
} from "@/lib/case-workspace.functions";
import { getLeadReportSignedUrl, regenerateLeadBrief } from "@/lib/leads.functions";
import { getMyProfile } from "@/lib/me.functions";
import { formatPhoneInternational } from "@/lib/phone-country";

const WORKSPACE_TABS = [
  "overview",
  "medical",
  "conversation",
  "hospitals",
  "documents",
  "timeline",
] as const;
type WorkspaceTabValue = (typeof WORKSPACE_TABS)[number];

export const Route = createFileRoute("/case-workspace_/$caseNumber")({
  // ?tab=hospitals opens a tab directly (e.g. from the Command Center).
  validateSearch: (search: Record<string, unknown>): { tab?: WorkspaceTabValue } =>
    WORKSPACE_TABS.includes(search.tab as WorkspaceTabValue)
      ? { tab: search.tab as WorkspaceTabValue }
      : {},
  head: ({ params }) => ({
    meta: [
      { title: `${params.caseNumber} — Case Workspace — RiayahOS` },
      { name: "description", content: "Everything about one lead in one place." },
    ],
  }),
  component: CaseWorkspacePage,
});

const seriousnessTone: Record<string, string> = {
  critical: "bg-destructive/10 text-destructive border-destructive/20",
  high: "bg-warning/10 text-warning border-warning/20",
  moderate: "bg-info/10 text-info border-info/20",
  low: "bg-success/10 text-success border-success/20",
};
const badgeTone: Record<string, string> = {
  neutral: "border-border bg-muted text-muted-foreground",
  warning: "border-warning/30 bg-warning/10 text-warning",
  danger: "border-destructive/30 bg-destructive/10 text-destructive",
  success: "border-success/30 bg-success/10 text-success",
};

const titleCase = (value: string | null | undefined) =>
  value ? value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "—";
const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

function CaseWorkspacePage() {
  const { caseNumber } = Route.useParams();
  const fetchWorkspace = useServerFn(getCaseWorkspace);
  const workspace = useQuery({
    queryKey: ["case-workspace", caseNumber.toUpperCase()],
    queryFn: () => fetchWorkspace({ data: { caseNumber } }),
  });
  const { tab = "overview" } = Route.useSearch();
  const canManage = useCanManageLeads();
  const navigate = useNavigate({ from: Route.fullPath });
  const setTab = (next: string) =>
    void navigate({
      search: next === "overview" ? {} : { tab: next as WorkspaceTabValue },
      replace: true,
    });
  const openHospitals = () => {
    setTab("hospitals");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (workspace.isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading {caseNumber}…
      </div>
    );
  }
  if (workspace.error || !workspace.data) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Case Workspace" title={caseNumber} />
        <p className="text-sm text-destructive">
          {workspace.error instanceof Error ? workspace.error.message : "Lead not found."}
        </p>
        <Button asChild variant="outline" size="sm">
          <Link to="/leads">
            <ArrowLeft className="mr-1.5 h-4 w-4" /> Back to leads
          </Link>
        </Button>
      </div>
    );
  }
  const ws = workspace.data;
  const place = [
    ws.patient.country,
    ws.patient.nationality && ws.patient.nationality !== ws.patient.country
      ? `${ws.patient.nationality} national`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Case Workspace"
        title={ws.patient.name}
        subtitle={[
          ws.leadId,
          place || "Country not stated",
          ws.isLost ? "Lost" : ws.stageLabel,
        ].join(" · ")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-primary/30 bg-primary/5 font-mono text-primary"
            >
              {ws.leadId}
            </Badge>
            {canManage ? <CreateQuotationButton caseId={ws.caseId} /> : null}
            <Button asChild variant="outline" size="sm">
              <Link to="/leads">
                <ArrowLeft className="mr-1.5 h-4 w-4" /> Leads
              </Link>
            </Button>
          </div>
        }
      />

      <LifecycleTracker
        steps={LIFECYCLE_STEPS}
        currentIndex={lifecycleIndex(ws.workflowStage)}
        lost={ws.isLost}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[300px_minmax(0,1fr)]">
        <PatientPanel ws={ws} />
        <div className="min-w-0">
          <Tabs value={tab} onValueChange={setTab} className="space-y-4">
            <div className="surface-card p-1.5">
              <TabsList className="flex w-full flex-wrap justify-start gap-1 bg-transparent p-0">
                <WorkspaceTab value="overview" icon={LayoutGrid} label="Overview" />
                <WorkspaceTab
                  value="medical"
                  icon={Activity}
                  label="Medical"
                  count={ws.reports.length}
                />
                <WorkspaceTab
                  value="conversation"
                  icon={MessagesSquare}
                  label="Conversation"
                  count={ws.conversation.length}
                />
                <WorkspaceTab
                  value="hospitals"
                  icon={Building2}
                  label="Hospitals"
                  count={ws.hospitalRequests.length}
                />
                <WorkspaceTab
                  value="documents"
                  icon={FolderOpen}
                  label="Documents"
                  count={ws.documents.length}
                />
                <WorkspaceTab value="timeline" icon={History} label="Timeline" />
              </TabsList>
            </div>
            <TabsContent value="overview" className="m-0 space-y-4">
              <OverviewTab ws={ws} onOpenHospitals={openHospitals} />
            </TabsContent>
            <TabsContent value="medical" className="m-0">
              <MedicalTab ws={ws} />
            </TabsContent>
            <TabsContent value="conversation" className="m-0">
              <ConversationTab messages={ws.conversation} />
            </TabsContent>
            <TabsContent value="hospitals" className="m-0 space-y-4">
              <SendToHospitalCard caseId={ws.caseId} leadId={ws.leadId} />
              <SimilarCases caseId={ws.caseId} />
            </TabsContent>
            <TabsContent value="documents" className="m-0">
              <DocumentsTab ws={ws} />
            </TabsContent>
            <TabsContent value="timeline" className="m-0">
              <TimelineTab ws={ws} />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}

function WorkspaceTab({
  value,
  icon: Icon,
  label,
  count,
}: {
  value: string;
  icon: typeof LayoutGrid;
  label: string;
  count?: number;
}) {
  return (
    <TabsTrigger
      value={value}
      className="gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none"
    >
      <Icon className="h-3.5 w-3.5" />
      <span>{label}</span>
      {count ? <span className="text-[10px] text-muted-foreground">{count}</span> : null}
    </TabsTrigger>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
      {text}
    </div>
  );
}

function Field({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd
        className={cn(
          "min-w-0 flex-1 break-words text-right text-foreground",
          mono && "font-numeric text-[11px]",
        )}
      >
        {value ?? "—"}
      </dd>
    </div>
  );
}

function PatientPanel({ ws }: { ws: CaseWorkspace }) {
  const p = ws.patient;
  const chatUrl = whatsappChatUrl(p.whatsapp ?? p.phone);
  const canManage = useCanManageLeads();
  return (
    <aside className="space-y-4">
      <section className="surface-card p-5">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-primary/10 text-primary">
            <User className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="font-display text-base font-semibold leading-tight text-foreground">
              {p.name}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {[p.gender ? titleCase(p.gender) : null, p.age !== null ? `${p.age} yrs` : null]
                .filter(Boolean)
                .join(" · ") || "Age and gender not stated"}
            </div>
            {p.country && (
              <div className="mt-0.5 text-xs text-muted-foreground">
                {countryFlag(p.country)} {p.country}
                {p.countryFromPhone ? " (from phone)" : ""}
              </div>
            )}
          </div>
        </div>
        {chatUrl && (
          <Button asChild variant="outline" size="sm" className="mt-4 w-full">
            <a href={chatUrl} target="_blank" rel="noopener noreferrer">
              <MessageCircle className="mr-1.5 h-4 w-4" /> Open WhatsApp chat
            </a>
          </Button>
        )}
        <Separator className="my-4" />
        <dl className="space-y-2.5 text-xs">
          <Field label="Lead ID" value={ws.leadId} mono />
          <Field label="Phone" value={formatPhoneInternational(p.phone)} />
          <Field label="WhatsApp" value={formatPhoneInternational(p.whatsapp)} />
          <Field label="Email" value={p.email} />
          <Field label="Nationality" value={p.nationality} />
          <Field label="Language" value={p.language} />
        </dl>
        <Separator className="my-4" />
        {canManage ? (
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                Coordinator
              </div>
              <CoordinatorPicker caseId={ws.caseId} coordinatorId={ws.coordinator?.id ?? null} />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wide text-muted-foreground">
                <span>Stage</span>
                <span className="normal-case tracking-normal text-foreground">
                  {ws.isLost ? "Lost" : ws.stageLabel}
                </span>
              </div>
              <LeadStageControls
                caseId={ws.caseId}
                workflowStage={ws.workflowStage}
                isLost={ws.isLost}
              />
            </div>
          </div>
        ) : (
          <dl className="space-y-2.5 text-xs">
            <Field label="Coordinator" value={ws.coordinator?.name ?? "Unassigned"} />
            <Field label="Stage" value={ws.isLost ? "Lost" : ws.stageLabel} />
          </dl>
        )}
        <Separator className="my-4" />
        <dl className="space-y-2.5 text-xs">
          <Field label="Condition" value={ws.condition} />
          <Field label="Specialty" value={ws.specialty} />
          <Field label="Urgency" value={titleCase(ws.urgency)} />
          <Field label="Source" value={titleCase(ws.source)} />
          <Field label="Created" value={when(ws.createdAt)} />
          <Field label="Updated" value={when(ws.updatedAt)} />
        </dl>
      </section>
    </aside>
  );
}

function BriefList({ title, items, tone }: { title: string; items: string[]; tone?: string }) {
  if (!items.length) return null;
  return (
    <section>
      <h4 className="text-xs font-semibold text-foreground">{title}</h4>
      <ul className={cn("mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground", tone)}>
        {items.map((item, i) => (
          <li key={`${title}-${i}`}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/** The buttons for one suggestion: each does the step in place. */
function CaseActionButtons({
  ws,
  actions,
  onOpenHospitals,
}: {
  ws: CaseWorkspace;
  actions: CaseAction[];
  onOpenHospitals: () => void;
}) {
  const canManage = useCanManageLeads();
  const chatUrl = whatsappChatUrl(ws.patient.whatsapp ?? ws.patient.phone);
  const reply = actions.some((a) => a.kind === "read_reply")
    ? latestHospitalReply(ws.hospitalRequests, ws.repliesByRequest)
    : null;
  const buttons = actions.map((a) => {
    switch (a.kind) {
      case "assign":
        return canManage ? (
          <CoordinatorPicker
            key={a.kind}
            caseId={ws.caseId}
            coordinatorId={ws.coordinator?.id ?? null}
            compact
          />
        ) : null;
      case "move":
        return canManage ? (
          <MoveStageButton key={a.kind} caseId={ws.caseId} stage={a.stage} label={a.label} />
        ) : null;
      case "reopen":
        return canManage ? <ReopenLeadButton key={a.kind} caseId={ws.caseId} /> : null;
      case "hospitals":
        return (
          <Button key={a.kind} size="sm" variant="outline" onClick={onOpenHospitals}>
            <Building2 className="mr-1.5 h-3.5 w-3.5" /> {a.label}
          </Button>
        );
      case "open_whatsapp":
        return chatUrl ? (
          <Button key={a.kind} asChild size="sm" variant="outline">
            <a href={chatUrl} target="_blank" rel="noopener noreferrer">
              <MessageCircle className="mr-1.5 h-3.5 w-3.5" /> {a.label}
            </a>
          </Button>
        ) : null;
      case "read_reply":
        return null; // Shown as the reply text below.
    }
  });
  return (
    <div className="mt-2 space-y-2">
      {reply && (
        <div className="rounded-lg border border-border bg-muted/30 p-3">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>
              Latest reply from{" "}
              <span className="font-medium text-foreground">{reply.hospitalName}</span> ·{" "}
              {when(reply.occurredAt)}
            </span>
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
              onClick={onOpenHospitals}
            >
              All replies
            </button>
          </div>
          <p className="max-h-60 overflow-y-auto whitespace-pre-line text-sm text-foreground">
            {reply.text || "The reply has no text. See its attachments on the Hospitals tab."}
          </p>
        </div>
      )}
      {buttons.some(Boolean) && <div className="flex flex-wrap items-center gap-2">{buttons}</div>}
    </div>
  );
}

function OverviewTab({ ws, onOpenHospitals }: { ws: CaseWorkspace; onOpenHospitals: () => void }) {
  const brief = ws.brief;
  const queryClient = useQueryClient();
  const fetchProfile = useServerFn(getMyProfile);
  const regenerate = useServerFn(regenerateLeadBrief);
  const profile = useQuery({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
    staleTime: 5 * 60_000,
  });
  const regenerateMutation = useMutation({
    mutationFn: () => regenerate({ data: { caseId: ws.caseId } }),
    onSuccess: (result) => {
      toast.success(result.message);
      void queryClient.invalidateQueries({ queryKey: ["case-workspace"] });
      void queryClient.invalidateQueries({ queryKey: ["lead-detail", ws.caseId] });
    },
    onError: (error: Error) => toast.error(error.message),
  });
  return (
    <>
      <Widget
        title="Next best action"
        description={`From the stage: ${ws.isLost ? "Lost" : ws.stageLabel}`}
      >
        <div className="flex items-start gap-3">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">{ws.nextAction.title}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{ws.nextAction.detail}</p>
            <CaseActionButtons
              ws={ws}
              actions={ws.nextAction.actions}
              onOpenHospitals={onOpenHospitals}
            />
            {ws.nextAction.also.map((hint) => (
              <div key={hint.text} className="mt-3 border-t border-border pt-3">
                <p className="text-xs font-medium text-warning">{hint.text}</p>
                <CaseActionButtons
                  ws={ws}
                  actions={hint.actions}
                  onOpenHospitals={onOpenHospitals}
                />
              </div>
            ))}
          </div>
        </div>
      </Widget>

      <Widget
        title="AI case brief"
        description={
          brief
            ? `Generated ${when(brief.generated_at)}${ws.earlierBriefs ? ` · ${ws.earlierBriefs} earlier` : ""}`
            : undefined
        }
        actions={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Badge className="border border-warning/30 bg-warning/10 text-warning">
              Internal only · not for the patient
            </Badge>
            {profile.data?.isAdmin && (
              <Button
                size="sm"
                variant="outline"
                disabled={regenerateMutation.isPending}
                onClick={() => regenerateMutation.mutate()}
                title="Rewrite the brief from all reports, voice notes and messages"
              >
                {regenerateMutation.isPending ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="mr-1.5 h-4 w-4" />
                )}
                Regenerate brief
              </Button>
            )}
          </div>
        }
      >
        {!brief ? (
          <EmptyState text="No AI brief yet. One appears when the patient's messages or reports have been read." />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                className={cn("border", seriousnessTone[brief.seriousness] ?? badgeTone.neutral)}
              >
                {titleCase(brief.seriousness)} seriousness
              </Badge>
              {brief.likely_specialty && <Badge variant="outline">{brief.likely_specialty}</Badge>}
            </div>
            <section>
              <h4 className="text-xs font-semibold text-foreground">Summary</h4>
              <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
                {brief.summary}
              </p>
            </section>
            {brief.seriousness_reason && (
              <section>
                <h4 className="text-xs font-semibold text-foreground">Why this seriousness</h4>
                <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
                  {brief.seriousness_reason}
                </p>
              </section>
            )}
            <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
                <ShieldAlert className="h-4 w-4" /> Red flags
              </div>
              {brief.red_flags.length ? (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-destructive">
                  {brief.red_flags.map((item, i) => (
                    <li key={`rf-${i}`}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-destructive">None noted.</p>
              )}
            </div>
            <BriefList
              title="Possible treatment options (AI background; the hospital decides)"
              items={brief.possible_treatments ?? []}
            />
            <BriefList title="Missing information" items={brief.missing_info} />
            <BriefList title="Questions to ask" items={brief.questions_to_ask} />
            <p className="text-[11px] text-muted-foreground">
              AI output is decision support only. It is never a diagnosis and is never sent to the
              patient.
            </p>
          </div>
        )}
      </Widget>
    </>
  );
}

function useOpenFile() {
  const attachmentLink = useServerFn(getLeadReportSignedUrl);
  const documentLink = useServerFn(getCaseDocumentSignedUrl);
  const [opening, setOpening] = useState<string | null>(null);
  const open = async (file: { kind: "attachment" | "document"; id: string }, download: boolean) => {
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setOpening(file.id);
    try {
      const url =
        file.kind === "attachment"
          ? await attachmentLink({ data: { attachmentId: file.id, download } })
          : await documentLink({ data: { documentId: file.id, download } });
      if (tab) tab.location.assign(url);
      else window.location.assign(url);
    } catch {
      tab?.close();
      toast.error("This private file could not be opened.");
    } finally {
      setOpening(null);
    }
  };
  return { open, opening };
}

function FileButtons({
  file,
  stored,
  opener,
}: {
  file: { kind: "attachment" | "document"; id: string; name: string };
  stored: boolean;
  opener: ReturnType<typeof useOpenFile>;
}) {
  const busy = opener.opening === file.id;
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <Button
        size="sm"
        variant="outline"
        aria-label={`View ${file.name}`}
        disabled={busy || !stored}
        onClick={() => opener.open(file, false)}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
        <span className="ml-1.5">View</span>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Download ${file.name}`}
        disabled={busy || !stored}
        onClick={() => opener.open(file, true)}
      >
        <Download className="h-4 w-4" />
      </Button>
    </div>
  );
}

function MedicalTab({ ws }: { ws: CaseWorkspace }) {
  const opener = useOpenFile();
  if (!ws.reports.length) return <EmptyState text="No reports yet." />;
  return (
    <div className="space-y-3">
      {ws.reports.map((r) => (
        <section key={r.id} className="surface-card space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <FileText className="h-4 w-4 text-primary" />
                {r.file?.name ?? "Medical report"}
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {[
                  r.hospitalOrLab,
                  r.reportDate ? `Report date ${r.reportDate}` : null,
                  `Read ${when(r.createdAt)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            {r.file && <FileButtons file={r.file} stored={r.file.stored} opener={opener} />}
          </div>
          {r.diagnosis && (
            <p className="text-sm">
              <span className="font-medium text-foreground">Diagnosis: </span>
              <span className="text-muted-foreground">{r.diagnosis}</span>
            </p>
          )}
          {r.summary && (
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">{r.summary}</p>
          )}
          <BriefList title="Key findings" items={r.findings} />
          <BriefList title="Red flags" items={r.redFlags} tone="text-destructive" />
          {!r.diagnosis && !r.summary && !r.findings.length && (
            <p className="text-sm text-muted-foreground">
              The AI found no medical details in this file.
            </p>
          )}
        </section>
      ))}
      <p className="text-[11px] text-muted-foreground">
        AI readings are internal only. Always check the original report.
      </p>
    </div>
  );
}

const KIND_ICON: Record<WorkspaceMessage["kind"], typeof Mail> = {
  whatsapp: MessageCircle,
  voice: Mic,
  email: Mail,
  other: MessagesSquare,
};
const KIND_LABEL: Record<WorkspaceMessage["kind"], string> = {
  whatsapp: "WhatsApp",
  voice: "Voice note",
  email: "Email",
  other: "Message",
};

function ConversationTab({ messages }: { messages: WorkspaceMessage[] }) {
  if (!messages.length) return <EmptyState text="No messages yet." />;
  return (
    <ol className="space-y-3">
      {messages.map((m) => {
        const Icon = KIND_ICON[m.kind];
        const outgoing = m.direction === "outgoing";
        return (
          <li
            key={m.id}
            className={cn("surface-card p-3", outgoing && "border-primary/20 bg-primary/5")}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Icon className="h-3.5 w-3.5" />
                {KIND_LABEL[m.kind]} · {outgoing ? "Sent" : "Received"}
                {m.counterpart ? ` · ${m.counterpart}` : ""}
              </span>
              <span>{when(m.occurredAt)}</span>
            </div>
            {m.subject && <p className="mt-1 text-xs font-medium text-foreground">{m.subject}</p>}
            {m.voice ? (
              <div className="mt-1 space-y-1.5 text-sm">
                {m.voice.english && (
                  <p className="whitespace-pre-wrap">
                    <span className="font-medium">English: </span>
                    {m.voice.english}
                  </p>
                )}
                {m.voice.summary && (
                  <p className="whitespace-pre-wrap text-muted-foreground">
                    <span className="font-medium text-foreground">Summary: </span>
                    {m.voice.summary}
                  </p>
                )}
                {m.voice.unclear && (
                  <p className="text-xs text-warning">
                    Unclear (listen to the audio): {m.voice.unclear}
                  </p>
                )}
                {m.voice.english ? (
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer">Original transcript</summary>
                    <p className="mt-1 whitespace-pre-wrap" dir="auto">
                      {m.voice.transcript}
                    </p>
                  </details>
                ) : (
                  <p className="whitespace-pre-wrap" dir="auto">
                    {m.voice.transcript}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-1 whitespace-pre-wrap text-sm" dir="auto">
                {m.text ?? "Attachment received"}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function DocumentsTab({ ws }: { ws: CaseWorkspace }) {
  const opener = useOpenFile();
  if (!ws.documents.length) return <EmptyState text="No documents yet." />;
  return (
    <section className="surface-card p-4">
      <ul className="divide-y divide-border">
        {ws.documents.map((d) => (
          <li
            key={`${d.kind}:${d.id}`}
            className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
          >
            <div className="min-w-0">
              <div className="break-all text-sm font-medium text-foreground">{d.name}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {[
                  titleCase(d.type),
                  d.mimeType,
                  d.sizeBytes ? `${Math.max(1, Math.round(d.sizeBytes / 1024))} KB` : null,
                  when(d.createdAt),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {d.badges.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {d.badges.map((b) => (
                    <Badge
                      key={b.label}
                      variant="outline"
                      className={cn("text-[11px]", badgeTone[b.tone])}
                    >
                      {b.label}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <FileButtons file={d} stored={d.stored} opener={opener} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function TimelineTab({ ws }: { ws: CaseWorkspace }) {
  if (!ws.timeline.length) return <EmptyState text="No history yet." />;
  return (
    <section className="surface-card p-5">
      <ol className="relative space-y-4 border-l border-border pl-5">
        {ws.timeline.map((e) => (
          <li key={e.id} className="relative">
            <span
              className={cn(
                "absolute -left-[26px] top-1 grid h-3 w-3 place-items-center rounded-full border-2 border-background",
                e.byAi ? "bg-accent" : "bg-primary",
              )}
            />
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                {e.byAi && <Bot className="h-3.5 w-3.5 text-muted-foreground" />}
                {e.title}
              </p>
              <span className="text-[11px] text-muted-foreground">{when(e.at)}</span>
            </div>
            {(e.detail || e.by) && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {[e.detail, e.by && !e.byAi ? `by ${e.by}` : null].filter(Boolean).join(" · ")}
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
