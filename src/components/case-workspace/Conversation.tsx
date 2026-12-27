import { Mail, MessageCircle, MessagesSquare, Mic } from "lucide-react";
import { ConfirmMessage } from "./ConfirmMessage";
import { listedStage } from "@/lib/case-journey";
import type { CaseWorkspace, WorkspaceMessage } from "@/lib/case-workspace.functions";
import { cn } from "@/lib/utils";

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

/** The messages with the patient, newest first; `latest` shows only that many. */
export function Conversation({ ws, latest }: { ws: CaseWorkspace; latest?: number }) {
  const messages = latest ? ws.conversation.slice(0, latest) : ws.conversation;
  // There is something to say yes to once the quotation is out.
  const canMark =
    ws.journey !== null &&
    !ws.isLost &&
    ["quotation_sent", "patient_decision"].includes(listedStage(ws.workflowStage));
  if (!messages.length) {
    return (
      <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        No messages yet.
      </div>
    );
  }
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
