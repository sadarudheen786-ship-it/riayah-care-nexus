import { useServerFn } from "@tanstack/react-start";
import { BadgeCheck } from "lucide-react";
import {
  useCanManageLeads,
  useIsAdmin,
  useLeadMutation,
} from "@/components/leads/lead-action-hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { markPatientConfirmation } from "@/lib/case-journey.functions";
import type { WorkspaceMessage } from "@/lib/case-workspace.functions";

/** Marks the patient message that says yes. Only an admin can take the mark away. */
export function ConfirmMessage({
  message,
  canMark,
}: {
  message: WorkspaceMessage;
  /** False before the quotation has gone out: there is nothing to say yes to. */
  canMark: boolean;
}) {
  const mark = useServerFn(markPatientConfirmation);
  const canManage = useCanManageLeads();
  const isAdmin = useIsAdmin();
  const mutation = useLeadMutation((confirmed: boolean) =>
    // The id starts with "c:" or "m:", for the table it is in.
    mark({ data: { messageId: message.id.slice(2), confirmed } }),
  );
  if (message.isConfirmation) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="border-success/30 bg-success/10 text-success">
          <BadgeCheck className="mr-1 h-3.5 w-3.5" /> The patient&apos;s confirmation
        </Badge>
        {isAdmin ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate(false)}
          >
            Remove mark
          </Button>
        ) : null}
      </div>
    );
  }
  if (!canManage || !canMark) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      className="mt-2 h-auto min-h-9 max-w-full whitespace-normal py-1.5"
      disabled={mutation.isPending}
      onClick={() => mutation.mutate(true)}
    >
      <BadgeCheck className="mr-1.5 h-3.5 w-3.5" /> This is the patient&apos;s yes
    </Button>
  );
}
