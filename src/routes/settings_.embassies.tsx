import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2, Plus, Trash2 } from "lucide-react";
import { TextField } from "@/components/finance/fields";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Button } from "@/components/ui/button";
import { useSaving } from "@/hooks/use-saving";
import { NEEDS_PROTOCOL_MIGRATION, type Embassy } from "@/lib/complication";
import { getEmbassies, saveEmbassies } from "@/lib/complication.functions";
import { getMyProfile } from "@/lib/me.functions";
import { COUNTRY_KEYS } from "@/lib/retention";

export const Route = createFileRoute("/settings_/embassies")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Embassy contacts — Settings — RiayahOS" },
      { name: "description", content: "The embassy to call for a patient's country." },
    ],
  }),
  component: EmbassySettings,
});

const KEY = ["embassies"];
const EMPTY: Embassy = { country: "", name: "", phone: "", email: "", note: "" };

function EmbassySettings() {
  const fetchList = useServerFn(getEmbassies);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => fetchList() });
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Embassy contacts"
        subtitle="Staff see the contact of the patient's country when a serious complication is open."
        actions={
          <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
            <Link to="/settings">
              <ArrowLeft /> Settings
            </Link>
          </Button>
        }
      />
      {!data ? (
        <PageState error={error} />
      ) : !data.isReady ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">{NEEDS_PROTOCOL_MIGRATION}</p>
      ) : (
        <EmbassyForm key={JSON.stringify(data.list)} saved={data.list} />
      )}
    </div>
  );
}

function EmbassyForm({ saved }: { saved: Embassy[] }) {
  const save = useServerFn(saveEmbassies);
  const [list, setList] = useState<Embassy[]>(saved.length ? saved : [EMPTY]);
  const saving = useSaving(KEY, () => save({ data: list }));
  const set = (i: number, change: Partial<Embassy>) =>
    setList(list.map((e, n) => (n === i ? { ...e, ...change } : e)));
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <datalist id="embassy-countries">
        {COUNTRY_KEYS.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {list.map((embassy, i) => {
        const bind = (key: keyof Embassy) => ({
          value: embassy[key],
          onChange: (e: { target: { value: string } }) => set(i, { [key]: e.target.value }),
        });
        return (
          <fieldset key={i} className="surface-card grid gap-4 p-5 sm:grid-cols-2">
            <legend className="sr-only">{embassy.country || "New contact"}</legend>
            <TextField
              label="Patient's country"
              list="embassy-countries"
              required
              maxLength={60}
              {...bind("country")}
            />
            <TextField
              label="Embassy or consulate, and city"
              required
              maxLength={160}
              {...bind("name")}
            />
            <TextField label="Phone" type="tel" maxLength={60} {...bind("phone")} />
            <TextField label="Email" type="email" maxLength={160} {...bind("email")} />
            <TextField label="Note (hours, other numbers)" maxLength={300} {...bind("note")} />
            <Button
              type="button"
              variant="ghost"
              className="h-11 justify-self-start self-end sm:h-9"
              onClick={() => setList(list.filter((_, n) => n !== i))}
            >
              <Trash2 /> Remove
            </Button>
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button className="h-11 sm:h-9" disabled={saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save contacts
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 sm:h-9"
          onClick={() => setList([...list, EMPTY])}
        >
          <Plus /> Add a contact
        </Button>
      </div>
    </form>
  );
}
