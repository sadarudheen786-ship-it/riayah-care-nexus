import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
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
  RotateCcw,
  Trash2,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { ConfirmMessage } from "@/components/case-workspace/ConfirmMessage";
import { CurrentStepCard } from "@/components/case-workspace/CurrentStepCard";
import { HospitalIds } from "@/components/case-workspace/HospitalIds";
import { CapturedFacts, LeadAssessment } from "@/components/case-workspace/LeadAssessment";
import { LifecycleTracker } from "@/components/case-workspace/LifecycleTracker";
import { QuotationTab } from "@/components/case-workspace/QuotationTab";
import { REPLY_BOX_ID, ReplyBox } from "@/components/case-workspace/ReplyBox";
import { SaveAs, UploadAny } from "@/components/case-workspace/UploadProof";
import { WhatsAppButton } from "@/components/case-workspace/WhatsAppButton";
import { CreateQuotationButton } from "@/components/quotation/CreateQuotationButton";
import { QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { SimilarCases } from "@/components/doctors/SimilarCases";
import { SendToHospitalCard } from "@/components/leads/SendToHospitalCard";
import { CoordinatorPicker } from "@/components/leads/LeadActions";
import {
  useCanManageLeads,
  useIsAdmin,
  useLeadMutation,
} from "@/components/leads/lead-action-hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { listedStage } from "@/lib/case-journey";
import { deleteCaseDocument } from "@/lib/case-journey.functions";
import { LIFECYCLE_STEPS, lifecycleIndex } from "@/lib/case-workspace";
import {
  getCaseDocumentSignedUrl,
  getCaseWorkspace,
  type CaseWorkspace,
  type WorkspaceMessage,
} from "@/lib/case-workspace.functions";
import { countryFlag } from "@/lib/flags";
import { getLeadReportSignedUrl, retryLeadAttachment } from "@/lib/leads.functions";
import { formatPhoneInternational } from "@/lib/phone-country";
import { cn } from "@/lib/utils";

const WORKSPACE_TABS = [
  "overview",
  "medical",
  "conversation",
  "hospitals",
  "quotation",
  "documents",
  "timeline",
] as const;
type WorkspaceTabValue = (typeof WORKSPACE_TABS)[number];

type WorkspaceSearch = { tab?: WorkspaceTabValue; quotation?: string; fill?: true };

export const Route = createFileRoute("/case-workspace_/$caseNumber")({
  // ?tab=hospitals opens a tab directly (e.g. from the Command Center), and
  // ?tab=quotation&quotation=… a quotation in it; "fill" reads the hospital's reply at once.
  validateSearch: (search: Record<string, unknown>): WorkspaceSearch => {
    if (!WORKSPACE_TABS.includes(search.tab as WorkspaceTabValue)) return {};
    const tab = search.tab as WorkspaceTabValue;
    if (tab !== "quotation" || typeof search.quotation !== "string") return { tab };
    return { tab, quotation: search.quotation, ...(search.fill === true ? { fill: true } : {}) };
  },
  head: ({ params }) => ({
    meta: [
      { title: `${params.caseNumber} — Case Workspace — RiayahOS` },
      { name: "description", content: "Everything about one lead in one place." },
    ],
    links: [QUOTATION_FONTS],
  }),
  component: CaseWorkspacePage,
});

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
    // New messages, replies and readings appear by themselves.
    refetchInterval: 60_000,
  });
  const { tab = "overview", quotation = null, fill = false } = Route.useSearch();
  // Kept here, so that a half-written reply survives a look at another tab.
  const [replyText, setReplyText] = useState("");
  const tabsRef = useRef<HTMLDivElement>(null);
  const canManage = useCanManageLeads();
  const navigate = useNavigate({ from: Route.fullPath });
  const setTab = (next: string) =>
    void navigate({
      search: next === "overview" ? {} : { tab: next as WorkspaceTabValue },
      replace: true,
    });
  const showTab = (next: WorkspaceTabValue) => {
    setTab(next);
    requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: "smooth" }));
  };
  const openQuotation = (id: string, withFill: boolean) => {
    void navigate({
      search: { tab: "quotation", quotation: id, ...(withFill ? { fill: true } : {}) },
    });
    requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: "smooth" }));
  };
  const reply = () => {
    showTab("conversation");
    setTimeout(() => document.getElementById(REPLY_BOX_ID)?.focus({ preventScroll: true }), 300);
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
  const isEditing = tab === "quotation" && quotation !== null;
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
        className="grid-cols-1 print:hidden"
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
            <WhatsAppButton number={ws.patient.whatsapp ?? ws.patient.phone} />
            {!canManage ? null : ws.quotations.length ? (
              <Button size="sm" onClick={() => showTab("quotation")}>
                <FileText className="mr-1.5 h-4 w-4" /> Quotations
              </Button>
            ) : (
              <CreateQuotationButton caseId={ws.caseId} onOpen={openQuotation} />
            )}
            <Button asChild variant="outline" size="sm">
              <Link to="/leads">
                <ArrowLeft className="mr-1.5 h-4 w-4" /> Leads
              </Link>
            </Button>
          </div>
        }
      />

      <HospitalIds ws={ws} />

      <CurrentStepCard
        ws={ws}
        actions={{ onReply: reply, onTab: showTab, onQuotation: openQuotation }}
      />

      <div className="print:hidden">
        <LifecycleTracker
          steps={LIFECYCLE_STEPS}
          currentIndex={lifecycleIndex(ws.workflowStage)}
          lost={ws.isLost}
        />
      </div>

      <div
        ref={tabsRef}
        className={cn(
          "grid scroll-mt-20 grid-cols-1 gap-6 print:block",
          // An open quotation needs the whole width.
          !isEditing && "xl:grid-cols-[300px_minmax(0,1fr)]",
        )}
      >
        <div
          className={cn(
            "min-w-0",
            isEditing ? "order-last print:hidden" : "order-last xl:order-first",
          )}
        >
          <PatientPanel ws={ws} />
        </div>
        <div className="min-w-0">
          <Tabs value={tab} onValueChange={setTab} className="space-y-4">
            <div className="surface-card p-1.5 print:hidden">
              <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1 bg-transparent p-0">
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
                  value="quotation"
                  icon={FileText}
                  label="Quotation"
                  count={ws.quotations.length}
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
              <LeadAssessment caseId={ws.caseId} />
            </TabsContent>
            <TabsContent value="medical" className="m-0 space-y-6">
              <MedicalTab ws={ws} />
              <CapturedFacts caseId={ws.caseId} />
            </TabsContent>
            <TabsContent value="conversation" className="m-0 space-y-4">
              <ReplyBox ws={ws} text={replyText} onText={setReplyText} />
              <ConversationTab ws={ws} />
            </TabsContent>
            <TabsContent value="hospitals" className="m-0 space-y-4">
              <SendToHospitalCard caseId={ws.caseId} leadId={ws.leadId} />
              <SimilarCases caseId={ws.caseId} />
            </TabsContent>
            <TabsContent value="quotation" className="m-0">
              <QuotationTab
                ws={ws}
                openId={quotation}
                fill={fill}
                onOpen={openQuotation}
                onClose={() => setTab("quotation")}
              />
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
            <dl className="text-xs">
              <Field label="Stage" value={ws.isLost ? "Lost" : ws.stageLabel} />
            </dl>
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

function ConversationTab({ ws }: { ws: CaseWorkspace }) {
  const messages = ws.conversation;
  // There is something to say yes to once the quotation is out.
  const canMark =
    ws.journey !== null &&
    !ws.isLost &&
    ["quotation_sent", "patient_decision"].includes(listedStage(ws.workflowStage));
  if (!messages.length) return <EmptyState text="No messages yet." />;
  return (
    <ol className="space-y-3">
      {messages.map((m) => {
        const Icon = KIND_ICON[m.kind];
        const outgoing = m.direction === "outgoing" || m.direction === "outbound";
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
            {m.links.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs">
                {m.links.map((link) => (
                  <li key={link.url}>
                    <a
                      className="font-medium text-primary underline underline-offset-2"
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {link.type}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {outgoing || m.kind === "email" ? null : (
              <ConfirmMessage message={m} canMark={canMark} />
            )}
          </li>
        );
      })}
    </ol>
  );
}

function DocumentsTab({ ws }: { ws: CaseWorkspace }) {
  const opener = useOpenFile();
  const canManage = useCanManageLeads();
  const isAdmin = useIsAdmin();
  const retry = useServerFn(retryLeadAttachment);
  const remove = useServerFn(deleteCaseDocument);
  const retryMutation = useLeadMutation(async (attachmentId: string) => {
    const outcome = await retry({ data: { attachmentId } });
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome;
  });
  const removeMutation = useLeadMutation((documentId: string) => remove({ data: { documentId } }));
  // Uploading and filing need the rules of migration 0019.
  const canFile = canManage && ws.journey !== null;
  return (
    <section className="surface-card space-y-4 p-4">
      {canFile ? <UploadAny caseId={ws.caseId} /> : null}
      {ws.documents.length ? null : <EmptyState text="No documents yet." />}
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
                  d.type,
                  d.mimeType,
                  d.sizeBytes ? `${Math.max(1, Math.round(d.sizeBytes / 1024))} KB` : null,
                  when(d.createdAt),
                  d.uploadedBy ? `by ${d.uploadedBy}` : null,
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
              {d.note && <p className="mt-1 text-xs text-muted-foreground">{d.note}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canFile && d.kind === "attachment" && d.stored ? (
                <SaveAs attachmentId={d.id} name={d.name} />
              ) : null}
              {isAdmin && d.canRetry ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Retry ${d.name}`}
                  disabled={retryMutation.isPending}
                  onClick={() => retryMutation.mutate(d.id)}
                >
                  {retryMutation.isPending && retryMutation.variables === d.id ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <RotateCcw className="mr-1.5 h-4 w-4" />
                  )}
                  {d.stored ? "Retry AI" : "Retry download"}
                </Button>
              ) : null}
              <FileButtons file={d} stored={d.stored} opener={opener} />
              {isAdmin && d.kind === "document" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${d.name}`}
                  disabled={removeMutation.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Delete this file? It may be the proof for a step. The Timeline keeps a note of it.",
                      )
                    ) {
                      removeMutation.mutate(d.id);
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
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
