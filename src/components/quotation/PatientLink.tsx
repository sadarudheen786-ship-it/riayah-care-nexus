import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, ExternalLink, Link2, Link2Off, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { BrandNotes } from "@/components/common/BrandNotes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { QuotationDraft } from "@/lib/quotation-draft";
import { isExpired, linkMessage, patientLinkUrl, sendLink } from "@/lib/quotation-link";
import {
  createQuotationLink,
  getQuotationLink,
  removeQuotationLink,
} from "@/lib/quotation-links.functions";
import { formatQuotationDate } from "@/lib/quotation";
import { FormSection } from "./form-fields";
import { useRecordSent } from "./use-record-sent";

/** Makes the private link a patient opens on a phone, and sends or turns it off. */
export function PatientLink({
  quotationId,
  saved,
  isComplete,
  isChanged,
  checkReason,
}: {
  quotationId: string;
  /** The saved version, because that is what the patient sees. */
  saved: QuotationDraft;
  /** Whether nothing is missing in the saved version. */
  isComplete: boolean;
  isChanged: boolean;
  /** Why the quotation checker does not let it go out, or null. */
  checkReason: string | null;
}) {
  const queryClient = useQueryClient();
  const recordSent = useRecordSent(quotationId);
  const fetchLink = useServerFn(getQuotationLink);
  const create = useServerFn(createQuotationLink);
  const remove = useServerFn(removeQuotationLink);
  const queryKey = ["quotation-link", quotationId];
  const link = useQuery({ queryKey, queryFn: () => fetchLink({ data: { id: quotationId } }) });
  const onError = (e: unknown) =>
    void toast.error(e instanceof Error ? e.message : "Something went wrong.");
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const make = useMutation({
    mutationFn: () => create({ data: { id: quotationId } }),
    onSuccess: refresh,
    onError,
  });
  const turnOff = useMutation({
    mutationFn: () => remove({ data: { id: quotationId } }),
    onSuccess: async () => {
      await refresh();
      toast.success("The link is off.");
    },
    onError,
  });

  if (link.isLoading) return null;
  if (!link.data) {
    return <p className="text-sm text-destructive">Could not load the patient link.</p>;
  }
  if (!link.data.ready) {
    return (
      <FormSection
        title="Patient link"
        hint="Not switched on yet: migration 0017 has to be applied in Supabase."
      >
        {null}
      </FormSection>
    );
  }

  const until = formatQuotationDate(saved.validUntil).en;
  const expired = isExpired(saved.validUntil);
  const { token, phone } = link.data;

  if (!token) {
    const reason = !isComplete
      ? "Fill in everything and save first."
      : isChanged
        ? "Save your changes first."
        : expired
          ? 'The "valid until" date has passed. Change it and save first.'
          : checkReason;
    return (
      <FormSection
        title="Patient link"
        hint={`A private page for the patient's phone. No sign-in needed. Works until ${until}.`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            size="sm"
            disabled={Boolean(reason) || make.isPending}
            onClick={() => make.mutate()}
          >
            <Link2 className="mr-1 h-4 w-4" /> {make.isPending ? "Making…" : "Make patient link"}
          </Button>
          {reason ? <p className="text-sm text-muted-foreground">{reason}</p> : null}
        </div>
      </FormSection>
    );
  }

  const url = patientLinkUrl(window.location.origin, token);
  const works = isComplete && !expired;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied.");
    } catch {
      toast.error("Could not copy. Select the link and copy it yourself.");
    }
  };

  return (
    <FormSection
      title="Patient link"
      hint={`Anyone with this link can open the quotation, until ${until}. Send it only to the patient.`}
    >
      {works ? null : (
        <p className="text-sm font-medium text-destructive">
          {expired
            ? 'The patient cannot open it: the "valid until" date has passed.'
            : "The patient cannot open it now: something is missing in the saved quotation."}
        </p>
      )}
      {works && checkReason ? (
        <p className="text-sm font-medium text-warning">Do not send it yet. {checkReason}</p>
      ) : null}
      {works && !checkReason ? <BrandNotes text={linkMessage(saved, url)} /> : null}
      <Input
        readOnly
        dir="ltr"
        aria-label="Patient link"
        value={url}
        onFocus={(e) => e.target.select()}
      />
      <div className="flex flex-wrap gap-2">
        {works && !checkReason ? (
          <Button asChild size="sm">
            <a
              href={sendLink(phone, linkMessage(saved, url))}
              target="_blank"
              rel="noreferrer"
              onClick={() => recordSent("link")}
            >
              <MessageCircle className="mr-1 h-4 w-4" /> Send on WhatsApp
            </a>
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={works && checkReason !== null}
          onClick={() => void copy()}
        >
          <Copy className="mr-1 h-4 w-4" /> Copy link
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href={`${url}#staff`} target="_blank" rel="noreferrer">
            <ExternalLink className="mr-1 h-4 w-4" /> Open as patient
          </a>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={turnOff.isPending}
          onClick={() => {
            if (
              window.confirm(
                "Turn off this link? The patient can no longer open it. A new link will have a different address.",
              )
            ) {
              turnOff.mutate();
            }
          }}
        >
          <Link2Off className="mr-1 h-4 w-4" /> Turn off link
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {phone
          ? "WhatsApp opens the patient's chat with the message ready. You press send."
          : "This lead has no full WhatsApp number, so WhatsApp asks you whom to send it to."}{" "}
        {isChanged
          ? "The patient sees your changes after you save."
          : "The patient always sees the last saved version."}
      </p>
    </FormSection>
  );
}
