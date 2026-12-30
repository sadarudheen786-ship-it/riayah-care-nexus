import { useId, useState, type ReactNode } from "react";
import type { QueryKey } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useSaving } from "@/hooks/use-saving";
import {
  CONSENTS,
  REVIEW_COUNTRIES,
  REVIEW_LANGUAGES,
  REVIEW_TYPES,
  libraryProblem,
  type ReviewDraft,
} from "@/lib/review-library";
import { saveReview } from "@/lib/review-library.functions";
import type { Library } from "@/lib/review-library.server";

const NONE = "none";
const CONSENT_HINT = {
  message: "What the patient wrote, and on which day.",
  form: "Where the signed form is kept.",
  phone: "Who spoke with the patient, and on which day.",
};

/** One review with its tags and its consent. Approving needs the consent. */
export function ReviewForm({
  draft,
  hospitals,
  queryKey,
  onClose,
}: {
  draft: ReviewDraft;
  hospitals: Library["hospitals"];
  queryKey: QueryKey;
  onClose: () => void;
}) {
  const save = useServerFn(saveReview);
  const base = useId();
  const [form, setForm] = useState(draft);
  const change = (part: Partial<ReviewDraft>) => setForm((now) => ({ ...now, ...part }));
  const saving = useSaving(
    queryKey,
    (isApproved: boolean) => save({ data: { ...form, isApproved } }),
    onClose,
  );
  const problem = libraryProblem(form);
  const hasContent =
    form.kind === "video" ? form.link.trim() : form.textAr.trim() || form.textEn.trim();
  const id = (name: string) => `${base}-${name}`;
  return (
    <form
      className="grid gap-4 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(true);
      }}
    >
      {form.feedbackId ? null : (
        <Choice
          id={id("kind")}
          label="Type"
          value={form.kind}
          choices={Object.entries(REVIEW_TYPES)}
          onChange={(kind) => change({ kind: kind as ReviewDraft["kind"] })}
        />
      )}
      <Field id={id("treatment")} label="Treatment, in English">
        <Input
          id={id("treatment")}
          maxLength={200}
          placeholder="Knee replacement"
          value={form.treatment}
          onChange={(e) => change({ treatment: e.target.value })}
        />
      </Field>
      <Field id={id("country")} label="Country">
        <Input
          id={id("country")}
          list={id("countries")}
          maxLength={60}
          placeholder="Oman"
          value={form.country}
          onChange={(e) => change({ country: e.target.value })}
        />
        <datalist id={id("countries")}>
          {REVIEW_COUNTRIES.map((c) => (
            <option key={c.en} value={c.en} />
          ))}
        </datalist>
      </Field>
      <Choice
        id={id("hospital")}
        label="Hospital"
        value={form.hospitalId ?? NONE}
        choices={[[NONE, "Not written down"], ...hospitals.map((h) => [h.id, h.name] as const)]}
        onChange={(value) => change({ hospitalId: value === NONE ? null : value })}
      />
      <Choice
        id={id("language")}
        label="Language of the patient"
        value={form.language}
        choices={Object.entries(REVIEW_LANGUAGES)}
        onChange={(value) => change({ language: value as ReviewDraft["language"] })}
      />
      {form.kind === "text" ? null : (
        <Field
          id={id("link")}
          label={form.kind === "video" ? "Link of the video" : "Link of the review (optional)"}
        >
          <Input
            id={id("link")}
            type="url"
            dir="ltr"
            placeholder="https://"
            maxLength={500}
            value={form.link}
            onChange={(e) => change({ link: e.target.value })}
          />
        </Field>
      )}
      <Field id={id("ar")} label="Words in Arabic" wide>
        <Textarea
          id={id("ar")}
          dir="rtl"
          lang="ar"
          rows={4}
          maxLength={2000}
          value={form.textAr}
          onChange={(e) => change({ textAr: e.target.value })}
        />
        <p className="text-[13px] text-muted-foreground">
          Up to 400 letters fit in a trust pack. Do not change what the patient meant.
        </p>
      </Field>
      <Field id={id("en")} label="In English (needed for the content calendar)" wide>
        <Textarea
          id={id("en")}
          rows={3}
          maxLength={2000}
          value={form.textEn}
          onChange={(e) => change({ textEn: e.target.value })}
        />
      </Field>
      <fieldset className="grid gap-4 rounded-2xl bg-muted p-4 md:col-span-2 md:grid-cols-2">
        <legend className="float-left mb-1 w-full text-sm font-medium md:col-span-2">
          How the patient agreed
        </legend>
        <Choice
          id={id("consent")}
          label="Consent"
          value={form.consent ?? NONE}
          choices={[[NONE, "No consent yet"], ...Object.entries(CONSENTS)]}
          onChange={(value) =>
            change({ consent: value === NONE ? null : (value as ReviewDraft["consent"]) })
          }
        />
        {form.consent ? (
          <>
            <Field id={id("note")} label="Note about it">
              <Input
                id={id("note")}
                dir="auto"
                maxLength={500}
                className="bg-surface"
                placeholder={CONSENT_HINT[form.consent]}
                value={form.consentNote}
                onChange={(e) => change({ consentNote: e.target.value })}
              />
            </Field>
            <Label className="flex min-h-11 items-center gap-3 font-normal sm:min-h-0">
              <Checkbox
                className="bg-surface"
                checked={form.nameAgreed}
                onCheckedChange={(on) => change({ nameAgreed: on === true })}
              />
              The patient also agreed to show the name or the face.
            </Label>
            {form.nameAgreed ? (
              <Field id={id("name")} label="Name to show (can stay empty)">
                <Input
                  id={id("name")}
                  dir="auto"
                  maxLength={100}
                  className="bg-surface"
                  value={form.personName}
                  onChange={(e) => change({ personName: e.target.value })}
                />
              </Field>
            ) : null}
          </>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2 md:col-span-2">
        <Button className="h-11 sm:h-9" disabled={saving.isPending || !hasContent || !!problem}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : <Check />} Approve
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 sm:h-9"
          disabled={saving.isPending || !hasContent}
          onClick={() => saving.mutate(false)}
        >
          Save without approving
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="h-11 sm:h-9"
          disabled={saving.isPending}
          onClick={onClose}
        >
          Cancel
        </Button>
        {problem && hasContent ? (
          <p className="basis-full text-[13px] text-muted-foreground">To approve: {problem}</p>
        ) : null}
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  wide,
  children,
}: {
  id: string;
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={wide ? "space-y-1.5 md:col-span-2" : "space-y-1.5"}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function Choice({
  id,
  label,
  value,
  choices,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  choices: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  return (
    <Field id={id} label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-11 bg-surface sm:h-9">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map(([key, name]) => (
            <SelectItem key={key} value={key}>
              <bdi>{name}</bdi>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
