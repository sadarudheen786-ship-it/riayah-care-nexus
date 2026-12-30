import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  BellRing,
  CalendarHeart,
  Check,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { MessageDraft, UnsureNote, type Contact } from "@/components/agents/MessageDraft";
import { useRetention } from "@/components/care/use-retention";
import { useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getCaseDocumentSignedUrl } from "@/lib/case-workspace.functions";
import { stageIndex } from "@/lib/lead-stages";
import { REMIND_DAYS, REPEATS, dateWithYear, repeatLabel } from "@/lib/retention";
import { confirmFollowUp, decideRetentionMessage, endFollowUp } from "@/lib/retention.functions";
import type { FollowUp, RetentionMessage } from "@/lib/retention.server";

/** What the hospital asked the patient to come back for. Nothing counts before staff confirm it. */
export function HealthCalendarCard({
  caseId,
  stage,
  contact,
}: {
  caseId: string;
  stage: string;
  contact: Contact;
}) {
  const card = useRetention(caseId);
  const [isAdding, setIsAdding] = useState(false);
  if (!card) return null;
  const isTreated = stageIndex(stage) >= stageIndex("discharge");
  if (!isTreated && !card.followUps.length && !card.reading) return null;
  const toConfirm = card.followUps.filter((f) => !f.isConfirmed);
  const confirmed = card.followUps.filter((f) => f.isConfirmed);
  return (
    <section aria-label="Health calendar" className="surface-card min-w-0 space-y-4 p-4 text-sm">
      <h2 className="flex flex-wrap items-center gap-2 text-base font-medium">
        <CalendarHeart className="h-4 w-4 text-primary" aria-hidden />
        <span className="flex-1">Health calendar</span>
        {isAdding ? null : (
          <Button variant="outline" className="h-11 sm:h-9" onClick={() => setIsAdding(true)}>
            <Plus /> Add
          </Button>
        )}
      </h2>
      {card.reading ? (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden /> RiayahOS reads{" "}
          {card.reading === 1 ? "a hospital paper" : `${card.reading} hospital papers`} for
          follow-ups.
        </p>
      ) : null}
      {card.unread ? (
        <p className="text-warning">
          {card.unread === 1 ? "One hospital paper" : `${card.unread} hospital papers`} could not be
          read. Open it and add the follow-ups yourself.
        </p>
      ) : null}
      {isAdding ? (
        <FollowUpForm caseId={caseId} followUp={null} onClose={() => setIsAdding(false)} />
      ) : null}
      {toConfirm.length ? (
        <div className="space-y-3">
          <h3 className="font-medium text-warning">Found in the hospital&apos;s papers: confirm</h3>
          {toConfirm.map((f) => (
            <FollowUpForm key={f.id} caseId={caseId} followUp={f} onClose={null} />
          ))}
        </div>
      ) : null}
      {confirmed.length ? (
        <ul className="divide-y divide-border">
          {confirmed.map((f) => (
            <Confirmed key={f.id} caseId={caseId} followUp={f} contact={contact} />
          ))}
        </ul>
      ) : !toConfirm.length && !isAdding ? (
        <p className="text-muted-foreground">
          No follow-ups yet. Upload the discharge summary, or add what the hospital wrote.
        </p>
      ) : null}
      {card.blocked.reminders && confirmed.length ? (
        <p className="text-muted-foreground">
          No reminders are prepared: {card.blocked.reminders}.
        </p>
      ) : null}
    </section>
  );
}

function FollowUpForm({
  caseId,
  followUp: f,
  onClose,
}: {
  caseId: string;
  followUp: FollowUp | null;
  /** Null for a suggestion, which stays until it is decided. */
  onClose: (() => void) | null;
}) {
  const confirm = useServerFn(confirmFollowUp);
  const end = useServerFn(endFollowUp);
  const sign = useServerFn(getCaseDocumentSignedUrl);
  const [form, setForm] = useState({
    sourceLine: f?.sourceLine ?? "",
    whatAr: f?.whatAr ?? "",
    dueOn: f?.dueOn ?? "",
    repeat: String(f?.repeatMonths ?? ""),
  });
  const saving = useLeadMutation(
    () =>
      confirm({
        data: {
          caseId,
          id: f?.id ?? null,
          sourceLine: form.sourceLine,
          whatAr: form.whatAr,
          dueOn: form.dueOn,
          repeatMonths: form.repeat ? Number(form.repeat) : null,
        },
      }),
    onClose ?? undefined,
  );
  const deleting = useLeadMutation((id: string) => end({ data: { caseId, id, how: "deleted" } }));
  const isBusy = saving.isPending || deleting.isPending;
  const isReady =
    form.sourceLine.trim().length > 2 && form.whatAr.trim().length > 2 && form.dueOn !== "";
  const open = async (documentId: string) => {
    const page = window.open("", "_blank");
    const url = await sign({ data: { documentId, download: false } }).catch(() => null);
    if (page && url) page.location.href = url;
    else {
      page?.close();
      toast.error("The paper could not be opened.");
    }
  };
  const id = f?.id ?? "new";
  return (
    <form
      className="space-y-3 rounded-2xl border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      {f ? (
        <div className="space-y-1">
          <p className="text-[13px] text-muted-foreground">The hospital wrote</p>
          <blockquote className="break-words font-medium" dir="auto">
            “{f.sourceLine}”
          </blockquote>
          {f.documentId ? (
            <Button
              type="button"
              variant="link"
              className="h-11 px-0 sm:h-8"
              onClick={() => void open(f.documentId as string)}
            >
              <ExternalLink /> Open the paper
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor={`line-${id}`}>What the hospital wrote, word for word</Label>
          <Input
            id={`line-${id}`}
            dir="auto"
            maxLength={500}
            value={form.sourceLine}
            onChange={(e) => setForm({ ...form, sourceLine: e.target.value })}
          />
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor={`ar-${id}`}>The same in Arabic, for the reminder</Label>
        <Textarea
          id={`ar-${id}`}
          dir="rtl"
          lang="ar"
          rows={2}
          maxLength={300}
          value={form.whatAr}
          onChange={(e) => setForm({ ...form, whatAr: e.target.value })}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`due-${id}`}>Date</Label>
          <Input
            id={`due-${id}`}
            type="date"
            value={form.dueOn}
            onChange={(e) => setForm({ ...form, dueOn: e.target.value })}
          />
          {f?.dueNote && !f.isConfirmed ? (
            <p
              className={f.dueOn ? "text-[13px] text-muted-foreground" : "text-[13px] text-warning"}
            >
              {f.dueNote}
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`repeat-${id}`}>How often</Label>
          <select
            id={`repeat-${id}`}
            className="h-11 w-full rounded-md border border-input bg-background px-3 sm:h-9"
            value={form.repeat}
            onChange={(e) => setForm({ ...form, repeat: e.target.value })}
          >
            {REPEATS.map((r) => (
              <option key={r.label} value={r.months ?? ""}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className="h-11 sm:h-9" disabled={isBusy || !isReady}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : <Check />}{" "}
          {f && !f.isConfirmed ? "Confirm" : "Save"}
        </Button>
        {onClose ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 sm:h-9"
            disabled={isBusy}
            onClick={onClose}
          >
            Cancel
          </Button>
        ) : null}
        {f ? (
          <Button
            type="button"
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={isBusy}
            onClick={() => deleting.mutate(f.id)}
          >
            <X /> Delete
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function Confirmed({
  caseId,
  followUp: f,
  contact,
}: {
  caseId: string;
  followUp: FollowUp;
  contact: Contact;
}) {
  const end = useServerFn(endFollowUp);
  const [isEditing, setIsEditing] = useState(false);
  const ending = useLeadMutation(() => end({ data: { caseId, id: f.id, how: "done" } }));
  if (isEditing) {
    return (
      <li className="py-3">
        <FollowUpForm caseId={caseId} followUp={f} onClose={() => setIsEditing(false)} />
      </li>
    );
  }
  return (
    <li className="space-y-3 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-52">
          <p className="font-medium">
            {f.dueOn ? dateWithYear(f.dueOn) : null}
            {f.repeatMonths ? (
              <span className="font-normal text-muted-foreground">
                {" "}
                · {repeatLabel(f.repeatMonths)}
              </span>
            ) : null}
          </p>
          <p className="break-words text-muted-foreground" dir="auto">
            {f.sourceLine}
          </p>
          {f.remindedOn ? (
            <p className="text-[13px] text-success">Reminder sent</p>
          ) : f.message ? null : (
            <p className="text-[13px] text-muted-foreground">
              The reminder is prepared {REMIND_DAYS} days before
            </p>
          )}
        </div>
        <Button
          variant="outline"
          className="h-11 sm:h-9"
          disabled={ending.isPending}
          onClick={() => ending.mutate(undefined)}
        >
          <Check /> Done
        </Button>
        <Button variant="ghost" className="h-11 sm:h-9" onClick={() => setIsEditing(true)}>
          <Pencil /> Change
        </Button>
      </div>
      {f.message ? (
        <RetentionDraft
          caseId={caseId}
          message={f.message}
          title="Reminder to approve"
          contact={contact}
        />
      ) : null}
    </li>
  );
}

/** A reminder, or an offer for the family: read it, then approve or skip it. */
export function RetentionDraft({
  caseId,
  message,
  title,
  contact,
}: {
  caseId: string;
  message: RetentionMessage;
  title: string;
  contact: Contact;
}) {
  const decide = useServerFn(decideRetentionMessage);
  const deciding = useLeadMutation(
    (decision: { kind: "send" | "phone"; text: string } | { kind: "skip" }) =>
      decide({ data: { caseId, id: message.id, decision } }),
  );
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 font-medium">
        <BellRing className="h-4 w-4 text-info" aria-hidden /> {title}
      </p>
      {message.isUnsure ? <UnsureNote /> : null}
      {message.blocked ? (
        <p className="text-warning">It cannot be sent now: {message.blocked}.</p>
      ) : (
        <MessageDraft
          key={message.text.ar}
          id={`retention-${message.id}`}
          label="Message to the patient"
          text={message.text.ar}
          english={message.text.en}
          contact={contact}
          hasTemplate={message.hasTemplate}
          isPending={deciding.isPending}
          onSend={(text) => deciding.mutate({ kind: "send", text })}
          onSentByPhone={(text) => deciding.mutate({ kind: "phone", text })}
        />
      )}
      <Button
        variant="ghost"
        className="h-11 sm:h-9"
        disabled={deciding.isPending}
        onClick={() => deciding.mutate({ kind: "skip" })}
      >
        <X /> Skip
      </Button>
    </div>
  );
}
