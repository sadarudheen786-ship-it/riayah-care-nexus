import { CountryFlag } from "./CountryFlag";
import { cn } from "@/lib/utils";

/** "FA" for Fahad Al Otaibi; one letter for an Arabic name, because its letters join. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  if (/[\u0600-\u06ff]/.test(name)) return words[0]?.[0] ?? "";
  return words
    .slice(0, 2)
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase();
}

/** The patient's initials in a circle; pass `country` (null: not known) to add the flag. */
export function PatientAvatar({
  name,
  country,
  className,
}: {
  name: string;
  country?: string | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary font-medium text-secondary-foreground",
        className,
      )}
    >
      <span aria-hidden>{initials(name)}</span>
      {country ? (
        <CountryFlag country={country} className="absolute -right-1.5 bottom-0 ring-2 ring-white" />
      ) : null}
    </span>
  );
}
