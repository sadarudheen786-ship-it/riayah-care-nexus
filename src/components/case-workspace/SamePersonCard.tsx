import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Merge } from "lucide-react";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";
import { stageIndex } from "@/lib/lead-stages";
import { findSamePerson, joinSocialLead } from "@/lib/social/social.functions";

/**
 * Instagram and Facebook give no phone number, so a known patient can look like a new lead.
 * Staff join the two; RiayahOS only suggests it.
 */
export function SamePersonCard({ ws }: { ws: CaseWorkspace }) {
  const canManage = useCanManageLeads();
  const isSocial = ws.replyWindows.some((w) => w.channel !== "whatsapp");
  const isYoung = stageIndex(ws.workflowStage) < stageIndex("medical_review");
  if (!canManage || !isSocial || !isYoung || ws.isLost) return null;
  return <Join ws={ws} />;
}

function Join({ ws }: { ws: CaseWorkspace }) {
  const find = useServerFn(findSamePerson);
  const join = useServerFn(joinSocialLead);
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const [into, setInto] = useState<string | null>(null);
  const { data: found } = useQuery({
    queryKey: ["same-person", ws.caseId, ws.conversation.length],
    queryFn: () => find({ data: { caseId: ws.caseId } }),
  });
  const joining = useLeadMutation(async (leadId: string) => {
    const done = await join({ data: { caseId: ws.caseId, intoLeadId: leadId } });
    await navigate({ to: "/case-workspace/$caseNumber", params: { caseNumber: done.leadId } });
    return done;
  });
  const isBusy = joining.isPending;
  return (
    <details className="surface-card p-4 text-sm" open={Boolean(found?.length)}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-medium sm:min-h-8">
        <Merge className="h-4 w-4 text-primary" aria-hidden />
        {found?.length ? "This may be a patient you know" : "Is this a patient you know?"}
      </summary>
      <div className="mt-2 space-y-3">
        {found?.map((lead) => (
          <div key={lead.caseId} className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 break-words">
              <bdi>{lead.name}</bdi>, {lead.leadId}: the patient wrote this lead&apos;s phone
              number.
            </p>
            <Button
              size="sm"
              className="h-11 sm:h-9"
              disabled={isBusy}
              onClick={() => setInto(lead.leadId)}
            >
              Join with {lead.leadId}
            </Button>
          </div>
        ))}
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setInto(typed.trim().toUpperCase());
          }}
        >
          <div className="min-w-0 flex-1 basis-40 space-y-1.5">
            <Label htmlFor="join-lead">Lead ID of the same person</Label>
            <Input
              id="join-lead"
              placeholder="RC-…"
              maxLength={30}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-11 sm:h-9"
            disabled={!typed.trim() || isBusy}
          >
            {isBusy ? <Loader2 className="animate-spin" /> : null} Join
          </Button>
        </form>
      </div>
      <AlertDialog open={into !== null} onOpenChange={(open) => (open ? null : setInto(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Join with {into}?</AlertDialogTitle>
            <AlertDialogDescription>
              All messages and files of {ws.leadId} move to {into}, and {ws.leadId} disappears from
              the lists. Do this only when you are sure that it is the same person. It cannot be
              undone here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => into && joining.mutate(into)}>
              Join the leads
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </details>
  );
}
