import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { packIntoPages, type Bilingual, type Quotation } from "@/lib/quotation";
import { LeadLanguage } from "./quotation-language";
import { hospitalDetails, hospitalIntro, serviceBlocks, type Block } from "./quotation-blocks";
import { Both, HospitalCards, PatientFacts, PersonalNote, Title } from "./quotation-parts";
import { DISCLAIMER, LABELS } from "./quotation-text";
import "./quotation.css";

const LOGO = { src: "/brand/riayahcare-logo-horizontal.svg", width: 1000, height: 250 };
const COVER_LOGO = { src: "/brand/riayahcare-logo-stacked.svg", width: 600, height: 620 };

/** Pixels kept free on each page: text heights differ slightly when zoomed or printed. */
const ROUNDING_ALLOWANCE = 10;

/** Every section starts on a new page. */
type Section = {
  key: string;
  blocks: Block[];
  /** Repeated in the header of each of its pages, so a second page says whose it is. */
  name?: Bilingual;
};

/**
 * The patient quotation as A4 pages in the style of an official document. The
 * leading language (`quotation.primaryLanguage`) comes first on every line: Arabic
 * from the right, English from the left. Cover with the hospitals side by side, one
 * section per hospital, and Riayahcare's services. Everything shown comes from
 * `quotation`; the fixed wording is in quotation-text.ts. Print it to get the PDF.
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
      name: section.name,
      blocks: blocks.flatMap((block) => section.blocks[block] ?? []),
    })),
  );

  const { primaryLanguage } = quotation;
  return (
    <LeadLanguage value={primaryLanguage}>
      <article className="qd" lang={primaryLanguage} dir={primaryLanguage === "ar" ? "rtl" : "ltr"}>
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
            <Page
              key={page.key}
              quotation={quotation}
              name={page.name}
              number={index + 1}
              total={pages.length}
            >
              {page.blocks.map((block) => (
                <div key={block.key}>{block.content}</div>
              ))}
            </Page>
          ))}
        </div>
      </article>
    </LeadLanguage>
  );
}

function buildSections(quotation: Quotation): Section[] {
  return [
    {
      key: "cover",
      blocks: [
        ...(quotation.preparedBy
          ? [{ key: "note", content: <PersonalNote quotation={quotation} /> }]
          : []),
        {
          key: "title",
          content: (
            <>
              <Title text={LABELS.title} isMain />
              <PatientFacts quotation={quotation} />
            </>
          ),
        },
        { key: "cards", content: <HospitalCards quotation={quotation} /> },
      ],
    },
    // By position: two options may come from the same hospital.
    ...quotation.hospitals.map((hospital, index) => ({
      key: `hospital-${index}`,
      name: hospital.name,
      blocks: [hospitalIntro(hospital), ...hospitalDetails(hospital, quotation)],
    })),
    { key: "services", blocks: serviceBlocks(quotation) },
  ];
}

function Page({
  quotation,
  number,
  total,
  name,
  children,
}: {
  quotation: Quotation;
  name?: Bilingual;
  number: number;
  total: number;
  children?: ReactNode;
}) {
  const isCover = number === 1;
  return (
    <section className="qd-page" aria-label={`Page ${number} of ${total}`}>
      <header className="qd-page-head" data-cover={isCover || undefined}>
        <span className="qd-number">
          {isCover ? <Both text={LABELS.quotationNumber} layout="inline" /> : null}
          <bdi dir="ltr">{quotation.number}</bdi>
          {name ? (
            <span className="qd-running-name" lang={quotation.primaryLanguage}>
              {name[quotation.primaryLanguage]}
            </span>
          ) : null}
        </span>
        <img {...(isCover ? COVER_LOGO : LOGO)} alt="Riayahcare رعاية" />
        {quotation.isSample ? (
          <Both text={LABELS.sample} layout="inline" className="qd-sample" />
        ) : null}
      </header>
      <div className="qd-page-body" data-page-body>
        {children}
      </div>
      <footer className="qd-page-foot">
        <Both text={DISCLAIMER} layout="sides" />
        <p>
          <span dir="ltr">
            <strong>Riayahcare</strong> ·{" "}
            <a href={`https://${quotation.contact.website}`}>{quotation.contact.website}</a>
          </span>
          <Both
            text={{ en: `Page ${number} of ${total}`, ar: `صفحة ${number} من ${total}` }}
            layout="inline"
            className="qd-page-count"
          />
        </p>
      </footer>
    </section>
  );
}
