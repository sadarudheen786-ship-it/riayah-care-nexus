import { Link, useRouterState } from "@tanstack/react-router";
import { FileText, Menu, Radar, UserPlus, Users } from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { label: "Today", to: "/command-center", icon: Radar },
  { label: "Leads", to: "/leads", icon: UserPlus },
  { label: "Patients", to: "/patients", icon: Users },
  { label: "Quotes", to: "/quotations", icon: FileText },
] as const;

const ITEM = "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-2xl text-xs";

/** The main pages under the thumb on a phone; "More" opens the whole menu. */
export function PhoneDock({ onMore }: { onMore: () => void }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <nav
      aria-label="Main pages"
      className="fixed inset-x-2.5 bottom-[calc(0.625rem+env(safe-area-inset-bottom))] z-30 grid grid-cols-5 rounded-3xl bg-hero p-1.5 text-hero-muted shadow-lg lg:hidden print:hidden"
    >
      {ITEMS.map(({ label, to, icon: Icon }) => {
        // A patient's workspace belongs to the leads.
        const isHere =
          pathname.startsWith(to) || (to === "/leads" && pathname.startsWith("/case-workspace"));
        return (
          <Link
            key={to}
            to={to}
            aria-current={isHere ? "page" : undefined}
            className={cn(ITEM, isHere && "bg-accent font-medium text-accent-foreground")}
          >
            <Icon className="h-5 w-5" aria-hidden />
            {label}
          </Link>
        );
      })}
      <button type="button" className={ITEM} onClick={onMore}>
        <Menu className="h-5 w-5" aria-hidden />
        More
      </button>
    </nav>
  );
}
