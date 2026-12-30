import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, Loader2, PhoneCall, TriangleAlert } from "lucide-react";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { closeComplaint, getComplaint } from "@/lib/complaints.functions";

/** On the case: an unhappy patient whom nobody has called yet. */
export function ComplaintCard({ caseId, phone }: { caseId: string; phone: string | null }) {
  const canManage = useCanManageLeads();
  const fetchComplaint = useServerFn(getComplaint);
  const { data: complaint } = useQuery({
    queryKey: ["complaints", caseId],
    queryFn: () => fetchComplaint({ data: { caseId } }),
    enabled: canManage,
    refetchInterval: 60_000,
  });
  if (!complaint) return null;
  return (
    <section
      role="alert"
      aria-label="Call before they post"
      className="surface-card min-w-0 space-y-3 p-4"
    >
      <h2 className="flex items-center gap-2 font-medium text-destructive">
        <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden /> Call before they post
      </h2>
      <p className="text-sm">
        The patient {complaint.why}. Stage: {complaint.stage}.
      </p>
      <ComplaintSteps
        caseId={caseId}
        phone={phone}
        message={complaint.message}
        until={complaint.until}
      />
    </section>
  );
}

/** The patient's words, the call, and closing it with a note. Also in the Command Center. */
export function ComplaintSteps({
  caseId,
  phone,
  message,
  until,
}: {
  caseId: string;
  phone: string | null;
  message: string | null;
  until: string;
}) {
  const id = useId();
  const close = useServerFn(closeComplaint);
  const [note, setNote] = useState("");
  const closing = useLeadMutation(() => close({ data: { caseId, until, note } }));
  const number = phone?.replace(/[^\d+]/g, "");
  return (
    <div className="space-y-3 text-sm">
      {message ? (
        <blockquote
          dir="auto"
          className="max-h-40 overflow-y-auto whitespace-pre-line break-words rounded-xl bg-destructive/10 p-3"
        >
          {message}
        </blockquote>
      ) : null}
      {number ? (
        <Button asChild className="h-11 w-full sm:h-10">
          <a href={`tel:${number.startsWith("+") ? number : `+${number}`}`}>
            <PhoneCall /> Call the patient
          </a>
        </Button>
      ) : (
        <p className="text-muted-foreground">No phone number is saved for this patient.</p>
      )}
      <form
        className="space-y-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          closing.mutate(undefined);
        }}
      >
        <Label htmlFor={id}>What was done?</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id={id}
            dir="auto"
            maxLength={500}
            className="min-w-0 flex-1 basis-40"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button
            variant="outline"
            className="h-11 sm:h-9"
            disabled={!note.trim() || closing.isPending}
          >
            {closing.isPending ? <Loader2 className="animate-spin" /> : <CircleCheck />} Close
          </Button>
        </div>
      </form>
    </div>
  );
}
