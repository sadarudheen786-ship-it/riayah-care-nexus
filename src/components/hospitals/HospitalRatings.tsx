import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Stars } from "@/components/agents/PulseCard";
import { MOMENT_LABEL } from "@/lib/pulse";
import { getHospitalRating } from "@/lib/pulse.functions";

/** What patients answered at this hospital. Nothing before migration 0024. */
export function HospitalRatings({ hospitalId }: { hospitalId: string }) {
  const fetchRating = useServerFn(getHospitalRating);
  const { data } = useQuery({
    queryKey: ["pulses", "hospital", hospitalId],
    queryFn: () => fetchRating({ data: { hospitalId } }),
  });
  if (!data) return null;
  return (
    <section aria-label="Patient ratings" className="surface-card space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Patient ratings</h2>
        {data.average === null ? null : <Stars rating={data.average} />}
      </div>
      {data.count ? (
        <ul className="divide-y divide-border">
          {data.moments.map((m) => (
            <li
              key={m.moment}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
            >
              <span>{MOMENT_LABEL[m.moment]}</span>
              <span className="tabular text-muted-foreground">
                {m.average === null
                  ? "No ratings yet"
                  : `${m.average} of 5 (${m.count} ${m.count === 1 ? "rating" : "ratings"})`}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">No patient of this hospital gave a rating yet.</p>
      )}
    </section>
  );
}
