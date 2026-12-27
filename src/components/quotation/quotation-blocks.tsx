import type { ReactNode } from "react";
import { hasText, type Quotation, type QuotationHospital } from "@/lib/quotation";
import { safeHttpUrl } from "@/lib/hospital-profile";
import {
  AboutUs,
  Accreditations,
  Both,
  Contact,
  CoverageList,
  Doctor,
  Heading,
  HospitalAmenities,
  HospitalPhoto,
  Lines,
  NextSteps,
  OnRequest,
  PlanAndCost,
  Row,
  Services,
} from "./quotation-parts";
import { DOCUMENTS_TO_BRING, LABELS, PAYMENT_NOTE } from "./quotation-text";

/** One part of the document that is never cut by a page break. */
export type Block = { key: string; content: ReactNode };

export function hospitalIntro(hospital: QuotationHospital): Block {
  const pageUrl = safeHttpUrl(hospital.pageUrl);
  return {
    key: "intro",
    content: (
      <div className="qd-hospital-intro">
        <HospitalPhoto hospital={hospital} />
        <div>
          <h2>
            <Both text={hospital.name} />
          </h2>
          <Both text={hospital.city} layout="inline" className="qd-muted" />
          <div className="qd-intro-foot">
            <Accreditations items={hospital.accreditations} />
            {pageUrl ? (
              <a href={pageUrl} className="qd-link">
                <Both text={LABELS.hospitalPage} layout="inline" />
              </a>
            ) : null}
          </div>
        </div>
      </div>
    ),
  };
}

/** Everything about one hospital after its name and photo. */
export function hospitalDetails(hospital: QuotationHospital, quotation: Quotation): Block[] {
  const blocks: (Block | false | undefined)[] = [
    { key: "plan", content: <PlanAndCost hospital={hospital} quotation={quotation} /> },
    { key: "doctor", content: <Doctor hospital={hospital} /> },
    {
      key: "coverage",
      content: (
        <div className="qd-coverage">
          <CoverageList title={LABELS.included} items={hospital.inclusions} />
          <CoverageList title={LABELS.notIncluded} items={hospital.exclusions} />
        </div>
      ),
    },
    (hasText(hospital.about) || hospital.centresOfExcellence.length > 0) && {
      key: "about",
      content: (
        <>
          <Heading text={LABELS.about} />
          {hasText(hospital.about) ? (
            <Both text={hospital.about} layout="sides" className="qd-prose" />
          ) : null}
          {hospital.centresOfExcellence.length ? (
            <dl className="qd-form qd-centres">
              <Row
                label={LABELS.centresOfExcellence}
                value={{
                  en: hospital.centresOfExcellence.map((centre) => centre.en).join(", "),
                  ar: hospital.centresOfExcellence.map((centre) => centre.ar).join("، "),
                }}
              />
            </dl>
          ) : null}
        </>
      ),
    },
    (hospital.halalFood || hospital.prayerRoom) && {
      key: "amenities",
      content: <HospitalAmenities hospital={hospital} />,
    },
    hospital.notes.length > 0 && {
      key: "notes",
      content: (
        <>
          <Heading text={LABELS.hospitalNotes} />
          <Lines items={hospital.notes} />
        </>
      ),
    },
  ];
  return blocks.filter((block) => !!block);
}

/** What RiayahCare does, the next steps and how to reach us. */
export function serviceBlocks(quotation: Quotation): Block[] {
  return [
    { key: "services", content: <Services /> },
    { key: "onRequest", content: <OnRequest /> },
    { key: "steps", content: <NextSteps /> },
    {
      key: "documents",
      content: (
        <>
          <Heading text={LABELS.documentsToBring} />
          <Lines items={DOCUMENTS_TO_BRING} />
        </>
      ),
    },
    {
      key: "payment",
      content: (
        <>
          <Heading text={LABELS.payment} />
          <Both text={PAYMENT_NOTE} layout="sides" className="qd-prose" />
        </>
      ),
    },
    { key: "about", content: <AboutUs /> },
    { key: "contact", content: <Contact quotation={quotation} /> },
  ];
}
