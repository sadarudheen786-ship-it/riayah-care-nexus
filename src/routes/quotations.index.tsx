import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/common/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { listQuotations } from "@/lib/quotations.functions";
import { requireLeadManager } from "@/lib/require-lead-manager";

export const Route = createFileRoute("/quotations/")({
  beforeLoad: requireLeadManager,
  head: () => ({
    meta: [
      { title: "Quotations — RiayahOS" },
      { name: "description", content: "Patient quotations and their hospitals." },
    ],
  }),
  component: QuotationsPage,
});

function QuotationsPage() {
  const fetchQuotations = useServerFn(listQuotations);
  const quotations = useQuery({ queryKey: ["quotations"], queryFn: () => fetchQuotations() });
  const items = quotations.data?.items ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        className="grid-cols-1"
        eyebrow="Operations"
        title="Quotations"
        subtitle="When a hospital replies by email, its quotation appears here for you to check. To make one yourself, open the lead."
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link to="/quotations/preview">See the sample</Link>
            </Button>
            <Button asChild size="sm">
              <Link to="/leads">Go to leads</Link>
            </Button>
          </>
        }
      />
      {quotations.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : quotations.error ? (
        <p className="text-sm text-destructive">Could not load the quotations. Reload the page.</p>
      ) : !quotations.data?.ready ? (
        <p className="rounded-lg border border-warning/30 bg-warning-soft p-4 text-sm">
          Quotations work once migration 0016 (patient quotations) is applied in Supabase.
        </p>
      ) : !items.length ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          No quotations yet.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                to="/case-workspace/$caseNumber"
                params={{ caseNumber: item.leadId }}
                search={{ tab: "quotation", quotation: item.id }}
                className="grid gap-1 px-4 py-3 text-sm hover:bg-muted/50 sm:grid-cols-[10rem_1fr_1fr_auto] sm:items-baseline sm:gap-4"
              >
                <span className="font-medium text-primary">{item.number}</span>
                <span>
                  {item.patientName || "No name yet"}{" "}
                  <span className="text-muted-foreground">{item.leadId}</span>
                </span>
                <span className="text-muted-foreground">
                  {item.hospitals.join(", ") || "No hospital yet"}
                  {item.isUnchecked ? <Badge className="ml-2">Ready to check</Badge> : null}
                </span>
                <span className="text-muted-foreground">
                  {new Date(item.updatedAt).toLocaleDateString("en-GB", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
