import { Link } from "@tanstack/react-router";
import { Badge } from "@/components/ui/badge";
import { daysText, spanText, type PastOpinion } from "@/lib/doctor-opinions";

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Doctors' answers on earlier leads, one block per lead. */
export function OpinionList({
  opinions,
  showDoctor = false,
}: {
  opinions: PastOpinion[];
  showDoctor?: boolean;
}) {
  return (
    <ul className="divide-y divide-border">
      {opinions.map((opinion) => {
        const facts = [
          ["Plan", opinion.plan],
          ["Cost", opinion.cost && `${opinion.cost.currency} ${spanText(opinion.cost)}`],
          ["In hospital", opinion.hospitalDays && daysText(opinion.hospitalDays)],
          ["In India", opinion.indiaDays && daysText(opinion.indiaDays)],
        ].filter(([, value]) => value);
        return (
          <li key={opinion.id} className="space-y-2 py-4 text-sm first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium">{opinion.condition || "Condition not written"}</span>
              <Badge variant="outline">{opinion.isChecked ? "Checked" : "Read by AI"}</Badge>
              <span className="text-muted-foreground">{shortDate(opinion.answeredAt)}</span>
              <Link
                to="/case-workspace/$caseNumber"
                params={{ caseNumber: opinion.leadId }}
                className="text-primary underline-offset-4 hover:underline"
              >
                Open lead {opinion.leadId}
              </Link>
            </div>
            {showDoctor ? (
              <p className="text-muted-foreground">
                {opinion.doctor ? (
                  <Link
                    to="/doctors/$doctorId"
                    params={{ doctorId: opinion.doctor.id }}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {opinion.doctor.name}
                  </Link>
                ) : (
                  "Doctor not named"
                )}
                , {opinion.hospital}
              </p>
            ) : null}
            {facts.length ? (
              <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-1">
                {facts.map(([label, value]) => (
                  <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {opinion.questions.length ? (
              <div>
                <p className="text-muted-foreground">The doctor asked</p>
                <ul className="list-disc pl-5">
                  {opinion.questions.map((question, index) => (
                    <li key={index}>{question}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
