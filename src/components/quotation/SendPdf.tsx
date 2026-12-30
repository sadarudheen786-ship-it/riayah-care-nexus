import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Download, FileText, MessageCircle, Share2 } from "lucide-react";
import { toast } from "sonner";
import { BrandNotes } from "@/components/common/BrandNotes";
import { Button } from "@/components/ui/button";
import type { QuotationDraft } from "@/lib/quotation-draft";
import { isExpired, pdfMessage, sendLink } from "@/lib/quotation-link";
import { getQuotationLink } from "@/lib/quotation-links.functions";
import { createQuotationPdf } from "@/lib/quotation-pdf.functions";
import { FormSection } from "./form-fields";
import { PatientLink } from "./PatientLink";
import { pdfTitle } from "./quotation-fonts";
import { useRecordSent } from "./use-record-sent";

function toFile(base64: string, name: string): File {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return new File([bytes], name, { type: "application/pdf" });
}

function download(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Phones and tablets, where the share screen offers WhatsApp. */
function canShare(file: File): boolean {
  return (
    window.matchMedia("(pointer: coarse)").matches &&
    Boolean(navigator.canShare?.({ files: [file] }))
  );
}

/** Makes the PDF of the saved quotation and hands it to WhatsApp or downloads it. */
export function SendPdf({
  quotationId,
  number,
  saved,
  version,
  isComplete,
  isChanged,
  makeNow,
  checkReason,
}: {
  quotationId: string;
  number: string;
  /** The saved version, because that is what goes into the PDF. */
  saved: QuotationDraft;
  /** Changes with every save, so an older PDF is never sent. */
  version: string;
  /** Whether nothing is missing in the saved version. */
  isComplete: boolean;
  isChanged: boolean;
  /** The version to make a PDF of at once, after "I checked it". */
  makeNow: string | null;
  /** Why the quotation checker does not let it go out, or null. */
  checkReason: string | null;
}) {
  const recordSent = useRecordSent(quotationId);
  const makePdf = useServerFn(createQuotationPdf);
  const fetchLink = useServerFn(getQuotationLink);
  const [made, setMade] = useState<{ file: File; version: string } | null>(null);
  const contact = useQuery({
    queryKey: ["quotation-link", quotationId],
    queryFn: () => fetchLink({ data: { id: quotationId } }),
  });
  const make = useMutation({
    mutationFn: async () => {
      const { base64 } = await makePdf({ data: { id: quotationId } });
      return { file: toFile(base64, `${pdfTitle(number)}.pdf`), version };
    },
    onSuccess: (result) => {
      setMade(result);
      if (!canShare(result.file)) download(result.file);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not make the PDF."),
  });

  const reason = !isComplete
    ? "Fill in everything and save first."
    : isChanged
      ? "Save your changes first."
      : isExpired(saved.validUntil)
        ? 'The "valid until" date has passed. Change it and save first.'
        : checkReason;
  const { mutate } = make;
  const lastMade = useRef<string | null>(null);
  const isWanted = !reason && makeNow === version;
  useEffect(() => {
    if (!isWanted || lastMade.current === version) return;
    lastMade.current = version;
    mutate();
  }, [isWanted, version, mutate]);
  const file = !reason && made?.version === version ? made.file : null;

  const share = async (shared: File) => {
    try {
      await navigator.share({ files: [shared] });
      recordSent("pdf");
    } catch (e) {
      // Closing the share screen is not an error.
      if (e instanceof Error && e.name === "AbortError") return;
      download(shared);
      toast.info("The PDF was downloaded. Attach it in WhatsApp.");
    }
  };

  return (
    <FormSection title="Send to the patient" hint="A PDF of the saved quotation, for WhatsApp.">
      {file ? (
        <div className="space-y-3" role="status">
          <p className="text-sm font-medium">
            {canShare(file)
              ? "The PDF is ready. Press Share, choose WhatsApp and the patient, then send."
              : "The PDF is downloaded. Open the chat, attach the file, then send."}
          </p>
          {canShare(file) ? null : <BrandNotes text={pdfMessage(saved)} />}
          <div className="flex flex-wrap gap-2">
            {canShare(file) ? (
              <Button type="button" size="sm" onClick={() => void share(file)}>
                <Share2 className="mr-1 h-4 w-4" /> Share PDF
              </Button>
            ) : (
              <Button asChild size="sm">
                <a
                  href={sendLink(contact.data?.phone ?? null, pdfMessage(saved))}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => recordSent("pdf")}
                >
                  <MessageCircle className="mr-1 h-4 w-4" /> Open WhatsApp chat
                </a>
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={() => download(file)}>
              <Download className="mr-1 h-4 w-4" /> Download PDF
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            size="sm"
            disabled={Boolean(reason) || make.isPending}
            onClick={() => make.mutate()}
          >
            <FileText className="mr-1 h-4 w-4" /> {make.isPending ? "Making the PDF…" : "Send PDF"}
          </Button>
          {reason ? <p className="text-sm text-muted-foreground">{reason}</p> : null}
        </div>
      )}
      <details className="border-t border-border pt-4">
        <summary className="cursor-pointer text-sm font-semibold">
          More: send a link instead{contact.data?.token ? " (link is on)" : ""}
        </summary>
        <div className="mt-4">
          <PatientLink
            quotationId={quotationId}
            saved={saved}
            isComplete={isComplete}
            isChanged={isChanged}
            checkReason={checkReason}
          />
        </div>
      </details>
    </FormSection>
  );
}
