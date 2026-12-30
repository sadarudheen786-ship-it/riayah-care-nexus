import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Lock, Mail } from "lucide-react";
import { toast } from "sonner";
import { ConsentBox } from "@/components/leads/Consent";
import { useConsent } from "@/components/leads/use-consent";
import { useRefreshLeadViews } from "@/components/leads/lead-action-hooks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { mayShareReports } from "@/lib/consent";
import {
  listHospitalContacts,
  listLeadHospitalEmails,
  markHospitalReplied,
  remindHospitalNow,
  sendLeadToHospitals,
} from "@/lib/hospital-referral.functions";

/**
 * Send a lead's case to hospitals by email, and follow the requests: Waiting /
 * Replied, Remind now, Mark replied. Used in the Case Workspace.
 */
function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function SendToHospitalCard({
  caseId,
  leadId,
  startOpen = false,
}: {
  caseId: string;
  leadId: string;
  /** Shows the list of hospitals at once. */
  startOpen?: boolean;
}) {
  const refreshViews = useRefreshLeadViews();
  const fetchHospitals = useServerFn(listHospitalContacts);
  const fetchEmails = useServerFn(listLeadHospitalEmails);
  const send = useServerFn(sendLeadToHospitals);
  const remind = useServerFn(remindHospitalNow);
  const replied = useServerFn(markHospitalReplied);
  const [open, setOpen] = useState(startOpen);
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState("");

  const hospitals = useQuery({
    queryKey: ["hospital-contacts"],
    queryFn: () => fetchHospitals(),
    staleTime: 5 * 60_000,
  });
  const emails = useQuery({
    queryKey: ["lead-hospital-emails", caseId],
    queryFn: () => fetchEmails({ data: { caseId } }),
  });
  const refresh = () => void refreshViews();
  const consent = useConsent(caseId);
  // Null: before migration 0024 there is nothing to check. The server decides again.
  const isLocked = consent.data !== null && !(consent.data && mayShareReports(consent.data));

  const sendMutation = useMutation({
    mutationFn: () =>
      send({ data: { caseId, hospitalIds: chosen, note: note.trim() || undefined } }),
    onSuccess: (result) => {
      if (result.failed.length) toast.error(result.message);
      else toast.success(result.message);
      setOpen(false);
      setChosen([]);
      setNote("");
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const remindMutation = useMutation({
    mutationFn: (emailId: string) => remind({ data: { emailId } }),
    onSuccess: (result) => {
      toast.success(result.message);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const repliedMutation = useMutation({
    mutationFn: (emailId: string) => replied({ data: { emailId } }),
    onSuccess: (result) => {
      toast.success(result.message);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const allHospitals = hospitals.data ?? [];
  const withEmail = allHospitals.filter((h) => h.email);
  const toggle = (id: string) =>
    setChosen((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    );

  return (
    <section className="surface-card space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Mail className="h-4 w-4 text-primary" /> Send to hospital
        </div>
        {!open && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Send to hospital
          </Button>
        )}
      </div>

      {consent.data ? <ConsentBox caseId={caseId} consent={consent.data} /> : null}
      {consent.isError ? (
        <p className="text-sm text-destructive">
          The patient&apos;s consent could not be checked. Reload the page.
        </p>
      ) : null}

      {open && (
        <div className="space-y-3 rounded-md border border-border p-3">
          <p className="text-xs text-muted-foreground">
            Emails the case for {leadId} from your Riayahcare address with the AI summary and
            reports attached. The readiness score and AI treatment options are never included.
            Please check the AI summary in the Overview tab first.
          </p>
          {hospitals.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
          {!hospitals.isLoading && withEmail.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No hospital has an email address yet. The admin can add them in Settings → Hospitals.
            </p>
          )}
          <div className="space-y-1.5">
            {allHospitals.map((h) => (
              <label
                key={h.id}
                className={`flex items-center gap-2 text-sm ${
                  h.email ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                }`}
              >
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  disabled={!h.email}
                  checked={Boolean(h.email) && chosen.includes(h.id)}
                  onChange={() => toggle(h.id)}
                />
                <span className="font-medium">{h.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {h.email ?? "No email yet"}
                </span>
              </label>
            ))}
          </div>
          <Textarea
            placeholder="Note to the hospital (optional), e.g. patient prefers robotic surgery"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="min-h-16 text-sm"
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={chosen.length === 0 || isLocked || sendMutation.isPending}
              onClick={() => sendMutation.mutate()}
            >
              {sendMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : isLocked ? (
                <Lock className="mr-2 h-4 w-4" />
              ) : (
                <Mail className="mr-2 h-4 w-4" />
              )}
              Send to {chosen.length || ""} hospital{chosen.length === 1 ? "" : "s"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {(emails.data ?? []).length > 0 && (
        <ul className="divide-y divide-border">
          {(emails.data ?? []).map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <div className="min-w-0 flex-1 basis-52">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  {e.hospitalName}
                  {e.status === "replied" && <Badge variant="secondary">Replied</Badge>}
                  {e.status === "failed" && <Badge variant="destructive">Not sent</Badge>}
                  {e.status === "sent" && <Badge variant="outline">Waiting</Badge>}
                </div>
                <div className="text-xs text-muted-foreground">
                  Sent {timeAgo(e.sentAt)}
                  {e.reminderCount > 0 && ` · reminded ${timeAgo(e.lastReminderAt)}`}
                  {e.repliedAt && ` · replied ${timeAgo(e.repliedAt)}`}
                  {e.errorMessage && ` · ${e.errorMessage}`}
                </div>
                {e.replies.map((reply) => (
                  <div
                    key={reply.id}
                    className="mt-2 rounded-md border border-border bg-muted/40 p-2 text-xs"
                  >
                    <div className="text-[11px] text-muted-foreground">
                      Reply {timeAgo(reply.occurredAt)}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-foreground">{reply.text}</p>
                  </div>
                ))}
              </div>
              {e.status === "sent" && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-11 sm:h-9"
                    data-main-action={open ? undefined : ""}
                    disabled={remindMutation.isPending}
                    onClick={() => remindMutation.mutate(e.id)}
                  >
                    {e.reminderCount > 0 ? "Remind again" : "Remind now"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={repliedMutation.isPending}
                    onClick={() => repliedMutation.mutate(e.id)}
                  >
                    Mark replied
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
