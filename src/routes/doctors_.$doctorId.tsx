import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/common/PageHeader";
import { Widget } from "@/components/common/Widget";
import { DoctorAvatar } from "@/components/doctors/DoctorAvatar";
import { OpinionList } from "@/components/doctors/OpinionList";
import { Button } from "@/components/ui/button";
import { getDoctor } from "@/lib/doctors.functions";
import { requireLeadManager } from "@/lib/require-lead-manager";

export const Route = createFileRoute("/doctors_/$doctorId")({
  beforeLoad: requireLeadManager,
  head: () => ({ meta: [{ title: "Doctor — RiayahOS" }] }),
  component: DoctorPage,
});

function DoctorPage() {
  const { doctorId } = Route.useParams();
  const fetchDoctor = useServerFn(getDoctor);
  const query = useQuery({
    queryKey: ["doctor", doctorId],
    queryFn: () => fetchDoctor({ data: { id: doctorId } }),
  });
  if (query.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const back = (
    <Button asChild variant="outline" size="sm">
      <Link to="/doctors">All doctors</Link>
    </Button>
  );
  if (query.error || !query.data) {
    return (
      <div className="space-y-4">
        <PageHeader eyebrow="Doctor" title="Doctor" actions={back} />
        <p className="text-sm text-destructive">This doctor could not be loaded.</p>
      </div>
    );
  }
  const { profile, opinions, hospitalLeads } = query.data;
  const counts = [
    ["Patients answered", opinions.length],
    ["Gave a plan or cost", opinions.filter((o) => o.plan || o.cost).length],
    ["Asked for more", opinions.filter((o) => o.questions.length).length],
  ] as const;

  return (
    <div className="space-y-6">
      <PageHeader
        className="grid-cols-1"
        eyebrow="Doctor"
        title={profile.name}
        subtitle={[profile.specialty, profile.hospital].filter(Boolean).join(", ")}
        actions={back}
      />
      <section className="surface-card flex flex-wrap items-center gap-x-8 gap-y-4 p-5 text-sm">
        <DoctorAvatar photoUrl={profile.photoUrl} />
        <div className="space-y-1">
          {profile.years ? <p>{profile.years} years of experience</p> : null}
          {profile.languages.length ? <p>Speaks {profile.languages.join(", ")}</p> : null}
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          {counts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-display text-xl font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <p className="text-sm text-muted-foreground">
        You sent {hospitalLeads.sent} {hospitalLeads.sent === 1 ? "patient" : "patients"} to{" "}
        {profile.hospital ?? "this hospital"} by email, and it answered for {hospitalLeads.answered}
        . The hospital chooses the doctor.
      </p>
      <Widget title="Answers" description="Newest first.">
        {opinions.length ? (
          <OpinionList opinions={opinions} />
        ) : (
          <p className="text-sm text-muted-foreground">No answers yet.</p>
        )}
      </Widget>
    </div>
  );
}
