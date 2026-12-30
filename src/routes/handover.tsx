import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ClipboardList, Loader2, Siren } from "lucide-react";
import { ListFilter } from "@/components/common/ListFilter";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { useIsAdmin } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { useSaving } from "@/hooks/use-saving";
import { NEEDS_CARE_MIGRATION } from "@/lib/arrival";
import { isQuiet, type HandoverPatient } from "@/lib/handover";
import { getHandover, makeHandoverNow } from "@/lib/handover.functions";
import { shortDate } from "@/lib/india-week";

export const Route = createFileRoute("/handover")({
  head: () => ({
    meta: [
      { title: "Handover — RiayahOS" },
      { name: "description", content: "What happened today, what is pending, what is urgent." },
    ],
  }),
  component: HandoverRoute,
});

const KEY = ["handover"];

function HandoverRoute() {
  const isAdmin = useIsAdmin();
  const fetchHandover = useServerFn(getHandover);
  const make = useServerFn(makeHandoverNow);
  const [date, setDate] = useState<string | null>(null);
  const [staff, setStaff] = useState<string | null>(null);
  const { data, error, isPending } = useQuery({
    queryKey: [...KEY, date],
    queryFn: () => fetchHandover({ data: { date } }),
  });
  const making = useSaving(KEY, () => make());
  const sections = data?.sections.filter((s) => staff === null || s.key === staff) ?? [];
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Patients"
        title="Handover"
        subtitle="Made every day at 19:00 India time: what happened, what is pending, and what is urgent tomorrow."
        actions={
          isAdmin ? (
            <Button
              variant="outline"
              className="h-11 sm:h-9"
              disabled={making.isPending}
              title="Makes today's handover again and emails it"
              onClick={() => making.mutate()}
            >
              {making.isPending ? <Loader2 className="animate-spin" /> : <ClipboardList />} Make and
              send now
            </Button>
          ) : null
        }
      />
      {isPending || error ? (
        <PageState error={error} />
      ) : !data ? (
        <p className="text-sm text-muted-foreground">{NEEDS_CARE_MIGRATION}</p>
      ) : !data.date ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">
          No handover yet. The first one is made at 19:00 India time, for the patients you
          coordinate.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            <ListFilter
              label="Day"
              every="Latest"
              value={date}
              onChange={setDate}
              choices={data.dates.map((d) => ({ value: d, label: shortDate(d) }))}
            />
            {data.sections.length > 1 ? (
              <ListFilter
                label="Staff"
                every="Everyone"
                value={staff}
                onChange={setStaff}
                choices={data.sections.map((s) => ({ value: s.key, label: s.staffName }))}
              />
            ) : null}
          </div>
          {sections.length ? (
            sections.map((s) => {
              const quiet = s.patients.filter(isQuiet);
              return (
                <section key={s.key} aria-label={s.staffName} className="space-y-3">
                  <h2 className="flex flex-wrap items-baseline gap-2 px-1.5 font-medium">
                    <bdi>{s.staffName}</bdi>
                    <span className="text-[13px] font-normal text-muted-foreground">
                      {shortDate(data.date!)}: {s.patients.length}{" "}
                      {s.patients.length === 1 ? "patient" : "patients"}, made at{" "}
                      {new Date(s.madeAt).toLocaleTimeString("en-GB", {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: "Asia/Kolkata",
                      })}{" "}
                      India time
                    </span>
                  </h2>
                  <ul className="grid items-start gap-3 lg:grid-cols-2">
                    {s.patients
                      .filter((p) => !isQuiet(p))
                      .map((p) => (
                        <Patient key={p.caseId} patient={p} />
                      ))}
                  </ul>
                  {quiet.length ? (
                    <div className="surface-card p-4 text-sm">
                      <p className="font-medium">Nothing new today</p>
                      <ul className="mt-1 divide-y divide-border">
                        {quiet.map((p) => (
                          <li key={p.caseId} className="py-2">
                            <Name patient={p} />
                            <p className="text-[13px] text-muted-foreground">{p.next}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </section>
              );
            })
          ) : (
            <p className="text-sm text-muted-foreground">This person had no active patients.</p>
          )}
        </>
      )}
    </div>
  );
}

function Name({ patient: p }: { patient: HandoverPatient }) {
  return (
    <Link
      to="/case-workspace/$caseNumber"
      params={{ caseNumber: p.leadId }}
      className="inline-flex min-h-11 flex-wrap items-center gap-x-2 font-medium hover:text-primary sm:min-h-0"
    >
      <bdi className="break-words">{p.name}</bdi>
      <span className="text-[13px] font-normal text-muted-foreground">
        {p.leadId}, {p.stage}
      </span>
    </Link>
  );
}

function Patient({ patient: p }: { patient: HandoverPatient }) {
  return (
    <li className="surface-card min-w-0 space-y-3 p-4 text-sm">
      <Name patient={p} />
      {p.tomorrow.length ? (
        <div className="rounded-xl bg-destructive/10 p-3">
          <h3 className="flex items-center gap-1.5 font-medium text-destructive">
            <Siren className="h-4 w-4" aria-hidden /> Urgent tomorrow
          </h3>
          <Lines lines={p.tomorrow} />
        </div>
      ) : null}
      {p.happened.length ? (
        <div>
          <h3 className="font-medium">Today</h3>
          <Lines lines={p.happened} />
        </div>
      ) : null}
      <div>
        <h3 className="font-medium">Pending</h3>
        <Lines lines={[...p.pending, `Next step: ${p.next}`]} />
      </div>
    </li>
  );
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <ul className="mt-1 list-disc space-y-0.5 pl-5">
      {lines.map((line, i) => (
        <li key={i} className="break-words" dir="auto">
          {line}
        </li>
      ))}
    </ul>
  );
}
