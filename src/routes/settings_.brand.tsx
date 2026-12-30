import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2, Palette } from "lucide-react";
import { BrandNotes } from "@/components/common/BrandNotes";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Widget } from "@/components/common/Widget";
import { TextField } from "@/components/finance/fields";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSaving } from "@/hooks/use-saving";
import { EMPTY_BRAND, type Brand } from "@/lib/brand";
import { getBrand, saveBrand } from "@/lib/brand.functions";
import { getMyProfile } from "@/lib/me.functions";

export const Route = createFileRoute("/settings_/brand")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Brand — Settings — RiayahOS" },
      { name: "description", content: "The name, the tagline and the words we use." },
    ],
  }),
  component: BrandSettings,
});

const KEY = ["brand"];

function BrandSettings() {
  const load = useServerFn(getBrand);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => load() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Brand"
        subtitle="Drafts are checked against this before staff approve them. The check only warns. It does not change or stop a text."
        actions={
          <>
            <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
              <Link to="/settings">
                <ArrowLeft /> Settings
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
              <Link to="/brand-kit">
                <Palette /> Brand kit
              </Link>
            </Button>
          </>
        }
      />
      {!data ? (
        <PageState error={error} />
      ) : (
        <>
          <BrandForm key={JSON.stringify(data.brand)} saved={data.brand ?? EMPTY_BRAND} />
          {data.brand ? <TryIt /> : null}
        </>
      )}
    </div>
  );
}

const lines = (text: string) => text.split(/\n/).map((l) => l.trim());

function BrandForm({ saved }: { saved: Brand }) {
  const save = useServerFn(saveBrand);
  const [form, setForm] = useState({
    ...saved,
    use: saved.use.join("\n"),
    never: saved.never.join("\n"),
  });
  const saving = useSaving(KEY, () =>
    save({ data: { ...form, use: lines(form.use), never: lines(form.never) } }),
  );
  const field = (name: keyof typeof form) => ({
    value: form[name],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [name]: e.target.value }),
  });
  return (
    <form
      className="surface-card grid gap-5 p-5 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <TextField
        label="Company name in English"
        maxLength={60}
        placeholder="For example: Riayahcare"
        {...field("nameEn")}
      />
      <TextField
        label="Company name in Arabic"
        maxLength={60}
        dir="auto"
        placeholder="مثال: رعاية"
        {...field("nameAr")}
      />
      <TextField
        label="Tagline in English"
        maxLength={160}
        placeholder="For example: With you at every step"
        {...field("taglineEn")}
      />
      <TextField
        label="Tagline in Arabic"
        maxLength={160}
        dir="auto"
        placeholder="مثال: معكم خطوة بخطوة"
        {...field("taglineAr")}
      />
      <TextArea
        id="brand-use"
        label="Words to use"
        hint="One on each line, in English or Arabic."
        placeholder={"with you\nstep by step\nسلامتكم"}
        {...field("use")}
      />
      <TextArea
        id="brand-never"
        label="Words never to use"
        hint="One on each line, in English or Arabic."
        placeholder={"cheap\nmedical tourist\nزبون"}
        {...field("never")}
      />
      <TextArea
        id="brand-tone"
        className="sm:col-span-2"
        label="Notes on the tone"
        hint="With these notes, a draft also gets the button “Check the tone”, which asks the AI."
        placeholder="For example: Warm and calm, like a helpful relative. Short sentences. At most one emoji."
        maxLength={1000}
        {...field("tone")}
      />
      <Button className="h-11 justify-self-start sm:h-9" disabled={saving.isPending}>
        {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
      </Button>
    </form>
  );
}

function TextArea({
  id,
  label,
  hint,
  className,
  ...rest
}: {
  id: string;
  label: string;
  hint: string;
  className?: string;
} & React.ComponentProps<typeof Textarea>) {
  return (
    <div className={`space-y-1.5 ${className ?? ""}`}>
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} rows={5} dir="auto" aria-describedby={`${id}-hint`} {...rest} />
      <p id={`${id}-hint`} className="text-[13px] text-muted-foreground">
        {hint}
      </p>
    </div>
  );
}

function TryIt() {
  const [text, setText] = useState("");
  return (
    <Widget title="Try it" description="Paste any text to see what staff would see beside a draft.">
      <div className="space-y-3">
        <Label htmlFor="brand-try" className="sr-only">
          Text to check
        </Label>
        <Textarea
          id="brand-try"
          rows={4}
          dir="auto"
          maxLength={4000}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <BrandNotes text={text} />
      </div>
    </Widget>
  );
}
