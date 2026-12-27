import { useId, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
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
import { listHospitalProfiles } from "@/lib/hospitals.functions";
import type { QuotationCurrency, QuotationLanguage } from "@/lib/quotation";
import {
  USD_PER_UNIT,
  type DraftHospital,
  type HospitalPhotos,
  type QuotationDraft,
} from "@/lib/quotation-draft";
import { getQuotationHospital } from "@/lib/quotations.functions";
import { DoctorPhotoField } from "./DoctorPhotoField";
import {
  BilingualField,
  BilingualList,
  DaysField,
  FormSection,
  NumberField,
  PriceField,
} from "./form-fields";

const MAX_HOSPITALS = 3;

export function QuotationForm({
  quotationId,
  draft,
  photos,
  onChange,
  onPhotos,
}: {
  quotationId: string;
  draft: QuotationDraft;
  photos: HospitalPhotos;
  /** Takes an updater, so a hospital that arrives late does not undo newer typing. */
  onChange: (update: (draft: QuotationDraft) => QuotationDraft) => void;
  onPhotos: (photos: HospitalPhotos) => void;
}) {
  const patch = (part: Partial<QuotationDraft>) => onChange((old) => ({ ...old, ...part }));
  const patchPatient = (part: Partial<QuotationDraft["patient"]>) =>
    onChange((old) => ({ ...old, patient: { ...old.patient, ...part } }));
  const patchRate = (part: Partial<QuotationDraft["exchangeRate"]>) =>
    onChange((old) => ({ ...old, exchangeRate: { ...old.exchangeRate, ...part } }));
  // The latest draft, because an upload can finish after newer typing.
  const patchDoctorPhoto = (index: number, photoPath: string | undefined) =>
    onChange((old) => ({
      ...old,
      hospitals: old.hospitals.map((h, i) =>
        i === index ? { ...h, doctor: { ...h.doctor, photoPath } } : h,
      ),
    }));

  return (
    <div className="space-y-6">
      <FormSection
        title="Language and greeting"
        hint="Both languages always show. The first one leads on every line."
      >
        <div className="max-w-64 space-y-1.5">
          <Label>First language</Label>
          <Select
            value={draft.primaryLanguage}
            onValueChange={(value) => patch({ primaryLanguage: value as QuotationLanguage })}
          >
            <SelectTrigger aria-label="First language">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ar">Arabic first</SelectItem>
              <SelectItem value="en">English first</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <BilingualField
          label="Prepared by"
          value={draft.preparedBy}
          onChange={(preparedBy) => patch({ preparedBy })}
        />
        <p className="text-sm text-muted-foreground">
          The cover greets the patient from this person. Leave both boxes empty for no greeting.
        </p>
      </FormSection>

      <FormSection title="Patient">
        <BilingualField
          label="Name"
          value={draft.patient.name}
          onChange={(name) => patchPatient({ name })}
        />
        <BilingualField
          label="Country"
          value={draft.patient.country}
          onChange={(country) => patchPatient({ country })}
        />
        <BilingualField
          label="Condition"
          value={draft.patient.condition}
          onChange={(condition) => patchPatient({ condition })}
        />
      </FormSection>

      <FormSection
        title="Dates and currency"
        hint="Oman, UAE and Saudi rates are fixed to the dollar. Enter today's rate for Kuwait."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <DateField
            label="Quotation date"
            value={draft.issuedOn}
            onChange={(issuedOn) => patch({ issuedOn })}
          />
          <DateField
            label="Valid until"
            value={draft.validUntil}
            onChange={(validUntil) => patch({ validUntil })}
          />
          <div className="space-y-1.5">
            <Label>Currency</Label>
            <Select
              value={draft.currency}
              onValueChange={(value) => {
                const currency = value as QuotationCurrency;
                patch({ currency });
                patchRate({ usdPerUnit: USD_PER_UNIT[currency] });
              }}
            >
              <SelectTrigger aria-label="Currency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.keys(USD_PER_UNIT).map((currency) => (
                  <SelectItem key={currency} value={currency}>
                    {currency}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <NumberField
            label={`US dollars for 1 ${draft.currency}`}
            max={1000}
            allowDecimals
            value={draft.exchangeRate.usdPerUnit}
            onChange={(usdPerUnit) => patchRate({ usdPerUnit })}
          />
          <DateField
            label="Rate checked on"
            value={draft.exchangeRate.asOf}
            onChange={(asOf) => patchRate({ asOf })}
          />
        </div>
      </FormSection>

      {draft.hospitals.map((hospital, index) => (
        <HospitalSection
          key={index}
          number={index + 1}
          hospital={hospital}
          currency={draft.currency}
          doctorPhoto={
            <DoctorPhotoField
              quotationId={quotationId}
              hospitalId={hospital.id}
              url={hospital.doctor.photoPath && photos[hospital.doctor.photoPath]?.url}
              onUploaded={({ path, url }) => {
                onPhotos({ [path]: { url, credit: null } });
                patchDoctorPhoto(index, path);
              }}
              onRemove={() => patchDoctorPhoto(index, undefined)}
            />
          }
          onChange={(part) =>
            onChange((old) => ({
              ...old,
              hospitals: old.hospitals.map((h, i) => (i === index ? { ...h, ...part } : h)),
            }))
          }
          onRemove={() =>
            onChange((old) => ({ ...old, hospitals: old.hospitals.filter((_, i) => i !== index) }))
          }
        />
      ))}

      {draft.hospitals.length < MAX_HOSPITALS ? (
        <AddHospital
          onAdd={(hospital, photos) => {
            onPhotos(photos);
            onChange((old) =>
              old.hospitals.length < MAX_HOSPITALS
                ? { ...old, hospitals: [...old.hospitals, hospital] }
                : old,
            );
          }}
        />
      ) : null}
    </div>
  );
}

function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="date"
        required
        value={value}
        // A cleared date is ignored: the document always needs one.
        onChange={(e) => e.target.value && onChange(e.target.value)}
      />
    </div>
  );
}

function AddHospital({
  onAdd,
}: {
  onAdd: (hospital: DraftHospital, photos: HospitalPhotos) => void;
}) {
  const fetchHospitals = useServerFn(listHospitalProfiles);
  const fetchHospital = useServerFn(getQuotationHospital);
  const [hospitalId, setHospitalId] = useState("");
  const hospitals = useQuery({
    queryKey: ["hospital-profiles"],
    queryFn: () => fetchHospitals(),
    staleTime: 5 * 60_000,
  });
  const add = useMutation({
    mutationFn: () => fetchHospital({ data: { hospitalId } }),
    onSuccess: ({ hospital, photos }) => {
      onAdd(hospital, photos);
      setHospitalId("");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not add the hospital."),
  });

  return (
    <FormSection
      title="Add a hospital"
      hint="Up to three. Its details come from the hospital's profile; the doctor, payment policy and included items from its last quotation."
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <Select value={hospitalId} onValueChange={setHospitalId}>
            <SelectTrigger aria-label="Hospital" disabled={!hospitals.data}>
              <SelectValue placeholder={hospitals.isLoading ? "Loading…" : "Choose a hospital"} />
            </SelectTrigger>
            <SelectContent>
              {(hospitals.data ?? []).map((hospital) => (
                <SelectItem key={hospital.id} value={hospital.id}>
                  {[hospital.name, hospital.city].filter(Boolean).join(", ")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button type="button" disabled={!hospitalId || add.isPending} onClick={() => add.mutate()}>
          <Plus className="mr-1 h-4 w-4" /> {add.isPending ? "Adding…" : "Add hospital"}
        </Button>
      </div>
      {hospitals.error ? (
        <p className="text-sm text-destructive">Could not load the hospitals. Reload the page.</p>
      ) : null}
    </FormSection>
  );
}

function HospitalSection({
  number,
  hospital,
  currency,
  doctorPhoto,
  onChange,
  onRemove,
}: {
  number: number;
  hospital: DraftHospital;
  currency: QuotationCurrency;
  doctorPhoto: ReactNode;
  onChange: (part: Partial<DraftHospital>) => void;
  onRemove: () => void;
}) {
  const { doctor } = hospital;
  const patchDoctor = (part: Partial<DraftHospital["doctor"]>) =>
    onChange({ doctor: { ...doctor, ...part } });

  return (
    <FormSection
      title={`Hospital ${number}: ${hospital.name.en}`}
      actions={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            if (window.confirm(`Remove ${hospital.name.en} from this quotation?`)) onRemove();
          }}
        >
          <Trash2 className="mr-1 h-4 w-4" /> Remove
        </Button>
      }
    >
      <BilingualField
        label="Treatment plan"
        value={hospital.treatmentPlan}
        onChange={(treatmentPlan) => onChange({ treatmentPlan })}
      />
      <div className="grid gap-5 md:grid-cols-2">
        <PriceField
          label="Evaluation cost"
          currency={currency}
          value={hospital.evaluationCost}
          onChange={(evaluationCost) => onChange({ evaluationCost })}
        />
        <PriceField
          label="Treatment cost"
          currency={currency}
          value={hospital.treatmentCost}
          onChange={(treatmentCost) => onChange({ treatmentCost })}
        />
        <DaysField
          label="Stay in hospital"
          value={hospital.stayInHospital}
          onChange={(stayInHospital) => onChange({ stayInHospital })}
        />
        <DaysField
          label="Stay in India"
          value={hospital.stayInIndia}
          onChange={(stayInIndia) => onChange({ stayInIndia })}
        />
      </div>

      <BilingualField
        label="Extra stay (optional)"
        value={hospital.extraStay}
        onChange={(extraStay) => onChange({ extraStay })}
      />
      <BilingualField
        label="Deposit and payment (optional)"
        value={hospital.paymentPolicy}
        onChange={(paymentPolicy) => onChange({ paymentPolicy })}
      />

      <h3 className="border-t border-border pt-4 text-sm font-semibold">Doctor</h3>
      {doctorPhoto}
      <BilingualField label="Name" value={doctor.name} onChange={(name) => patchDoctor({ name })} />
      <BilingualField
        label="Specialty"
        value={doctor.specialty}
        onChange={(specialty) => patchDoctor({ specialty })}
      />
      <BilingualField
        label="Languages"
        value={doctor.languages}
        onChange={(languages) => patchDoctor({ languages })}
      />
      <div className="max-w-48">
        <NumberField
          label="Years of experience"
          max={80}
          value={doctor.yearsOfExperience}
          onChange={(yearsOfExperience) => patchDoctor({ yearsOfExperience })}
        />
      </div>
      <BilingualField
        label="About the doctor (optional)"
        multiline
        value={doctor.bio}
        onChange={(bio) => patchDoctor({ bio })}
      />

      <h3 className="border-t border-border pt-4 text-sm font-semibold">What the price covers</h3>
      <BilingualList
        label="Included"
        itemLabel="Included item"
        max={20}
        items={hospital.inclusions}
        onChange={(inclusions) => onChange({ inclusions })}
      />
      <BilingualList
        label="Not included"
        itemLabel="Not included item"
        max={20}
        items={hospital.exclusions}
        onChange={(exclusions) => onChange({ exclusions })}
      />
      <BilingualList
        label="Notes from the hospital"
        itemLabel="Note"
        max={10}
        items={hospital.notes}
        onChange={(notes) => onChange({ notes })}
      />

      <details className="border-t border-border pt-4">
        <summary className="cursor-pointer text-sm font-semibold">
          Hospital details (from its profile)
        </summary>
        <div className="mt-4 space-y-4">
          <BilingualField
            label="Hospital name"
            value={hospital.name}
            onChange={(name) => onChange({ name })}
          />
          <BilingualField
            label="City"
            value={hospital.city}
            onChange={(city) => onChange({ city })}
          />
          <BilingualField
            label="About the hospital (optional)"
            multiline
            value={hospital.about}
            onChange={(about) => onChange({ about })}
          />
          <BilingualList
            label="Centres of excellence"
            itemLabel="Centre"
            max={12}
            items={hospital.centresOfExcellence}
            onChange={(centresOfExcellence) => onChange({ centresOfExcellence })}
          />
        </div>
      </details>
    </FormSection>
  );
}
