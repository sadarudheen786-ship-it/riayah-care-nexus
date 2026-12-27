import { useId, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CASE_DOCUMENTS,
  CASE_DOCUMENT_TYPES,
  MAX_CASE_FILE_BYTES,
  type CaseDocumentType,
} from "@/lib/case-journey";
import { fileAttachmentAs, uploadCaseDocument } from "@/lib/case-journey.functions";

const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
}

function ArrivalDate({ value, onChange }: { value: string; onChange: (date: string) => void }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        Arrival date in India
      </Label>
      <Input
        id={id}
        type="date"
        className="h-9 w-40"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Uploads one kind of document to the lead. A flight ticket also needs its arrival date. */
export function UploadButton({ caseId, type }: { caseId: string; type: CaseDocumentType }) {
  const upload = useServerFn(uploadCaseDocument);
  const input = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState("");
  const isTicket = type === "flight_ticket";
  const mutation = useLeadMutation(async (file: File) =>
    upload({
      data: {
        caseId,
        type,
        fileName: file.name.slice(0, 200),
        date: isTicket ? date : null,
        base64: await toBase64(file),
      },
    }),
  );
  const label = CASE_DOCUMENTS[type];
  return (
    <div className="flex flex-wrap items-end gap-2">
      {isTicket ? <ArrivalDate value={date} onChange={setDate} /> : null}
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="hidden"
        aria-label={`Upload ${label}`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          if (file.size > MAX_CASE_FILE_BYTES) toast.error("This file is over 10 MB.");
          else mutation.mutate(file);
        }}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={mutation.isPending || (isTicket && !date)}
        onClick={() => input.current?.click()}
      >
        {mutation.isPending ? (
          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
        ) : (
          <Upload className="mr-1.5 h-3.5 w-3.5" />
        )}
        Upload {type === "opd_note" ? label : label.toLowerCase()}
      </Button>
    </div>
  );
}

function TypeSelect({
  value,
  onChange,
  label,
}: {
  value: CaseDocumentType | "";
  onChange: (type: CaseDocumentType) => void;
  label: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as CaseDocumentType)}>
      <SelectTrigger className="h-9 w-52 text-xs" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {CASE_DOCUMENT_TYPES.map((type) => (
          <SelectItem key={type} value={type}>
            {CASE_DOCUMENTS[type]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Any document, at any stage: choose what it is, then the file. */
export function UploadAny({ caseId }: { caseId: string }) {
  const [type, setType] = useState<CaseDocumentType | "">("");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <TypeSelect value={type} onChange={setType} label="Add a document…" />
      {type ? <UploadButton key={type} caseId={caseId} type={type} /> : null}
    </div>
  );
}

/** Keeps a file the patient sent on WhatsApp as e.g. the passport copy. */
export function SaveAs({ attachmentId, name }: { attachmentId: string; name: string }) {
  const save = useServerFn(fileAttachmentAs);
  const [type, setType] = useState<CaseDocumentType | "">("");
  const [date, setDate] = useState("");
  const isTicket = type === "flight_ticket";
  const mutation = useLeadMutation(
    (chosen: CaseDocumentType) =>
      save({ data: { attachmentId, type: chosen, date: isTicket ? date : null } }),
    () => setType(""),
  );
  return (
    <div className="flex flex-wrap items-end gap-2">
      <TypeSelect value={type} onChange={setType} label="Save as…" />
      {isTicket ? <ArrivalDate value={date} onChange={setDate} /> : null}
      {type ? (
        <Button
          size="sm"
          aria-label={`Save ${name} as ${CASE_DOCUMENTS[type]}`}
          disabled={mutation.isPending || (isTicket && !date)}
          onClick={() => mutation.mutate(type)}
        >
          {mutation.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
          Save
        </Button>
      ) : null}
    </div>
  );
}
