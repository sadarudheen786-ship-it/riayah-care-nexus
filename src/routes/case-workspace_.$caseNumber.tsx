import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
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
  MessagesSquare,
  RotateCcw,
  Trash2,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { ComplaintCard } from "@/components/agents/ComplaintCard";
import { PulseCard } from "@/components/agents/PulseCard";
import { ArrivalCard } from "@/components/care/ArrivalCard";
import { DischargeCard } from "@/components/care/DischargeCard";
import { ContactRules, FamilyCircleCard } from "@/components/care/FamilyCircleCard";
import { HealthCalendarCard } from "@/components/care/HealthCalendarCard";
import { NightAlerts } from "@/components/care/NightAlerts";
import { ProtocolCard } from "@/components/care/ProtocolCard";
import { CaseMoneyCard } from "@/components/finance/CaseMoneyCard";
import { ReviewCard } from "@/components/agents/ReviewCard";
import { TrustPackCard } from "@/components/agents/TrustPackCard";
import { DoctorCallCard } from "@/components/calls/DoctorCallCard";
import { DraftsToApprove } from "@/components/agents/DraftsToApprove";
import { CallCard } from "@/components/calls/CallCard";
import { CountryFlag } from "@/components/common/CountryFlag";
import { ON_HERO } from "@/components/common/on-hero";
import { PageHeader } from "@/components/common/PageHeader";
import { ActionTarget, AskedActionProvider } from "@/components/case-workspace/ActionTarget";
import { Conversation } from "@/components/case-workspace/Conversation";
import { CurrentStepCard } from "@/components/case-workspace/CurrentStepCard";
import { HospitalIds } from "@/components/case-workspace/HospitalIds";
import { CapturedFacts, LeadAssessment } from "@/components/case-workspace/LeadAssessment";
import { JourneyHero } from "@/components/case-workspace/JourneyHero";
import { PastCases } from "@/components/case-workspace/PastCases";
import { ServicesCard } from "@/components/case-workspace/ServicesCard";
import { QuotationTab } from "@/components/case-workspace/QuotationTab";
import { SamePersonCard } from "@/components/case-workspace/SamePersonCard";
import { REPLY_BOX_ID, ReplyBox } from "@/components/case-workspace/ReplyBox";
import { ReplyCoach } from "@/components/case-workspace/ReplyCoach";
import { useReplyDraft } from "@/components/case-workspace/use-reply-draft";
import { SaveAs, UploadAny } from "@/components/case-workspace/UploadProof";
import { WhatsAppButton } from "@/components/case-workspace/WhatsAppButton";
import { CreateQuotationButton } from "@/components/quotation/CreateQuotationButton";
import { QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { SimilarCases } from "@/components/doctors/SimilarCases";
import { SendToHospitalCard } from "@/components/leads/SendToHospitalCard";
import { CoordinatorPicker, SourcePicker } from "@/components/leads/LeadActions";
import {
  useCanManageLeads,
  useIsAdmin,
  useLeadMutation,
} from "@/components/leads/lead-action-hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { deleteCaseDocument } from "@/lib/case-journey.functions";
import { LEAD_ACTIONS, type LeadActionKind } from "@/lib/case-workspace";
import {
  getCaseDocumentSignedUrl,
  getCaseWorkspace,
  type CaseWorkspace,
} from "@/lib/case-workspace.functions";
import { SOURCE_LABELS, type LeadOrigin } from "@/lib/lead-origin";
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

type WorkspaceSearch = {
  tab?: WorkspaceTabValue;
  quotation?: string;
  fill?: true;
  action?: LeadActionKind;
};

/** The tab where an action is done; the others are above the tabs. */
const ACTION_TAB: Partial<Record<LeadActionKind, WorkspaceTabValue>> = {
  hospital: "hospitals",
  remind: "hospitals",
};

export const Route = createFileRoute("/case-workspace_/$caseNumber")({
  // ?tab=hospitals opens a tab directly (e.g. from the Command Center), and
  // ?tab=quotation&quotation=… a quotation in it; "fill" reads the hospital's reply at once.
  // ?action=reply (from the daily brief or a list) shows that action ready to press.
  validateSearch: (search: Record<string, unknown>): WorkspaceSearch => {
    if (LEAD_ACTIONS.includes(search.action as LeadActionKind)) {
      return { action: search.action as LeadActionKind };
    }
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
  warning: "border-warning/30 bg-warning-soft text-warning",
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
  const { action = null, quotation = null, fill = false, ...search } = Route.useSearch();
  // The conversation is always on the page; older links still ask for it as a tab.
  const isConversationAsked = search.tab === "conversation";
  const tab =
    (isConversationAsked ? null : search.tab) ?? (action && ACTION_TAB[action]) ?? "overview";
  // Kept here, so that a half-written reply survives a look at another tab.
  const draft = useReplyDraft();
  const tabsRef = useRef<HTMLDivElement>(null);
  const conversationRef = useRef<HTMLElement>(null);
  const canManage = useCanManageLeads();
  const navigate = useNavigate({ from: Route.fullPath });
  const setTab = (next: string) =>
    void navigate({
      search: next === "overview" ? {} : { tab: next as WorkspaceTabValue },
      replace: true,
    });
  const showConversation = () =>
    conversationRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  const showTab = (next: WorkspaceTabValue) => {
    if (next === "conversation") return showConversation();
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
    const box = document.getElementById(REPLY_BOX_ID);
    // Without a reply box (after 24 hours) the conversation says what to do instead.
    if (!box) return showConversation();
    box.scrollIntoView({ behavior: "smooth", block: "center" });
    box.focus({ preventScroll: true });
  };

  // Once the action is done (the lead changed), it is no longer the thing to press.
  const loaded = workspace.data;
  const state = loaded
    ? [loaded.workflowStage, loaded.coordinator?.id, loaded.waitingHours === null].join("|")
    : null;
  const stateAtOpening = useRef<string | null>(null);
  useEffect(() => {
    if (!action) stateAtOpening.current = null;
    else if (stateAtOpening.current === null) stateAtOpening.current = state;
    else if (state !== null && state !== stateAtOpening.current) {
      void navigate({
        search: tab === "overview" ? {} : { tab },
        replace: true,
        resetScroll: false,
      });
    }
  }, [action, state, tab, navigate]);

  const isLoaded = loaded !== undefined;
  useEffect(() => {
    if (isLoaded && isConversationAsked) {
      conversationRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [isLoaded, isConversationAsked]);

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
  const contact = {
    phone: ws.patient.phone ?? ws.patient.whatsapp,
    whatsapp: ws.patient.whatsapp ?? ws.patient.phone,
    replyUntil: ws.replyUntil,
  };
  const place = [
    ws.patient.country,
    ws.patient.nationality && ws.patient.nationality !== ws.patient.country
      ? `${ws.patient.nationality} national`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <AskedActionProvider value={action}>
      <div className="space-y-6">
        <JourneyHero
          ws={ws}
          place={place}
          actions={
            <>
              <Button asChild variant="outline" size="sm" className={ON_HERO}>
                <Link to="/leads">
                  <ArrowLeft /> Leads
                </Link>
              </Button>
              <WhatsAppButton
                number={ws.patient.whatsapp ?? ws.patient.phone}
                className={ON_HERO}
              />
              {!canManage ? null : ws.quotations.length ? (
                <Button
                  size="sm"
                  variant="outline"
                  className={ON_HERO}
                  onClick={() => showTab("quotation")}
                >
                  <FileText /> Quotations
                </Button>
              ) : (
                <CreateQuotationButton caseId={ws.caseId} onOpen={openQuotation} />
              )}
            </>
          }
        />

        <div
          className={cn(
            "grid grid-cols-1 gap-6 print:block",
            // An open quotation needs the whole width.
            !isEditing &&
              "xl:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] xl:grid-rows-[auto_auto_1fr]",
          )}
        >
          <div className="min-w-0 space-y-4 print:hidden">
            <NightAlerts caseId={ws.caseId} />
            <ProtocolCard caseId={ws.caseId} contact={contact} />
            <ComplaintCard caseId={ws.caseId} phone={ws.patient.phone ?? ws.patient.whatsapp} />
            <DraftsToApprove caseId={ws.caseId} />
            <CallCard caseId={ws.caseId} contact={contact} />
            <SamePersonCard ws={ws} />
            <CurrentStepCard
              ws={ws}
              actions={{ onReply: reply, onTab: showTab, onQuotation: openQuotation }}
            />
            <ArrivalCard
              caseId={ws.caseId}
              stage={ws.workflowStage}
              contact={contact}
              isAsked={action === "arrival"}
            />
            <HealthCalendarCard caseId={ws.caseId} stage={ws.workflowStage} contact={contact} />
            <DischargeCard caseId={ws.caseId} stage={ws.workflowStage} contact={contact} />
            <ReviewCard caseId={ws.caseId} stage={ws.workflowStage} contact={contact} />
            <PulseCard caseId={ws.caseId} contact={contact} />
            <FamilyCircleCard caseId={ws.caseId} contact={contact} />
            <ServicesCard caseId={ws.caseId} stage={ws.workflowStage} />
            <DoctorCallCard ws={ws} contact={contact} />
            <TrustPackCard ws={ws} contact={contact} />
            <HospitalIds ws={ws} />
            <CaseMoneyCard caseId={ws.caseId} />
          </div>
          <section
            ref={conversationRef}
            aria-label="Conversation"
            className={cn(
              "surface-card flex min-w-0 overflow-x-hidden scroll-mb-28 scroll-mt-20 flex-col gap-3 p-4 print:hidden",
              isEditing
                ? "order-last"
                : "xl:sticky xl:top-20 xl:col-start-2 xl:row-span-3 xl:row-start-1 xl:max-h-[calc(100vh-6rem)] xl:self-start",
            )}
          >
            <h2 className="flex items-center gap-2 px-1 font-medium">
              <MessagesSquare className="h-4 w-4 text-primary" aria-hidden /> Conversation
              {ws.conversation.length ? (
                <span className="text-[13px] font-normal text-muted-foreground">
                  {ws.conversation.length}
                </span>
              ) : null}
            </h2>
            <Conversation ws={ws} asChat />
            <ReplyCoach ws={ws} onUse={draft.use} />
            <ActionTarget actions={["reply"]} className="min-w-0">
              <ReplyBox ws={ws} text={draft.text} onText={draft.setText} coach={draft.coach} />
            </ActionTarget>
          </section>
          <div ref={tabsRef} className="min-w-0 scroll-mt-20">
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
              <TabsContent value="hospitals" className="m-0 space-y-4">
                <ActionTarget actions={["hospital", "remind"]}>
                  <SendToHospitalCard
                    caseId={ws.caseId}
                    leadId={ws.leadId}
                    startOpen={action === "hospital"}
                  />
                </ActionTarget>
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
          <div className={cn("min-w-0", isEditing && "print:hidden")}>
            <PatientPanel ws={ws} />
            <PastCases caseId={ws.caseId} />
          </div>
        </div>
      </div>
    </AskedActionProvider>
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
      className="min-h-11 gap-1.5 rounded-full px-3.5 text-[13px] font-medium data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none sm:min-h-9"
    >
      <Icon className="h-3.5 w-3.5" />
      <span>{label}</span>
      {count ? <span className="text-xs opacity-80">{count}</span> : null}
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
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "min-w-0 flex-1 break-words text-right text-foreground",
          mono && "font-numeric",
        )}
      >
        {value ?? "—"}
      </dd>
    </div>
  );
}

/** The ad's headline with a link to it, or in a word where the lead came from. */
function CameFrom({ origin }: { origin: LeadOrigin }) {
  const name = origin.adName ?? origin.campaign ?? (origin.adId ? `Ad ${origin.adId}` : null);
  return (
    <>
      {SOURCE_LABELS[origin.source]}
      {name ? (
        <>
          : <bdi>{name}</bdi>
        </>
      ) : null}
      {origin.url ? (
        <a
          href={origin.url}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-2 inline-flex min-h-11 items-center text-primary underline underline-offset-2 sm:min-h-0"
        >
          Open
        </a>
      ) : null}
    </>
  );
}

function PatientPanel({ ws }: { ws: CaseWorkspace }) {
  const p = ws.patient;
  const canManage = useCanManageLeads();
  return (
    <section className="surface-card p-5">
      <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
        <span className="flex items-center gap-2">
          <User className="h-4 w-4 text-primary" aria-hidden /> About the patient
        </span>
        <span className="text-[13px] font-normal text-muted-foreground">
          {[p.gender ? titleCase(p.gender) : null, p.age !== null ? `${p.age} yrs` : null]
            .filter(Boolean)
            .join(", ") || "Age and gender not stated"}
        </span>
      </h2>
      <div className="mt-4 grid gap-x-10 gap-y-3 text-sm md:grid-cols-2">
        <dl className="space-y-3">
          <Field label="Lead ID" value={ws.leadId} mono />
          <Field label="Phone" value={formatPhoneInternational(p.phone)} mono />
          <Field label="WhatsApp" value={formatPhoneInternational(p.whatsapp)} mono />
          <Field label="Email" value={p.email} />
          <Field
            label="Country"
            value={
              p.country ? (
                <span className="inline-flex items-center gap-2">
                  <CountryFlag country={p.country} /> {p.country}
                  {p.countryFromPhone ? " (from phone)" : ""}
                </span>
              ) : null
            }
          />
          <Field label="Nationality" value={p.nationality} />
          <Field label="Language" value={p.language} />
        </dl>
        <dl className="space-y-3">
          <Field label="Stage" value={ws.isLost ? "Lost" : ws.stageLabel} />
          <Field label="Condition" value={ws.condition ? <bdi>{ws.condition}</bdi> : null} />
          <Field label="Specialty" value={ws.specialty} />
          <Field label="Urgency" value={titleCase(ws.urgency)} />
          <Field label="Channel" value={titleCase(ws.source)} />
          <Field label="Came from" value={<CameFrom origin={ws.origin} />} />
          <Field label="Created" value={when(ws.createdAt)} />
          <Field label="Updated" value={when(ws.updatedAt)} />
        </dl>
      </div>
      <div className="mt-4 space-y-3 border-t border-border pt-4 text-sm">
        {canManage ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-muted-foreground">Came from</span>
            <SourcePicker caseId={ws.caseId} origin={ws.origin} />
          </div>
        ) : null}
        {canManage ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-muted-foreground">Coordinator</span>
            <ActionTarget actions={ws.coordinator || ws.isLost ? ["assign"] : []}>
              <CoordinatorPicker caseId={ws.caseId} coordinatorId={ws.coordinator?.id ?? null} />
            </ActionTarget>
          </div>
        ) : (
          <dl>
            <Field label="Coordinator" value={ws.coordinator?.name ?? "Unassigned"} />
          </dl>
        )}
        {canManage ? <ContactRules caseId={ws.caseId} /> : null}
      </div>
    </section>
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
