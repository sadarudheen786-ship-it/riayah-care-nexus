import { useId, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Copy, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { HospitalSelect } from "@/components/quotation/HospitalSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dismissHospitalIdProposal, saveHospitalPatientId } from "@/lib/case-journey.functions";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";

type Known = { hospitalId: string; hospitalName: string; uhid: string; ipNumber: string | null };

/** The number a hospital gave the patient, in any format, with the IP number once admitted. */
export function HospitalIdForm({
  caseId,
  known,
  onDone,
}: {
  caseId: string;
  known?: Known;
  onDone?: () => void;
}) {
  const save = useServerFn(saveHospitalPatientId);
  const id = useId();
  const [hospitalId, setHospitalId] = useState(known?.hospitalId ?? "");
  const [uhid, setUhid] = useState(known?.uhid ?? "");
  const [ipNumber, setIpNumber] = useState(known?.ipNumber ?? "");
  const mutation = useLeadMutation(
    () => save({ data: { caseId, hospitalId, uhid, ipNumber } }),
    onDone,
  );
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate(undefined);
      }}
    >
      <div className="w-56 space-y-1">
        <Label className="text-xs">Hospital</Label>
        {known ? (
          <p className="flex h-9 items-center text-sm font-medium">{known.hospitalName}</p>
        ) : (
          <HospitalSelect label="Hospital" value={hospitalId} onChange={setHospitalId} />
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-uhid`} className="text-xs">
          UHID / MRN
        </Label>
        <Input
          id={`${id}-uhid`}
          className="h-9 w-40"
          maxLength={60}
          value={uhid}
          onChange={(e) => setUhid(e.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-ip`} className="text-xs">
          IP number (if admitted)
        </Label>
        <Input
          id={`${id}-ip`}
          className="h-9 w-40"
          maxLength={60}
          value={ipNumber}
          onChange={(e) => setIpNumber(e.target.value)}
        />
      </div>
      <Button
        type="submit"
        size="sm"
        className="h-9"
        disabled={!hospitalId || !uhid.trim() || mutation.isPending}
      >
        {mutation.isPending ? "Saving…" : "Save"}
      </Button>
      {onDone ? (
        <Button type="button" size="sm" variant="ghost" className="h-9" onClick={onDone}>
          Cancel
        </Button>
      ) : null}
    </form>
  );
}

function IdText({ label, value }: { label: string; value: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied.`);
    } catch {
      toast.error("Could not copy. Select the number and copy it yourself.");
    }
  };
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-muted-foreground">{label}:</span>
      <span className="font-mono font-medium text-foreground">{value}</span>
      <Button
        size="icon"
        variant="ghost"
        className="h-7 w-7"
        aria-label={`Copy ${label}`}
        onClick={() => void copy()}
      >
        <Copy className="h-3.5 w-3.5" />
      </Button>
    </span>
  );
}

/** The patient's numbers at each hospital, under the page title. */
export function HospitalIds({ ws }: { ws: CaseWorkspace }) {
  const canManage = useCanManageLeads();
  const dismiss = useServerFn(dismissHospitalIdProposal);
  const save = useServerFn(saveHospitalPatientId);
  const [editing, setEditing] = useState<string | null>(null);
  const confirmMutation = useLeadMutation((found: Known) =>
    save({
      data: {
        caseId: ws.caseId,
        hospitalId: found.hospitalId,
        uhid: found.uhid,
        // A number that is already saved stays when the hospital's letter has none.
        ipNumber:
          found.ipNumber ??
          ws.hospitalIds.find((k) => k.hospitalId === found.hospitalId)?.ipNumber ??
          "",
      },
    }),
  );
  const dismissMutation = useLeadMutation((id: string) => dismiss({ data: { id } }));
  const isBusy = confirmMutation.isPending || dismissMutation.isPending;
  const close = () => setEditing(null);
  // Until migration 0019 is applied there is nowhere to save a number.
  if (!ws.journey) return null;

  return (
    <div className="space-y-2 text-sm print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        {ws.hospitalIds.map((known) => (
          <span
            key={known.id}
            className="inline-flex flex-wrap items-center gap-x-3 rounded-md border border-border bg-card py-0.5 pl-3 pr-1"
          >
            <IdText label={`${known.hospitalName} UHID`} value={known.uhid} />
            {known.ipNumber ? <IdText label="IP" value={known.ipNumber} /> : null}
            {canManage ? (
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                aria-label={`Edit ${known.hospitalName} UHID`}
                onClick={() => setEditing(known.id)}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            ) : null}
          </span>
        ))}
        {canManage && editing !== "new" ? (
          <Button size="sm" variant="ghost" onClick={() => setEditing("new")}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Add hospital UHID
          </Button>
        ) : null}
      </div>
      {editing ? (
        <HospitalIdForm
          key={editing}
          caseId={ws.caseId}
          known={ws.hospitalIds.find((k) => k.id === editing)}
          onDone={close}
        />
      ) : null}
      {canManage
        ? ws.proposedIds.map((found) => (
            <div
              key={found.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2"
            >
              <p className="min-w-0 flex-1 basis-60">
                The AI found a number in the hospital&apos;s papers:{" "}
                <strong>
                  {found.hospitalName} UHID {found.uhid}
                  {found.ipNumber ? `, IP ${found.ipNumber}` : ""}
                </strong>
                . Is it right?
              </p>
              <Button size="sm" disabled={isBusy} onClick={() => confirmMutation.mutate(found)}>
                Yes, save it
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={isBusy}
                onClick={() => dismissMutation.mutate(found.id)}
              >
                Ignore
              </Button>
            </div>
          ))
        : null}
    </div>
  );
}
