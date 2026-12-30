import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Bot,
  Check,
  CheckCheck,
  Hourglass,
  Loader2,
  Mail,
  MessageCircle,
  Pencil,
  Send,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { BrandNotes } from "@/components/common/BrandNotes";
import { PatientAvatar } from "@/components/common/PatientAvatar";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AGENT_LABELS } from "@/lib/agent-timeline";
import { decideAgentDraft, listAgentItems } from "@/lib/agents.functions";
import type { AgentDecision, AgentItem } from "@/lib/agents.server";
import { whatsappChatUrl } from "@/lib/case-workspace";
import { markLeadLost } from "@/lib/leads.functions";
import { cn } from "@/lib/utils";

const untilText = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const PAGE = 4;
const KIND: Record<AgentItem["kind"], { label: string; tone: string }> = {
  message: { label: "Draft", tone: "bg-info/10 text-info" },
  task: { label: "Task for you", tone: "bg-warning-soft text-warning" },
  decision: { label: "Your decision", tone: "bg-warning-soft text-warning" },
};

/** What the agents prepared: for every lead, or for one (then it is hidden when empty). */
export function DraftsToApprove({ caseId = null }: { caseId?: string | null }) {
  const canManage = useCanManageLeads();
  const fetchItems = useServerFn(listAgentItems);
  const [pages, setPages] = useState(1);
  const { data: items, error } = useQuery({
    queryKey: ["agent-items", caseId],
    queryFn: () => fetchItems({ data: { caseId } }),
    enabled: canManage,
    refetchInterval: 60_000,
  });
  if (!canManage) return null;
  if (error) return <p className="text-sm text-destructive">Drafts to approve: {error.message}</p>;
  // Null until migration 0020 is applied.
  if (!items || (caseId && !items.length)) return null;
  const shown = items.slice(0, pages * PAGE);
  return (
    <section aria-label="Drafts to approve" className="min-w-0 print:hidden">
      <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
        <Bot className="h-[18px] w-[18px]" aria-hidden />
        <span className="flex-1">Drafts to approve</span>
        <span className="tabular min-w-7 rounded-full bg-surface px-2 py-0.5 text-center text-sm">
          {items.length}
        </span>
      </h2>
      {items.length ? (
        <ul className={cn("gap-3 space-y-3", !caseId && "lg:columns-2")}>
          {shown.map((item) => (
            <ItemCard key={item.id} item={item} isOnLead={caseId !== null} />
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2 rounded-[1.375rem] border border-dashed border-input px-4 py-5 text-sm text-muted-foreground">
          <Check className="h-4 w-4 text-success" aria-hidden /> Nothing to approve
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

function ItemCard({ item, isOnLead }: { item: AgentItem; isOnLead: boolean }) {
  const { label, tone } = KIND[item.kind];
  return (
    <li className="surface-card min-w-0 break-inside-avoid p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
        <span className={cn("rounded-full px-2.5 py-0.5 font-medium", tone)}>{label}</span>
        <span className="text-muted-foreground">{AGENT_LABELS[item.agent]}</span>
      </div>
      {isOnLead ? null : (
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
            <span className="block text-[13px] text-muted-foreground">{item.leadId}</span>
          </span>
        </Link>
      )}
      <p className="mt-2.5 text-sm">{item.reason}</p>
      {item.question ? (
        <p className="mt-1 text-sm text-muted-foreground">
          Patient&apos;s question: <bdi>{item.question}</bdi>
        </p>
      ) : null}
      {item.kind === "message" ? (
        <MessageItem item={item} />
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {item.kind === "task" ? <TaskButtons item={item} isOnLead={isOnLead} /> : null}
          {item.kind === "decision" ? <DecisionButtons item={item} /> : null}
        </div>
      )}
    </li>
  );
}

function useDecision(id: string) {
  const decide = useServerFn(decideAgentDraft);
  return useLeadMutation((decision: AgentDecision) => decide({ data: { id, decision } }));
}

function MessageItem({ item }: { item: AgentItem }) {
  const [text, setText] = useState(item.textAr);
  const [isEditing, setIsEditing] = useState(false);
  const decision = useDecision(item.id);
  const chatUrl = whatsappChatUrl(item.whatsapp);
  const isEmpty = !text.trim();
  const fieldId = `draft-${item.id}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Text copied. Paste it in the chat, then press “I sent it”.");
    } catch {
      toast.error("The text could not be copied. Select it and copy it yourself.");
    }
  };
  return (
    <>
      {isEditing ? (
        <div className="mt-3 space-y-2">
          <Label htmlFor={fieldId}>Message to the patient</Label>
          <Textarea
            id={fieldId}
            dir="auto"
            rows={9}
            maxLength={4000}
            value={text}
            disabled={decision.isPending}
            onChange={(e) => setText(e.target.value)}
          />
          <Button size="sm" variant="ghost" onClick={() => setText(item.textEn)}>
            Use the English text
          </Button>
        </div>
      ) : (
        <p
          dir="auto"
          className="mt-3 whitespace-pre-line break-words rounded-2xl bg-muted px-4 py-3 text-[15px] leading-relaxed"
        >
          {text}
        </p>
      )}
      <details className="mt-1 text-sm" open>
        <summary className="flex min-h-11 cursor-pointer items-center px-1 text-[13px] text-muted-foreground sm:min-h-9">
          In English{text.trim() === item.textAr ? "" : " (before your changes)"}
        </summary>
        <p className="whitespace-pre-line px-1 text-muted-foreground">{item.textEn}</p>
      </details>
      <BrandNotes text={text} />
      {item.replyUntil ? (
        <p className="mt-3 text-[13px] text-muted-foreground">
          Free to send from here until {untilText(item.replyUntil)}.
        </p>
      ) : (
        <p className="mt-3 text-[13px] text-muted-foreground">
          The patient last wrote more than 24 hours ago, so WhatsApp does not let RiayahOS send
          this.
          {chatUrl
            ? " Open WhatsApp: the text is copied for you to paste."
            : " This lead has no full WhatsApp number."}
        </p>
      )}
      {item.email ? (
        <p className="mt-1 break-words text-[13px] text-muted-foreground">
          Email: <bdi>{item.email}</bdi>. A reply by email comes to your mailbox, not to RiayahOS.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {item.replyUntil ? (
          <DecideButton
            icon={Send}
            label="Send"
            disabled={isEmpty}
            pending={decision.isPending}
            onClick={() => decision.mutate({ kind: "send", text })}
          />
        ) : (
          <>
            {chatUrl && !isEmpty ? (
              <Button asChild>
                <a
                  href={chatUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => void copy()}
                >
                  <MessageCircle /> Open WhatsApp
                </a>
              </Button>
            ) : null}
            <DecideButton
              icon={CheckCheck}
              label="I sent it"
              variant="outline"
              disabled={isEmpty}
              pending={decision.isPending}
              onClick={() => decision.mutate({ kind: "sent_by_phone", text })}
            />
          </>
        )}
        {item.email ? (
          <DecideButton
            icon={Mail}
            label="Send by email"
            variant="outline"
            disabled={isEmpty}
            pending={decision.isPending}
            onClick={() => decision.mutate({ kind: "email", text })}
          />
        ) : null}
        <Button variant="outline" onClick={() => setIsEditing((on) => !on)}>
          {isEditing ? <Check /> : <Pencil />} {isEditing ? "Done editing" : "Edit"}
        </Button>
        <DecideButton
          icon={X}
          label="Skip"
          variant="ghost"
          pending={decision.isPending}
          onClick={() => decision.mutate({ kind: "skip" })}
        />
      </div>
    </>
  );
}

function TaskButtons({ item, isOnLead }: { item: AgentItem; isOnLead: boolean }) {
  const decision = useDecision(item.id);
  return (
    <>
      {isOnLead ? null : (
        <Button asChild>
          <Link
            to="/case-workspace/$caseNumber"
            params={{ caseNumber: item.leadId }}
            search={{ action: "reply" }}
          >
            <MessageCircle /> Open conversation
          </Link>
        </Button>
      )}
      <DecideButton
        icon={Check}
        label="Done"
        variant="outline"
        pending={decision.isPending}
        onClick={() => decision.mutate({ kind: "done" })}
      />
    </>
  );
}

function DecisionButtons({ item }: { item: AgentItem }) {
  const decision = useDecision(item.id);
  const lose = useServerFn(markLeadLost);
  const decide = useServerFn(decideAgentDraft);
  const lost = useLeadMutation(async () => {
    const done = await lose({ data: { caseId: item.caseId, reason: "no_reply" } });
    // The lead is lost now; if only this entry fails, the agent takes its item back itself.
    await decide({ data: { id: item.id, decision: { kind: "lost" } } }).catch(() => undefined);
    return done;
  });
  const isPending = decision.isPending || lost.isPending;
  return (
    <>
      <DecideButton
        icon={Hourglass}
        label="Keep waiting"
        pending={isPending}
        onClick={() => decision.mutate({ kind: "wait" })}
      />
      <DecideButton
        icon={X}
        label="Mark lost"
        variant="outline"
        pending={isPending}
        onClick={() => lost.mutate(undefined)}
      />
    </>
  );
}

function DecideButton({
  icon: Icon,
  label,
  pending,
  disabled = false,
  variant,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  pending: boolean;
  disabled?: boolean;
  variant?: "outline" | "ghost";
  onClick: () => void;
}) {
  return (
    <Button variant={variant} disabled={pending || disabled} onClick={onClick}>
      {pending ? <Loader2 className="animate-spin" /> : <Icon />} {label}
    </Button>
  );
}
