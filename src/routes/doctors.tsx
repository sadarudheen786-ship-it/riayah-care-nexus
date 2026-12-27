import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/common/PageHeader";
import { DoctorAvatar } from "@/components/doctors/DoctorAvatar";
import { shortDate } from "@/components/doctors/OpinionList";
import { Input } from "@/components/ui/input";
import { listDoctors } from "@/lib/doctors.functions";
import { requireLeadManager } from "@/lib/require-lead-manager";

export const Route = createFileRoute("/doctors")({
  beforeLoad: requireLeadManager,
  head: () => ({
    meta: [
      { title: "Doctors — RiayahOS" },
      { name: "description", content: "Doctors who answered, and what they answered." },
    ],
  }),
  component: DoctorsPage,
});

function DoctorsPage() {
  const fetchDoctors = useServerFn(listDoctors);
  const query = useQuery({ queryKey: ["doctors"], queryFn: () => fetchDoctors() });
  const [search, setSearch] = useState("");
  const doctors = query.data?.doctors ?? [];
  const wanted = search.trim().toLowerCase();
  const shown = doctors.filter((doctor) =>
    [doctor.name, doctor.specialty, doctor.hospital, ...doctor.conditions]
      .join(" ")
      .toLowerCase()
      .includes(wanted),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        className="grid-cols-1"
        eyebrow="Intelligence"
        title="Doctors"
        subtitle="Doctors are added by themselves when a hospital's reply names them."
      />
      {query.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : query.error ? (
        <p className="text-sm text-destructive">Could not load the doctors. Reload the page.</p>
      ) : !query.data?.ready ? (
        <p className="rounded-lg border border-warning/30 bg-warning-soft p-4 text-sm">
          This page works once migration 0018 (doctor opinions) is applied in Supabase.
        </p>
      ) : !doctors.length ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          No doctors yet. The first one appears after a hospital replies with a doctor&apos;s name.
        </p>
      ) : (
        <>
          <Input
            type="search"
            aria-label="Search doctors"
            placeholder="Doctor, hospital or condition"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-sm"
          />
          {shown.length ? (
            <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {shown.map((doctor) => (
                <li key={doctor.id}>
                  <Link
                    to="/doctors/$doctorId"
                    params={{ doctorId: doctor.id }}
                    className="surface-card flex h-full gap-4 p-4 text-sm hover:bg-muted/50"
                  >
                    <DoctorAvatar photoUrl={doctor.photoUrl} />
                    <span className="min-w-0 space-y-1">
                      <span className="block font-medium">{doctor.name}</span>
                      <span className="block text-muted-foreground">
                        {[doctor.specialty, doctor.hospital].filter(Boolean).join(", ")}
                      </span>
                      <span className="block">
                        Answered for{" "}
                        {doctor.patients === 1 ? "1 patient" : `${doctor.patients} patients`}
                        {doctor.withQuestions ? `, asked for more in ${doctor.withQuestions}` : ""}
                      </span>
                      <span className="block text-muted-foreground">
                        Last answer {shortDate(doctor.lastAnswerAt)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No doctor matches this search.</p>
          )}
        </>
      )}
    </div>
  );
}
