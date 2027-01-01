import { Facebook, Instagram, Mail, MessageCircle, MessagesSquare, Mic } from "lucide-react";
import { ConfirmMessage } from "./ConfirmMessage";
import { listedStage } from "@/lib/case-journey";
import type { CaseWorkspace, WorkspaceMessage } from "@/lib/case-workspace.functions";
import { CHANNEL_LABELS } from "@/lib/social/channels";
import { cn } from "@/lib/utils";

const KIND_ICON: Record<WorkspaceMessage["kind"], typeof Mail> = {
  whatsapp: MessageCircle,
  instagram: Instagram,
  facebook: Facebook,
  voice: Mic,
  email: Mail,
  other: MessagesSquare,
};

const KIND_LABEL: Record<WorkspaceMessage["kind"], string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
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

/**
 * The messages with the patient, newest first; `latest` shows only that many. `asChat`
 * puts the newest at the bottom, above the reply box, in a part that scrolls by itself.
 */
export function Conversation({
  ws,
  latest,
  asChat,
}: {
  ws: CaseWorkspace;
  latest?: number;
  asChat?: boolean;
}) {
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
    <ol
      // Newest first in the page, drawn from the bottom up: it opens at the newest message.
      className={cn(
        asChat
          ? "flex max-h-[26rem] min-h-0 min-w-0 flex-col-reverse gap-3 overflow-y-auto overflow-x-hidden overscroll-contain rounded-xl pr-1 xl:max-h-none xl:min-h-40 xl:flex-1"
          : "space-y-3",
      )}
      tabIndex={asChat ? 0 : undefined}
      aria-label={asChat ? "Messages, newest first" : undefined}
    >
      {messages.map((m) => {
        const Icon = KIND_ICON[m.kind];
        const outgoing = m.direction === "outgoing" || m.direction === "outbound";
        return (
          <li
            key={m.id}
            className={cn(
              // A long link or file name wraps anywhere, so nothing is wider than the panel.
              "w-[88%] min-w-0 shrink-0 rounded-2xl p-3 wrap-anywhere",
              outgoing ? "ml-auto rounded-br-md bg-secondary" : "rounded-bl-md bg-muted",
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="flex min-w-0 items-center gap-1.5">
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0">
                  {KIND_LABEL[m.kind]}
                  {m.kind === "voice" && m.channel && m.channel !== "whatsapp"
                    ? ` (${CHANNEL_LABELS[m.channel]})`
                    : ""}{" "}
                  · {outgoing ? "Sent" : "Received"}
                  {m.counterpart ? ` · ${m.counterpart}` : ""}
                </span>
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
