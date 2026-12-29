import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, FileUp, LoaderCircle, MailOpen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { bytesToBase64 } from "@/lib/intake/bytes";
import type { QuotationDraft } from "@/lib/quotation-draft";
import { hasNewPhoto, type ReadReplies } from "@/lib/quotation-reply";
import { readQuotationFile, readQuotationReplies } from "@/lib/quotation-reply.functions";
import { uploadDoctorPhoto } from "@/lib/quotations.functions";
import { FormSection } from "./form-fields";
import { HospitalFileForm, type HospitalFile } from "./HospitalFileForm";

export const REPLY_FILL_ID = "quotation-reply-fill";

/** Fills the form from the hospitals' replies, then asks staff to check it. */
export function ReplyFill({
  quotationId,
  autoStart,
  hospitalIds,
  review,
  openGaps,
  isSaving,
  onRead,
  onChecked,
}: {
  quotationId: string;
  /** Right after "Create quotation" on a lead. */
  autoStart: boolean;
  /** Hospitals already on the quotation. */
  hospitalIds: string[];
  review: QuotationDraft["review"];
  /** How many boxes are still empty. */
  openGaps: number;
  isSaving: boolean;
  onRead: (read: ReadReplies) => void;
  onChecked: () => void;
}) {
  const readReplies = useServerFn(readQuotationReplies);
  const readFile = useServerFn(readQuotationFile);
  const uploadPhoto = useServerFn(uploadDoctorPhoto);
  const read = useMutation({
    /** An uploaded file, or nothing for the replies by email. */
    mutationFn: async (upload: HospitalFile | null) => {
      const result = upload
        ? await readFile({
            data: {
              id: quotationId,
              hospitalId: upload.hospitalId,
              base64: bytesToBase64(new Uint8Array(await upload.file.arrayBuffer())),
            },
          })
        : await readReplies({ data: { id: quotationId } });
      const photos = { ...result.photos };
      const replies = await Promise.all(
        result.replies.map(async (reply) => {
          if (!hasNewPhoto(reply) || !reply.foundPhoto || !reply.reply.doctor_name) return reply;
          const name = reply.reply.doctor_name.en;
          try {
            const { path, url } = await uploadPhoto({
              data: { quotationId, hospitalId: reply.profile.id, base64: reply.foundPhoto },
            });
            photos[path] = { url, credit: null };
            return {
              ...reply,
              doctorPhotos: [...reply.doctorPhotos, { name, path }],
              notes: [...reply.notes, `Photo from the hospital's file: check that it is ${name}.`],
            };
          } catch {
            return {
              ...reply,
              notes: [...reply.notes, "The doctor's photo could not be stored. Add it yourself."],
            };
          }
        }),
      );
      return { ...result, replies, photos };
    },
    onSuccess: (result) => {
      if (result.replies.length || Object.keys(result.arabic).length) onRead(result);
      else toast.info(result.problems.join(" ") || "Nothing new was found to fill in.");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not read the reply."),
  });
  const { mutate } = read;
  const [isUploading, setIsUploading] = useState(false);
  const hasStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || hasStarted.current) return;
    hasStarted.current = true;
    mutate(null);
  }, [autoStart, mutate]);

  if (read.isPending) {
    return (
      <FormSection title="Reading the hospital's reply…">
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
          The form fills itself in about a minute. Stay on this page.
        </p>
      </FormSection>
    );
  }

  return (
    <div className="space-y-4">
      {review.needed ? (
        <section className="space-y-4 rounded-lg border border-primary/40 bg-primary/5 p-4 sm:p-5">
          <div>
            <h2 className="text-base font-semibold">Please check what was filled in for you.</h2>
            <p className="text-sm text-muted-foreground">
              Compare the prices, the doctor and the days with what the hospital sent. The Arabic is
              written by AI, so read it too.
            </p>
          </div>
          {review.notes.length ? (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {review.notes.map((note, index) => (
                <li key={index}>{note}</li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" disabled={openGaps > 0 || isSaving} onClick={onChecked}>
              <CheckCircle2 className="mr-1 h-4 w-4" />
              {isSaving ? "Saving…" : "I checked it: save and make the PDF"}
            </Button>
            {openGaps ? (
              <p className="text-sm text-muted-foreground">
                {openGaps === 1 ? "1 thing is" : `${openGaps} things are`} still missing. See the
                list below.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}
      <div id={REPLY_FILL_ID} className="flex scroll-mt-24 flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => mutate(null)}>
          <MailOpen className="mr-1 h-4 w-4" /> Fill from the hospital&apos;s reply
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={isUploading}
          onClick={() => setIsUploading((open) => !open)}
        >
          <FileUp className="mr-1 h-4 w-4" /> Upload hospital PDF
        </Button>
      </div>
      {isUploading ? (
        <HospitalFileForm
          firstHospitalId={hospitalIds.length === 1 ? hospitalIds[0] : ""}
          onRead={(upload) => {
            setIsUploading(false);
            mutate(upload);
          }}
        />
      ) : null}
    </div>
  );
}
