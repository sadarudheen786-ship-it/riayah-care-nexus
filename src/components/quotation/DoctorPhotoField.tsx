import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ImagePlus, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { smallJpeg } from "@/lib/picture";
import { uploadDoctorPhoto } from "@/lib/quotations.functions";

const MAX_SIDE = 900;

/** The doctor's photo beside their details. Optional. */
export function DoctorPhotoField({
  quotationId,
  hospitalId,
  url,
  onUploaded,
  onRemove,
}: {
  quotationId: string;
  hospitalId: string;
  url: string | undefined;
  onUploaded: (photo: { path: string; url: string }) => void;
  onRemove: () => void;
}) {
  const send = useServerFn(uploadDoctorPhoto);
  const upload = useMutation({
    mutationFn: async (file: File) =>
      send({ data: { quotationId, hospitalId, base64: await smallJpeg(file, MAX_SIDE) } }),
    onSuccess: (photo) => {
      onUploaded(photo);
      toast.success("Photo added. Save to keep it.");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not add the photo."),
  });
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex h-28 w-24 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
        {url ? (
          <img src={url} alt="The doctor" className="h-full w-full object-cover object-top" />
        ) : (
          <UserRound className="h-8 w-8 text-muted-foreground" aria-hidden />
        )}
      </div>
      <div className="min-w-0 flex-1 basis-56 space-y-2">
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <label className="cursor-pointer focus-within:ring-2 focus-within:ring-ring">
              <ImagePlus className="mr-1 h-4 w-4" />
              {upload.isPending ? "Adding…" : url ? "Change doctor photo" : "Add doctor photo"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={upload.isPending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) upload.mutate(file);
                }}
              />
            </label>
          </Button>
          {url ? (
            <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
              <Trash2 className="mr-1 h-4 w-4" /> Remove photo
            </Button>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          Optional. Use the photo the hospital sent you. It is remembered for this doctor&apos;s
          next quotation.
        </p>
      </div>
    </div>
  );
}
