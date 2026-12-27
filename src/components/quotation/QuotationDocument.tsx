import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  BedDouble,
  CalendarCheck,
  Check,
  FileText,
  Globe,
  HeartHandshake,
  Languages,
  Mail,
  MessageCircle,
  Minus,
  PlaneLanding,
  Stethoscope,
  type LucideIcon,
} from "lucide-react";
import {
  formatDays,
  formatPrice,
  formatQuotationDate,
  packIntoPages,
  type Bilingual,
  type Quotation,
  type QuotationHospital,
  type QuotationPrice,
} from "@/lib/quotation";
import {
  DISCLAIMER,
  DOCUMENTS_TO_BRING,
  LABELS,
  NEXT_STEPS,
  PAYMENT_NOTE,
  SERVICES,
  type ServiceIcon,
} from "./quotation-text";
import "./quotation.css";

const LOGO_URL = "/brand/riayahcare-logo-horizontal.svg";

/** Pixels kept free on each page: text heights differ slightly when zoomed or printed. */
const ROUNDING_ALLOWANCE = 10;

/** One part of the document that is never cut by a page break. */
type Block = { key: string; content: ReactNode };
/** Every section starts on a new page. */
type Section = { key: string; blocks: Block[] };

/**
 * The patient quotation as A4 pages: cover with comparison, one section per
 * hospital, and RiayahCare's services. Everything shown comes from `quotation`;
 * the fixed wording is in quotation-text.ts. Print the page to get the PDF.
 *
 * The blocks are first laid out in a hidden page to learn their heights, then
 * placed on as many pages as they need, so longer texts from real hospitals
 * move to a new page and never run into the footer.
 */
export function QuotationDocument({ quotation }: { quotation: Quotation }) {
  const sections = buildSections(quotation);
  const measureRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<number[][][]>([]);

  useLayoutEffect(() => {
    const root = measureRef.current;
    if (!root) return;
    const measure = () => {
      const body = root.querySelector<HTMLElement>("[data-page-body]");
      if (!body) return;
      const pageHeight = body.clientHeight - ROUNDING_ALLOWANCE;
      const gap = parseFloat(getComputedStyle(body).rowGap) || 0;
      const next = [...root.querySelectorAll<HTMLElement>("[data-section]")].map((section) =>
        packIntoPages(
          [...section.children].map((block) => block.getBoundingClientRect().height),
          pageHeight,
          gap,
        ),
      );
      setLayout((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    measure();
    // Web fonts change the heights when they arrive.
    const observer = new ResizeObserver(measure);
    root.querySelectorAll("[data-section]").forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [quotation]);

  const pages = sections.flatMap((section, index) =>
    (layout[index] ?? [section.blocks.map((_, block) => block)]).map((blocks, part) => ({
      key: `${section.key}-${part}`,
      blocks: blocks.flatMap((block) => section.blocks[block] ?? []),
    })),
  );

  return (
    <article className="qd" lang="en" dir="ltr">
      {/* Here and not in quotation.css, so other pages keep their own print margins. */}
      <style>{"@page { size: A4; margin: 0; }"}</style>
      <div className="qd-measure" ref={measureRef} aria-hidden inert>
        <Page quotation={quotation} number={1} total={1} />
        {sections.map((section) => (
          <div key={section.key} data-section className="qd-measure-section">
            {section.blocks.map((block) => (
              <div key={block.key}>{block.content}</div>
            ))}
          </div>
        ))}
      </div>
      <div className="qd-pages">
        {pages.map((page, index) => (
          <Page key={page.key} quotation={quotation} number={index + 1} total={pages.length}>
            {page.blocks.map((block) => (
              <div key={block.key}>{block.content}</div>
            ))}
          </Page>
        ))}
      </div>
    </article>
  );
}

function buildSections(quotation: Quotation): Section[] {
  return [
    {
      key: "cover",
      blocks: [
        { key: "title", content: <CoverTitle quotation={quotation} /> },
        { key: "patient", content: <PatientStrip quotation={quotation} /> },
        { key: "comparison", content: <Comparison quotation={quotation} /> },
      ],
    },
    ...quotation.hospitals.map((hospital) => ({
      key: hospital.id,
      blocks: hospitalBlocks(hospital),
    })),
    {
      key: "services",
      blocks: [
        { key: "services", content: <Services /> },
        { key: "steps", content: <NextSteps /> },
        { key: "documents", content: <DocumentsToBring /> },
        { key: "payment", content: <PaymentNote /> },
        { key: "contact", content: <Contact quotation={quotation} /> },
      ],
    },
  ];
}

/* ---------- page frame ---------- */

function Page({
  quotation,
  number,
  total,
  children,
}: {
  quotation: Quotation;
  number: number;
  total: number;
  children?: ReactNode;
}) {
  return (
    <section className="qd-page" aria-label={`Page ${number} of ${total}`}>
      <header className="qd-page-head">
        <img src={LOGO_URL} alt="RiayahCare رعاية" width={1000} height={250} />
        {quotation.isSample ? (
          <span className="qd-sample">
            {LABELS.sample.en} · <Ar>{LABELS.sample.ar}</Ar>
          </span>
        ) : null}
        <span className="qd-number">{quotation.number}</span>
      </header>
      <div className="qd-page-body" data-page-body>
        {children}
      </div>
      <footer className="qd-page-foot">
        <p className="qd-disclaimer">
          <span>{DISCLAIMER.en}</span>
          <Ar>{DISCLAIMER.ar}</Ar>
        </p>
        <p className="qd-foot-line">
          <span>
            <strong>RiayahCare</strong> · {quotation.contact.website}
          </span>
          <span>
            Page {number} of {total} · <Ar>{`صفحة ${number} من ${total}`}</Ar>
          </span>
        </p>
      </footer>
    </section>
  );
}

/* ---------- bilingual text ---------- */

function Ar({ children }: { children: ReactNode }) {
  return (
    <span lang="ar" dir="rtl" className="qd-ar">
      {children}
    </span>
  );
}

/** English with Arabic under it. */
function Stacked({ text, className = "" }: { text: Bilingual; className?: string }) {
  return (
    <span className={`qd-stacked ${className}`}>
      <span>{text.en}</span>
      <Ar>{text.ar}</Ar>
    </span>
  );
}

/** English on the left, Arabic on the right, each in its own reading direction. */
function SideBySide({ text, className = "" }: { text: Bilingual; className?: string }) {
  return (
    <span className={`qd-sides ${className}`}>
      <span>{text.en}</span>
      <Ar>{text.ar}</Ar>
    </span>
  );
}

function Heading({ text }: { text: Bilingual }) {
  return (
    <h3 className="qd-heading">
      <SideBySide text={text} />
    </h3>
  );
}

/* ---------- cover ---------- */

function CoverTitle({ quotation }: { quotation: Quotation }) {
  const facts: [Bilingual, ReactNode][] = [
    [LABELS.quotationNumber, quotation.number],
    [LABELS.date, <DateText key="date" iso={quotation.issuedOn} />],
    [LABELS.validUntil, <DateText key="until" iso={quotation.validUntil} />],
  ];
  return (
    <div className="qd-cover-title">
      <h1>
        <SideBySide text={LABELS.title} />
      </h1>
      <dl className="qd-facts">
        {facts.map(([label, value]) => (
          <div key={label.en}>
            <dt>
              <InlineLabel text={label} />
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function InlineLabel({ text }: { text: Bilingual }) {
  return (
    <span className="qd-inline-label">
      <span>{text.en}</span>
      <Ar>{text.ar}</Ar>
    </span>
  );
}

function DateText({ iso }: { iso: string }) {
  return <Stacked text={formatQuotationDate(iso)} />;
}

function PatientStrip({ quotation: { patient } }: { quotation: Quotation }) {
  const facts: [Bilingual, Bilingual][] = [
    [LABELS.patient, patient.name],
    [LABELS.country, patient.country],
    [LABELS.condition, patient.condition],
  ];
  return (
    <dl className="qd-patient">
      {facts.map(([label, value]) => (
        <div key={label.en}>
          <dt>
            <InlineLabel text={label} />
          </dt>
          <dd>
            <Stacked text={value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Comparison({ quotation }: { quotation: Quotation }) {
  const { hospitals } = quotation;
  const rows: { label: Bilingual; cell: (hospital: QuotationHospital) => ReactNode }[] = [
    {
      label: LABELS.doctor,
      cell: ({ doctor }) => (
        <>
          <Stacked text={doctor.name} className="qd-strong" />
          <Stacked text={doctor.specialty} className="qd-muted" />
        </>
      ),
    },
    { label: LABELS.treatmentPlan, cell: (h) => <Stacked text={h.treatmentPlan} /> },
    {
      label: LABELS.stayInHospital,
      cell: (h) => <SideBySide text={formatDays(h.stayInHospital)} />,
    },
    { label: LABELS.stayInIndia, cell: (h) => <SideBySide text={formatDays(h.stayInIndia)} /> },
    {
      label: LABELS.evaluationCost,
      cell: (h) => <Price price={h.evaluationCost} quotation={quotation} />,
    },
  ];

  return (
    <div>
      <table className="qd-compare" data-hospitals={hospitals.length}>
        <colgroup>
          <col className="qd-label-col" />
          {hospitals.map((hospital) => (
            <col key={hospital.id} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <td />
            {hospitals.map((hospital) => (
              <th key={hospital.id} scope="col">
                <HospitalPhoto hospital={hospital} />
                <Stacked text={hospital.name} className="qd-hospital-name" />
                <Stacked text={hospital.city} className="qd-muted" />
                <Accreditations items={hospital.accreditations} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label.en}>
              <th scope="row">
                <Stacked text={row.label} />
              </th>
              {hospitals.map((hospital) => (
                <td key={hospital.id}>{row.cell(hospital)}</td>
              ))}
            </tr>
          ))}
          <tr className="qd-total">
            <th scope="row">
              <Stacked text={LABELS.treatmentCost} />
            </th>
            {hospitals.map((hospital) => (
              <td key={hospital.id}>
                <Price price={hospital.treatmentCost} quotation={quotation} />
                {hospital.treatmentCost.kind === "fixed" ? (
                  <InlineLabel text={LABELS.fixedPackage} />
                ) : null}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <ExchangeRate quotation={quotation} />
    </div>
  );
}

function Accreditations({ items }: { items: string[] }) {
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

/* ---------- prices ---------- */

function Price({ price, quotation }: { price: QuotationPrice; quotation: Quotation }) {
  const shown = formatPrice(price, quotation.currency, quotation.exchangeRate.usdPerUnit);
  if (!shown) return <Stacked text={LABELS.afterEvaluation} className="qd-after-evaluation" />;
  return (
    <span className="qd-price">
      <bdi dir="ltr" className="qd-price-local">
        {shown.local}
      </bdi>
      <bdi dir="ltr" className="qd-price-usd">
        {shown.usd}
      </bdi>
    </span>
  );
}

function ExchangeRate({ quotation: { currency, exchangeRate } }: { quotation: Quotation }) {
  const date = formatQuotationDate(exchangeRate.asOf);
  const rate = `1 ${currency} = ${exchangeRate.usdPerUnit.toFixed(2)} USD`;
  return (
    <p className="qd-rate qd-sides">
      <span>
        Exchange rate on {date.en}: {rate}
      </span>
      <Ar>
        سعر الصرف بتاريخ {date.ar}: <bdi dir="ltr">{rate}</bdi>
      </Ar>
    </p>
  );
}

/* ---------- hospital ---------- */

function hospitalBlocks(hospital: QuotationHospital): Block[] {
  const { doctor } = hospital;
  return [
    {
      key: "intro",
      content: (
        <div className="qd-hospital-intro">
          <HospitalPhoto hospital={hospital} />
          <div>
            <h2>
              <Stacked text={hospital.name} />
            </h2>
            <Stacked text={hospital.city} className="qd-muted" />
            <Accreditations items={hospital.accreditations} />
          </div>
        </div>
      ),
    },
    {
      key: "about",
      content: (
        <>
          <Heading text={LABELS.about} />
          <SideBySide text={hospital.about} className="qd-prose" />
        </>
      ),
    },
    {
      key: "centres",
      content: (
        <>
          <Heading text={LABELS.centresOfExcellence} />
          <ul className="qd-centres">
            {hospital.centresOfExcellence.map((centre) => (
              <li key={centre.en}>
                <Stacked text={centre} />
              </li>
            ))}
          </ul>
        </>
      ),
    },
    {
      key: "doctor",
      content: (
        <>
          <Heading text={LABELS.yourDoctor} />
          <div className="qd-doctor">
            <SideBySide text={doctor.name} className="qd-doctor-name" />
            <SideBySide text={doctor.specialty} className="qd-muted" />
            <dl className="qd-doctor-facts">
              <div>
                <dt>
                  <InlineLabel text={LABELS.experience} />
                </dt>
                <dd>
                  <SideBySide
                    text={{
                      en: `${doctor.yearsOfExperience} years`,
                      ar: arabicYears(doctor.yearsOfExperience),
                    }}
                  />
                </dd>
              </div>
              <div>
                <dt>
                  <InlineLabel text={LABELS.languages} />
                </dt>
                <dd>
                  <SideBySide text={doctor.languages} />
                </dd>
              </div>
            </dl>
            <SideBySide text={doctor.bio} className="qd-prose" />
          </div>
        </>
      ),
    },
    {
      key: "coverage",
      content: (
        <div className="qd-coverage">
          <CoverageList title={LABELS.included} items={hospital.inclusions} icon={Check} />
          <CoverageList title={LABELS.notIncluded} items={hospital.exclusions} icon={Minus} />
        </div>
      ),
    },
    ...(hospital.notes.length
      ? [
          {
            key: "notes",
            content: (
              <div className="qd-notes">
                <Heading text={LABELS.hospitalNotes} />
                <ul>
                  {hospital.notes.map((note) => (
                    <li key={note.en}>
                      <SideBySide text={note} />
                    </li>
                  ))}
                </ul>
              </div>
            ),
          },
        ]
      : []),
  ];
}

function arabicYears(years: number): string {
  if (years === 1) return "سنة واحدة";
  if (years === 2) return "سنتان";
  return years <= 10 ? `${years} سنوات` : `${years} سنة`;
}

function CoverageList({
  title,
  items,
  icon: Icon,
}: {
  title: Bilingual;
  items: Bilingual[];
  icon: LucideIcon;
}) {
  return (
    <div>
      <Heading text={title} />
      <ul>
        {items.map((item) => (
          <li key={item.en}>
            <Icon aria-hidden />
            <Stacked text={item} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function HospitalPhoto({ hospital }: { hospital: QuotationHospital }) {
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
        {LABELS.photoPlaceholder.en} · <Ar>{LABELS.photoPlaceholder.ar}</Ar>
      </small>
    </span>
  );
}

/* ---------- RiayahCare services ---------- */

const SERVICE_ICONS: Record<ServiceIcon, LucideIcon> = {
  coordinator: HeartHandshake,
  appointments: CalendarCheck,
  airport: PlaneLanding,
  visa: FileText,
  accommodation: BedDouble,
  interpreter: Languages,
  followUp: Stethoscope,
};

function Services() {
  return (
    <>
      <h2 className="qd-page-title">
        <SideBySide text={LABELS.services} />
      </h2>
      <ul className="qd-services">
        {SERVICES.map((service) => {
          const Icon = SERVICE_ICONS[service.icon];
          return (
            <li key={service.icon}>
              <Icon aria-hidden />
              <SideBySide text={service.title} />
            </li>
          );
        })}
      </ul>
    </>
  );
}

function NextSteps() {
  return (
    <>
      <Heading text={LABELS.nextSteps} />
      <ol className="qd-steps">
        {NEXT_STEPS.map((step, index) => (
          <li key={step.en}>
            <span className="qd-step-number">{index + 1}</span>
            <Stacked text={step} />
          </li>
        ))}
      </ol>
    </>
  );
}

function DocumentsToBring() {
  return (
    <>
      <Heading text={LABELS.documentsToBring} />
      <ul className="qd-documents">
        {DOCUMENTS_TO_BRING.map((item) => (
          <li key={item.en}>
            <SideBySide text={item} />
          </li>
        ))}
      </ul>
    </>
  );
}

function PaymentNote() {
  return (
    <div className="qd-payment">
      <Heading text={LABELS.payment} />
      <SideBySide text={PAYMENT_NOTE} className="qd-prose" />
    </div>
  );
}

function Contact({ quotation: { contact } }: { quotation: Quotation }) {
  const ways: { label: Bilingual; value: string; href: string; icon: LucideIcon }[] = [
    {
      label: LABELS.whatsapp,
      value: contact.whatsapp,
      href: `https://wa.me/${contact.whatsapp.replace(/\D/g, "")}`,
      icon: MessageCircle,
    },
    { label: LABELS.email, value: contact.email, href: `mailto:${contact.email}`, icon: Mail },
    {
      label: LABELS.website,
      value: contact.website,
      href: `https://${contact.website}`,
      icon: Globe,
    },
  ];
  return (
    <>
      <Heading text={LABELS.contact} />
      <ul className="qd-contact">
        {ways.map(({ label, value, href, icon: Icon }) => (
          <li key={label.en}>
            <Icon aria-hidden />
            <span>
              <InlineLabel text={label} />
              <a href={href} dir="ltr">
                {value}
              </a>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
