import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Building2, ImageIcon } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Badge } from "@/components/ui/badge";
import { listHospitalProfiles } from "@/lib/hospitals.functions";

export const Route = createFileRoute("/hospitals")({
  head: () => ({
    meta: [
      { title: "Hospitals — RiayahOS" },
      { name: "description", content: "Partner hospital network across Kerala, India." },
      { property: "og:title", content: "Hospitals — RiayahOS" },
      { property: "og:description", content: "Partner hospital network across Kerala, India." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: HospitalsPage,
});

function HospitalsPage() {
  const fetchHospitals = useServerFn(listHospitalProfiles);
  const hospitals = useQuery({
    queryKey: ["hospital-profiles"],
    queryFn: () => fetchHospitals(),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Intelligence"
        title="Hospitals"
        subtitle="Partner hospital profiles. The admin edits them in Settings."
      />
      {hospitals.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : hospitals.error ? (
        <p className="text-sm text-destructive">Could not load hospitals.</p>
      ) : !hospitals.data?.length ? (
        <p className="text-sm text-muted-foreground">No hospitals yet.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {hospitals.data.map((h) => (
            <li key={h.id}>
              <Link
                to="/hospitals/$hospitalId"
                params={{ hospitalId: h.id }}
                className="block h-full rounded-lg border border-border bg-card p-4 transition-colors hover:bg-muted/50"
              >
                <div className="flex items-start gap-3">
                  <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium">{h.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {[h.city, h.country].filter(Boolean).join(", ")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {h.opinionEmail ?? "No email yet"}
                    </p>
                  </div>
                  {h.hasPhoto ? (
                    <ImageIcon
                      className="ml-auto h-4 w-4 shrink-0 text-muted-foreground"
                      aria-label="Has photo"
                    />
                  ) : null}
                </div>
                {h.specialties.length ? (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {h.specialties.slice(0, 5).map((s) => (
                      <Badge key={s} variant="secondary" className="text-[11px]">
                        {s}
                      </Badge>
                    ))}
                    {h.specialties.length > 5 ? (
                      <Badge variant="outline" className="text-[11px]">
                        +{h.specialties.length - 5}
                      </Badge>
                    ) : null}
                  </div>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
