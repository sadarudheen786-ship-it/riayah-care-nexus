import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { UtensilsCrossed } from "lucide-react";
import { toast } from "sonner";
import { MosqueIcon } from "@/components/icons/MosqueIcon";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BilingualField, BilingualList, FormSection } from "@/components/quotation/form-fields";
import { saveHospitalWording, type HospitalProfile } from "@/lib/hospitals.functions";

const AMENITIES = [
  { field: "halal_food", label: "Halal food in the hospital", AmenityIcon: UtensilsCrossed },
  { field: "prayer_room", label: "Prayer room in the hospital", AmenityIcon: MosqueIcon },
] as const;

/** The hospital's wording for patient quotations: Arabic name, "about" text, website page. */
export function HospitalWordingForm({ hospital }: { hospital: HospitalProfile }) {
  const save = useServerFn(saveHospitalWording);
  const queryClient = useQueryClient();
  const [form, setForm] = useState(hospital.wording);
  const set = (part: Partial<typeof form>) => setForm((old) => ({ ...old, ...part }));
  const mutation = useMutation({
    mutationFn: () => save({ data: { hospitalId: hospital.id, wording: form } }),
    onSuccess: (result) => {
      toast.success(result.message);
      void queryClient.invalidateQueries({ queryKey: ["hospital-profile", hospital.id] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Something went wrong."),
  });

  return (
    <FormSection
      title="Patient quotations"
      hint={
        hospital.wordingReady
          ? "Used when this hospital is added to a quotation. The photo above is used too."
          : "Works once migration 0016 (patient quotations) is applied in Supabase."
      }
    >
      <fieldset disabled={!hospital.wordingReady} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="wording-name">Hospital name in Arabic</Label>
            <Input
              id="wording-name"
              lang="ar"
              dir="rtl"
              maxLength={300}
              value={form.nameAr}
              onChange={(e) => set({ nameAr: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wording-city">City in Arabic</Label>
            <Input
              id="wording-city"
              lang="ar"
              dir="rtl"
              maxLength={300}
              value={form.cityAr}
              onChange={(e) => set({ cityAr: e.target.value })}
            />
          </div>
        </div>
        <BilingualField
          label="About the hospital"
          multiline
          value={form.about}
          onChange={(about) => set({ about })}
        />
        <BilingualList
          label="Centres of excellence"
          itemLabel="Centre"
          max={12}
          items={form.centres}
          onChange={(centres) => set({ centres })}
        />
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Mark these only when the hospital confirmed them. Patients see them on the quotation.
          </p>
          {AMENITIES.map(({ field, label, AmenityIcon }) => (
            <div key={field} className="flex items-center gap-2">
              <Checkbox
                id={`wording-${field}`}
                checked={form[field]}
                onCheckedChange={(checked) => set({ [field]: checked === true })}
              />
              <Label htmlFor={`wording-${field}`} className="flex items-center gap-2">
                <AmenityIcon className="h-4 w-4 text-primary" aria-hidden /> {label}
              </Label>
            </div>
          ))}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wording-page">This hospital&apos;s page on www.riayahcare.com</Label>
          <Input
            id="wording-page"
            type="url"
            placeholder="https:// (leave empty until the page is ready)"
            maxLength={500}
            value={form.pageUrl}
            onChange={(e) => set({ pageUrl: e.target.value })}
          />
        </div>
        <div className="flex justify-end">
          <Button type="button" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "Saving…" : "Save quotation details"}
          </Button>
        </div>
      </fieldset>
    </FormSection>
  );
}
