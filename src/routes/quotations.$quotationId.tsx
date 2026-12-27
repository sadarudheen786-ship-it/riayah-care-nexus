import { useMemo, useState } from "react";
import { createFileRoute, Link, useBlocker } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Eye, Pencil, Printer, Save } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { QuotationForm } from "@/components/quotation/QuotationForm";
import { printQuotation, QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { QuotationFrame } from "@/components/quotation/QuotationFrame";
import { SendPdf } from "@/components/quotation/SendPdf";
import { missingItems, toQuotation } from "@/lib/quotation-draft";
import { getQuotation, saveQuotation, type StoredQuotation } from "@/lib/quotations.functions";
import { requireLeadManager } from "@/lib/require-lead-manager";

export const Route = createFileRoute("/quotations/$quotationId")({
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
  const queryClient = useQueryClient();
  const save = useServerFn(saveQuotation);
  const [draft, setDraft] = useState(stored.draft);
  const [photos, setPhotos] = useState(stored.photos);
  const [saved, setSaved] = useState({ draft: stored.draft, updatedAt: stored.updatedAt });
  const [isPreview, setIsPreview] = useState(false);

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
    mutationFn: async () => {
      const { updatedAt } = await save({
        data: { id: stored.id, updatedAt: saved.updatedAt, draft },
      });
      return { draft, updatedAt };
    },
    onSuccess: (result) => {
      setSaved(result);
      toast.success("Quotation saved.");
      void queryClient.invalidateQueries({ queryKey: ["quotations"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const saveButton = (
    <Button size="sm" disabled={!isChanged || mutation.isPending} onClick={() => mutation.mutate()}>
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
      <div className="print:hidden">
        <SendPdf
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
        <>
          <QuotationForm
            draft={draft}
            onChange={setDraft}
            onPhotos={(added) => setPhotos((old) => ({ ...old, ...added }))}
          />
          <div className="flex justify-end">{saveButton}</div>
        </>
      )}
    </div>
  );
}
