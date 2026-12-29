import { useMemo, useState, type ReactNode } from "react";
import { useBlocker } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Eye, Languages, Pencil, Printer, Save } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { missingItems, REVIEW_GAP, toQuotation, type QuotationDraft } from "@/lib/quotation-draft";
import type { QuotationFix } from "@/lib/quotation-check";
import { applyReplies } from "@/lib/quotation-reply";
import { getQuotation, saveQuotation, type StoredQuotation } from "@/lib/quotations.functions";
import { QuotationCheckList } from "./QuotationCheck";
import { QuotationForm } from "./QuotationForm";
import { printQuotation } from "./quotation-fonts";
import { QuotationFrame } from "./QuotationFrame";
import { REPLY_FILL_ID, ReplyFill } from "./ReplyFill";
import { SendPdf } from "./SendPdf";
import { useQuotationCheck } from "./use-quotation-check";
import { useOtherLanguage } from "./use-other-language";

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/**
 * One quotation with everything to do on it: fill, preview, save, send. Used in the Case
 * Workspace and on the quotation's own page; the route loads QUOTATION_FONTS.
 */
export function QuotationEditor({
  quotationId,
  fill,
  leading,
}: {
  quotationId: string;
  /** Read the hospital's reply at once, when the quotation is still empty. */
  fill: boolean;
  /** The first button in the header: where this quotation belongs. */
  leading: (stored: StoredQuotation) => ReactNode;
}) {
  const fetchQuotation = useServerFn(getQuotation);
  const stored = useQuery({
    queryKey: ["quotation", quotationId],
    queryFn: () => fetchQuotation({ data: { id: quotationId } }),
    // The form owns the data once it is open: a background refresh must not replace typing.
    staleTime: Infinity,
    gcTime: 0,
  });

  if (stored.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (stored.error || !stored.data) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Quotation" title="Quotation" />
        <p className="text-sm text-destructive">{errorMessage(stored.error)}</p>
      </div>
    );
  }
  return (
    <QuotationForms
      key={stored.data.id}
      stored={stored.data}
      fill={fill}
      leading={leading(stored.data)}
    />
  );
}

function QuotationForms({
  stored,
  fill,
  leading,
}: {
  stored: StoredQuotation;
  fill: boolean;
  leading: ReactNode;
}) {
  const queryClient = useQueryClient();
  const save = useServerFn(saveQuotation);
  const [draft, setDraft] = useState(stored.draft);
  const [photos, setPhotos] = useState(stored.photos);
  const [saved, setSaved] = useState({ draft: stored.draft, updatedAt: stored.updatedAt });
  const [makeNow, setMakeNow] = useState<string | null>(null);
  const [isPreview, setIsPreview] = useState(false);
  const otherLanguage = useOtherLanguage(stored.id, draft, setDraft);

  const isChanged = draft !== saved.draft;
  const gaps = useMemo(() => missingItems(draft), [draft]);
  const isSavedComplete = useMemo(() => !missingItems(saved.draft).length, [saved.draft]);
  const quotation = useMemo(
    () => toQuotation(draft, stored.number, photos),
    [draft, stored.number, photos],
  );

  useBlocker({
    shouldBlockFn: () =>
      isChanged && !window.confirm("Leave without saving? Your changes will be lost."),
    enableBeforeUnload: isChanged,
  });

  const mutation = useMutation({
    mutationFn: async (checked: QuotationDraft | null) => {
      const next = checked ?? draft;
      const { updatedAt } = await save({
        data: { id: stored.id, updatedAt: saved.updatedAt, draft: next },
      });
      return { draft: next, updatedAt };
    },
    onSuccess: (result, checked) => {
      setSaved({ draft: result.draft, updatedAt: result.updatedAt });
      if (checked) {
        // Typing that happened while saving stays, still unsaved.
        setDraft((now) => (now === draft ? result.draft : now));
        setMakeNow(result.updatedAt);
      }
      toast.success("Quotation saved.");
      void queryClient.invalidateQueries({ queryKey: ["quotations"] });
      void queryClient.invalidateQueries({ queryKey: ["case-workspace"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const openGaps = gaps.filter((gap) => gap !== REVIEW_GAP).length;
  const saveButton = (
    <Button
      size="sm"
      disabled={!isChanged || mutation.isPending}
      onClick={() => mutation.mutate(null)}
    >
      <Save className="mr-1 h-4 w-4" /> {mutation.isPending ? "Saving…" : "Save"}
    </Button>
  );
  const { check, reason: checkReason } = useQuotationCheck(
    stored.id,
    saved.updatedAt,
    isSavedComplete,
  );
  const canPrint = !gaps.length && !isChanged && !checkReason;
  const fix = (how: QuotationFix) => {
    if (how.kind === "rate") {
      const { usdPerUnit, asOf } = how;
      setDraft((old) => ({ ...old, exchangeRate: { usdPerUnit, asOf } }));
      toast.info("Today's rate is filled in. Press Save.");
      return;
    }
    setIsPreview(false);
    // After the form is on the page again.
    setTimeout(() => {
      const target = document.getElementById(how.kind === "reply" ? REPLY_FILL_ID : how.anchor);
      if (!target) return;
      const folded = target.closest("details");
      if (folded) folded.open = true;
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      target.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
    }, 50);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        className="grid-cols-1 print:hidden"
        eyebrow="Quotation"
        title={stored.number}
        subtitle={isChanged ? "You have changes that are not saved." : "All changes are saved."}
        actions={
          <div className="flex flex-wrap gap-2">
            {leading}
            <Button variant="outline" size="sm" onClick={() => setIsPreview((shown) => !shown)}>
              {isPreview ? (
                <>
                  <Pencil className="mr-1 h-4 w-4" /> Edit
                </>
              ) : (
                <>
                  <Eye className="mr-1 h-4 w-4" /> Preview
                </>
              )}
            </Button>
            {saveButton}
            {isPreview ? (
              <Button
                size="sm"
                disabled={!canPrint}
                onClick={() => void printQuotation(stored.number)}
              >
                <Printer className="mr-1 h-4 w-4" /> Print or save PDF
              </Button>
            ) : null}
          </div>
        }
      />
      {gaps.length ? (
        <details className="rounded-lg border border-warning/30 bg-warning-soft p-4 text-sm print:hidden">
          <summary className="cursor-pointer font-medium">
            {gaps.length === 1 ? "1 thing" : `${gaps.length} things`} to fill in before you can
            print
          </summary>
          <ul className="mt-2 list-disc space-y-0.5 pl-5">
            {gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="space-y-6 print:hidden">
        <ReplyFill
          quotationId={stored.id}
          autoStart={fill && !stored.draft.hospitals.length}
          hospitalIds={draft.hospitals.map((h) => h.id)}
          review={draft.review}
          openGaps={openGaps}
          isSaving={mutation.isPending}
          onRead={(read) => {
            setPhotos((old) => ({ ...old, ...read.photos }));
            setDraft((old) => applyReplies(old, read));
            otherLanguage.remember(read.arabic);
          }}
          onChecked={() => mutation.mutate({ ...draft, review: { needed: false, notes: [] } })}
        />
        <QuotationCheckList
          quotationId={stored.id}
          version={saved.updatedAt}
          check={isSavedComplete ? check : undefined}
          isChanged={isChanged}
          onFix={fix}
        />
        <SendPdf
          checkReason={checkReason}
          makeNow={makeNow}
          quotationId={stored.id}
          number={stored.number}
          version={saved.updatedAt}
          saved={saved.draft}
          isComplete={isSavedComplete}
          isChanged={isChanged}
        />
      </div>
      {isPreview && isChanged && !gaps.length ? (
        <p className="text-sm text-muted-foreground print:hidden">Save first, then print.</p>
      ) : null}
      {isPreview ? (
        // Also stops the browser's own print command from printing an unfinished quotation.
        <div className={canPrint ? undefined : "print:hidden"}>
          <QuotationFrame quotation={quotation} />
        </div>
      ) : (
        <div className="space-y-6" onBlur={otherLanguage.onBlur}>
          <div className="flex min-h-9 flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <p role="status">
              {otherLanguage.isWriting
                ? "Writing the other language…"
                : "Type in English or Arabic. The empty box beside it is filled in for you."}
            </p>
            {otherLanguage.waiting && !otherLanguage.isWriting ? (
              <Button variant="outline" size="sm" onClick={otherLanguage.fillNow}>
                <Languages className="mr-1 h-4 w-4" /> Fill the empty language boxes
              </Button>
            ) : null}
          </div>
          <QuotationForm
            quotationId={stored.id}
            photos={photos}
            draft={draft}
            onChange={setDraft}
            onPhotos={(added) => setPhotos((old) => ({ ...old, ...added }))}
          />
          <div className="flex justify-end">{saveButton}</div>
        </div>
      )}
    </div>
  );
}
