import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, TriangleAlert } from "lucide-react";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { startComplication } from "@/lib/complication.functions";

/** "Serious complication": one question first, so that nobody starts it by accident. */
export function StartProtocol({ caseId, from }: { caseId: string; from: "staff" | "alert" }) {
  const canManage = useCanManageLeads();
  const start = useServerFn(startComplication);
  const [isAsking, setIsAsking] = useState(false);
  const [reason, setReason] = useState("");
  const starting = useLeadMutation(
    () => start({ data: { caseId, from, reason } }),
    () => setIsAsking(false),
  );
  if (!canManage) return null;
  if (!isAsking) {
    return (
      <Button
        variant="outline"
        className="h-11 border-destructive/50 text-destructive hover:text-destructive"
        onClick={() => setIsAsking(true)}
      >
        <TriangleAlert /> Serious complication
      </Button>
    );
  }
  const id = `complication-${from}-${caseId}`;
  return (
    <form
      className="w-full space-y-3 rounded-[1.375rem] border-2 border-destructive bg-surface p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        starting.mutate(undefined);
      }}
    >
      <p className="font-medium">Start the protocol for a serious complication?</p>
      <p className="text-muted-foreground">
        It opens a checklist and emails the owner. Nothing is sent to the patient or the family.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor={id}>What were you told? (optional)</Label>
        <Input
          id={id}
          className="h-11 sm:h-9"
          dir="auto"
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="destructive" className="h-11" disabled={starting.isPending}>
          {starting.isPending ? <Loader2 className="animate-spin" /> : null} Start now
        </Button>
        <Button type="button" variant="ghost" className="h-11" onClick={() => setIsAsking(false)}>
          No
        </Button>
      </div>
    </form>
  );
}
