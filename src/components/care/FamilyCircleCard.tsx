import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Check, HeartHandshake, Loader2, Pencil, Plus, X } from "lucide-react";
import type { Contact } from "@/components/agents/MessageDraft";
import { RetentionDraft } from "@/components/care/HealthCalendarCard";
import { useRetention } from "@/components/care/use-retention";
import { useIsAdmin, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { indiaDate } from "@/lib/india-week";
import { RELATIONS, RELATION_KEYS, dateWithYear, type Relation } from "@/lib/retention";
import { removeFamily, saveFamily, setContactRule } from "@/lib/retention.functions";
import type { FamilyNote } from "@/lib/retention.server";

/** Family members who may need care, as the patient told us. We never write to them. */
export function FamilyCircleCard({ caseId, contact }: { caseId: string; contact: Contact }) {
  const card = useRetention(caseId);
  const [isAdding, setIsAdding] = useState(false);
  if (!card) return null;
  return (
    <section
      aria-label="Family health circle"
      className="surface-card min-w-0 space-y-4 p-4 text-sm"
    >
      <h2 className="flex flex-wrap items-center gap-2 text-base font-medium">
        <HeartHandshake className="h-4 w-4 text-primary" aria-hidden />
        <span className="flex-1">Family health circle</span>
        {isAdding ? null : (
          <Button variant="outline" className="h-11 sm:h-9" onClick={() => setIsAdding(true)}>
            <Plus /> Add
          </Button>
        )}
      </h2>
      {isAdding ? (
        <FamilyForm caseId={caseId} note={null} onClose={() => setIsAdding(false)} />
      ) : null}
      {card.family.map((note) =>
        note.isSaved ? (
          <Saved
            key={note.id}
            caseId={caseId}
            note={note}
            contact={contact}
            blocked={card.blocked.offers}
          />
        ) : (
          <FamilyForm key={note.id} caseId={caseId} note={note} onClose={null} />
        ),
      )}
      {card.family.length || isAdding ? null : (
        <p className="text-muted-foreground">
          When the patient mentions a family member who may need care, a note is suggested here.
        </p>
      )}
    </section>
  );
}

const nameOf = (note: { relation: Relation; firstName: string | null }) =>
  `Patient's ${RELATIONS[note.relation].en}${note.firstName ? `, ${note.firstName}` : ""}`;

function FamilyForm({
  caseId,
  note,
  onClose,
}: {
  caseId: string;
  note: FamilyNote | null;
  /** Null for a suggestion, which stays until it is decided. */
  onClose: (() => void) | null;
}) {
  const save = useServerFn(saveFamily);
  const remove = useServerFn(removeFamily);
  const [form, setForm] = useState({
    relation: note?.relation ?? ("mother" as Relation),
    firstName: note?.firstName ?? "",
    need: note?.need ?? "",
    agreedHow: note?.agreedHow ?? "",
    offerOn: note?.offerOn ?? "",
  });
  const [hasAgreed, setHasAgreed] = useState(note?.isSaved ?? false);
  const saving = useLeadMutation(
    () => save({ data: { ...form, caseId, id: note?.id ?? null, offerOn: form.offerOn || null } }),
    onClose ?? undefined,
  );
  const removing = useLeadMutation((id: string) => remove({ data: { caseId, id } }));
  const isBusy = saving.isPending || removing.isPending;
  const id = note?.id ?? "new";
  const isReady = hasAgreed && form.need.trim().length > 2 && form.agreedHow.trim().length > 2;
  return (
    <form
      className="space-y-3 rounded-2xl border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      {note && !note.isSaved ? (
        <p className="font-medium text-warning">
          Suggested from the chat. Ask the patient first, then save it.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`relation-${id}`}>Who is it to the patient?</Label>
          <select
            id={`relation-${id}`}
            className="h-11 w-full rounded-md border border-input bg-background px-3 sm:h-9"
            value={form.relation}
            onChange={(e) => setForm({ ...form, relation: e.target.value as Relation })}
          >
            {RELATION_KEYS.map((key) => (
              <option key={key} value={key}>
                {RELATIONS[key].en.replace(/^./, (c) => c.toUpperCase())}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`name-${id}`}>First name (optional)</Label>
          <Input
            id={`name-${id}`}
            dir="auto"
            maxLength={40}
            value={form.firstName}
            onChange={(e) => setForm({ ...form, firstName: e.target.value })}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`need-${id}`}>The need, in the patient&apos;s own words</Label>
        <Textarea
          id={`need-${id}`}
          dir="auto"
          rows={2}
          maxLength={500}
          value={form.need}
          onChange={(e) => setForm({ ...form, need: e.target.value })}
        />
      </div>
      <Label className="flex min-h-11 items-center gap-3 font-normal sm:min-h-0">
        <Checkbox checked={hasAgreed} onCheckedChange={(on) => setHasAgreed(on === true)} />
        The patient agreed that we keep this note
      </Label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`how-${id}`}>How did the patient agree?</Label>
          <Input
            id={`how-${id}`}
            dir="auto"
            maxLength={200}
            placeholder="On the phone, 30 December"
            value={form.agreedHow}
            onChange={(e) => setForm({ ...form, agreedHow: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`offer-${id}`}>Prepare an offer of help on (optional)</Label>
          <Input
            id={`offer-${id}`}
            type="date"
            value={form.offerOn}
            onChange={(e) => setForm({ ...form, offerOn: e.target.value })}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className="h-11 sm:h-9" disabled={isBusy || !isReady}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : <Check />} Save note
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
        {note ? (
          <Button
            type="button"
            variant="ghost"
            className="h-11 sm:h-9"
            disabled={isBusy}
            onClick={() => removing.mutate(note.id)}
          >
            <X /> {note.isSaved ? "Delete" : "Not saved: delete"}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function Saved({
  caseId,
  note,
  contact,
  blocked,
}: {
  caseId: string;
  note: FamilyNote;
  contact: Contact;
  blocked: string | null;
}) {
  const [isEditing, setIsEditing] = useState(false);
  if (isEditing) {
    return <FamilyForm caseId={caseId} note={note} onClose={() => setIsEditing(false)} />;
  }
  const isDue = note.offerOn !== null && note.offerOn <= indiaDate(new Date());
  return (
    <div className="space-y-3 border-t border-border pt-3 first-of-type:border-t-0 first-of-type:pt-0">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-52 space-y-1">
          <p className="font-medium">
            <bdi>{nameOf(note)}</bdi>
          </p>
          <p className="break-words" dir="auto">
            “{note.need}”
          </p>
          <p className="text-[13px] text-muted-foreground">
            Agreed: <bdi>{note.agreedHow}</bdi>
          </p>
          {note.offeredOn ? (
            <p className="text-[13px] text-success">Help was offered</p>
          ) : note.offerOn && !note.message ? (
            <p className="text-[13px] text-muted-foreground">
              {isDue && blocked
                ? `No offer is prepared: ${blocked}`
                : `The offer is prepared on ${dateWithYear(note.offerOn)}`}
            </p>
          ) : null}
        </div>
        <Button variant="ghost" className="h-11 sm:h-9" onClick={() => setIsEditing(true)}>
          <Pencil /> Change
        </Button>
      </div>
      {note.message ? (
        <RetentionDraft
          caseId={caseId}
          message={note.message}
          title="Offer to approve"
          contact={contact}
        />
      ) : null}
    </div>
  );
}

const RULES = [
  {
    rule: "no_greetings",
    on: "noGreetings",
    label: "No greetings, for good",
    ask: "Mark “no greetings”? This cannot be taken back.",
  },
  {
    rule: "do_not_contact",
    on: "doNotContact",
    label: "Asked not to be contacted",
    ask: "Mark that this patient does not want to be contacted?",
  },
  {
    rule: "passed_away",
    on: "passedAway",
    label: "Passed away",
    ask: "Mark this patient as passed away? No reminders, offers or greetings are prepared any more.",
  },
] as const;

/** What this person may not get from us. Counts for all leads of the person. */
export function ContactRules({ caseId }: { caseId: string }) {
  const card = useRetention(caseId);
  const isAdmin = useIsAdmin();
  const set = useServerFn(setContactRule);
  const setting = useLeadMutation(
    ({ rule, isOn }: { rule: (typeof RULES)[number]["rule"]; isOn: boolean }) =>
      set({ data: { caseId, rule, isOn } }),
  );
  if (!card) return null;
  return (
    <fieldset className="border-t border-border pt-3">
      <legend className="float-left mb-1 w-full text-muted-foreground">Messages</legend>
      {RULES.map(({ rule, on, label, ask }) => {
        const isOn = card.rules[on];
        const isFixed = isOn && (rule === "no_greetings" || !isAdmin);
        return (
          <Label
            key={rule}
            className="flex min-h-11 clear-both items-center gap-3 font-normal sm:min-h-8"
          >
            <Checkbox
              checked={isOn}
              disabled={setting.isPending || isFixed}
              onCheckedChange={(next) => {
                if (next !== true || window.confirm(ask)) {
                  setting.mutate({ rule, isOn: next === true });
                }
              }}
            />
            {label}
            {rule === "no_greetings" && isOn && card.rules.byPatient ? (
              <span className="text-[13px] text-muted-foreground">The patient wrote “stop”</span>
            ) : null}
          </Label>
        );
      })}
    </fieldset>
  );
}
