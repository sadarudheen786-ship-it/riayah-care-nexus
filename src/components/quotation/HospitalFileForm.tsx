import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_HOSPITAL_FILE_BYTES } from "@/lib/quotation-reply";
import { FormSection } from "./form-fields";
import { HospitalSelect } from "./HospitalSelect";

export type HospitalFile = { hospitalId: string; file: File };

/** A hospital's quotation that did not come by email, e.g. a PDF from WhatsApp. */
export function HospitalFileForm({
  firstHospitalId,
  onRead,
}: {
  firstHospitalId: string;
  onRead: (upload: HospitalFile) => void;
}) {
  const id = useId();
  const [hospitalId, setHospitalId] = useState(firstHospitalId);
  const [file, setFile] = useState<File | null>(null);
  return (
    <FormSection
      title="Upload the hospital's quotation"
      hint="A PDF, or a clear photo of it. It fills only empty boxes. The file is kept in the lead's documents."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>1. Which hospital sent it?</Label>
          <HospitalSelect
            label="Hospital of this file"
            value={hospitalId}
            onChange={setHospitalId}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id}>2. Choose the file</Label>
          <Input
            id={id}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const chosen = e.target.files?.[0] ?? null;
              if (chosen && chosen.size > MAX_HOSPITAL_FILE_BYTES) {
                e.target.value = "";
                setFile(null);
                toast.error("This file is over 6 MB. Ask the hospital for a smaller one.");
              } else setFile(chosen);
            }}
          />
        </div>
      </div>
      <Button
        type="button"
        size="sm"
        disabled={!hospitalId || !file}
        onClick={() => file && onRead({ hospitalId, file })}
      >
        Read it and fill the form
      </Button>
    </FormSection>
  );
}
