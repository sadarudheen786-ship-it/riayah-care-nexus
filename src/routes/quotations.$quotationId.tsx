import { useMemo, useState } from "react";
import { createFileRoute, Link, useBlocker } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Eye, Languages, Pencil, Printer, Save } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { QuotationForm } from "@/components/quotation/QuotationForm";
import { printQuotation, QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { QuotationFrame } from "@/components/quotation/QuotationFrame";
import { ReplyFill } from "@/components/quotation/ReplyFill";
import { SendPdf } from "@/components/quotation/SendPdf";
import { useOtherLanguage } from "@/components/quotation/use-other-language";
import { missingItems, REVIEW_GAP, toQuotation, type QuotationDraft } from "@/lib/quotation-draft";
import { applyReplies } from "@/lib/quotation-reply";
import { getQuotation, saveQuotation, type StoredQuotation } from "@/lib/quotations.functions";
import { requireLeadManager } from "@/lib/require-lead-manager";

export const Route = createFileRoute("/quotations/$quotationId")({
  // "fill" comes from "Create quotation" on a lead: read the hospital's reply at once.
  validateSearch: (search: Record<string, unknown>): { fill?: true } =>
    search.fill === true ? { fill: true } : {},
  beforeLoad: requireLeadManager,
  head: () => ({
    meta: [{ title: "RiayahCare quotation" }, { name: "robots", content: "noindex" }],
    links: [QUOTATION_FONTS],
  }),
  component: QuotationPage,
});

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

function QuotationPage() {
  const { quotationId } = Route.useParams();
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
  return <QuotationEditor key={stored.data.id} stored={stored.data} />;
}

function QuotationEditor({ stored }: { stored: StoredQuotation }) {
  const { fill } = Route.useSearch();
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
  const canPrint = !gaps.length && !isChanged;

  return (
    <div className="space-y-6">
      <PageHeader
        className="grid-cols-1 print:hidden"
        eyebrow="Quotation"
        title={stored.number}
        subtitle={isChanged ? "You have changes that are not saved." : "All changes are saved."}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="ghost" size="sm">
              <Link to="/case-workspace/$caseNumber" params={{ caseNumber: stored.leadId }}>
                Open lead {stored.leadId}
              </Link>
            </Button>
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
        <details className="rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm print:hidden">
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
          autoStart={fill === true && !stored.draft.hospitals.length}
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
        <SendPdf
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
