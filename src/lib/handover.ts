/** The daily handover at 19:00 India time: what a staff member reads, and its email. Pure code. */

import { shortDate } from "./india-week";

export const HANDOVER_HOUR = 19;

export type HandoverPatient = {
  caseId: string;
  leadId: string;
  name: string;
  stage: string;
  /** From the timeline, since 19:00 of the day before. */
  happened: string[];
  pending: string[];
  /** Urgent for tomorrow. */
  tomorrow: string[];
  /** The next thing to do on the journey. */
  next: string;
};
export type HandoverBody = { patients: HandoverPatient[] };

export const isQuiet = (p: HandoverPatient) =>
  !p.happened.length && !p.pending.length && !p.tomorrow.length;

/** Urgent patients first, then those with work, then the quiet ones. */
export function sortPatients(patients: readonly HandoverPatient[]): HandoverPatient[] {
  const rank = (p: HandoverPatient) => (p.tomorrow.length ? 0 : isQuiet(p) ? 2 : 1);
  return [...patients].sort((a, b) => rank(a) - rank(b) || a.leadId.localeCompare(b.leadId));
}

const MAX_EVENTS = 8;

/** The same thing said twice counts once; a very busy day is cut short. */
export function eventLines(events: readonly { title: string; detail: string | null }[]): string[] {
  // The messages are counted in their own line.
  const others = events.filter((e) => e.title !== "Message received");
  const lines = [...new Set(others.map((e) => [e.title, e.detail].filter(Boolean).join(": ")))];
  const rest = lines.length - MAX_EVENTS;
  return rest > 0 ? [...lines.slice(0, MAX_EVENTS), `and ${rest} more on the timeline`] : lines;
}

export function messageLine(incoming: number, outgoing: number): string | null {
  const say = (n: number, who: string) => `${n} ${n === 1 ? "message" : "messages"} ${who}`;
  return (
    [
      incoming ? say(incoming, "from the patient") : null,
      outgoing ? say(outgoing, "from us") : null,
    ]
      .filter(Boolean)
      .join(", ") || null
  );
}

export type HandoverSection = { staffName: string; patients: HandoverPatient[] };

export function handoverCounts(sections: readonly HandoverSection[]) {
  const patients = sections.flatMap((s) => s.patients);
  return { patients: patients.length, urgent: patients.filter((p) => p.tomorrow.length).length };
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One section for a staff member; everyone's for the admin. */
export function renderHandover(input: {
  forDate: string;
  sections: readonly HandoverSection[];
  appUrl: string;
}): { subject: string; text: string; html: string } {
  const { sections, appUrl } = input;
  const day = shortDate(input.forDate);
  const { patients, urgent } = handoverCounts(sections);
  const subject = `Handover ${day}: ${patients} ${patients === 1 ? "patient" : "patients"}, ${urgent} urgent tomorrow`;
  const groups = (p: HandoverPatient): [string, string[]][] => [
    ["Urgent tomorrow", p.tomorrow],
    ["Today", p.happened],
    ["Pending", [...p.pending, `Next step: ${p.next}`]],
  ];
  const text = [
    subject,
    ...sections.flatMap((s) => {
      const list = sortPatients(s.patients);
      const quiet = list.filter(isQuiet);
      return [
        "",
        `== ${s.staffName} (${list.length}) ==`,
        ...list
          .filter((p) => !isQuiet(p))
          .flatMap((p) => [
            "",
            `${p.leadId} ${p.name}, ${p.stage}`,
            ...groups(p).flatMap(([title, lines]) =>
              lines.length ? [`${title}:`, ...lines.map((l) => `- ${l}`)] : [],
            ),
          ]),
        ...(quiet.length
          ? ["", "Nothing new today:", ...quiet.map((p) => `- ${p.leadId} ${p.name}: ${p.next}`)]
          : []),
      ];
    }),
    "",
    `Open in RiayahOS: ${appUrl}/handover`,
    "Internal only. Do not forward to patients.",
  ].join("\n");

  const own = (value: string) =>
    `<span dir="auto" style="unicode-bidi:isolate">${escapeHtml(value)}</span>`;
  const link = (p: HandoverPatient) =>
    `<a href="${escapeHtml(`${appUrl}/case-workspace/${encodeURIComponent(p.leadId)}`)}" style="color:#0f766e">${escapeHtml(p.leadId)}</a> ${own(p.name)}`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#1f2937;max-width:640px">
<h2 style="margin:0 0 8px;font-size:18px">${escapeHtml(subject)}</h2>
${sections
  .map((s) => {
    const list = sortPatients(s.patients);
    const quiet = list.filter(isQuiet);
    return `<h3 style="margin:20px 0 4px;font-size:15px;color:#0f766e">${own(s.staffName)} (${list.length})</h3>
${list
  .filter((p) => !isQuiet(p))
  .map(
    (p) =>
      `<div style="padding:10px 0;border-bottom:1px solid #e5e7eb"><strong>${link(p)}</strong>, ${escapeHtml(p.stage)}${groups(
        p,
      )
        .filter(([, lines]) => lines.length)
        .map(
          ([title, lines]) =>
            `<p style="margin:8px 0 2px;font-weight:bold${title === "Urgent tomorrow" ? ";color:#b91c1c" : ""}">${title}</p><ul style="margin:0;padding-left:20px">${lines.map((l) => `<li>${own(l)}</li>`).join("")}</ul>`,
        )
        .join("")}</div>`,
  )
  .join("")}${
      quiet.length
        ? `<p style="margin:12px 0 2px;font-weight:bold">Nothing new today</p><ul style="margin:0;padding-left:20px">${quiet.map((p) => `<li>${link(p)}: ${escapeHtml(p.next)}</li>`).join("")}</ul>`
        : ""
    }`;
  })
  .join("\n")}
<p style="margin:20px 0 4px"><a href="${escapeHtml(`${appUrl}/handover`)}" style="color:#0f766e">Open in RiayahOS</a></p>
<p style="margin:0;color:#6b7280;font-size:12px">Internal only. Do not forward to patients.</p></div>`;
  return { subject, text, html };
}
