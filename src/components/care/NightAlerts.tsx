import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Hospital, Loader2, Phone, Siren } from "lucide-react";
import { useIsAdmin, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { MAX_ATTEMPTS, hospitalLine } from "@/lib/night-alert";
import { listNightAlerts, pressOnIt } from "@/lib/night-alert.functions";
import type { NightAlert } from "@/lib/night-alert.server";
import { StartProtocol } from "./StartProtocol";

/** The emergencies at night that nobody took yet, with the numbers to call. */
export function NightAlerts({ caseId = null }: { caseId?: string | null }) {
  const list = useServerFn(listNightAlerts);
  const { data } = useQuery({
    queryKey: ["night-alerts", caseId],
    queryFn: () => list({ data: { caseId } }),
    refetchInterval: 30_000,
  });
  return data?.map((alert) => <Alert key={alert.id} alert={alert} isInLead={caseId !== null} />);
}

function Alert({ alert, isInLead }: { alert: NightAlert; isInLead: boolean }) {
  const isAdmin = useIsAdmin();
  const press = useServerFn(pressOnIt);
  const pressing = useLeadMutation(() => press({ data: { id: alert.id } }));
  const hospitalPhone = alert.hospital?.emergencyPhone ?? alert.hospital?.phone;
  const at = new Date(alert.createdAt).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
  return (
    <section
      role="alert"
      aria-label={`Emergency at night, ${alert.leadId}`}
      className="space-y-3 rounded-[1.375rem] border-2 border-destructive bg-surface p-4"
    >
      <h2 className="flex items-start gap-2 font-medium text-destructive">
        <Siren className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <span className="min-w-0">
          Emergency at night: <bdi>{alert.name}</bdi> ({alert.leadId})
        </span>
      </h2>
      <div className="space-y-1 text-sm">
        <p>The patient wrote about: {alert.words.join(", ")}</p>
        <p className="font-medium">{hospitalLine(alert.hospital)}</p>
        <p className="text-muted-foreground">
          Since {at} India time. Alert {alert.attempts} of {MAX_ATTEMPTS}. {alert.lastResult}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {isAdmin ? (
          <Button
            variant="destructive"
            className="h-11"
            disabled={pressing.isPending}
            onClick={() => pressing.mutate(undefined)}
          >
            {pressing.isPending ? <Loader2 className="animate-spin" /> : null} I'm on it
          </Button>
        ) : null}
        {alert.phone ? (
          <Button asChild variant="outline" className="h-11">
            <a href={`tel:+${alert.phone}`}>
              <Phone /> Call the patient
            </a>
          </Button>
        ) : null}
        {hospitalPhone ? (
          <Button asChild variant="outline" className="h-11">
            <a href={`tel:${hospitalPhone.replace(/[^\d+]/g, "")}`}>
              <Hospital /> Call the hospital
            </a>
          </Button>
        ) : null}
        {isInLead ? null : (
          <Button asChild variant="ghost" className="h-11">
            <Link to="/case-workspace/$caseNumber" params={{ caseNumber: alert.leadId }}>
              Open workspace
            </Link>
          </Button>
        )}
        <StartProtocol caseId={alert.caseId} from="alert" />
      </div>
    </section>
  );
}
