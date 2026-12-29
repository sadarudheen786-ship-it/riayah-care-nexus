import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Widget } from "@/components/common/Widget";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  SERVICE_KEYS,
  monthlyScores,
  percentOf,
  serviceLabel,
  type ServiceScore,
} from "@/lib/services";
import { getServiceScores } from "@/lib/services.functions";

const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** On the funnel page: how many of the promised services patients got. */
export function ServiceScores({ period }: { period: { from: string; to: string } }) {
  const fetchScores = useServerFn(getServiceScores);
  const { data, error } = useQuery({
    queryKey: ["services", "scores", period],
    queryFn: () => fetchScores({ data: period }),
  });
  if (error) {
    return <p className="text-sm text-destructive">The service scores could not be loaded.</p>;
  }
  if (!data) return null;
  const months = monthlyScores(data);
  const patients = [...data].sort(
    (a, b) =>
      Number(b.completedAt !== null) - Number(a.completedAt !== null) || a.delivered - b.delivered,
  );
  return (
    <Widget
      title="Promised services"
      description={`How many of the ${SERVICE_KEYS.length} services from the quotation patients got. Completed journeys count in this period by the day they were completed; country, ad and coordinator are not used here.`}
    >
      <div className="space-y-6">
        <div>
          <h3 className="mb-2 text-sm font-medium">By month, completed journeys</h3>
          {months.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead className="text-right">Patients</TableHead>
                  <TableHead className="text-right">Service score</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {months.map((m) => (
                  <TableRow key={m.month}>
                    <TableCell className="font-medium">{monthName(m.month)}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.patients}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.percent}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">
              No journey was completed in this period.
            </p>
          )}
        </div>
        <div>
          <h3 className="mb-2 text-sm font-medium">By patient</h3>
          {patients.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-40">Patient</TableHead>
                  <TableHead className="min-w-32">Step</TableHead>
                  <TableHead className="text-right">Service score</TableHead>
                  <TableHead className="min-w-56">Not ticked</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {patients.map((p) => (
                  <Patient key={p.caseId} score={p} />
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">No confirmed patients yet.</p>
          )}
        </div>
      </div>
    </Widget>
  );
}

function Patient({ score }: { score: ServiceScore }) {
  return (
    <TableRow>
      <TableCell>
        <Link
          to="/case-workspace/$caseNumber"
          params={{ caseNumber: score.leadId }}
          className="font-medium text-primary underline-offset-2 hover:underline"
        >
          <bdi>{score.name}</bdi>
        </Link>
        <span className="block text-[13px] text-muted-foreground">{score.leadId}</span>
      </TableCell>
      <TableCell>{score.stageLabel}</TableCell>
      <TableCell className="whitespace-nowrap text-right tabular-nums">
        {score.delivered} of {SERVICE_KEYS.length} ({percentOf(score.delivered)}%)
      </TableCell>
      <TableCell className="text-[13px] text-muted-foreground">
        {score.missing.length ? score.missing.map(serviceLabel).join(", ") : "Everything delivered"}
      </TableCell>
    </TableRow>
  );
}
