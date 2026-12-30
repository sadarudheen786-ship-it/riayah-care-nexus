import { ChevronDown, MessageCircle } from "lucide-react";
import { whatsappLink, type Quotation } from "@/lib/quotation";
import { LeadLanguage } from "./quotation-language";
import { hospitalDetails, serviceBlocks } from "./quotation-blocks";
import { Both, HospitalCards, PatientFacts, PersonalNote, Title } from "./quotation-parts";
import { confirmMessage, DISCLAIMER, LABELS } from "./quotation-text";
import "./quotation.css";
import "./quotation-phone.css";

/**
 * The patient quotation for a phone: the same data and parts as the A4
 * QuotationDocument in one column, with a button that opens WhatsApp.
 */
export function QuotationPhone({ quotation }: { quotation: Quotation }) {
  const { primaryLanguage, hospitals, contact } = quotation;
  return (
    <LeadLanguage value={primaryLanguage}>
      <article
        className="qd qd-phone"
        lang={primaryLanguage}
        dir={primaryLanguage === "ar" ? "rtl" : "ltr"}
      >
        <header className="qd-phone-head">
          <img
            src="/brand/riayahcare-logo-horizontal.svg"
            width={1000}
            height={250}
            alt="Riayahcare رعاية"
          />
          <p>
            <bdi dir="ltr">{quotation.number}</bdi>
            {quotation.isSample ? (
              <Both text={LABELS.sample} layout="inline" className="qd-sample" />
            ) : null}
          </p>
        </header>
        <div className="qd-phone-body">
          <PersonalNote quotation={quotation} />
          <Title text={LABELS.title} isMain />
          <PatientFacts quotation={quotation} />
          <section>
            <HospitalCards quotation={quotation} />
          </section>
          {hospitals.map((hospital, index) => (
            <details key={index} className="qd-more" open={hospitals.length === 1}>
              <summary>
                <span>
                  <Both text={LABELS.fullDetails} layout="inline" className="qd-card-label" />
                  <Both text={hospital.name} />
                </span>
                <ChevronDown aria-hidden />
              </summary>
              {hospitalDetails(hospital, quotation).map((block) => (
                <section key={block.key}>{block.content}</section>
              ))}
            </details>
          ))}
          {serviceBlocks(quotation).map((block) => (
            <section key={block.key}>{block.content}</section>
          ))}
          <Both text={DISCLAIMER} className="qd-phone-disclaimer" />
        </div>
        {contact.whatsapp ? (
          <div className="qd-confirm">
            <a
              href={whatsappLink(contact.whatsapp, confirmMessage(quotation))}
              target="_blank"
              rel="noreferrer"
            >
              <MessageCircle aria-hidden />
              <Both text={LABELS.confirmOnWhatsapp} />
            </a>
          </div>
        ) : null}
      </article>
    </LeadLanguage>
  );
}
