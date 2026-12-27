import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { listHospitalProfiles } from "@/lib/hospitals.functions";

/** Chooses one of the company's hospitals. */
export function HospitalSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hospitalId: string) => void;
}) {
  const fetchHospitals = useServerFn(listHospitalProfiles);
  const hospitals = useQuery({
    queryKey: ["hospital-profiles"],
    queryFn: () => fetchHospitals(),
    staleTime: 5 * 60_000,
  });
  return (
    <>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label} disabled={!hospitals.data}>
          <SelectValue placeholder={hospitals.isLoading ? "Loading…" : "Choose a hospital"} />
        </SelectTrigger>
        <SelectContent>
          {(hospitals.data ?? []).map((hospital) => (
            <SelectItem key={hospital.id} value={hospital.id}>
              {[hospital.name, hospital.city].filter(Boolean).join(", ")}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {hospitals.error ? (
        <p className="mt-2 text-sm text-destructive">
          Could not load the hospitals. Reload the page.
        </p>
      ) : null}
    </>
  );
}
