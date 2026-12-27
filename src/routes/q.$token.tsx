import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { MessageCircle } from "lucide-react";
import { QUOTATION_FONTS } from "@/components/quotation/quotation-fonts";
import { QuotationPhone } from "@/components/quotation/QuotationPhone";
import { LINK_PAGE } from "@/components/quotation/quotation-text";
import { COMPANY_CONTACT } from "@/lib/company-links";
import { whatsappLink, type Bilingual } from "@/lib/quotation";
import { getPatientQuotation } from "@/lib/quotation-links.functions";

/**
 * A patient's private link. Open without a sign-in (see isPatientPage); the
 * title and the link preview in WhatsApp name no patient.
 */
export const Route = createFileRoute("/q/$token")({
  head: () => ({
    meta: [
      { title: "RiayahCare رعاية" },
      { name: "description", content: "Your treatment quotation · عرض سعر العلاج" },
      { name: "robots", content: "noindex, nofollow" },
      // Keeps the private address from the websites the page links to.
      { name: "referrer", content: "no-referrer" },
    ],
    links: [QUOTATION_FONTS],
  }),
  component: PatientQuotationPage,
});

function PatientQuotationPage() {
  const { token } = Route.useParams();
  const fetchQuotation = useServerFn(getPatientQuotation);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["patient-quotation", token],
    // "Open as patient" adds #staff, so that it does not count as opened by the patient.
    queryFn: () => fetchQuotation({ data: { token, isStaff: window.location.hash === "#staff" } }),
    staleTime: 5 * 60_000,
  });

  if (data?.status === "ok") {
    return (
      <main className="min-h-dvh bg-muted">
        <QuotationPhone quotation={data.quotation} />
      </main>
    );
  }
  if (isLoading) return <Message text={LINK_PAGE.loading} />;
  if (!data) return <Message text={LINK_PAGE.failed} onRetry={() => void refetch()} />;
  return <Message text={LINK_PAGE[data.status]} hasContact />;
}

function Message({
  text,
  hasContact = false,
  onRetry,
}: {
  text: Bilingual;
  hasContact?: boolean;
  onRetry?: () => void;
}) {
  const button =
    "inline-flex min-h-12 items-center justify-center gap-2 rounded-md bg-primary px-5 font-medium text-primary-foreground";
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-white p-6 text-center text-lg text-neutral-900">
      <img
        src="/brand/riayahcare-logo-horizontal.svg"
        width={1000}
        height={250}
        alt="RiayahCare رعاية"
        className="h-auto w-56"
      />
      <div role="status" className="max-w-sm space-y-3">
        <p lang="ar" dir="rtl">
          {text.ar}
        </p>
        <p lang="en">{text.en}</p>
      </div>
      {onRetry ? (
        <button type="button" className={button} onClick={onRetry}>
          {LINK_PAGE.retry.ar} · {LINK_PAGE.retry.en}
        </button>
      ) : null}
      {hasContact ? (
        <a href={whatsappLink(COMPANY_CONTACT.whatsapp)} className={button}>
          <MessageCircle className="h-5 w-5" aria-hidden />
          {LINK_PAGE.contact.ar} · {LINK_PAGE.contact.en}
        </a>
      ) : null}
    </main>
  );
}
