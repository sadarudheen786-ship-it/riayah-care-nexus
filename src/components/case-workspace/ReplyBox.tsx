import { useServerFn } from "@tanstack/react-start";
import { Loader2, Send } from "lucide-react";
import { BrandNotes } from "@/components/common/BrandNotes";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { sendWhatsAppReply } from "@/lib/case-journey.functions";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";
import type { UsedSuggestion } from "./ReplyCoach";
import { WhatsAppButton } from "./WhatsAppButton";

export const REPLY_BOX_ID = "whatsapp-reply";

/** Writes to the patient on WhatsApp, while WhatsApp allows it (24 hours). */
export function ReplyBox({
  ws,
  text,
  onText,
  coach,
  onSent,
}: {
  ws: CaseWorkspace;
  text: string;
  onText: (text: string) => void;
  /** The Reply coach's suggestion the text began with. */
  coach: UsedSuggestion | null;
  onSent?: () => void;
}) {
  const canManage = useCanManageLeads();
  const send = useServerFn(sendWhatsAppReply);
  const mutation = useLeadMutation(
    () => send({ data: { caseId: ws.caseId, text, ...(coach ? { coach } : {}) } }),
    () => {
      onText("");
      onSent?.();
    },
  );
  if (!canManage) return null;
  if (!ws.replyUntil) {
    return (
      <section className="flex flex-wrap items-center gap-3 rounded-2xl bg-muted p-4">
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">
          WhatsApp allows a reply from here only within 24 hours of the patient&apos;s last message.
          Write from your phone or WhatsApp instead.
        </p>
        <WhatsAppButton number={ws.patient.whatsapp ?? ws.patient.phone} />
      </section>
    );
  }
  const until = new Date(ws.replyUntil).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate(undefined);
      }}
    >
      <Label htmlFor={REPLY_BOX_ID}>Reply on WhatsApp</Label>
      <Textarea
        id={REPLY_BOX_ID}
        dir="auto"
        rows={3}
        maxLength={4000}
        placeholder="Write to the patient…"
        value={text}
        disabled={mutation.isPending}
        onChange={(e) => onText(e.target.value)}
      />
      {coach ? <BrandNotes text={text} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">You can reply from here until {until}.</p>
        <Button
          type="submit"
          size="sm"
          className="h-11 px-5 sm:h-9"
          disabled={!text.trim() || mutation.isPending}
        >
          {mutation.isPending ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Send className="mr-1.5 h-4 w-4" />
          )}
          Send
        </Button>
      </div>
    </form>
  );
}
