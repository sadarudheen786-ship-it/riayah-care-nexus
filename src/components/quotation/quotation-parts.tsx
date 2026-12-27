import type { ComponentType, ReactNode, SVGProps } from "react";
import {
  BedDouble,
  CalendarCheck,
  Car,
  Check,
  FileSearch,
  FileText,
  FileType,
  HandHeart,
  Headset,
  HeartHandshake,
  Languages,
  MapPinned,
  MessageCircle,
  Plane,
  PlaneLanding,
  Smartphone,
  Stamp,
  Stethoscope,
  TreePalm,
  UserRound,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import {
  formatDays,
  hasText,
  formatPrice,
  formatQuotationDate,
  formatRate,
  whatsappLink,
  type Bilingual,
  type Quotation,
  type QuotationHospital,
  type QuotationLanguage,
  type QuotationPrice,
} from "@/lib/quotation";
import { MosqueIcon } from "@/components/icons/MosqueIcon";
import { COMPANY_LINKS, shortLink } from "@/lib/company-links";
import { useLanguageOrder } from "./quotation-language";
import {
  ABOUT_US,
  ESTIMATES_NOTE,
  greeting,
  LABELS,
  NEXT_STEPS,
  ON_REQUEST,
  ON_REQUEST_NOTE,
  OPTIONS,
  SERVICES,
  type ServiceIcon,
} from "./quotation-text";

/**
 * The parts of the patient quotation. The A4 document (QuotationDocument) and the
 * phone version (QuotationPhone) are both made from them, so they always say the same.
 */

/* ---------- bilingual text ---------- */

type BothTexts = { en: ReactNode; ar: ReactNode };

function Phrase({
  language,
  isLead,
  children,
}: {
  language: QuotationLanguage;
  isLead: boolean;
  children: ReactNode;
}) {
  return (
    <span
      lang={language}
      dir={language === "ar" ? "rtl" : "ltr"}
      className={`${isLead ? "qd-lead" : "qd-support"}${language === "ar" ? " qd-ar" : ""}`}
    >
      {children}
    </span>
  );
}

/**
 * The same text in both languages, the leading one first: under each other
 * ("stacked"), at the two sides of the line ("sides"; under each other on a
 * phone), or one after the other ("inline").
 */
export function Both({
  text,
  layout = "stacked",
  className = "",
}: {
  text: BothTexts;
  layout?: "stacked" | "sides" | "inline";
  className?: string;
}) {
  const order = useLanguageOrder();
  return (
    <span className={`qd-${layout} ${className}`}>
      {order.map((language, index) => (
        <Phrase key={language} language={language} isLead={index === 0}>
          {text[language]}
        </Phrase>
      ))}
    </span>
  );
}

export function Heading({ text }: { text: Bilingual }) {
  return (
    <h3 className="qd-heading">
      <Both text={text} layout="sides" />
    </h3>
  );
}

export function Title({ text, isMain = false }: { text: Bilingual; isMain?: boolean }) {
  const Level = isMain ? "h1" : "h2";
  return (
    <Level className="qd-title">
      <Both text={text} layout="inline" />
    </Level>
  );
}

/** A row of details: label and value in the leading language, then in the other one. */
export function Row({ label, value }: { label: Bilingual; value: BothTexts }) {
  const order = useLanguageOrder();
  return (
    <div className="qd-row">
      {order.flatMap((language, index) => [
        <dt key={`${language}-label`}>
          <Phrase language={language} isLead={index === 0}>
            {label[language]}
          </Phrase>
        </dt>,
        <dd key={language}>
          <Phrase language={language} isLead={index === 0}>
            {value[language]}
          </Phrase>
        </dd>,
      ])}
    </div>
  );
}

/** A row whose value is a price, written once for both languages. */
function PriceRow({
  label,
  price,
  quotation,
  isTotal = false,
}: {
  label: Bilingual;
  price: QuotationPrice;
  quotation: Quotation;
  isTotal?: boolean;
}) {
  const order = useLanguageOrder();
  return (
    <div className={isTotal ? "qd-row qd-price-row qd-total" : "qd-row qd-price-row"}>
      {order.map((language, index) => (
        <dt key={language}>
          <Phrase language={language} isLead={index === 0}>
            {label[language]}
          </Phrase>
        </dt>
      ))}
      <dd>
        <Price price={price} quotation={quotation} />
        {isTotal && price.kind === "fixed" ? (
          <Both text={LABELS.fixedPackage} layout="inline" className="qd-fixed" />
        ) : null}
      </dd>
    </div>
  );
}

function Price({ price, quotation }: { price: QuotationPrice; quotation: Quotation }) {
  const shown = formatPrice(price, quotation.currency, quotation.exchangeRate.usdPerUnit);
  if (!shown) {
    return <Both text={LABELS.afterEvaluation} className="qd-after-evaluation" />;
  }
  return (
    <span className="qd-price">
      <bdi dir="ltr" className="qd-price-local">
        {shown.local}
      </bdi>{" "}
      <bdi dir="ltr" className="qd-price-usd">
        {shown.usd}
      </bdi>
    </span>
  );
}

/* ---------- cover ---------- */

/** Who prepared the quotation, with a greeting to the patient. */
export function PersonalNote({ quotation }: { quotation: Quotation }) {
  const { preparedBy, patient, contact } = quotation;
  if (!preparedBy) return null;
  return (
    <div className="qd-note">
      {/* The empty photo place is for the sample only; a patient never sees it. */}
      {preparedBy.photoUrl || quotation.isSample ? (
        <span className="qd-avatar">
          {preparedBy.photoUrl ? (
            <img src={preparedBy.photoUrl} alt={preparedBy.name.en} />
          ) : (
            <UserRound aria-hidden />
          )}
        </span>
      ) : null}
      <div className="qd-note-text">
        <Both text={greeting(patient.name)} layout="sides" className="qd-greeting" />
        <Both
          text={{
            en: (
              <>
                {LABELS.preparedBy.en} <strong>{preparedBy.name.en}</strong>
              </>
            ),
            ar: (
              <>
                {LABELS.preparedBy.ar} <strong>{preparedBy.name.ar}</strong>
              </>
            ),
          }}
          layout="sides"
        />
        {contact.whatsapp ? (
          <a href={whatsappLink(contact.whatsapp)} className="qd-note-whatsapp">
            <MessageCircle aria-hidden />
            <Both text={LABELS.whatsapp} layout="inline" />
            <bdi dir="ltr">{contact.whatsapp}</bdi>
          </a>
        ) : null}
      </div>
    </div>
  );
}

/** The patient and the dates, in one compact strip. */
export function PatientFacts({ quotation }: { quotation: Quotation }) {
  const { patient } = quotation;
  const facts: { label: Bilingual; value: Bilingual; more?: Bilingual }[] = [
    { label: LABELS.patient, value: patient.name, more: patient.country },
    { label: LABELS.condition, value: patient.condition },
    {
      label: LABELS.validUntil,
      value: formatQuotationDate(quotation.validUntil),
    },
  ];
  return (
    <dl className="qd-facts">
      {facts.map(({ label, value, more }) => (
        <div key={label.en}>
          <dt>
            <Both text={label} layout="inline" />
          </dt>
          <dd>
            <Both
              text={more ? { en: `${value.en}, ${more.en}`, ar: `${value.ar}، ${more.ar}` } : value}
            />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The hospitals next to each other, to compare at a glance. */
export function HospitalCards({ quotation }: { quotation: Quotation }) {
  return (
    <>
      <ul className="qd-cards" data-count={quotation.hospitals.length}>
        {quotation.hospitals.map((hospital, index) => (
          <HospitalCard key={index} hospital={hospital} index={index} quotation={quotation} />
        ))}
      </ul>
      <Both text={ESTIMATES_NOTE} layout="sides" className="qd-estimates" />
    </>
  );
}

function HospitalCard({
  hospital,
  index,
  quotation,
}: {
  hospital: QuotationHospital;
  index: number;
  quotation: Quotation;
}) {
  const option = quotation.hospitals.length > 1 ? OPTIONS[index] : undefined;
  const { doctor, treatmentCost } = hospital;
  return (
    <li className="qd-card">
      <div className="qd-card-photo">
        <HospitalPhoto hospital={hospital} />
        {option ? <Both text={option} layout="inline" className="qd-option" /> : null}
      </div>
      <div className="qd-card-name">
        <h2>
          <Both text={hospital.name} />
        </h2>
        <Both text={hospital.city} layout="inline" className="qd-muted" />
        <Accreditations items={hospital.accreditations} />
      </div>
      <div className="qd-card-doctor">
        <Both text={doctor.name} className="qd-doctor-name" />
        <Both text={doctor.specialty} className="qd-muted" />
      </div>
      <div className="qd-card-price">
        <Both
          text={treatmentCost.kind === "fixed" ? LABELS.fixedPackage : LABELS.treatmentCost}
          layout="inline"
          className="qd-card-label"
        />
        <Price price={treatmentCost} quotation={quotation} />
        {treatmentCost.kind === "after_evaluation" &&
        hospital.evaluationCost.kind !== "after_evaluation" ? (
          <span className="qd-card-evaluation">
            <Both text={LABELS.evaluationCost} layout="inline" className="qd-card-label" />
            <Price price={hospital.evaluationCost} quotation={quotation} />
          </span>
        ) : null}
      </div>
      <ul className="qd-card-stay">
        <Stay
          icon={BedDouble}
          label={LABELS.inHospital}
          days={formatDays(hospital.stayInHospital)}
        />
        <Stay icon={MapPinned} label={LABELS.inIndia} days={formatDays(hospital.stayInIndia)} />
      </ul>
    </li>
  );
}

function Stay({
  icon: Icon,
  label,
  days,
}: {
  icon: LucideIcon;
  label: Bilingual;
  days: Bilingual;
}) {
  return (
    <li>
      <Icon aria-hidden />
      <Both text={{ en: `${days.en} ${label.en}`, ar: `${days.ar} ${label.ar}` }} />
    </li>
  );
}

export function Accreditations({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <span className="qd-chips">
      {items.map((item) => (
        <span key={item} className="qd-chip">
          {item}
        </span>
      ))}
    </span>
  );
}

/* ---------- hospital ---------- */

export function PlanAndCost({
  hospital,
  quotation,
}: {
  hospital: QuotationHospital;
  quotation: Quotation;
}) {
  const { currency, exchangeRate } = quotation;
  const rate = <bdi dir="ltr">{`1 ${currency} = ${formatRate(exchangeRate.usdPerUnit)} USD`}</bdi>;
  const rateDate = formatQuotationDate(exchangeRate.asOf);
  return (
    <>
      <Heading text={LABELS.planAndCost} />
      <dl className="qd-form">
        <Row label={LABELS.treatmentPlan} value={hospital.treatmentPlan} />
        <PriceRow
          label={LABELS.evaluationCost}
          price={hospital.evaluationCost}
          quotation={quotation}
        />
        <PriceRow
          label={LABELS.treatmentCost}
          price={hospital.treatmentCost}
          quotation={quotation}
          isTotal
        />
        <Row label={LABELS.stayInHospital} value={formatDays(hospital.stayInHospital)} />
        <Row label={LABELS.stayInIndia} value={formatDays(hospital.stayInIndia)} />
        {hasText(hospital.extraStay) ? (
          <Row label={LABELS.extraStay} value={hospital.extraStay} />
        ) : null}
        {hasText(hospital.paymentPolicy) ? (
          <Row label={LABELS.paymentPolicy} value={hospital.paymentPolicy} />
        ) : null}
        <Row
          label={LABELS.exchangeRate}
          value={{
            en: <WithSecondLine first={rate} second={rateDate.en} />,
            ar: <WithSecondLine first={rate} second={rateDate.ar} />,
          }}
        />
      </dl>
    </>
  );
}

export function Doctor({ hospital: { doctor } }: { hospital: QuotationHospital }) {
  const years = doctor.yearsOfExperience;
  return (
    <>
      <Heading text={LABELS.yourDoctor} />
      <div className="qd-doctor">
        {doctor.photoUrl ? <img src={doctor.photoUrl} alt={doctor.name.en} /> : null}
        <dl className="qd-form">
          <Row
            label={LABELS.doctor}
            value={{
              en: (
                <WithSecondLine
                  first={<strong>{doctor.name.en}</strong>}
                  second={doctor.specialty.en}
                />
              ),
              ar: (
                <WithSecondLine
                  first={<strong>{doctor.name.ar}</strong>}
                  second={doctor.specialty.ar}
                />
              ),
            }}
          />
          <Row
            label={LABELS.experience}
            value={{ en: `${years} ${years === 1 ? "year" : "years"}`, ar: arabicYears(years) }}
          />
          <Row label={LABELS.languages} value={doctor.languages} />
        </dl>
      </div>
      {hasText(doctor.bio) ? (
        <Both text={doctor.bio} layout="sides" className="qd-prose qd-bio" />
      ) : null}
    </>
  );
}

function WithSecondLine({ first, second }: { first: ReactNode; second: string }) {
  return (
    <>
      {first}
      <span className="qd-second-line">{second}</span>
    </>
  );
}

function arabicYears(years: number): string {
  if (years === 1) return "سنة واحدة";
  if (years === 2) return "سنتان";
  return years <= 10 ? `${years} سنوات` : `${years} سنة`;
}

export function CoverageList({ title, items }: { title: Bilingual; items: Bilingual[] }) {
  return (
    <div>
      <Heading text={title} />
      <ul className="qd-lines">
        {items.map((item, index) => (
          <li key={index}>
            <Both text={item} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HospitalPhoto({ hospital }: { hospital: QuotationHospital }) {
  if (hospital.photoUrl) {
    return (
      <span className="qd-photo">
        <img src={hospital.photoUrl} alt={hospital.name.en} />
        {hospital.photoCredit ? <small>{hospital.photoCredit}</small> : null}
      </span>
    );
  }
  return (
    <span className="qd-photo">
      <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden>
        <rect width="320" height="180" fill="#e3f0ec" />
        <path d="M0 122Q70 96 150 116T320 104V180H0Z" fill="#cbe3db" />
        <g fill="#fff">
          <path d="M112 52h96v104h-96z" />
          <path d="M58 88h54v68H58zM208 88h54v68h-54z" opacity=".88" />
        </g>
        <path
          d="M124 66h14v10h-14zM153 66h14v10h-14zM182 66h14v10h-14zM124 88h14v10h-14zM153 88h14v10h-14zM182 88h14v10h-14zM124 110h14v10h-14zM153 110h14v10h-14zM182 110h14v10h-14zM70 102h12v9H70zM90 102h12v9H90zM70 124h12v9H70zM90 124h12v9H90zM218 102h12v9h-12zM238 102h12v9h-12zM218 124h12v9h-12zM238 124h12v9h-12z"
          fill="#a9d0c4"
        />
        <path d="M148 132h24v24h-24z" fill="#0e5f56" />
        <path d="M0 156h320v24H0z" fill="#8fc0b2" />
        <g fill="#4f9384">
          <circle cx="32" cy="138" r="15" />
          <circle cx="290" cy="136" r="17" />
          <path d="M30 140h4v20h-4zM288 140h4v20h-4z" />
        </g>
      </svg>
      <small>
        <Both text={LABELS.photoPlaceholder} layout="inline" />
      </small>
    </span>
  );
}

/* ---------- RiayahCare services ---------- */

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const SERVICE_ICONS: Record<ServiceIcon, Icon> = {
  translator: Languages,
  support: Headset,
  opinion: Stethoscope,
  appointments: CalendarCheck,
  visa: Stamp,
  documents: FileText,
  airport: PlaneLanding,
  accommodation: BedDouble,
  family: Users,
  followUp: HeartHandshake,
  halalFood: UtensilsCrossed,
  mosque: MosqueIcon,
  secondOpinion: FileSearch,
  flights: Plane,
  transport: Car,
  translation: FileType,
  simCard: Smartphone,
  nurse: HandHeart,
  recovery: TreePalm,
};

export function Services() {
  return (
    <>
      <Title text={LABELS.services} />
      <ul className="qd-services">
        {SERVICES.map(({ icons, text }) => (
          <li key={icons[0]}>
            {icons.map((name) => {
              const ServiceIcon = SERVICE_ICONS[name];
              return (
                <span key={name} className="qd-service-icon">
                  <ServiceIcon aria-hidden />
                </span>
              );
            })}
            <Both text={text} />
          </li>
        ))}
      </ul>
    </>
  );
}

export function OnRequest() {
  return (
    <div className="qd-on-request">
      <Heading text={LABELS.onRequest} />
      <Both text={ON_REQUEST_NOTE} layout="sides" className="qd-muted" />
      <ul>
        {ON_REQUEST.map(({ icon, text }) => {
          const RequestIcon = SERVICE_ICONS[icon];
          return (
            <li key={icon}>
              <RequestIcon aria-hidden />
              <Both text={text} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Halal food and a prayer room, only when the hospital's profile says yes. */
export function HospitalAmenities({ hospital }: { hospital: QuotationHospital }) {
  const amenities = [
    hospital.halalFood && { text: LABELS.halalFood, AmenityIcon: UtensilsCrossed },
    hospital.prayerRoom && { text: LABELS.prayerRoom, AmenityIcon: MosqueIcon },
  ].filter((amenity) => !!amenity);
  return (
    <ul className="qd-amenities">
      {amenities.map(({ text, AmenityIcon }) => (
        <li key={text.en}>
          <AmenityIcon aria-hidden />
          <Both text={text} />
          <Check aria-hidden className="qd-amenity-check" />
        </li>
      ))}
    </ul>
  );
}

export function Lines({ items }: { items: Bilingual[] }) {
  return (
    <ul className="qd-lines">
      {items.map((item, index) => (
        <li key={index}>
          <Both text={item} layout="sides" />
        </li>
      ))}
    </ul>
  );
}

export function NextSteps() {
  return (
    <>
      <Heading text={LABELS.nextSteps} />
      <ol className="qd-lines">
        {NEXT_STEPS.map((step, index) => (
          <li key={step.en} className="qd-step">
            <b aria-hidden>{index + 1}</b>
            <Both text={step} layout="sides" />
          </li>
        ))}
      </ol>
    </>
  );
}

export function AboutUs() {
  return (
    <>
      <Heading text={LABELS.aboutUs} />
      <Both text={ABOUT_US} layout="sides" className="qd-prose" />
      {COMPANY_LINKS.about ? (
        <a href={COMPANY_LINKS.about} className="qd-link qd-read-more">
          <Both text={LABELS.readMore} layout="inline" />
        </a>
      ) : null}
    </>
  );
}

const SOCIAL_PAGES = ["instagram", "facebook", "googleBusiness"] as const;

/** Ways to reach RiayahCare and its pages. One without a number or address is left out. */
export function Contact({ quotation: { contact } }: { quotation: Quotation }) {
  const ways = [
    {
      label: LABELS.whatsapp,
      value: contact.whatsapp,
      href: whatsappLink(contact.whatsapp),
    },
    { label: LABELS.email, value: contact.email, href: `mailto:${contact.email}` },
    { label: LABELS.website, value: contact.website, href: `https://${contact.website}` },
  ].filter((way) => way.value);
  const pages = SOCIAL_PAGES.flatMap((page) => {
    const url = COMPANY_LINKS[page];
    return url ? [{ label: LABELS[page], value: shortLink(url), href: url }] : [];
  });
  return (
    <>
      <Heading text={LABELS.contact} />
      {[ways, pages].map((items, index) =>
        items.length ? (
          <ul key={index} className="qd-contact">
            {items.map(({ label, value, href }) => (
              <li key={label.en}>
                <Both text={label} layout="inline" />
                <a href={href} dir="ltr">
                  {value}
                </a>
              </li>
            ))}
          </ul>
        ) : null,
      )}
    </>
  );
}
