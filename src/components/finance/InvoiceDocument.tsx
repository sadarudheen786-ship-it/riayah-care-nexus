import type { ReactNode } from "react";
import { formatMoney, longDate, type InvoiceDocument as Invoice } from "@/lib/finance";
import { formatQuotationDate } from "@/lib/quotation";
import "../quotation/quotation.css";
import "./invoice.css";

/** One line in both languages. */
function Both({ en, ar, className = "" }: { en: ReactNode; ar: ReactNode; className?: string }) {
  return (
    <span className={`inv-both ${className}`}>
      <span lang="en" dir="ltr">
        {en}
      </span>
      <span lang="ar" dir="rtl" className="qd-ar">
        {ar}
      </span>
    </span>
  );
}

/** The A4 page: what the PDF shows. */
export function InvoiceDocument({ invoice }: { invoice: Invoice }) {
  const { details, currency } = invoice;
  const { seller, buyer } = details;
  const date = { en: longDate(invoice.issuedOn), ar: formatQuotationDate(invoice.issuedOn).ar };
  const amount = (value: number) => <bdi dir="ltr">{formatMoney(value, currency)}</bdi>;
  return (
    <article className="qd" lang="en" dir="ltr">
      <style>{"@page { size: A4; margin: 0; }"}</style>
      <div className="qd-pages">
        <section className="qd-page" aria-label={`Invoice ${invoice.number}`}>
          <header className="qd-page-head" data-cover>
            <span className="qd-number">
              <bdi dir="ltr">{invoice.number}</bdi>
            </span>
            <img
              src="/brand/riayahcare-logo-stacked.svg"
              width={600}
              height={620}
              alt="RiayahCare رعاية"
            />
          </header>
          <div className="qd-page-body">
            <h1 className="inv-title">
              <Both en="Invoice" ar="فاتورة" />
            </h1>
            {invoice.isCancelled ? (
              <p className="inv-cancelled">
                <Both en="Cancelled" ar="ملغاة" />
              </p>
            ) : null}
            <dl className="inv-facts">
              <Fact en="Invoice number" ar="رقم الفاتورة">
                <bdi dir="ltr">{invoice.number}</bdi>
              </Fact>
              <Fact en="Date" ar="التاريخ">
                <Both {...date} />
              </Fact>
              <Fact en="Our reference" ar="المرجع">
                <bdi dir="ltr">{details.reference}</bdi>
              </Fact>
            </dl>
            <div className="inv-parties">
              <div>
                <Both en="From" ar="من" className="inv-label" />
                <p>
                  <strong dir="auto">{seller.name}</strong>
                </p>
                <p dir="auto">{seller.address}</p>
                {seller.taxNumber ? (
                  <Both en="Tax number" ar="الرقم الضريبي" className="inv-label" />
                ) : null}
                {seller.taxNumber ? <p dir="ltr">{seller.taxNumber}</p> : null}
              </div>
              <div>
                <Both en="To" ar="إلى" className="inv-label" />
                <p>
                  <strong dir="auto">{buyer.name}</strong>
                </p>
                {buyer.address ? <p dir="auto">{buyer.address}</p> : null}
              </div>
            </div>
            <table className="inv-table">
              <thead>
                <tr>
                  <th scope="col">
                    <Both en="Description" ar="الوصف" />
                  </th>
                  <th scope="col">
                    <Both en="Amount" ar="المبلغ" />
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <p dir="ltr">{details.item.en}</p>
                    <p dir="rtl" lang="ar" className="qd-ar">
                      {details.item.ar}
                    </p>
                  </td>
                  <td>{amount(invoice.amount)}</td>
                </tr>
              </tbody>
              <tfoot>
                {invoice.taxRate !== null ? (
                  <tr>
                    <th scope="row">
                      <Both en={`Tax ${invoice.taxRate}%`} ar={`الضريبة ${invoice.taxRate}%`} />
                    </th>
                    <td>{amount(invoice.taxAmount)}</td>
                  </tr>
                ) : null}
                <tr>
                  <th scope="row">
                    <Both en="Total" ar="الإجمالي" />
                  </th>
                  <td>{amount(invoice.total)}</td>
                </tr>
              </tfoot>
            </table>
            <div className="inv-bank">
              <Both en="Please pay to" ar="تفاصيل الدفع" className="inv-label" />
              <p dir="auto">{seller.bank}</p>
            </div>
          </div>
          <footer className="qd-page-foot">
            <Both
              en="Please write the invoice number on your payment. Thank you."
              ar="يرجى كتابة رقم الفاتورة عند الدفع. شكراً لكم."
            />
          </footer>
        </section>
      </div>
    </article>
  );
}

function Fact({ en, ar, children }: { en: string; ar: string; children: ReactNode }) {
  return (
    <div>
      <dt className="inv-label">
        <Both en={en} ar={ar} />
      </dt>
      <dd>{children}</dd>
    </div>
  );
}
