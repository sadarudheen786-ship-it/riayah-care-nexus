import { ArrowDown, FileUp, MapPin, MessageCircle, ShieldCheck } from "lucide-react";
import { SERVICE_ICONS } from "@/components/quotation/service-icons";
import { DISCLAIMER, SERVICES } from "@/components/quotation/quotation-text";
import { COMPANY_CONTACT, COMPANY_LINKS } from "@/lib/company-links";
import { CONSENT_YES } from "@/lib/first-reply";
import {
  FORM_COUNTRIES,
  FORM_LIMITS,
  MAX_FILES,
  MAX_FILE_BYTES,
  OPINION_PATH,
  opinionMessage,
  readTracking,
} from "@/lib/opinion";
import type { OpenForm, PageHospital } from "@/lib/opinion.server";
import { whatsappLink, type Bilingual } from "@/lib/quotation";
import type { ReplyLanguage } from "@/lib/whatsapp-replies";
import { FORM_MESSAGES, PAGE, STEPS } from "./opinion-text";
import css from "./opinion.css?inline";

const FONT =
  "https://fonts.googleapis.com/css2?family=Readex+Pro:wght@400;500;600;700&display=swap";

type PageProps = {
  url: URL;
  language: ReplyLanguage;
  hospitals: PageHospital[];
  form: OpenForm | null;
};

/** Services that stand on their own, above the list. */
const COMFORT = ["halalFood", "visa", "translator"];
const isComfort = (service: (typeof SERVICES)[number]) => COMFORT.includes(service.icons[0]);

export function OpinionPage({ url, language, hospitals, form }: PageProps) {
  const say = (text: Bilingual) => text[language];
  const tracking = readTracking(url.searchParams);
  const chat = (kind: "ask" | "sent") =>
    whatsappLink(COMPANY_CONTACT.whatsapp, opinionMessage(kind, language, tracking));
  const other = new URLSearchParams(url.searchParams);
  if (language === "ar") other.set("lang", "en");
  else other.delete("lang");
  const otherUrl = `${OPINION_PATH}${other.size ? `?${other}` : ""}`;
  const withPhoto = hospitals.filter((h) => h.photo);
  const withoutPhoto = hospitals.filter((h) => !h.photo);
  const whatsappButton = (className = "") => (
    <a className={`button ${className}`} href={chat("ask")} rel="noopener">
      <MessageCircle aria-hidden />
      {say(PAGE.whatsapp)}
    </a>
  );
  return (
    <html lang={language} dir={language === "ar" ? "rtl" : "ltr"}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{say(PAGE.title)}</title>
        <meta name="description" content={say(PAGE.description)} />
        <meta name="theme-color" content="#0a453f" />
        <meta property="og:title" content={say(PAGE.title)} />
        <meta property="og:description" content={say(PAGE.description)} />
        <meta property="og:type" content="website" />
        <link rel="canonical" href={`${url.origin}${OPINION_PATH}`} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={FONT} />
        <style dangerouslySetInnerHTML={{ __html: css }} />
      </head>
      <body>
        <header className="top wrap">
          <img
            src="/brand/riayahcare-logo-horizontal.svg"
            width={1000}
            height={250}
            alt="Riayahcare رعاية"
          />
          <a href={otherUrl} lang={language === "ar" ? "en" : "ar"} className="switch">
            {say(PAGE.otherLanguage)}
          </a>
        </header>
        <main>
          <section className="hero">
            <div className="wrap">
              <h1>{say(PAGE.headline)}</h1>
              <p>{say(PAGE.lead)}</p>
              <div className="actions">
                {whatsappButton("gold")}
                {form ? (
                  <a className="quiet" href="#form">
                    {say(PAGE.toForm)}
                    <ArrowDown aria-hidden />
                  </a>
                ) : null}
              </div>
            </div>
          </section>

          <section className="wrap">
            <h2>{say(PAGE.stepsTitle)}</h2>
            <ol className="steps">
              {STEPS.map((step) => (
                <li key={step.title.en}>
                  <h3>{say(step.title)}</h3>
                  <p>{say(step.text)}</p>
                </li>
              ))}
            </ol>
            <p className="time">{say(PAGE.time)}</p>
          </section>

          {hospitals.length ? (
            <section className="tint">
              <div className="wrap">
                <h2>{say(PAGE.hospitalsTitle)}</h2>
                {withPhoto.length ? (
                  <ul className="hospitals">
                    {withPhoto.map((h) => (
                      <li key={h.name.en}>
                        <figure>
                          <img src={h.photo?.url} alt="" loading="lazy" decoding="async" />
                          {h.photo?.credit ? <small dir="auto">{h.photo.credit}</small> : null}
                        </figure>
                        <HospitalName hospital={h} language={language} />
                      </li>
                    ))}
                  </ul>
                ) : null}
                {withoutPhoto.length ? (
                  <ul className="names">
                    {withoutPhoto.map((h) => (
                      <li key={h.name.en}>
                        <HospitalName hospital={h} language={language} />
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </section>
          ) : null}

          <section className="wrap">
            <h2>{say(PAGE.comfortTitle)}</h2>
            <ul className="comfort">
              {COMFORT.flatMap((name) => SERVICES.find((s) => s.icons[0] === name) ?? []).map(
                (service) => (
                  <Service key={service.icons[0]} service={service} language={language} />
                ),
              )}
            </ul>
            <h2>{say(PAGE.servicesTitle)}</h2>
            <ul className="services">
              {SERVICES.filter((s) => !isComfort(s)).map((service) => (
                <Service key={service.icons[0]} service={service} language={language} />
              ))}
            </ul>
          </section>

          {form ? (
            <section className="tint" id="form">
              <div className="wrap narrow">
                <h2>{say(PAGE.formTitle)}</h2>
                <Form
                  form={form}
                  language={language}
                  country={url.searchParams.get("c")}
                  chatAfter={chat("sent")}
                />
              </div>
            </section>
          ) : null}
        </main>
        <footer className="wrap">
          <p>{say(PAGE.notHospital)}</p>
          <p>{say(DISCLAIMER)}</p>
          <p className="links">
            <a href={whatsappLink(COMPANY_CONTACT.whatsapp)}>
              <bdi dir="ltr">{COMPANY_CONTACT.whatsapp}</bdi>
            </a>
            <a href={COMPANY_LINKS.about ?? `https://${COMPANY_CONTACT.website}`}>
              <bdi dir="ltr">{COMPANY_CONTACT.website}</bdi>
            </a>
          </p>
        </footer>
        <div className="bar">{whatsappButton()}</div>
        {form ? <script src="/opinion.js" defer /> : null}
      </body>
    </html>
  );
}

function HospitalName({ hospital, language }: { hospital: PageHospital; language: ReplyLanguage }) {
  return (
    <>
      <h3 dir="auto">{hospital.name[language]}</h3>
      {hospital.city ? (
        <p>
          <MapPin aria-hidden />
          <bdi>{hospital.city[language]}</bdi>
        </p>
      ) : null}
    </>
  );
}

function Service({
  service,
  language,
}: {
  service: (typeof SERVICES)[number];
  language: ReplyLanguage;
}) {
  const Icon = SERVICE_ICONS[service.icons[0]];
  return (
    <li>
      <Icon aria-hidden />
      <span>{service.text[language]}</span>
    </li>
  );
}

function Form({
  form,
  language,
  country,
  chatAfter,
}: {
  form: OpenForm;
  language: ReplyLanguage;
  country: string | null;
  chatAfter: string;
}) {
  const say = (text: Bilingual) => text[language];
  const chosen = FORM_COUNTRIES.find((c) => c.code === country);
  const settings = {
    language,
    siteKey: form.siteKey,
    consentKey: form.consentKey,
    maxFiles: MAX_FILES,
    maxBytes: MAX_FILE_BYTES,
    text: Object.fromEntries(Object.entries(FORM_MESSAGES).map(([key, text]) => [key, say(text)])),
  };
  const error = (name: string) => <p className="error" id={`${name}-error`} hidden />;
  return (
    <>
      <form noValidate data-settings={JSON.stringify(settings)}>
        <div className="field">
          <label htmlFor="name">{say(PAGE.name)}</label>
          <input
            id="name"
            name="name"
            autoComplete="name"
            dir="auto"
            maxLength={FORM_LIMITS.name}
            aria-describedby="name-error"
          />
          {error("name")}
        </div>
        <div className="field">
          <label htmlFor="country">{say(PAGE.country)}</label>
          <select
            id="country"
            name="country"
            defaultValue={chosen?.code ?? ""}
            aria-describedby="country-error"
          >
            <option value="" disabled />
            {FORM_COUNTRIES.map((c) => (
              <option key={c.code} value={c.code} data-dial={c.dial}>
                {c[language]}
              </option>
            ))}
          </select>
          {error("country")}
        </div>
        <div className="field">
          <label htmlFor="phone">{say(PAGE.phone)}</label>
          <div className="phone" dir="ltr">
            <span id="dial" aria-hidden="true">
              {chosen?.dial ? `+${chosen.dial}` : "+"}
            </span>
            <input
              id="phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={30}
              aria-describedby="phone-hint phone-error"
            />
          </div>
          <p className="hint" id="phone-hint">
            {say(PAGE.phoneHint)}
          </p>
          {error("phone")}
        </div>
        <div className="field">
          <label htmlFor="condition">{say(PAGE.condition)}</label>
          <textarea
            id="condition"
            name="condition"
            rows={3}
            dir="auto"
            maxLength={FORM_LIMITS.condition}
            aria-describedby="condition-error"
          />
          {error("condition")}
        </div>
        <div className="field">
          <span className="label" id="files-label">
            {say(PAGE.files)}
          </span>
          <label className="files">
            <input
              id="files"
              type="file"
              multiple
              accept="application/pdf,image/jpeg,image/png"
              aria-labelledby="files-label"
              aria-describedby="files-hint files-error"
            />
            <FileUp aria-hidden />
            {say(PAGE.addFiles)}
          </label>
          <ul id="file-list" />
          <p className="hint" id="files-hint">
            {say(PAGE.filesHint)}
          </p>
          {error("files")}
        </div>
        <div className="field consent">
          <p id="consent-text">{form.consent[language]}</p>
          <label>
            <input
              id="consent"
              type="checkbox"
              aria-describedby="consent-text consent-error"
              required
            />
            {CONSENT_YES[language]}
          </label>
          {error("consent")}
        </div>
        <div id="check" />
        <p className="error" id="form-error" role="alert" hidden />
        <button type="submit" className="button">
          {say(PAGE.send)}
        </button>
        <p className="hint" id="progress" role="status" />
        <p className="hint private">
          <ShieldCheck aria-hidden />
          {say(PAGE.formNote)}
        </p>
        <noscript>{say(FORM_MESSAGES.failed)}</noscript>
      </form>
      <div id="done" tabIndex={-1} hidden>
        <h3>{say(PAGE.doneTitle)}</h3>
        <p>{say(PAGE.doneText)}</p>
        <p className="error" id="done-files" hidden />
        <a className="button" href={chatAfter} rel="noopener">
          <MessageCircle aria-hidden />
          {say(PAGE.doneButton)}
        </a>
      </div>
    </>
  );
}
