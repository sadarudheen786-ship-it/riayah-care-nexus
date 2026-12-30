import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Widget } from "@/components/common/Widget";
import { TextField } from "@/components/finance/fields";
import { NegotiationDocument } from "@/components/hospitals/NegotiationDocument";
import { QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { Button } from "@/components/ui/button";
import { useSaving } from "@/hooks/use-saving";
import { addDays, indiaDate } from "@/lib/india-week";
import { getMyProfile } from "@/lib/me.functions";
import type { Pack } from "@/lib/negotiation";
import { getPack, makePackPdf, saveMarket } from "@/lib/negotiation.functions";

export const Route = createFileRoute("/hospitals_/$hospitalId_/negotiation")({
  // Admin only, because it shows money: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Negotiation pack — RiayahOS" },
      { name: "description", content: "Our numbers with one hospital." },
    ],
    links: [QUOTATION_FONTS],
  }),
  component: NegotiationPage,
});

const PERIODS = [
  { label: "3 months", days: 91 },
  { label: "6 months", days: 182 },
  { label: "12 months", days: 365 },
];

function NegotiationPage() {
  const { hospitalId } = Route.useParams();
  const load = useServerFn(getPack);
  const makePdf = useServerFn(makePackPdf);
  const today = indiaDate(new Date());
  const [period, setPeriod] = useState({ from: addDays(today, 1 - PERIODS[1].days), to: today });
  const isValid = Boolean(period.from && period.to) && period.from <= period.to;
  const { data, error } = useQuery({
    queryKey: ["negotiation", hospitalId, period.from, period.to],
    queryFn: () => load({ data: { hospitalId, ...period } }),
    enabled: isValid,
  });
  const downloading = useMutation({
    mutationFn: async (pack: Pack) => {
      const { base64 } = await makePdf({ data: { hospitalId, from: pack.from, to: pack.to } });
      const link = document.createElement("a");
      link.href = `data:application/pdf;base64,${base64}`;
      link.download = `Negotiation-pack-${pack.hospital.replace(/[^\p{L}\p{N}]+/gu, "-")}-${pack.to}.pdf`;
      link.click();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        eyebrow="Only for the admin"
        title="Negotiation pack"
        subtitle={data ? data.hospital : "Our numbers with this hospital."}
        actions={
          <>
            <Button asChild variant="ghost" size="sm" className="h-11 sm:h-9">
              <Link to="/hospitals/$hospitalId" params={{ hospitalId }}>
                <ArrowLeft /> Hospital
              </Link>
            </Button>
            <Button
              size="sm"
              className="h-11 sm:h-9"
              disabled={!data || !isValid || downloading.isPending}
              onClick={() => data && downloading.mutate(data)}
            >
              {downloading.isPending ? <Loader2 className="animate-spin" /> : <Download />}
              {downloading.isPending ? "Making the PDF…" : "Download PDF"}
            </Button>
          </>
        }
      />
      <section aria-label="Period" className="surface-card flex flex-wrap items-end gap-4 p-5">
        <TextField
          label="From"
          type="date"
          max={today}
          value={period.from}
          onChange={(e) => setPeriod({ ...period, from: e.target.value })}
        />
        <TextField
          label="To"
          type="date"
          max={today}
          value={period.to}
          onChange={(e) => setPeriod({ ...period, to: e.target.value })}
        />
        <div className="flex flex-wrap gap-2">
          {PERIODS.map(({ label, days }) => (
            <Button
              key={label}
              variant="outline"
              size="sm"
              className="h-11 sm:h-9"
              onClick={() => setPeriod({ from: addDays(today, 1 - days), to: today })}
            >
              {label}
            </Button>
          ))}
        </div>
      </section>
      {!isValid ? (
        <p className="text-sm text-muted-foreground">
          Choose two dates. The first one must come before the last one.
        </p>
      ) : !data ? (
        <PageState error={error} />
      ) : (
        <>
          <div className="inv-screen !p-0">
            <NegotiationDocument pack={data} />
          </div>
          <MarketForm
            key={`${data.share?.patientsPerYear}-${data.share?.source}`}
            hospitalId={hospitalId}
            share={data.share}
          />
        </>
      )}
    </div>
  );
}

function MarketForm({ hospitalId, share }: { hospitalId: string; share: Pack["share"] }) {
  const save = useServerFn(saveMarket);
  const [patients, setPatients] = useState(share ? String(share.patientsPerYear) : "");
  const [source, setSource] = useState(share?.source ?? "");
  const saving = useSaving(["negotiation", hospitalId], () =>
    save({
      data: { hospitalId, patientsPerYear: patients.trim() ? Number(patients) : null, source },
    }),
  );
  return (
    <Widget
      title="Our share of their patients from abroad"
      description="If you know how many patients from abroad they treat in a year, write it here."
    >
      <form
        className="grid items-end gap-4 sm:grid-cols-[1fr_2fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          saving.mutate();
        }}
      >
        <TextField
          label="Patients a year"
          type="number"
          inputMode="numeric"
          min="1"
          step="1"
          placeholder="Not known"
          value={patients}
          onChange={(e) => setPatients(e.target.value)}
        />
        <TextField
          label="Where the number is from"
          maxLength={200}
          placeholder="For example: their annual report"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
        <Button className="h-11 sm:h-9" disabled={saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
        </Button>
      </form>
    </Widget>
  );
}
