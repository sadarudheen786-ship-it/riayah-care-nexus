import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronRight, Gift } from "lucide-react";
import { useIsAdmin } from "@/components/leads/lead-action-hooks";
import { getGreetings } from "@/lib/greetings.functions";
import { dateWithYear } from "@/lib/retention";

/** Command Center, admin only: greetings that wait for approval as one batch. */
export function GreetingsToApprove() {
  const isAdmin = useIsAdmin();
  const fetchPage = useServerFn(getGreetings);
  const { data } = useQuery({
    queryKey: ["greetings"],
    queryFn: () => fetchPage(),
    enabled: isAdmin,
    refetchInterval: 60_000,
  });
  const open = data?.batches?.filter((b) => b.status === "draft") ?? [];
  if (!open.length) return null;
  return (
    <section aria-label="Greetings to approve" className="min-w-0 print:hidden">
      <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
        <Gift className="h-[18px] w-[18px]" aria-hidden /> Greetings to approve
      </h2>
      <ul className="surface-card divide-y divide-border px-4">
        {open.map((batch) => (
          <li key={batch.id}>
            <Link
              to="/settings/greetings"
              className="group flex min-h-11 items-center gap-4 py-3 text-sm"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium group-hover:text-primary">{batch.title}</span>
                <span className="text-[13px] text-muted-foreground">
                  {dateWithYear(batch.forDate)} · for{" "}
                  {batch.greetings.filter((g) => g.status === "waiting").length} patients
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
