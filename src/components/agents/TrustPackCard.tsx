import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, RefreshCw, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { MessageDraft, UnsureNote, type Contact } from "@/components/agents/MessageDraft";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import type { CaseWorkspace } from "@/lib/case-workspace.functions";
import { decideTrustPackDraft, listTrustPacks, prepareTrustPack } from "@/lib/trust-pack.functions";
import type { TrustPackItem } from "@/lib/trust-pack.server";

/** Null as long as migration 0023 is missing. */
function useTrustPacks(caseId: string | null) {
  const canManage = useCanManageLeads();
  const fetchPacks = useServerFn(listTrustPacks);
  return useQuery({
    queryKey: ["trust-packs", caseId],
    queryFn: () => fetchPacks({ data: { caseId } }),
    enabled: canManage,
    refetchInterval: 60_000,
  }).data;
}

/** One lead's trust pack: made after a quotation, sent after approval. */
export function TrustPackCard({ ws, contact }: { ws: CaseWorkspace; contact: Contact }) {
  const packs = useTrustPacks(ws.caseId);
  const prepare = useServerFn(prepareTrustPack);
  const preparing = useLeadMutation(() => prepare({ data: { caseId: ws.caseId } }));
  if (!packs || (!packs.length && !ws.quotations.length)) return null;
  const pack = packs[0];
  const draft = pack?.status === "draft" ? pack : null;
  const canPrepare = ws.quotations.length > 0 && !ws.isLost;
  return (
    <section aria-label="Trust pack" className="surface-card min-w-0 space-y-3 p-4">
      <h2 className="flex items-center gap-2 font-medium">
        <ShieldCheck className="h-4 w-4 text-primary" aria-hidden /> Trust pack
      </h2>
      {draft ? <DraftView key={draft.id} pack={draft} contact={contact} /> : null}
      {!draft && pack ? (
        <p className="text-sm">
          {pack.status === "sent" ? "Sent to the patient" : "Skipped"}
          {pack.decidedAt
            ? ` on ${new Date(pack.decidedAt).toLocaleString("en-GB", {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}`
            : ""}
          .
        </p>
      ) : null}
      {!pack ? (
        <p className="text-sm text-muted-foreground">
          A short message about the hospital and the doctor, with photos and reviews. It is prepared
          when the quotation is sent, or now. You approve it before it is sent.
        </p>
      ) : null}
      {canPrepare ? (
        <Button
          variant="outline"
          className="h-11 sm:h-9"
          disabled={preparing.isPending}
          onClick={() => preparing.mutate(undefined)}
        >
          {preparing.isPending ? (
            <Loader2 className="animate-spin" />
          ) : draft ? (
            <RefreshCw />
          ) : (
            <ShieldCheck />
          )}
          {draft ? "Make it again" : pack ? "Prepare a new one" : "Prepare trust pack"}
        </Button>
      ) : null}
    </section>
  );
}

function DraftView({ pack, contact }: { pack: TrustPackItem; contact: Contact }) {
  const decide = useServerFn(decideTrustPackDraft);
  const deciding = useLeadMutation(
    (decision: { kind: "send" | "phone"; text: string } | { kind: "skip" }) =>
      decide({ data: { caseId: pack.caseId, packId: pack.id, decision } }),
  );
  return (
    <div className="space-y-3 text-sm">
      <p className="w-fit rounded-full bg-info/10 px-2.5 py-0.5 text-[13px] font-medium text-info">
        Draft: check and approve
      </p>
      {pack.isUnsure ? <UnsureNote /> : null}
      {pack.missing.length ? (
        <div className="rounded-xl bg-warning-soft p-3 text-warning">
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden /> Missing in RiayahOS
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-6">
            {pack.missing.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="mt-2 text-[13px]">
            Add it on the hospital&apos;s page or in the quotation, then press “Make it again”.
          </p>
        </div>
      ) : null}
      {pack.photos.length ? (
        <div className="space-y-1.5">
          <ul className="grid grid-cols-3 gap-2">
            {pack.photos.map((photo, i) => (
              <li key={i} className="overflow-hidden rounded-xl bg-muted">
                {photo.url ? (
                  <img
                    src={photo.url}
                    alt={`${photo.label}, photo ${i + 1}`}
                    className="aspect-[4/3] w-full object-cover"
                  />
                ) : (
                  <span className="grid aspect-[4/3] place-items-center p-2 text-center text-xs text-muted-foreground">
                    Photo cannot be shown
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="text-[13px] text-muted-foreground">
            {contact.replyUntil
              ? "The photos go out after the text."
              : "Add these photos in WhatsApp yourself."}
          </p>
        </div>
      ) : null}
      <MessageDraft
        key={pack.text}
        id={`trust-pack-${pack.id}`}
        label="Message to the patient"
        text={pack.text}
        contact={contact}
        isPending={deciding.isPending}
        onSend={(text) => deciding.mutate({ kind: "send", text })}
        onSentByPhone={(text) => deciding.mutate({ kind: "phone", text })}
      />
      <Button
        variant="ghost"
        className="h-11 sm:h-9"
        disabled={deciding.isPending}
        onClick={() => deciding.mutate({ kind: "skip" })}
      >
        <X /> Skip
      </Button>
    </div>
  );
}

/** Command Center: trust packs that wait for approval. */
export function TrustPacksList() {
  const packs = useTrustPacks(null);
  if (!packs?.length) return null;
  return (
    <section aria-label="Trust packs to approve" className="min-w-0 print:hidden">
      <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
        <ShieldCheck className="h-[18px] w-[18px]" aria-hidden />
        <span className="flex-1">Trust packs to approve</span>
        <span className="tabular min-w-7 rounded-full bg-surface px-2 py-0.5 text-center text-sm">
          {packs.length}
        </span>
      </h2>
      <ul className="surface-card divide-y divide-border px-4">
        {packs.map((pack) => (
          <li key={pack.id}>
            <Link
              to="/case-workspace/$caseNumber"
              params={{ caseNumber: pack.leadId }}
              className="group flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm"
            >
              <span className="min-w-0 flex-1 basis-48">
                <bdi className="block w-fit max-w-full break-words font-medium group-hover:text-primary">
                  {pack.name}
                </bdi>
                <span className="text-[13px] text-muted-foreground">
                  {pack.leadId}
                  {pack.missing.length ? ` · ${pack.missing.length} things missing` : ""}
                </span>
              </span>
              <span className="rounded-full bg-info/10 px-2.5 py-0.5 text-[13px] font-medium text-info">
                Check and approve
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
