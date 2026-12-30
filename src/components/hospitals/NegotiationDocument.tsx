import type { ReactNode } from "react";
import { longDate } from "@/lib/finance";
import { hoursText, sumText, type Pack } from "@/lib/negotiation";
import "../quotation/quotation.css";
import "../finance/invoice.css";

/** The A4 page: on the screen, and what the PDF shows. */
export function NegotiationDocument({ pack }: { pack: Pack }) {
  const none = "No data in this period";
  const groups: { title: string; lines: [string, ReactNode][] }[] = [
    {
      title: "Patients",
      lines: [
        ["Patients sent to them", pack.sent],
        ["Patients treated there", pack.treated],
        ["Total of the bills", sumText(pack.bills)],
        [
          "Our share of their patients from abroad",
          pack.share
            ? `About ${pack.share.percent}% (they treat about ${pack.share.patientsPerYear.toLocaleString("en")} a year${pack.share.source ? `; source: ${pack.share.source}` : ""})`
            : "Not known",
        ],
      ],
    },
    {
      title: "Commission on these bills",
      lines: [
        ["Expected", sumText(pack.expected)],
        ["Received", sumText(pack.received)],
        ["Overdue today", sumText(pack.overdue)],
        [
          "Time until they pay",
          pack.daysToPay
            ? `${pack.daysToPay.days} days on average (${pack.daysToPay.count} paid)`
            : none,
        ],
      ],
    },
    {
      title: "Service",
      lines: [
        [
          "Time until they answer our reports and requests",
          pack.replyHours === null ? none : `${hoursText(pack.replyHours)} on average`,
        ],
        ["Requests answered", pack.asked ? `${pack.answered} of ${pack.asked}` : none],
        ["Complaints from patients", pack.complaints],
        [
          "Rating by patients",
          pack.rating
            ? `${pack.rating.average} of 5 (${pack.rating.count} ${pack.rating.count === 1 ? "answer" : "answers"})`
            : none,
        ],
      ],
    },
  ];
  return (
    <article className="qd pack" lang="en" dir="ltr">
      <style>{"@page { size: A4; margin: 0; }"}</style>
      <div className="qd-pages">
        <section className="qd-page" aria-label={`Negotiation pack for ${pack.hospital}`}>
          <header className="qd-page-head" data-cover>
            <span className="qd-number">For internal use only</span>
            <img
              src="/brand/riayahcare-logo-stacked.svg"
              width={600}
              height={620}
              alt="RiayahCare رعاية"
            />
          </header>
          <div className="qd-page-body">
            <h1 className="inv-title">Negotiation pack</h1>
            <p>
              <strong dir="auto">{pack.hospital}</strong>, {longDate(pack.from)} to{" "}
              {longDate(pack.to)}
            </p>
            {groups.map((group) => (
              <table key={group.title} className="inv-table pack-table">
                <thead>
                  <tr>
                    <th scope="colgroup" colSpan={2}>
                      {group.title}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {group.lines.map(([label, value]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      <td>{value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
            <div className="inv-bank">
              <h2 className="inv-label">Suggested points to talk about</h2>
              {pack.points.length ? (
                <ol className="pack-points">
                  {pack.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ol>
              ) : (
                <p>There is not enough data in this period. Choose a longer one.</p>
              )}
            </div>
          </div>
          <footer className="qd-page-foot">
            <span>The bills and the commission are those with a bill date in this period.</span>
          </footer>
        </section>
      </div>
    </article>
  );
}
