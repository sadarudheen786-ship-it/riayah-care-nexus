import { createFileRoute, redirect } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Building2, Check, Loader2, Mail, MessageCircle, Send, Stethoscope } from "lucide-react";
import { BrandNotes } from "@/components/common/BrandNotes";
import { CopyButton } from "@/components/common/CopyButton";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { SelectField, TextField } from "@/components/finance/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSaving } from "@/hooks/use-saving";
import {
  NEEDS_PARTNERS_MIGRATION,
  PARTNER_STATUS,
  PARTNER_STATUS_KEYS,
  type PartnerStatus,
} from "@/lib/clinic-partners";
import {
  approveClinicMessage,
  getClinicPartners,
  saveClinicPartner,
} from "@/lib/clinic-partners.functions";
import type { Partner } from "@/lib/clinic-partners.server";
import { indiaDate, shortDate } from "@/lib/india-week";
import { getMyProfile } from "@/lib/me.functions";
import { whatsappLink } from "@/lib/quotation";

export const Route = createFileRoute("/clinic-partners")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Clinic partners — RiayahOS" },
      { name: "description", content: "Clinics in the Gulf that our patients came from." },
    ],
  }),
  component: ClinicPartners,
});

const KEY = ["clinic-partners"];

function ClinicPartners() {
  const load = useServerFn(getClinicPartners);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => load() });
  const [status, setStatus] = useState<PartnerStatus | "">("");
  const [country, setCountry] = useState("");
  /** One clinic at a time. */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const partners = data?.partners ?? [];
  const countries = [...new Set(partners.map((p) => p.country).filter((c) => c !== null))].sort();
  const shown = partners.filter(
    (p) => (!status || p.status === status) && (!country || p.country === country),
  );
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Partners"
        title="Clinic partners"
        subtitle="Clinics and doctors in the Gulf that are named in our patients' reports. Only the number of patients is shown, nothing about them."
      />
      {!data ? (
        <PageState error={error} />
      ) : (
        <>
          {data.isReady ? null : (
            <p className="text-sm text-muted-foreground">{NEEDS_PARTNERS_MIGRATION}</p>
          )}
          {partners.length ? (
            <>
              <div className="grid gap-4 sm:max-w-md sm:grid-cols-2">
                <SelectField
                  label="Status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as PartnerStatus | "")}
                >
                  <option value="">All</option>
                  {PARTNER_STATUS_KEYS.map((s) => (
                    <option key={s} value={s}>
                      {PARTNER_STATUS[s]}
                    </option>
                  ))}
                </SelectField>
                <SelectField
                  label="Country"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                >
                  <option value="">All</option>
                  {countries.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </SelectField>
              </div>
              <ul className="space-y-3">
                {shown.map((p) => (
                  <PartnerCard
                    key={p.key}
                    partner={p}
                    isReady={data.isReady}
                    isOpen={openKey === p.key}
                    onToggle={() => setOpenKey(openKey === p.key ? null : p.key)}
                  />
                ))}
              </ul>
              {shown.length ? null : (
                <p className="text-sm text-muted-foreground">No clinic fits this choice.</p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              No clinics yet. They appear here once patients from the Gulf send reports that name
              their clinic or doctor.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function PartnerCard({
  partner,
  isReady,
  isOpen,
  onToggle,
}: {
  partner: Partner;
  isReady: boolean;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const Icon = partner.kind === "doctor" ? Stethoscope : Building2;
  const place = [partner.city, partner.country].filter(Boolean).join(", ");
  const about = [partner.clinic, place, partner.specialty].filter(Boolean);
  const last = partner.sent[0];
  return (
    <li className="surface-card p-5 text-sm">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1 basis-52">
          <h3 className="break-words text-base font-medium" dir="auto">
            {partner.name}
          </h3>
          <p className="text-muted-foreground">
            {about.map((part, i) => (
              <span key={part}>
                {i ? " · " : ""}
                <bdi>{part}</bdi>
              </span>
            ))}
          </p>
          {last ? (
            <p className="text-[13px] text-muted-foreground">
              Last message: {last.channel === "email" ? "email" : "WhatsApp"},{" "}
              {shortDate(indiaDate(last.at))}
            </p>
          ) : null}
        </div>
        <p>
          <strong className="text-base">{partner.patients}</strong>{" "}
          {partner.patients === 1 ? "patient" : "patients"}
        </p>
        <Badge variant={partner.status === "partner" ? "default" : "secondary"}>
          {PARTNER_STATUS[partner.status]}
        </Badge>
        <Button
          variant="outline"
          size="sm"
          className="h-11 sm:h-9"
          aria-expanded={isOpen}
          onClick={onToggle}
        >
          {isOpen ? "Close" : "Open"}
        </Button>
      </div>
      {isOpen ? (
        <div className="mt-5 space-y-6 border-t border-border pt-5">
          {isReady ? (
            <DetailsForm
              key={`${partner.status}|${partner.email}|${partner.whatsapp}|${partner.note}`}
              partner={partner}
            />
          ) : null}
          <Message key={partner.key} partner={partner} isReady={isReady} />
        </div>
      ) : null}
    </li>
  );
}

function DetailsForm({ partner }: { partner: Partner }) {
  const save = useServerFn(saveClinicPartner);
  const [form, setForm] = useState({
    status: partner.status,
    email: partner.email ?? "",
    whatsapp: partner.whatsapp ? `+${partner.whatsapp}` : "",
    note: partner.note ?? "",
  });
  const saving = useSaving(KEY, () => save({ data: { key: partner.key, ...form } }));
  return (
    <form
      className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <SelectField
        label="Status"
        value={form.status}
        onChange={(e) => setForm({ ...form, status: e.target.value as PartnerStatus })}
      >
        {PARTNER_STATUS_KEYS.map((s) => (
          <option key={s} value={s}>
            {PARTNER_STATUS[s]}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Email"
        type="email"
        maxLength={254}
        value={form.email}
        onChange={(e) => setForm({ ...form, email: e.target.value })}
      />
      <TextField
        label="WhatsApp"
        type="tel"
        dir="ltr"
        placeholder="+968 …"
        value={form.whatsapp}
        onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
      />
      <TextField
        label="Note"
        maxLength={500}
        value={form.note}
        onChange={(e) => setForm({ ...form, note: e.target.value })}
      />
      <Button className="h-11 justify-self-start sm:h-9" disabled={saving.isPending}>
        {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
      </Button>
    </form>
  );
}

/** The draft for this one clinic. Nothing goes out before the admin presses the button. */
function Message({ partner, isReady }: { partner: Partner; isReady: boolean }) {
  const approve = useServerFn(approveClinicMessage);
  const [channel, setChannel] = useState<"email" | "whatsapp">("email");
  const [draft, setDraft] = useState(partner.draft);
  const [isOpened, setIsOpened] = useState(false);
  const id = useId();
  const isEmail = channel === "email";
  const body = isEmail ? draft.email : draft.whatsapp;
  const to = isEmail ? partner.email : partner.whatsapp;
  const sending = useSaving(
    KEY,
    () =>
      approve({
        data: { key: partner.key, channel, subject: isEmail ? draft.subject : "", body },
      }),
    () => setIsOpened(false),
  );
  const before = partner.sent.find((m) => m.channel === channel);
  const canSend = isReady && partner.status !== "not_interested" && Boolean(to && body.trim());
  return (
    <section aria-label="Message" className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Kind of message">
        {(["email", "whatsapp"] as const).map((c) => (
          <Button
            key={c}
            variant={channel === c ? "secondary" : "ghost"}
            size="sm"
            className="h-11 sm:h-9"
            aria-pressed={channel === c}
            onClick={() => setChannel(c)}
          >
            {c === "email" ? <Mail /> : <MessageCircle />} {c === "email" ? "Email" : "WhatsApp"}
          </Button>
        ))}
      </div>
      {isEmail ? (
        <TextField
          label="Subject"
          maxLength={200}
          value={draft.subject}
          onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
        />
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor={id}>Message in English and Arabic</Label>
        <Textarea
          id={id}
          rows={isEmail ? 18 : 9}
          dir="auto"
          className="[unicode-bidi:plaintext]"
          value={body}
          onChange={(e) => setDraft({ ...draft, [isEmail ? "email" : "whatsapp"]: e.target.value })}
        />
      </div>
      <BrandNotes text={isEmail ? `${draft.subject}\n${body}` : body} />
      {before ? (
        <p className="text-warning">
          You already sent {isEmail ? "an email" : "a WhatsApp message"} on{" "}
          {shortDate(indiaDate(before.at))}.
        </p>
      ) : null}
      {!isReady ? null : partner.status === "not_interested" ? (
        <p className="text-muted-foreground">
          This clinic is not interested, so nothing can be sent.
        </p>
      ) : !to ? (
        <p className="text-muted-foreground">
          Save the clinic&apos;s {isEmail ? "email address" : "WhatsApp number"} above first.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {isEmail ? (
          <Button
            className="h-11 sm:h-9"
            disabled={!canSend || sending.isPending}
            onClick={() => sending.mutate()}
          >
            {sending.isPending ? <Loader2 className="animate-spin" /> : <Send />} Approve and send
          </Button>
        ) : canSend ? (
          <Button asChild className="h-11 sm:h-9" variant={isOpened ? "outline" : "default"}>
            <a
              href={whatsappLink(to!, body)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setIsOpened(true)}
            >
              <MessageCircle /> Approve and open WhatsApp
            </a>
          </Button>
        ) : null}
        <CopyButton text={body} label="Copy the text" />
        {isOpened && !isEmail ? (
          <Button
            className="h-11 sm:h-9"
            disabled={sending.isPending}
            onClick={() => sending.mutate()}
          >
            {sending.isPending ? <Loader2 className="animate-spin" /> : <Check />} I sent it
          </Button>
        ) : null}
      </div>
      {isEmail ? null : (
        <p className="text-[13px] text-muted-foreground">
          The clinic has not written to us, so WhatsApp does not let RiayahOS send this. Send it
          from your phone, then press “I sent it”.
        </p>
      )}
    </section>
  );
}
