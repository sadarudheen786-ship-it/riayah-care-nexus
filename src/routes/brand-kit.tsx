import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CircleAlert,
  CircleCheck,
  Download,
  FileText,
  ImagePlus,
  Loader2,
  Plus,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Widget } from "@/components/common/Widget";
import { SelectField, TextField } from "@/components/finance/fields";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useSaving } from "@/hooks/use-saving";
import { NEEDS_BRAND_MIGRATION } from "@/lib/brand";
import {
  BRAND_FILE_KEYS,
  BRAND_FILE_KINDS,
  BRAND_FILE_TYPES,
  MAX_BRAND_FILE_BYTES,
  mainColours,
  type BrandFile,
  type BrandFileKind,
  type Kit,
  type MainColour,
} from "@/lib/brand-kit";
import {
  addBrandFile,
  addBrandPack,
  checkDesign,
  getBrandFile,
  getBrandKit,
  removeBrandFile,
  saveKit,
} from "@/lib/brand-kit.functions";
import { drawSmall, fileBase64, smallJpeg } from "@/lib/picture";

export const Route = createFileRoute("/brand-kit")({
  head: () => ({
    meta: [
      { title: "Brand kit — RiayahOS" },
      { name: "description", content: "Our logo, colours, fonts and templates." },
    ],
  }),
  component: BrandKit,
});

const KEY = ["brand-kit"];

function BrandKit() {
  const load = useServerFn(getBrandKit);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => load() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Brand kit"
        subtitle="Our logo, colours, fonts and templates. Only signed-in staff can open these files."
        actions={
          data?.isAdmin ? (
            <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
              <Link to="/settings/brand">
                <Settings /> Brand words
              </Link>
            </Button>
          ) : null
        }
      />
      {!data ? (
        <PageState error={error} />
      ) : !data.files ? (
        <p className="text-sm text-muted-foreground">{NEEDS_BRAND_MIGRATION}</p>
      ) : (
        <div className="space-y-6">
          <Files files={data.files} isAdmin={data.isAdmin} />
          <Look key={JSON.stringify(data.kit)} kit={data.kit} isAdmin={data.isAdmin} />
          <CheckDesign logo={data.files.find(isPictureLogo) ?? null} />
        </div>
      )}
    </div>
  );
}

const isPictureLogo = (file: BrandFile) =>
  file.kind === "logo" && file.mimeType.startsWith("image/");

const asBlob = ({ base64, mimeType }: { base64: string; mimeType: string }) =>
  fetch(`data:${mimeType};base64,${base64}`).then((r) => r.blob());

/* ---------- the files ---------- */

function Files({ files, isAdmin }: { files: BrandFile[]; isAdmin: boolean }) {
  return (
    <Widget
      title="Logos and templates"
      description="For WhatsApp cards, the quotation header and social posts."
    >
      <div className="space-y-6">
        {files.length ? (
          BRAND_FILE_KEYS.filter((kind) => files.some((f) => f.kind === kind)).map((kind) => (
            <section key={kind} aria-label={BRAND_FILE_KINDS[kind]}>
              <h4 className="mb-2 text-sm font-medium">{BRAND_FILE_KINDS[kind]}</h4>
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {files
                  .filter((f) => f.kind === kind)
                  .map((file) => (
                    <FileCard key={file.id} file={file} isAdmin={isAdmin} />
                  ))}
              </ul>
            </section>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">
            {isAdmin ? "No files yet." : "No files yet. The admin adds them."}
          </p>
        )}
        {isAdmin && !files.some((f) => f.kind === "logo") ? <AddPack /> : null}
        {isAdmin ? <AddFile /> : null}
      </div>
    </Widget>
  );
}

function AddPack() {
  const add = useServerFn(addBrandPack);
  const adding = useSaving(KEY, () => add());
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl bg-muted p-4 text-sm">
      <p className="min-w-0 flex-1 basis-64">
        Your finished brand pack is ready: 7 logos, 5 colours, 4 fonts and the company name.
      </p>
      <Button className="h-11 sm:h-9" disabled={adding.isPending} onClick={() => adding.mutate()}>
        {adding.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Add our brand pack
      </Button>
    </div>
  );
}

function FileCard({ file, isAdmin }: { file: BrandFile; isAdmin: boolean }) {
  const load = useServerFn(getBrandFile);
  const remove = useServerFn(removeBrandFile);
  const isPicture = file.mimeType.startsWith("image/");
  const read = () => load({ data: { id: file.id } });
  const look = useQuery({
    queryKey: ["brand-file", file.id],
    queryFn: read,
    enabled: isPicture,
    staleTime: Infinity,
  });
  const download = useMutation({
    mutationFn: async () => {
      const found = look.data ?? (await read());
      const url = URL.createObjectURL(await asBlob(found));
      const link = document.createElement("a");
      link.href = url;
      link.download = found.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const removing = useSaving(KEY, () => remove({ data: { id: file.id } }));
  return (
    <li className="overflow-hidden rounded-xl border border-border">
      {/* White in dark mode too: most logos are made for a light page, the white ones for green. */}
      <div
        className={`flex h-40 items-center justify-center p-4 ${/white/i.test(file.name) ? "bg-[#0e5f56]" : "bg-white"}`}
      >
        {look.data ? (
          <img
            src={`data:${look.data.mimeType};base64,${look.data.base64}`}
            alt={file.name}
            className="max-h-full max-w-full object-contain"
          />
        ) : look.isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-label="Loading" />
        ) : (
          <FileText className="h-8 w-8 text-slate-500" aria-hidden />
        )}
      </div>
      <div className="space-y-2 p-3 text-sm">
        <p className="break-words font-medium" dir="auto">
          {file.name}
        </p>
        <p className="text-[13px] text-muted-foreground">
          {BRAND_FILE_TYPES[file.mimeType]?.toUpperCase()},{" "}
          {Math.max(1, Math.round(file.bytes / 1024)).toLocaleString("en")} KB
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-11 sm:h-9"
            disabled={download.isPending}
            onClick={() => download.mutate()}
          >
            {download.isPending ? <Loader2 className="animate-spin" /> : <Download />} Download
          </Button>
          {isAdmin ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="ghost" size="sm" className="h-11 sm:h-9">
                  <Trash2 /> Remove
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Remove “{file.name}”?</AlertDialogTitle>
                  <AlertDialogDescription>
                    The file is deleted from the kit. This cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep it</AlertDialogCancel>
                  <AlertDialogAction onClick={() => removing.mutate()}>Remove</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function AddFile() {
  const add = useServerFn(addBrandFile);
  const [kind, setKind] = useState<BrandFileKind>("logo");
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [round, setRound] = useState(0);
  const adding = useSaving(
    KEY,
    async () => {
      if (!file) throw new Error("Choose a file.");
      if (file.size > MAX_BRAND_FILE_BYTES) throw new Error("The file is over 8 MB.");
      return add({ data: { kind, name, base64: await fileBase64(file) } });
    },
    () => {
      setName("");
      setFile(null);
      setRound(round + 1);
    },
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    adding.mutate();
  };
  return (
    <form className="grid gap-4 border-t border-border pt-5 sm:grid-cols-3" onSubmit={submit}>
      <SelectField
        label="What is it?"
        value={kind}
        onChange={(e) => setKind(e.target.value as BrandFileKind)}
      >
        {BRAND_FILE_KEYS.map((k) => (
          <option key={k} value={k}>
            {BRAND_FILE_KINDS[k]}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Name"
        required
        maxLength={120}
        placeholder="For example: Logo, horizontal"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <TextField
        key={round}
        label="File"
        type="file"
        required
        accept={Object.keys(BRAND_FILE_TYPES).join(",")}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      <p className="text-[13px] text-muted-foreground sm:col-span-2">
        SVG, PNG, JPG, WebP or PDF, up to 8 MB. Add only our own files. Photos from hospital
        websites belong to the hospitals and must not go in here.
      </p>
      <Button
        className="h-11 justify-self-start sm:h-9 sm:justify-self-end"
        disabled={adding.isPending}
      >
        {adding.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Add to the kit
      </Button>
    </form>
  );
}

/* ---------- colours and fonts ---------- */

function Look({ kit, isAdmin }: { kit: Kit; isAdmin: boolean }) {
  const [isEditing, setIsEditing] = useState(false);
  return (
    <Widget
      title="Colours and fonts"
      actions={
        isAdmin && !isEditing ? (
          <Button
            variant="outline"
            size="sm"
            className="h-11 sm:h-9"
            onClick={() => setIsEditing(true)}
          >
            Change
          </Button>
        ) : null
      }
    >
      {isEditing ? (
        <LookForm kit={kit} onClose={() => setIsEditing(false)} />
      ) : !kit.colours.length && !kit.fonts.length ? (
        <p className="text-sm text-muted-foreground">Nothing is filled in yet.</p>
      ) : (
        <div className="space-y-5">
          <ul className="flex flex-wrap gap-3">
            {kit.colours.map((c) => (
              <li key={c.hex + c.name}>
                <button
                  type="button"
                  className="flex min-h-11 items-center gap-3 rounded-lg border border-border p-2 pe-4 text-start text-sm hover:bg-muted"
                  onClick={() =>
                    void navigator.clipboard.writeText(c.hex).then(
                      () => toast.success(`${c.hex} copied.`),
                      () => toast.error("The browser did not allow copying."),
                    )
                  }
                >
                  <span
                    className="h-9 w-9 shrink-0 rounded-md border border-border"
                    style={{ backgroundColor: c.hex }}
                    aria-hidden
                  />
                  <span>
                    <span className="block font-medium" dir="auto">
                      {c.name}
                    </span>
                    <span className="block text-[13px] text-muted-foreground">{c.hex}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {kit.fonts.length ? (
            <ul className="space-y-1 text-sm">
              {kit.fonts.map((f) => (
                <li key={f.name + f.use} dir="auto">
                  <span className="font-medium">{f.name}</span>
                  {f.use ? <span className="text-muted-foreground">: {f.use}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </Widget>
  );
}

function LookForm({ kit, onClose }: { kit: Kit; onClose: () => void }) {
  const save = useServerFn(saveKit);
  const [colours, setColours] = useState(
    kit.colours.length ? kit.colours : [{ name: "", hex: "#" }],
  );
  const [fonts, setFonts] = useState(kit.fonts.length ? kit.fonts : [{ name: "", use: "" }]);
  const saving = useSaving(
    KEY,
    () =>
      save({
        data: {
          colours: colours.filter((c) => c.name.trim() || c.hex.replace("#", "").trim()),
          fonts: fonts.filter((f) => f.name.trim() || f.use.trim()),
        },
      }),
    onClose,
  );
  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-medium">Colours</legend>
        {colours.map((c, i) => (
          <PairRow
            key={i}
            first={{ label: "Name", value: c.name, placeholder: "For example: Dark green" }}
            second={{ label: "Hex", value: c.hex, placeholder: "#0E5F56" }}
            onChange={(name, hex) =>
              setColours(colours.map((o, n) => (n === i ? { name, hex } : o)))
            }
            onRemove={() => setColours(colours.filter((_, n) => n !== i))}
          />
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-11 sm:h-9"
          onClick={() => setColours([...colours, { name: "", hex: "#" }])}
        >
          <Plus /> Add a colour
        </Button>
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-medium">Fonts</legend>
        {fonts.map((f, i) => (
          <PairRow
            key={i}
            first={{ label: "Font", value: f.name, placeholder: "For example: Readex Pro" }}
            second={{ label: "Used for", value: f.use, placeholder: "For example: headings" }}
            onChange={(name, use) => setFonts(fonts.map((o, n) => (n === i ? { name, use } : o)))}
            onRemove={() => setFonts(fonts.filter((_, n) => n !== i))}
          />
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-11 sm:h-9"
          onClick={() => setFonts([...fonts, { name: "", use: "" }])}
        >
          <Plus /> Add a font
        </Button>
      </fieldset>
      <div className="flex gap-2">
        <Button className="h-11 sm:h-9" disabled={saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
        </Button>
        <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

type Part = { label: string; value: string; placeholder: string };
function PairRow({
  first,
  second,
  onChange,
  onRemove,
}: {
  first: Part;
  second: Part;
  onChange: (first: string, second: string) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex items-end gap-2">
      <TextField
        className="min-w-0 flex-1"
        {...first}
        onChange={(e) => onChange(e.target.value, second.value)}
      />
      <TextField
        className="min-w-0 flex-1"
        {...second}
        onChange={(e) => onChange(first.value, e.target.value)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
        aria-label={`Remove ${first.value || "this line"}`}
        onClick={onRemove}
      >
        <X />
      </Button>
    </div>
  );
}

/* ---------- check a design ---------- */

function CheckDesign({ logo }: { logo: BrandFile | null }) {
  const check = useServerFn(checkDesign);
  const load = useServerFn(getBrandFile);
  const [picture, setPicture] = useState<string | null>(null);
  const checking = useMutation({
    mutationFn: async (file: File): Promise<{ issues: string[]; colours: MainColour[] }> => {
      const canvas = await drawSmall(file, 1100);
      const design = canvas.toDataURL("image/jpeg", 0.88);
      setPicture(design);
      const small = await drawSmall(file, 200);
      const pixels = small.getContext("2d")!.getImageData(0, 0, small.width, small.height).data;
      const colours = mainColours(pixels);
      const { issues } = await check({
        data: {
          design: design.split(",")[1],
          logo: logo
            ? await smallJpeg(await asBlob(await load({ data: { id: logo.id } })), 500)
            : null,
          colours,
        },
      });
      return { issues, colours };
    },
    onMutate: () => setPicture(null),
  });
  const issues = checking.data?.issues;
  return (
    <Widget
      title="Check a design"
      description="Upload a card or a post. The AI looks for the logo and for text that is hard to read, and the colours are measured. It is advice only, and the picture is not saved."
    >
      <div className="space-y-4 text-sm">
        {logo ? null : (
          <p className="text-muted-foreground">
            There is no logo in the kit yet, so the check cannot tell whether it is ours.
          </p>
        )}
        <Button asChild variant="outline" className="h-11 sm:h-9">
          <label className="cursor-pointer focus-within:ring-2 focus-within:ring-ring">
            {checking.isPending ? <Loader2 className="animate-spin" /> : <ImagePlus />}
            {checking.isPending ? "Checking…" : "Choose a picture"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={checking.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) checking.mutate(file);
              }}
            />
          </label>
        </Button>
        {picture ? (
          <div className="flex flex-col gap-4 sm:flex-row">
            <img
              src={picture}
              alt="The design you uploaded"
              className="max-h-64 w-fit max-w-full rounded-lg border border-border object-contain"
            />
            <div aria-live="polite" className="min-w-0 space-y-3">
              {checking.isError ? (
                <p className="text-destructive">{checking.error.message}</p>
              ) : issues?.length === 0 ? (
                <p className="flex items-center gap-2 font-medium text-success">
                  <CircleCheck className="h-5 w-5 shrink-0" aria-hidden /> Looks on brand
                </p>
              ) : issues ? (
                <ul className="space-y-2">
                  {issues.map((issue) => (
                    <li key={issue} className="flex gap-2">
                      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                      {issue}
                    </li>
                  ))}
                </ul>
              ) : null}
              {checking.data?.colours.length ? (
                <div>
                  <p className="mb-1.5 text-[13px] text-muted-foreground">Main colours in it</p>
                  <ul className="flex flex-wrap gap-2">
                    {checking.data.colours.map((c) => (
                      <li key={c.hex} className="flex items-center gap-1.5 text-[13px]">
                        <span
                          className="h-5 w-5 rounded border border-border"
                          style={{ backgroundColor: c.hex }}
                          aria-hidden
                        />
                        {c.hex}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>
        ) : checking.isError ? (
          <p className="text-destructive">{checking.error.message}</p>
        ) : null}
      </div>
    </Widget>
  );
}
