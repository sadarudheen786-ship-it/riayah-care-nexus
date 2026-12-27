import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  formatDays,
  formatPrice,
  formatQuotationDate,
  formatRate,
  packIntoPages,
  type Bilingual,
  type Quotation,
  type QuotationHospital,
  type QuotationPrice,
} from "@/lib/quotation";
import { COMPANY_LINKS, shortLink } from "@/lib/company-links";
import { safeHttpUrl } from "@/lib/hospital-profile";
import {
  ABOUT_US,
  DISCLAIMER,
  DOCUMENTS_TO_BRING,
  LABELS,
  NEXT_STEPS,
  OPTIONS,
  PAYMENT_NOTE,
  SERVICES,
} from "./quotation-text";
import "./quotation.css";

const LOGO = { src: "/brand/riayahcare-logo-horizontal.svg", width: 1000, height: 250 };
const COVER_LOGO = { src: "/brand/riayahcare-logo-stacked.svg", width: 600, height: 620 };

/** Pixels kept free on each page: text heights differ slightly when zoomed or printed. */
const ROUNDING_ALLOWANCE = 10;

/** One part of the document that is never cut by a page break. */
type Block = { key: string; content: ReactNode };
/** Every section starts on a new page. */
type Section = { key: string; blocks: Block[] };

/**
 * The patient quotation as A4 pages in the style of an official document:
 * English on the left, Arabic on the right. Cover with the options, one section per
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
      const [coverBody, body] = root.querySelectorAll<HTMLElement>("[data-page-body]");
      if (!coverBody || !body) return;
      const gap = parseFloat(getComputedStyle(body).rowGap) || 0;
      const next = [...root.querySelectorAll<HTMLElement>("[data-section]")].map((section, index) =>
        packIntoPages(
          [...section.children].map((block) => block.getBoundingClientRect().height),
          // The larger logo leaves less room on the cover.
          (index === 0 ? coverBody : body).clientHeight - ROUNDING_ALLOWANCE,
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
        <Page quotation={quotation} number={1} total={2} />
        <Page quotation={quotation} number={2} total={2} />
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
        { key: "details", content: <CoverDetails quotation={quotation} /> },
        ...quotation.hospitals.map((hospital, index) => ({
          key: `option-${index}`,
          content: <HospitalOption hospital={hospital} index={index} quotation={quotation} />,
        })),
      ],
    },
    // By position: two options may come from the same hospital.
    ...quotation.hospitals.map((hospital, index) => ({
      key: `hospital-${index}`,
      blocks: hospitalBlocks(hospital),
    })),
    {
      key: "services",
      blocks: [
        { key: "services", content: <Services /> },
        { key: "steps", content: <NextSteps /> },
        { key: "documents", content: <DocumentsToBring /> },
        { key: "payment", content: <PaymentNote /> },
        { key: "about", content: <AboutUs /> },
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
  const isCover = number === 1;
  return (
    <section className="qd-page" aria-label={`Page ${number} of ${total}`}>
      <header className="qd-page-head" data-cover={isCover || undefined}>
        <span className="qd-number">
          {isCover ? <span>{LABELS.quotationNumber.en}</span> : null}
          {quotation.number}
        </span>
        <img {...(isCover ? COVER_LOGO : LOGO)} alt="RiayahCare رعاية" />
        {quotation.isSample ? (
          <span className="qd-sample">
            {LABELS.sample.en} · <Ar>{LABELS.sample.ar}</Ar>
          </span>
        ) : null}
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
            <strong>RiayahCare</strong> ·{" "}
            <a href={`https://${quotation.contact.website}`}>{quotation.contact.website}</a>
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

/** A form row: English label and value, then the Arabic value and label. */
function Row({ label, value }: { label: Bilingual; value: { en: ReactNode; ar: ReactNode } }) {
  return (
    <tr>
      <th scope="row">{label.en}</th>
      <td>{value.en}</td>
      <td>
        <Ar>{value.ar}</Ar>
      </td>
      <th scope="row">
        <Ar>{label.ar}</Ar>
      </th>
    </tr>
  );
}

function FormTable({ children }: { children: ReactNode }) {
  return (
    <table className="qd-form">
      <colgroup>
        <col className="qd-label-col" />
        <col />
        <col />
        <col className="qd-label-col" />
      </colgroup>
      <tbody>{children}</tbody>
    </table>
  );
}

/* ---------- cover ---------- */

function CoverDetails({ quotation }: { quotation: Quotation }) {
  const { patient, currency, exchangeRate } = quotation;
  const rate = <bdi dir="ltr">{`1 ${currency} = ${formatRate(exchangeRate.usdPerUnit)} USD`}</bdi>;
  const rateDate = formatQuotationDate(exchangeRate.asOf);
  return (
    <>
      <h1 className="qd-title">
        <span>{LABELS.title.en}</span>
        <Ar>{LABELS.title.ar}</Ar>
      </h1>
      <FormTable>
        <Row label={LABELS.patient} value={patient.name} />
        <Row label={LABELS.country} value={patient.country} />
        <Row label={LABELS.condition} value={patient.condition} />
        <Row label={LABELS.date} value={formatQuotationDate(quotation.issuedOn)} />
        <Row label={LABELS.validUntil} value={formatQuotationDate(quotation.validUntil)} />
        <Row
          label={LABELS.exchangeRate}
          value={{
            en: (
              <>
                {rate}
                <span className="qd-second-line">{rateDate.en}</span>
              </>
            ),
            ar: (
              <>
                {rate}
                <span className="qd-second-line">{rateDate.ar}</span>
              </>
            ),
          }}
        />
      </FormTable>
    </>
  );
}

function HospitalOption({
  hospital,
  index,
  quotation,
}: {
  hospital: QuotationHospital;
  index: number;
  quotation: Quotation;
}) {
  const option = OPTIONS[index];
  return (
    <>
      <h2 className="qd-option">
        <span>
          {option ? <span className="qd-option-number">{option.en}</span> : null} {hospital.name.en}
        </span>
        <Ar>
          {option ? <span className="qd-option-number">{option.ar}</span> : null} {hospital.name.ar}
        </Ar>
      </h2>
      <FormTable>
        <Row label={LABELS.doctor} value={hospital.doctor.name} />
        <Row label={LABELS.treatmentPlan} value={hospital.treatmentPlan} />
        <Row label={LABELS.stayInHospital} value={formatDays(hospital.stayInHospital)} />
        <Row label={LABELS.stayInIndia} value={formatDays(hospital.stayInIndia)} />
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
      </FormTable>
    </>
  );
}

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
  return (
    <tr className={isTotal ? "qd-price-row qd-total" : "qd-price-row"}>
      <th scope="row">{label.en}</th>
      <td colSpan={2}>
        <Price price={price} quotation={quotation} />
        {isTotal && price.kind === "fixed" ? (
          <InlineLabel text={LABELS.fixedPackage} className="qd-fixed" />
        ) : null}
      </td>
      <th scope="row">
        <Ar>{label.ar}</Ar>
      </th>
    </tr>
  );
}

function InlineLabel({ text, className = "" }: { text: Bilingual; className?: string }) {
  return (
    <span className={`qd-inline-label ${className}`}>
      <span>{text.en}</span>
      <Ar>{text.ar}</Ar>
    </span>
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
  if (!shown) return <InlineLabel text={LABELS.afterEvaluation} className="qd-after-evaluation" />;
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

/* ---------- hospital ---------- */

function hospitalBlocks(hospital: QuotationHospital): Block[] {
  const { doctor } = hospital;
  const pageUrl = safeHttpUrl(hospital.pageUrl);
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
            <SideBySide text={hospital.city} className="qd-muted" />
            <div className="qd-intro-foot">
              <Accreditations items={hospital.accreditations} />
              {pageUrl ? (
                <a href={pageUrl} className="qd-link">
                  <InlineLabel text={LABELS.hospitalPage} />
                </a>
              ) : null}
            </div>
          </div>
        </div>
      ),
    },
    ...(hasText(hospital.about)
      ? [
          {
            key: "about",
            content: (
              <>
                <Heading text={LABELS.about} />
                <SideBySide text={hospital.about} className="qd-prose" />
              </>
            ),
          },
        ]
      : []),
    ...(hospital.centresOfExcellence.length
      ? [
          {
            key: "centres",
            content: (
              <>
                <Heading text={LABELS.centresOfExcellence} />
                <ul className="qd-centres">
                  {hospital.centresOfExcellence.map((centre, index) => (
                    <li key={index}>
                      <SideBySide text={centre} />
                    </li>
                  ))}
                </ul>
              </>
            ),
          },
        ]
      : []),
    {
      key: "doctor",
      content: (
        <>
          <Heading text={LABELS.yourDoctor} />
          <FormTable>
            <Row
              label={LABELS.doctor}
              value={{
                en: <NameAndSpecialty name={doctor.name.en} specialty={doctor.specialty.en} />,
                ar: <NameAndSpecialty name={doctor.name.ar} specialty={doctor.specialty.ar} />,
              }}
            />
            <Row
              label={LABELS.experience}
              value={{
                en: `${doctor.yearsOfExperience} ${doctor.yearsOfExperience === 1 ? "year" : "years"}`,
                ar: arabicYears(doctor.yearsOfExperience),
              }}
            />
            <Row label={LABELS.languages} value={doctor.languages} />
          </FormTable>
          {hasText(doctor.bio) ? (
            <SideBySide text={doctor.bio} className="qd-prose qd-bio" />
          ) : null}
        </>
      ),
    },
    {
      key: "coverage",
      content: (
        <div className="qd-coverage">
          <CoverageList title={LABELS.included} items={hospital.inclusions} />
          <CoverageList title={LABELS.notIncluded} items={hospital.exclusions} />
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
                  {hospital.notes.map((note, index) => (
                    <li key={index}>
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

function hasText(text: Bilingual): boolean {
  return Boolean(text.en.trim() || text.ar.trim());
}

function NameAndSpecialty({ name, specialty }: { name: string; specialty: string }) {
  return (
    <>
      <strong>{name}</strong>
      <span className="qd-second-line">{specialty}</span>
    </>
  );
}

function arabicYears(years: number): string {
  if (years === 1) return "سنة واحدة";
  if (years === 2) return "سنتان";
  return years <= 10 ? `${years} سنوات` : `${years} سنة`;
}

function CoverageList({ title, items }: { title: Bilingual; items: Bilingual[] }) {
  return (
    <div>
      <Heading text={title} />
      <ul className="qd-lines">
        {items.map((item, index) => (
          <li key={index}>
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

function Services() {
  return (
    <>
      <h2 className="qd-title">
        <span>{LABELS.services.en}</span>
        <Ar>{LABELS.services.ar}</Ar>
      </h2>
      <Lines items={SERVICES} />
    </>
  );
}

function Lines({ items }: { items: Bilingual[] }) {
  return (
    <ul className="qd-lines">
      {items.map((item) => (
        <li key={item.en}>
          <SideBySide text={item} />
        </li>
      ))}
    </ul>
  );
}

function NextSteps() {
  return (
    <>
      <Heading text={LABELS.nextSteps} />
      <ol className="qd-lines">
        {NEXT_STEPS.map((step, index) => (
          <li key={step.en} className="qd-step">
            <b>{index + 1}</b>
            <SideBySide text={step} />
            <b aria-hidden>{index + 1}</b>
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
      <Lines items={DOCUMENTS_TO_BRING} />
    </>
  );
}

function PaymentNote() {
  return (
    <>
      <Heading text={LABELS.payment} />
      <SideBySide text={PAYMENT_NOTE} className="qd-prose" />
    </>
  );
}

function AboutUs() {
  return (
    <>
      <Heading text={LABELS.aboutUs} />
      <SideBySide text={ABOUT_US} className="qd-prose" />
      {COMPANY_LINKS.about ? (
        <a href={COMPANY_LINKS.about} className="qd-link qd-read-more">
          <InlineLabel text={LABELS.readMore} />
        </a>
      ) : null}
    </>
  );
}

const SOCIAL_PAGES = ["instagram", "facebook", "googleBusiness"] as const;

/** RiayahCare's pages to follow. A sample also shows the ones that have no address yet. */
function SocialPages({ showMissing }: { showMissing: boolean }) {
  const pages = SOCIAL_PAGES.filter((page) => COMPANY_LINKS[page] || showMissing);
  if (!pages.length) return null;
  return (
    <ul className="qd-contact">
      {pages.map((page) => {
        const url = COMPANY_LINKS[page];
        return (
          <li key={page}>
            <InlineLabel text={LABELS[page]} />
            {url ? (
              <a href={url} dir="ltr">
                {shortLink(url)}
              </a>
            ) : (
              <InlineLabel text={LABELS.linkMissing} className="qd-missing" />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Contact({ quotation: { contact, isSample = false } }: { quotation: Quotation }) {
  const ways: { label: Bilingual; value: string; href: string }[] = [
    {
      label: LABELS.whatsapp,
      value: contact.whatsapp,
      href: `https://wa.me/${contact.whatsapp.replace(/\D/g, "")}`,
    },
    { label: LABELS.email, value: contact.email, href: `mailto:${contact.email}` },
    {
      label: LABELS.website,
      value: contact.website,
      href: `https://${contact.website}`,
    },
  ];
  return (
    <>
      <Heading text={LABELS.contact} />
      <ul className="qd-contact">
        {ways.map(({ label, value, href }) => (
          <li key={label.en}>
            <InlineLabel text={label} />
            <a href={href} dir="ltr">
              {value}
            </a>
          </li>
        ))}
      </ul>
      <SocialPages showMissing={isSample} />
    </>
  );
}
