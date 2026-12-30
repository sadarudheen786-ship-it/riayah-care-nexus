import { Building2, ExternalLink, Globe, Mail, MapPin, Phone, Siren, User } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { safeHttpUrl } from "@/lib/hospital-profile";
import type { HospitalProfile } from "@/lib/hospitals.functions";

/**
 * Read-only hospital profile: photo with its credit line, key facts,
 * specialties and accreditations, and the profile text. Kept free of page
 * chrome so it can later be placed in a quotation.
 */
export function HospitalProfileView({ hospital }: { hospital: HospitalProfile }) {
  const website = safeHttpUrl(hospital.website);
  const maps = safeHttpUrl(hospital.googleMapsUrl);
  const photoSource = safeHttpUrl(hospital.photoSourceUrl);
  const place = [hospital.city, hospital.country].filter(Boolean).join(", ");
  const accreditations = hospital.accreditations.length
    ? hospital.accreditations
    : hospital.accreditation
      ? [hospital.accreditation]
      : [];

  return (
    <article className="space-y-6">
      <figure className="overflow-hidden rounded-lg border border-border bg-card">
        {hospital.photoUrl ? (
          <img
            src={hospital.photoUrl}
            alt={`${hospital.name}`}
            className="aspect-[16/9] w-full object-cover"
          />
        ) : (
          <div className="flex aspect-[16/9] w-full items-center justify-center bg-muted text-muted-foreground">
            <Building2 className="h-10 w-10" aria-hidden />
          </div>
        )}
        {hospital.photoUrl && hospital.photoCredit ? (
          <figcaption className="px-3 py-2 text-xs text-muted-foreground">
            {photoSource ? (
              <a href={photoSource} target="_blank" rel="noreferrer noopener" className="underline">
                {hospital.photoCredit}
              </a>
            ) : (
              hospital.photoCredit
            )}
          </figcaption>
        ) : null}
      </figure>

      <header className="space-y-1">
        <h2 className="text-2xl font-semibold tracking-tight">{hospital.name}</h2>
        {place ? <p className="text-sm text-muted-foreground">{place}</p> : null}
      </header>

      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {hospital.address ? (
          <Fact icon={<MapPin className="h-4 w-4" />} label="Address">
            {hospital.address}
            {maps ? (
              <>
                {" "}
                <a href={maps} target="_blank" rel="noreferrer noopener" className="underline">
                  Map
                </a>
              </>
            ) : null}
          </Fact>
        ) : null}
        {website ? (
          <Fact icon={<Globe className="h-4 w-4" />} label="Website">
            <a href={website} target="_blank" rel="noreferrer noopener" className="underline">
              {new URL(website).host}
            </a>
          </Fact>
        ) : null}
        <Fact icon={<User className="h-4 w-4" />} label="International desk">
          {hospital.internationalDesk ? "Yes" : "Not known"}
          {hospital.internationalDeskContact ? ` · ${hospital.internationalDeskContact}` : ""}
        </Fact>
        {hospital.contactPerson ? (
          <Fact icon={<User className="h-4 w-4" />} label="Contact person">
            {hospital.contactPerson}
          </Fact>
        ) : null}
        {hospital.phone ? (
          <Fact icon={<Phone className="h-4 w-4" />} label="Phone">
            {hospital.phone}
          </Fact>
        ) : null}
        <Fact icon={<Siren className="h-4 w-4" />} label="Emergency phone">
          {hospital.emergencyPhone ?? "Not saved yet"}
        </Fact>
        <Fact icon={<Mail className="h-4 w-4" />} label="Medical opinions email">
          {hospital.opinionEmail ?? "No email yet"}
        </Fact>
      </dl>

      {hospital.specialties.length ? (
        <ChipSection title="Specialties" items={hospital.specialties} />
      ) : null}
      {accreditations.length ? <ChipSection title="Accreditations" items={accreditations} /> : null}

      {hospital.notes ? (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Profile</h3>
          <p className="whitespace-pre-line text-sm leading-relaxed text-foreground/90">
            {hospital.notes}
          </p>
        </section>
      ) : null}

      {hospital.profileCheckedAt ? (
        <p className="text-xs text-muted-foreground">
          Profile last checked {hospital.profileCheckedAt}.
        </p>
      ) : null}
      {photoSource && !hospital.photoCredit ? (
        <a
          href={photoSource}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground underline"
        >
          Photo source <ExternalLink className="h-3 w-3" />
        </a>
      ) : null}
    </article>
  );
}

function Fact({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <span className="mt-0.5 text-muted-foreground" aria-hidden>
        {icon}
      </span>
      <div>
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd>{children}</dd>
      </div>
    </div>
  );
}

function ChipSection({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <Badge key={item} variant="secondary">
            {item}
          </Badge>
        ))}
      </div>
    </section>
  );
}
