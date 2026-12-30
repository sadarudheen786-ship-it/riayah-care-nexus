import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CircleCheck,
  CircleDashed,
  CircleHelp,
  ClipboardCheck,
  ExternalLink,
  Languages,
  Loader2,
  Minus,
  PencilLine,
  X,
} from "lucide-react";
import { MessageDraft, UnsureNote, type Contact } from "@/components/agents/MessageDraft";
import { UploadButton } from "@/components/case-workspace/UploadProof";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getCaseDocumentSignedUrl } from "@/lib/case-workspace.functions";
import {
  DISCHARGE_ITEMS,
  isEmptyReading,
  readingRows,
  type DischargeCheck,
  type Reading,
} from "@/lib/discharge";
import {
  decideDischargeText,
  getDischarge,
  setDischargeItem,
  translateNow,
  writeTranslation,
} from "@/lib/discharge.functions";
import type { Translation } from "@/lib/discharge.server";
import { indiaDate, shortDate } from "@/lib/india-week";
import { stageIndex } from "@/lib/lead-stages";

/** From the treatment on: the discharge summary in Arabic, and the checklist before aftercare. */
export function DischargeCard({
  caseId,
  stage,
  contact,
}: {
  caseId: string;
  stage: string;
  contact: Contact;
}) {
  const canManage = useCanManageLeads();
  const isDue = stageIndex(stage) >= stageIndex("surgery");
  const fetchDischarge = useServerFn(getDischarge);
  const { data } = useQuery({
    queryKey: ["discharge", caseId],
    queryFn: () => fetchDischarge({ data: { caseId } }),
    enabled: canManage && isDue,
    refetchInterval: 60_000,
  });
  if (!isDue || !data || (!data.checks && !data.translations.length)) return null;
  return (
    <>
      {data.checks ? <Checklist caseId={caseId} checks={data.checks} /> : null}
      {data.translations.map((t) => (
        <TranslationCard key={t.id} caseId={caseId} translation={t} contact={contact} />
      ))}
    </>
  );
}

/* ---------- the checklist ---------- */

function Checklist({ caseId, checks }: { caseId: string; checks: DischargeCheck[] }) {
  const missing = checks.filter((c) => c.state === "missing").length;
  return (
    <section aria-label="Discharge checklist" className="surface-card min-w-0 space-y-3 p-4">
      <h2 className="flex flex-wrap items-center gap-2 font-medium">
        <ClipboardCheck className="h-4 w-4 text-primary" aria-hidden />
        <span className="flex-1">Discharge checklist</span>
        <span className="text-sm text-muted-foreground">
          {missing ? `${missing} missing` : "All there"}
        </span>
      </h2>
      <ul className="divide-y divide-border">
        {checks.map((check) => (
          <Check key={check.item} caseId={caseId} check={check} />
        ))}
      </ul>
    </section>
  );
}

const STATE_ICON = {
  done: { icon: CircleCheck, tone: "text-success", label: "Done" },
  missing: { icon: CircleDashed, tone: "text-warning", label: "Missing" },
  not_needed: { icon: Minus, tone: "text-muted-foreground", label: "Not needed" },
};

function stateLine(check: DischargeCheck): string {
  const { kind } = DISCHARGE_ITEMS[check.item];
  if (check.byFile) return "Ticked by itself: the file is uploaded";
  const who = [check.date ? shortDate(check.date) : null, check.note, check.by]
    .filter(Boolean)
    .join(" · ");
  if (kind === "none") {
    return check.state === "done" ? "Ticked by itself" : "Ticks itself when the message is sent";
  }
  if (kind === "flight") {
    if (check.set === "not_needed") return `No flight soon · ${who}`;
    if (!check.date) return "When does the patient fly home?";
    return check.state === "missing"
      ? `Flies ${who}. Within 7 days: upload the fit-to-fly certificate`
      : `Flies ${who}. No certificate needed`;
  }
  if (kind === "request") {
    return check.set === "requested"
      ? "The patient asked for it: upload the letter"
      : "Only if the patient asks for it";
  }
  if (check.state === "done") return who;
  return kind === "date" ? "Set the date" : "Tick it with a note";
}

function Check({ caseId, check }: { caseId: string; check: DischargeCheck }) {
  const save = useServerFn(setDischargeItem);
  const [isOpen, setIsOpen] = useState(false);
  const [note, setNote] = useState("");
  const [date, setDate] = useState(check.date ?? "");
  const saving = useLeadMutation(
    (state: DischargeCheck["set"]) =>
      save({
        data: {
          caseId,
          item: check.item,
          state,
          note,
          date: state === "not_needed" ? null : date || null,
        },
      }),
    () => {
      setIsOpen(false);
      setNote("");
    },
  );
  const { label, kind, upload } = DISCHARGE_ITEMS[check.item];
  const { icon: Icon, tone, label: stateLabel } = STATE_ICON[check.state];
  const hasDate = kind === "flight" || kind === "date";
  const isOpenForUpload =
    upload && check.state === "missing" && (kind === "tick" || check.set === "requested");
  const id = `discharge-${check.item}`;
  const button = (text: string, onClick: () => void, variant: "outline" | "ghost" = "outline") => (
    <Button variant={variant} className="h-11 sm:h-9" disabled={saving.isPending} onClick={onClick}>
      {text}
    </Button>
  );
  return (
    <li className="space-y-2 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Icon className={`h-5 w-5 shrink-0 ${tone}`} aria-label={stateLabel} />
        <div className="min-w-0 flex-1 basis-48">
          <p className="font-medium">{label}</p>
          <p className="break-words text-[13px] text-muted-foreground" dir="auto">
            {stateLine(check)}
          </p>
        </div>
        {isOpenForUpload ? <UploadButton caseId={caseId} type={upload} /> : null}
        {check.byFile || kind === "none" || isOpen
          ? null
          : kind === "request"
            ? check.set
              ? button("Not needed", () => saving.mutate(null), "ghost")
              : button("Patient asked for it", () => saving.mutate("requested"))
            : check.set
              ? button(
                  hasDate ? "Change" : "Remove tick",
                  () => (hasDate ? setIsOpen(true) : saving.mutate(null)),
                  "ghost",
                )
              : button(hasDate ? "Set date" : "Tick", () => setIsOpen(true))}
      </div>
      {isOpen ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            saving.mutate(kind === "flight" ? "requested" : "done");
          }}
        >
          {hasDate ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-date`}>
                {kind === "flight" ? "Flight home on" : "Follow-up on"}
              </Label>
              <Input
                id={`${id}-date`}
                type="date"
                className="w-44"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          ) : null}
          <div className="min-w-0 flex-1 basis-48 space-y-1.5">
            <Label htmlFor={id}>{hasDate ? "Note (optional)" : "What was done, and when?"}</Label>
            <Input
              id={id}
              dir="auto"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <Button
            className="h-11 sm:h-9"
            disabled={saving.isPending || (hasDate ? !date : !note.trim())}
          >
            {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
          </Button>
          {kind === "flight" ? (
            <Button
              type="button"
              variant="outline"
              className="h-11 sm:h-9"
              title="Write in the note why, e.g. stays for two months"
              disabled={saving.isPending || !note.trim()}
              onClick={() => saving.mutate("not_needed")}
            >
              No flight soon
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            className="h-11 sm:h-9"
            onClick={() => setIsOpen(false)}
          >
            Cancel
          </Button>
        </form>
      ) : null}
    </li>
  );
}

/* ---------- the summary in Arabic ---------- */

function TranslationCard({
  caseId,
  translation: t,
  contact,
}: {
  caseId: string;
  translation: Translation;
  contact: Contact;
}) {
  const now = useServerFn(translateNow);
  const byHand = useServerFn(writeTranslation);
  const translating = useLeadMutation(() => now({ data: { caseId, id: t.id } }));
  const writing = useLeadMutation(() => byHand({ data: { caseId, id: t.id } }));
  const isBusy = translating.isPending || writing.isPending;
  return (
    <section
      aria-label="Discharge summary in Arabic"
      className="surface-card min-w-0 space-y-3 p-4 text-sm"
    >
      <h2 className="flex items-center gap-2 text-base font-medium">
        <Languages className="h-4 w-4 text-primary" aria-hidden /> Discharge summary in Arabic
      </h2>
      <p className="break-words text-[13px] text-muted-foreground">{t.fileName}</p>
      {t.status === "sent" || t.status === "skipped" ? (
        <p className="flex items-center gap-2">
          {t.status === "sent" ? (
            <CircleCheck className="h-4 w-4 text-success" aria-hidden />
          ) : (
            <X className="h-4 w-4 text-muted-foreground" aria-hidden />
          )}
          {t.status === "sent" ? "Sent to the patient" : "Skipped"}
          {t.decidedAt ? ` on ${shortDate(indiaDate(t.decidedAt))}` : ""}
        </p>
      ) : t.status === "draft" ? (
        <Draft caseId={caseId} translation={t} contact={contact} />
      ) : (
        <>
          <p>
            {t.status === "working"
              ? "The AI is translating it now."
              : t.status === "failed"
                ? "The AI could not read this file."
                : (t.note ?? "The AI translates it within about 15 minutes.")}
          </p>
          {t.status === "working" ? null : (
            <div className="flex flex-wrap gap-2">
              <Button
                className="h-11 sm:h-9"
                disabled={isBusy}
                onClick={() => translating.mutate(undefined)}
              >
                {translating.isPending ? <Loader2 className="animate-spin" /> : <Languages />}
                {t.status === "failed" ? "Try again" : "Translate now"}
              </Button>
              <Button
                variant="outline"
                className="h-11 sm:h-9"
                disabled={isBusy}
                onClick={() => writing.mutate(undefined)}
              >
                <PencilLine /> Write it myself
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Draft({
  caseId,
  translation: t,
  contact,
}: {
  caseId: string;
  translation: Translation;
  contact: Contact;
}) {
  const decide = useServerFn(decideDischargeText);
  const deciding = useLeadMutation(
    (decision: { kind: "send" | "phone"; text: string } | { kind: "skip" }) =>
      decide({ data: { caseId, id: t.id, decision } }),
  );
  const text = t.text ?? "";
  return (
    <div className="space-y-4">
      <p>
        Compare each line with the original. The AI only copies and translates, but it can make
        mistakes. Lines marked “Ask the hospital” are not clear: ask, then edit the message.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Original translation={t} />
        <Lines reading={t.reading} />
      </div>
      <h3 className="font-medium">Message to the patient</h3>
      {t.isUnsure ? <UnsureNote /> : null}
      {text.length > 4000 ? (
        <p className="rounded-xl bg-warning-soft p-3 text-warning">
          This text has {text.length} characters. WhatsApp takes up to 4,000 in one message, so
          shorten it before you send it.
        </p>
      ) : null}
      <MessageDraft
        id={`discharge-${t.id}`}
        label="Message"
        text={text}
        contact={contact}
        isPending={deciding.isPending}
        onSend={(words) => deciding.mutate({ kind: "send", text: words })}
        onSentByPhone={(words) => deciding.mutate({ kind: "phone", text: words })}
      />
      <Button
        variant="ghost"
        className="h-11 sm:h-9"
        disabled={deciding.isPending}
        onClick={() => deciding.mutate({ kind: "skip" })}
      >
        <X /> Skip this file
      </Button>
    </div>
  );
}

function Original({ translation: t }: { translation: Translation }) {
  const sign = useServerFn(getCaseDocumentSignedUrl);
  // The link lives for a minute, long enough to load the file into the page.
  const { data: url, error } = useQuery({
    queryKey: ["discharge-file", t.documentId],
    queryFn: () => sign({ data: { documentId: t.documentId, download: false } }),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const open = async () => {
    const page = window.open("", "_blank");
    const fresh = await sign({ data: { documentId: t.documentId, download: false } }).catch(
      () => null,
    );
    if (page && fresh) page.location.href = fresh;
    else page?.close();
  };
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="font-medium">Original</h3>
      {error ? (
        <p className="text-destructive">The file could not be shown.</p>
      ) : !url ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading" />
      ) : t.isPdf ? (
        <iframe
          src={url}
          title="Original discharge summary"
          className="h-[28rem] w-full rounded-xl border border-border"
        />
      ) : (
        <div className="max-h-[28rem] overflow-auto rounded-xl border border-border">
          <img src={url} alt="Original discharge summary" className="w-full" />
        </div>
      )}
      <Button variant="outline" className="h-11 sm:h-9" onClick={() => void open()}>
        <ExternalLink /> Open the original
      </Button>
    </div>
  );
}

function Lines({ reading }: { reading: Reading | null }) {
  if (!reading || isEmptyReading(reading)) {
    return (
      <div className="min-w-0 space-y-2">
        <h3 className="font-medium">In Arabic</h3>
        <p className="text-muted-foreground">Written by staff: use “Edit” below.</p>
      </div>
    );
  }
  const rows = readingRows(reading);
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="font-medium">Line by line</h3>
      <ul className="divide-y divide-border overflow-auto rounded-xl border border-border lg:max-h-[28rem]">
        {rows.map((row, i) => (
          <li key={i} className="space-y-1 px-3 py-2">
            {row.group === rows[i - 1]?.group ? null : (
              <p className="break-words font-medium">{row.group}</p>
            )}
            <p className="break-words text-[13px] text-muted-foreground" dir="auto">
              {row.source}
            </p>
            {row.ar ? (
              <p className="break-words" dir="rtl" lang="ar">
                {row.ar}
              </p>
            ) : (
              <p className="flex items-center gap-1.5 font-medium text-warning">
                <CircleHelp className="h-4 w-4 shrink-0" aria-hidden /> Ask the hospital
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
