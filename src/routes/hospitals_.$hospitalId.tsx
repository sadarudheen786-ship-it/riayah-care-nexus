import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Handshake, Pencil } from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { HospitalProfileView } from "@/components/hospitals/HospitalProfileView";
import { HospitalRatings } from "@/components/hospitals/HospitalRatings";
import { getHospitalProfile } from "@/lib/hospitals.functions";
import { getMyProfile } from "@/lib/me.functions";

export const Route = createFileRoute("/hospitals_/$hospitalId")({
  head: () => ({
    meta: [
      { title: "Hospital profile — RiayahOS" },
      { name: "description", content: "Partner hospital profile." },
    ],
  }),
  component: HospitalProfilePage,
});

function HospitalProfilePage() {
  const { hospitalId } = Route.useParams();
  const fetchHospital = useServerFn(getHospitalProfile);
  const fetchProfile = useServerFn(getMyProfile);
  const hospital = useQuery({
    queryKey: ["hospital-profile", hospitalId],
    queryFn: () => fetchHospital({ data: { id: hospitalId } }),
    // Photo links are signed for an hour; refresh well before that.
    staleTime: 30 * 60_000,
  });
  const me = useQuery({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
    staleTime: 5 * 60_000,
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Hospital profile"
        title={hospital.data?.name ?? "Hospital"}
        actions={
          <>
            <Button asChild variant="ghost" size="sm">
              <Link to="/hospitals">
                <ArrowLeft className="mr-1 h-4 w-4" /> All hospitals
              </Link>
            </Button>
            {me.data?.isAdmin ? (
              <>
                <Button asChild variant="outline" size="sm">
                  <Link to="/hospitals/$hospitalId/negotiation" params={{ hospitalId }}>
                    <Handshake className="mr-1 h-4 w-4" /> Negotiation pack
                  </Link>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <Link to="/settings/hospitals/$hospitalId" params={{ hospitalId }}>
                    <Pencil className="mr-1 h-4 w-4" /> Edit
                  </Link>
                </Button>
              </>
            ) : null}
          </>
        }
      />
      {hospital.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : hospital.error || !hospital.data ? (
        <p className="text-sm text-destructive">
          {hospital.error instanceof Error ? hospital.error.message : "Hospital not found."}
        </p>
      ) : (
        <>
          <HospitalRatings hospitalId={hospitalId} />
          <HospitalProfileView hospital={hospital.data} />
        </>
      )}
    </div>
  );
}
