import { createFileRoute, Link } from "@tanstack/react-router";
import {
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Eye, ImagePlus, Star, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { HospitalCommissionForm } from "@/components/finance/HospitalCommissionForm";
import { PageHeader } from "@/components/common/PageHeader";
import { HospitalWordingForm } from "@/components/hospitals/HospitalWordingForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { NEEDS_SALES_MIGRATION } from "@/lib/first-reply";
import { getMyProfile } from "@/lib/me.functions";
import {
  CONTACT_PURPOSES,
  HOSPITAL_PHOTO_TYPES,
  MAX_HOSPITAL_PHOTO_BYTES,
  cleanChips,
  contactPurposeLabel,
  type ContactPurpose,
} from "@/lib/hospital-profile";
import {
  addHospitalEmailContact,
  deleteHospitalEmailContact,
  getHospitalProfile,
  MAX_EXTRA_PHOTOS,
  removeExtraPhoto,
  removeHospitalPhoto,
  saveHospitalProfile,
  setDefaultHospitalContact,
  uploadHospitalPhoto,
  type HospitalProfile,
} from "@/lib/hospitals.functions";

export const Route = createFileRoute("/settings_/hospitals/$hospitalId")({
  head: () => ({
    meta: [
      { title: "Edit hospital — RiayahOS" },
      { name: "description", content: "Edit a partner hospital's profile." },
    ],
  }),
  component: EditHospitalPage,
});

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

function EditHospitalPage() {
  const { hospitalId } = Route.useParams();
  const fetchProfile = useServerFn(getMyProfile);
  const fetchHospital = useServerFn(getHospitalProfile);
  const me = useQuery({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
    staleTime: 5 * 60_000,
  });
  const hospital = useQuery({
    queryKey: ["hospital-profile", hospitalId],
    queryFn: () => fetchHospital({ data: { id: hospitalId } }),
    enabled: Boolean(me.data?.isAdmin),
    staleTime: 30 * 60_000,
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Settings · Hospitals"
        title={hospital.data ? `Edit ${hospital.data.name}` : "Edit hospital"}
        actions={
          <>
            <Button asChild variant="ghost" size="sm">
              <Link to="/settings">
                <ArrowLeft className="mr-1 h-4 w-4" /> Settings
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/hospitals/$hospitalId" params={{ hospitalId }}>
                <Eye className="mr-1 h-4 w-4" /> View profile
              </Link>
            </Button>
          </>
        }
      />
      {me.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !me.data?.isAdmin ? (
        <div className="rounded-lg border border-border bg-card p-5 text-sm text-muted-foreground">
          Only the admin can edit hospital profiles.
        </div>
      ) : hospital.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : hospital.error || !hospital.data ? (
        <p className="text-sm text-destructive">{errorMessage(hospital.error)}</p>
      ) : (
        <>
          {!hospital.data.profileReady ? (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
              Photos, photo credits and the email contacts list work once migration 0014 (hospital
              profiles) is applied in Supabase. The other fields can be saved now.
            </div>
          ) : null}
          <ProfileForm key={hospital.data.id} hospital={hospital.data} />
          <PhotoSection hospital={hospital.data} />
          <ExtraPhotos hospital={hospital.data} />
          <HospitalWordingForm key={`wording-${hospital.data.id}`} hospital={hospital.data} />
          <ContactsSection hospital={hospital.data} />
          <HospitalCommissionForm hospitalId={hospital.data.id} />
        </>
      )}
    </div>
  );
}

function useRefreshHospital(hospitalId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["hospital-profile", hospitalId] });
    void queryClient.invalidateQueries({ queryKey: ["hospital-profiles"] });
    void queryClient.invalidateQueries({ queryKey: ["hospital-contacts"] });
  };
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-lg border border-border bg-card p-5">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function ProfileForm({ hospital }: { hospital: HospitalProfile }) {
  const save = useServerFn(saveHospitalProfile);
  const refresh = useRefreshHospital(hospital.id);
  const [form, setForm] = useState({
    name: hospital.name,
    city: hospital.city ?? "",
    country: hospital.country,
    address: hospital.address ?? "",
    website: hospital.website ?? "",
    email: hospital.email ?? "",
    phone: hospital.phone ?? "",
    contactPerson: hospital.contactPerson ?? "",
    internationalDesk: hospital.internationalDesk,
    internationalDeskContact: hospital.internationalDeskContact ?? "",
    emergencyPhone: hospital.emergencyPhone ?? "",
    googleMapsUrl: hospital.googleMapsUrl ?? "",
    accreditation: hospital.accreditation ?? "",
    accreditations: hospital.accreditations,
    specialties: hospital.specialties,
    notes: hospital.notes ?? "",
    photoCredit: hospital.photoCredit ?? "",
    photoSourceUrl: hospital.photoSourceUrl ?? "",
    profileCheckedAt: hospital.profileCheckedAt ?? "",
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const bind = (key: keyof typeof form) => ({
    id: `hospital-${key}`,
    value: form[key] as string,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      set(key, e.target.value as never),
  });

  const mutation = useMutation({
    mutationFn: () => save({ data: { id: hospital.id, ...form } }),
    onSuccess: (result) => {
      toast.success(result.message);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate();
  };

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <Section title="Key facts">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="hospital-name" label="Name">
            <Input {...bind("name")} required minLength={2} maxLength={160} />
          </Field>
          <Field id="hospital-city" label="City">
            <Input {...bind("city")} maxLength={80} />
          </Field>
          <Field id="hospital-country" label="Country">
            <Input {...bind("country")} required maxLength={80} />
          </Field>
          <Field id="hospital-phone" label="Phone">
            <Input {...bind("phone")} maxLength={60} />
          </Field>
          <div className="sm:col-span-2">
            <Field id="hospital-address" label="Address">
              <Input {...bind("address")} maxLength={400} />
            </Field>
          </div>
          <Field id="hospital-website" label="Website">
            <Input {...bind("website")} type="url" placeholder="https://" maxLength={500} />
          </Field>
          <Field id="hospital-googleMapsUrl" label="Google Maps link">
            <Input {...bind("googleMapsUrl")} type="url" placeholder="https://" maxLength={500} />
          </Field>
          <Field id="hospital-email" label="Hospital email (used when no opinion contact is set)">
            <Input {...bind("email")} type="email" maxLength={200} />
          </Field>
          <Field id="hospital-contactPerson" label="Contact person">
            <Input {...bind("contactPerson")} maxLength={120} />
          </Field>
          <div className="flex items-center gap-3 pt-6">
            <Switch
              id="hospital-internationalDesk"
              checked={form.internationalDesk}
              onCheckedChange={(v) => set("internationalDesk", v)}
            />
            <Label htmlFor="hospital-internationalDesk">Has an international patient desk</Label>
          </div>
          <Field id="hospital-emergencyPhone" label="Emergency phone (24 hours)">
            <Input {...bind("emergencyPhone")} type="tel" maxLength={40} />
          </Field>
          <Field id="hospital-internationalDeskContact" label="International desk contact">
            <Input {...bind("internationalDeskContact")} maxLength={200} />
          </Field>
          <Field id="hospital-profileCheckedAt" label="Profile last checked">
            <Input {...bind("profileCheckedAt")} type="date" />
          </Field>
        </div>
      </Section>

      <Section title="Specialties and accreditations" hint="Press Enter or comma to add.">
        <ChipInput
          id="hospital-specialties"
          label="Specialties"
          items={form.specialties}
          onChange={(v) => set("specialties", v)}
        />
        <ChipInput
          id="hospital-accreditations"
          label="Accreditations"
          items={form.accreditations}
          onChange={(v) => set("accreditations", v)}
        />
        <Field id="hospital-accreditation" label="Main accreditation (short)">
          <Input {...bind("accreditation")} maxLength={200} placeholder="e.g. JCI, NABH" />
        </Field>
      </Section>

      <Section title="Profile" hint="The hospital's profile text, shown on its profile page.">
        <Textarea {...bind("notes")} rows={12} maxLength={20000} aria-label="Profile text" />
      </Section>

      <Section
        title="Photo credit"
        hint="Shown under the photo. Required for Wikimedia Commons and other licensed photos."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="hospital-photoCredit" label="Credit line">
            <Input
              {...bind("photoCredit")}
              maxLength={300}
              placeholder="Photo: Author / Wikimedia Commons, CC BY-SA 4.0"
            />
          </Field>
          <Field id="hospital-photoSourceUrl" label="Source page">
            <Input {...bind("photoSourceUrl")} type="url" placeholder="https://" maxLength={500} />
          </Field>
        </div>
      </Section>

      <div className="flex justify-end">
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : "Save profile"}
        </Button>
      </div>
    </form>
  );
}

function ChipInput({
  id,
  label,
  items,
  onChange,
}: {
  id: string;
  label: string;
  items: string[];
  onChange: (items: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const commit = () => {
    if (!draft.trim()) return;
    onChange(cleanChips([...items, ...draft.split(",")]));
    setDraft("");
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commit();
    } else if (e.key === "Backspace" && !draft && items.length) {
      onChange(items.slice(0, -1));
    }
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-input px-2 py-1.5">
        {items.map((item) => (
          <Badge key={item} variant="secondary" className="gap-1 pr-1">
            {item}
            <button
              type="button"
              className="rounded-sm p-0.5 hover:bg-muted"
              aria-label={`Remove ${item}`}
              onClick={() => onChange(items.filter((i) => i !== item))}
            >
              <X className="h-3 w-3" />
            </button>
          </Badge>
        ))}
        <input
          id={id}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={commit}
          className="min-w-[10rem] flex-1 bg-transparent py-0.5 text-sm outline-none"
          placeholder={items.length ? "" : `Add ${label.toLowerCase()}`}
        />
      </div>
    </div>
  );
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

function PhotoSection({ hospital }: { hospital: HospitalProfile }) {
  const upload = useServerFn(uploadHospitalPhoto);
  const remove = useServerFn(removeHospitalPhoto);
  const refresh = useRefreshHospital(hospital.id);
  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!HOSPITAL_PHOTO_TYPES.includes(file.type))
        throw new Error("Use a JPEG, PNG or WebP photo.");
      if (file.size > MAX_HOSPITAL_PHOTO_BYTES) throw new Error("The photo is over 5 MB.");
      return upload({ data: { hospitalId: hospital.id, base64: await readAsBase64(file) } });
    },
    onSuccess: (r) => {
      toast.success(`${r.message} Add or check the credit line below the form.`);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const removeMutation = useMutation({
    mutationFn: () => remove({ data: { hospitalId: hospital.id } }),
    onSuccess: (r) => {
      toast.success(r.message);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Section title="Photo" hint="JPEG, PNG or WebP, up to 5 MB. Use photos you are allowed to use.">
      {hospital.photoUrl ? (
        <figure className="overflow-hidden rounded-md border border-border">
          <img
            src={hospital.photoUrl}
            alt={hospital.name}
            className="aspect-[16/9] w-full object-cover"
          />
          <figcaption className="px-3 py-2 text-xs text-muted-foreground">
            {hospital.photoCredit ?? "No credit line yet."}
          </figcaption>
        </figure>
      ) : (
        <p className="text-sm text-muted-foreground">No photo yet.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm" disabled={!hospital.profileReady}>
          <label
            className={hospital.profileReady ? "cursor-pointer" : "pointer-events-none opacity-50"}
          >
            <ImagePlus className="mr-1 h-4 w-4" />
            {uploadMutation.isPending
              ? "Uploading…"
              : hospital.photoUrl
                ? "Replace photo"
                : "Upload photo"}
            <input
              type="file"
              accept={HOSPITAL_PHOTO_TYPES.join(",")}
              className="sr-only"
              disabled={!hospital.profileReady || uploadMutation.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) uploadMutation.mutate(file);
              }}
            />
          </label>
        </Button>
        {hospital.photoPath ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={removeMutation.isPending}
            onClick={() => {
              if (window.confirm("Remove this photo and its credit line?")) removeMutation.mutate();
            }}
          >
            <Trash2 className="mr-1 h-4 w-4" /> Remove photo
          </Button>
        ) : null}
      </div>
    </Section>
  );
}

const EXTRA_TYPES = ["image/jpeg", "image/png"];

/** Up to two more photos: a trust pack sends them to the patient with the main one. */
function ExtraPhotos({ hospital }: { hospital: HospitalProfile }) {
  const upload = useServerFn(uploadHospitalPhoto);
  const remove = useServerFn(removeExtraPhoto);
  const refresh = useRefreshHospital(hospital.id);
  const done = {
    onSuccess: (r: { message: string }) => {
      toast.success(r.message);
      refresh();
    },
    onError: (e: unknown) => toast.error(errorMessage(e)),
  };
  const adding = useMutation({
    mutationFn: async (file: File) => {
      if (!EXTRA_TYPES.includes(file.type)) throw new Error("Use a JPEG or PNG photo.");
      if (file.size > MAX_HOSPITAL_PHOTO_BYTES) throw new Error("The photo is over 5 MB.");
      const base64 = await readAsBase64(file);
      return upload({ data: { hospitalId: hospital.id, base64, isExtra: true } });
    },
    ...done,
  });
  const removing = useMutation({
    mutationFn: (path: string) => remove({ data: { hospitalId: hospital.id, path } }),
    ...done,
  });
  const photos = hospital.extraPhotos;
  return (
    <Section
      title="More photos for the trust pack"
      hint="Up to two, JPEG or PNG, up to 5 MB. Patients get them on WhatsApp after you approve a trust pack."
    >
      {photos === null ? (
        <p className="text-sm text-muted-foreground">{NEEDS_SALES_MIGRATION}</p>
      ) : (
        <>
          {photos.length ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {photos.map((photo, i) => (
                <li key={photo.path} className="space-y-2">
                  {photo.url ? (
                    <img
                      src={photo.url}
                      alt={`${hospital.name}, extra photo ${i + 1}`}
                      className="aspect-[16/9] w-full rounded-md border border-border object-cover"
                    />
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={removing.isPending}
                    onClick={() => {
                      if (window.confirm("Remove this photo?")) removing.mutate(photo.path);
                    }}
                  >
                    <Trash2 className="mr-1 h-4 w-4" /> Remove photo {i + 1}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {photos.length < MAX_EXTRA_PHOTOS ? (
            <Button asChild variant="outline" size="sm" disabled={adding.isPending}>
              <label className="cursor-pointer">
                <ImagePlus className="mr-1 h-4 w-4" />{" "}
                {adding.isPending ? "Uploading…" : "Add photo"}
                <input
                  type="file"
                  accept={EXTRA_TYPES.join(",")}
                  className="sr-only"
                  disabled={adding.isPending}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) adding.mutate(file);
                  }}
                />
              </label>
            </Button>
          ) : null}
        </>
      )}
    </Section>
  );
}

function ContactsSection({ hospital }: { hospital: HospitalProfile }) {
  const add = useServerFn(addHospitalEmailContact);
  const del = useServerFn(deleteHospitalEmailContact);
  const makeDefault = useServerFn(setDefaultHospitalContact);
  const refresh = useRefreshHospital(hospital.id);
  const [email, setEmail] = useState("");
  const [purpose, setPurpose] = useState<ContactPurpose>("opinion");
  const [label, setLabel] = useState("");

  const onDone = (r: { message: string }) => {
    toast.success(r.message);
    refresh();
  };
  const onError = (e: unknown) => toast.error(errorMessage(e));
  const addMutation = useMutation({
    mutationFn: () => add({ data: { hospitalId: hospital.id, email, purpose, label } }),
    onSuccess: (r) => {
      onDone(r);
      setEmail("");
      setLabel("");
    },
    onError,
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => del({ data: { id } }),
    onSuccess: onDone,
    onError,
  });
  const defaultMutation = useMutation({
    mutationFn: (id: string) => makeDefault({ data: { id } }),
    onSuccess: onDone,
    onError,
  });

  return (
    <Section
      title="Email contacts"
      hint={`Send to hospital uses the default "Medical opinions" address, else the hospital email above. Now: ${hospital.opinionEmail ?? "No email yet"}.`}
    >
      {hospital.contacts.length ? (
        <ul className="divide-y divide-border rounded-md border border-border">
          {hospital.contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="font-medium">{c.email}</span>
              <Badge variant="outline">{contactPurposeLabel(c.purpose)}</Badge>
              {c.isDefault ? <Badge variant="secondary">Default</Badge> : null}
              {c.label ? <span className="text-muted-foreground">{c.label}</span> : null}
              <span className="ml-auto flex gap-1">
                {!c.isDefault ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={defaultMutation.isPending}
                    onClick={() => defaultMutation.mutate(c.id)}
                  >
                    <Star className="mr-1 h-4 w-4" /> Make default
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${c.email}`}
                  disabled={deleteMutation.isPending}
                  onClick={() => {
                    if (window.confirm(`Remove ${c.email}?`)) deleteMutation.mutate(c.id);
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No contacts yet.</p>
      )}
      <form
        className="grid gap-3 sm:grid-cols-[2fr_1fr_1.5fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          addMutation.mutate();
        }}
      >
        <Field id="contact-email" label="Email">
          <Input
            id="contact-email"
            type="email"
            required
            maxLength={200}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={!hospital.profileReady}
          />
        </Field>
        <div className="space-y-1.5">
          <Label>Purpose</Label>
          <Select value={purpose} onValueChange={(v) => setPurpose(v as ContactPurpose)}>
            <SelectTrigger disabled={!hospital.profileReady} aria-label="Purpose">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CONTACT_PURPOSES.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Field id="contact-label" label="Label (optional)">
          <Input
            id="contact-label"
            maxLength={120}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. International desk"
            disabled={!hospital.profileReady}
          />
        </Field>
        <Button type="submit" disabled={!hospital.profileReady || addMutation.isPending}>
          Add
        </Button>
      </form>
    </Section>
  );
}
