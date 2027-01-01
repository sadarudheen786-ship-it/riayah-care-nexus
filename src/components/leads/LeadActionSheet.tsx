import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { Conversation } from "@/components/case-workspace/Conversation";
import { ReplyBox } from "@/components/case-workspace/ReplyBox";
import { CallCard } from "@/components/calls/CallCard";
import { ReplyCoach } from "@/components/case-workspace/ReplyCoach";
import { useReplyDraft } from "@/components/case-workspace/use-reply-draft";
import { SendToHospitalCard } from "@/components/leads/SendToHospitalCard";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { getCaseWorkspace } from "@/lib/case-workspace.functions";

export type SheetLead = { caseId: string; leadId: string; name: string };
export type SheetAction = { lead: SheetLead; kind: "reply" | "hospital" | "remind" };

const DESCRIPTION: Record<SheetAction["kind"], string> = {
  reply: "Reply to the patient",
  hospital: "Send to hospital",
  remind: "Hospital requests",
};

/** Does a lead's action beside the list, with the same cards as the Case Workspace. */
export function LeadActionSheet({
  action,
  onClose,
}: {
  action: SheetAction | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={action !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        {action ? (
          <>
            <SheetHeader>
              <SheetTitle dir="auto">{action.lead.name}</SheetTitle>
              <SheetDescription>
                {action.lead.leadId} · {DESCRIPTION[action.kind]}
              </SheetDescription>
            </SheetHeader>
            <div className="mt-4 space-y-4">
              {action.kind === "reply" ? (
                <Reply leadId={action.lead.leadId} onSent={onClose} />
              ) : (
                <SendToHospitalCard
                  caseId={action.lead.caseId}
                  leadId={action.lead.leadId}
                  startOpen={action.kind === "hospital"}
                />
              )}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Reply({ leadId, onSent }: { leadId: string; onSent: () => void }) {
  const fetchWorkspace = useServerFn(getCaseWorkspace);
  const draft = useReplyDraft();
  const { data: ws, error } = useQuery({
    queryKey: ["case-workspace", leadId.toUpperCase()],
    queryFn: () => fetchWorkspace({ data: { caseNumber: leadId } }),
  });
  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  if (!ws) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the messages…
      </p>
    );
  }
  return (
    <>
      <ReplyCoach ws={ws} onUse={draft.use} />
      <CallCard
        caseId={ws.caseId}
        contact={{
          phone: ws.patient.phone ?? ws.patient.whatsapp,
          whatsapp: ws.patient.whatsapp,
          replyUntil: ws.replyUntil,
        }}
      />
      <ReplyBox
        ws={ws}
        text={draft.text}
        onText={draft.setText}
        coach={draft.coach}
        onSent={onSent}
      />
      <Conversation ws={ws} latest={10} />
    </>
  );
}
