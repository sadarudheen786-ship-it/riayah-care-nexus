import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { CircleAlert, Loader2, MessageCircleQuestion, Phone, ShieldCheck } from "lucide-react";
import { useConsent } from "@/components/leads/use-consent";
import {
  useCanManageLeads,
  useIsAdmin,
  useLeadMutation,
} from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CONSENT_LABEL, CONSENT_METHOD, mayShareReports, type ConsentStatus } from "@/lib/consent";
import { askForConsent, recordPhoneConsent, removeConsent } from "@/lib/consent.functions";
import { cn } from "@/lib/utils";

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

/** In the header of the case, on the dark green. */
export function ConsentBadge({ caseId }: { caseId: string }) {
  const consent = useConsent(caseId).data;
  if (!consent) return null;
  const isGiven = consent.state === "given";
  const Icon = isGiven ? ShieldCheck : CircleAlert;
  return (
    <p
      className={cn(
        "mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-medium",
        isGiven ? "bg-hero-line text-hero-foreground" : "bg-warning-soft text-warning",
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {CONSENT_LABEL[consent.state]}
      {isGiven ? ` (${CONSENT_METHOD[consent.method ?? "whatsapp"]})` : ""}
    </p>
  );
}

/** Whether the reports may go to a hospital, and the two ways to get the patient's yes. */
export function ConsentBox({ caseId, consent }: { caseId: string; consent: ConsentStatus }) {
  const canManage = useCanManageLeads();
  const isAdmin = useIsAdmin();
  const [form, setForm] = useState<"phone" | "remove" | null>(null);
  const [note, setNote] = useState("");
  const close = () => {
    setForm(null);
    setNote("");
  };
  const ask = useServerFn(askForConsent);
  const byPhone = useServerFn(recordPhoneConsent);
  const remove = useServerFn(removeConsent);
  const asking = useLeadMutation(() => ask({ data: { caseId } }));
  const saving = useLeadMutation(
    () =>
      form === "remove"
        ? remove({ data: { caseId, reason: note } })
        : byPhone({ data: { caseId, note } }),
    close,
  );
  const isGiven = consent.state === "given";
  const Icon = isGiven ? ShieldCheck : CircleAlert;
  return (
    <div
      className={cn("space-y-3 rounded-2xl p-4 text-sm", isGiven ? "bg-muted" : "bg-warning-soft")}
    >
      <div className="flex items-start gap-2">
        <Icon
          className={cn("mt-0.5 h-4 w-4 shrink-0", isGiven ? "text-success" : "text-warning")}
          aria-hidden
        />
        <div className="min-w-0">
          <p className="font-medium">{CONSENT_LABEL[consent.state]}</p>
          {isGiven ? (
            <>
              <p className="text-muted-foreground">
                {consent.method === "phone"
                  ? `By phone, written down by ${consent.recordedBy ?? "staff"}`
                  : consent.method === "form"
                    ? "The box was ticked in the form on the second opinion page"
                    : "The patient answered on WhatsApp"}
                , {when(consent.givenAt)}
              </p>
              {consent.proof ? (
                <p className="mt-1 break-words" dir="auto">
                  “{consent.proof}”
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-muted-foreground">
              {mayShareReports(consent)
                ? "This case was with a hospital before this rule, so nothing is blocked. Please ask the patient all the same."
                : "The reports cannot go to a hospital before the patient agrees."}
              {consent.askedAt ? ` Asked on ${when(consent.askedAt)}.` : ""}
            </p>
          )}
        </div>
      </div>
      {form ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            saving.mutate(undefined);
          }}
        >
          <Label htmlFor={`consent-${caseId}`}>
            {form === "remove" ? "Why is it removed?" : "Short note about the call"}
          </Label>
          <Input
            id={`consent-${caseId}`}
            dir="auto"
            autoFocus
            maxLength={500}
            value={note}
            placeholder={
              form === "remove" ? undefined : "For example: his son agreed on the phone at 10:00"
            }
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button className="h-11 sm:h-9" disabled={!note.trim() || saving.isPending}>
              {saving.isPending ? <Loader2 className="animate-spin" /> : null}
              {form === "remove" ? "Remove consent" : "Save consent"}
            </Button>
            <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={close}>
              Cancel
            </Button>
          </div>
        </form>
      ) : canManage && !isGiven ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-11 sm:h-9" onClick={() => setForm("phone")}>
            <Phone /> Patient agreed by phone
          </Button>
          {consent.canAsk ? (
            <Button
              variant="outline"
              className="h-11 sm:h-9"
              disabled={asking.isPending}
              onClick={() => asking.mutate(undefined)}
            >
              {asking.isPending ? <Loader2 className="animate-spin" /> : <MessageCircleQuestion />}
              {consent.askedAt ? "Ask again on WhatsApp" : "Ask on WhatsApp"}
            </Button>
          ) : null}
        </div>
      ) : isAdmin && isGiven ? (
        <Button variant="ghost" className="h-11 sm:h-9" onClick={() => setForm("remove")}>
          Remove consent
        </Button>
      ) : null}
    </div>
  );
}
