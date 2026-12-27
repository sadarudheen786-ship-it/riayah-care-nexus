import { Globe } from "lucide-react";
import { cn } from "@/lib/utils";

/** Three bands: [colour, colour, colour], and what is on top of them. */
type Flag = { bands: [string, string, string]; hoist?: string; wedge?: string; teeth?: number };

const EMIRATES: Flag = { bands: ["#00732f", "#fff", "#000"], hoist: "#e4002b" };
const SAUDI: Flag = { bands: ["#006c35", "#006c35", "#006c35"] };
const FLAGS: Record<string, Flag> = {
  UAE: EMIRATES,
  "United Arab Emirates": EMIRATES,
  KSA: SAUDI,
  "Saudi Arabia": SAUDI,
  Kuwait: { bands: ["#007a3d", "#fff", "#ce1126"], wedge: "#000" },
  Oman: { bands: ["#fff", "#db161b", "#008000"], hoist: "#db161b" },
  Qatar: { bands: ["#8a1538", "#8a1538", "#8a1538"], teeth: 9 },
  Bahrain: { bands: ["#ce1126", "#ce1126", "#ce1126"], teeth: 5 },
  India: { bands: ["#ff9933", "#fff", "#138808"] },
  Germany: { bands: ["#000", "#d00", "#ffce00"] },
};

const teethPath = (n: number) =>
  `M0 0H7${Array.from(
    { length: n },
    (_, i) => `L10 ${((i + 0.5) * 16) / n}L7 ${((i + 1) * 16) / n}`,
  ).join("")}H0Z`;

/** A small drawn flag: Windows shows emoji flags as two letters. Other countries get a globe. */
export function CountryFlag({
  country,
  className,
}: {
  country: string | null | undefined;
  className?: string;
}) {
  const flag = country && Object.hasOwn(FLAGS, country) ? FLAGS[country] : undefined;
  const label = country ?? "Country not known";
  if (!flag) {
    return (
      <Globe
        role="img"
        aria-label={label}
        className={cn("h-4 w-4 shrink-0 text-muted-foreground", className)}
      />
    );
  }
  return (
    <svg
      viewBox="0 0 24 16"
      role="img"
      aria-label={label}
      className={cn(
        "h-3.5 w-[21px] shrink-0 overflow-hidden rounded-[2px] ring-1 ring-black/10",
        className,
      )}
    >
      {flag.bands.map((fill, i) => (
        <rect key={i} y={(i * 16) / 3} width="24" height="5.4" fill={fill} />
      ))}
      {flag.hoist ? <rect width="6" height="16" fill={flag.hoist} /> : null}
      {flag.wedge ? <path d="M0 0L6 5.4V10.7L0 16Z" fill={flag.wedge} /> : null}
      {flag.teeth ? <path d={teethPath(flag.teeth)} fill="#fff" /> : null}
      {country === "India" ? (
        <circle cx="12" cy="8" r="2" fill="none" stroke="#000080" strokeWidth="0.6" />
      ) : null}
      {flag === SAUDI ? <path d="M6 6H18M8 10.5H17" stroke="#fff" strokeWidth="1.2" /> : null}
    </svg>
  );
}
