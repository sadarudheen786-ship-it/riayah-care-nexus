/**
 * The AI case brief is written from ALL evidence on a lead, never just the
 * newest message: medical report readings first, then voice-note translations,
 * then WhatsApp text, plus the patient details already on file. Pure helpers,
 * shared by the brief generator and its tests.
 */

export type CaseEvidence = {
  person: {
    name: string | null;
    nationality: string | null;
    countryOfResidence: string | null;
    city: string | null;
    age: number | null;
    gender: string | null;
    email: string | null;
    /** The WhatsApp/phone number is always known for WhatsApp leads. */
    phoneKnown: boolean;
  };
  condition: string | null;
  specialty: string | null;
  reports: Array<{
    date: string | null;
    hospitalOrLab: string | null;
    diagnosis: string | null;
    summary: string | null;
    findings: string[];
  }>;
  /** Newest first. */
  voiceNotes: Array<{
    at: string;
    english: string | null;
    summary: string | null;
    transcript: string;
  }>;
  /** Newest first. */
  messages: Array<{ at: string; text: string }>;
};

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
const day = (iso: string) => iso.slice(0, 10);

/** How many separate pieces of evidence the case has (reports, voice notes, messages). */
export function evidenceCount(e: CaseEvidence): number {
  return e.reports.length + e.voiceNotes.length + e.messages.length;
}

/** The evidence as one text for the AI, most reliable first, so a length cut drops chit-chat. */
export function caseEvidenceText(e: CaseEvidence): string {
  const lines: string[] = [];
  const known: string[] = [];
  const p = e.person;
  if (p.name) known.push(`Name: ${p.name}`);
  if (p.nationality) known.push(`Nationality: ${p.nationality}`);
  if (p.countryOfResidence) known.push(`Country of residence: ${p.countryOfResidence}`);
  if (p.city) known.push(`City: ${p.city}`);
  if (p.age !== null) known.push(`Age: ${p.age}`);
  if (p.gender) known.push(`Gender: ${p.gender}`);
  if (p.email) known.push("Email: on file");
  if (p.phoneKnown) known.push("Phone / WhatsApp number: on file");
  if (e.condition) known.push(`Condition on the lead: ${e.condition}`);
  if (e.specialty) known.push(`Specialty on the lead: ${e.specialty}`);
  lines.push("KNOWN PATIENT DETAILS (already on file; never list these as missing):");
  lines.push(...(known.length ? known.map((k) => `- ${k}`) : ["- none yet"]));

  lines.push("");
  if (e.reports.length) {
    lines.push(
      `MEDICAL REPORTS ALREADY RECEIVED (${e.reports.length}; the main source for the condition):`,
    );
    e.reports.slice(0, 8).forEach((r, i) => {
      const head = [r.date ? `dated ${r.date}` : null, r.hospitalOrLab].filter(Boolean).join(", ");
      lines.push(`Report ${i + 1}${head ? ` (${head})` : ""}:`);
      if (r.diagnosis) lines.push(`  Diagnosis stated: ${clip(r.diagnosis, 300)}`);
      if (r.summary) lines.push(`  Summary: ${clip(r.summary, 1200)}`);
      for (const f of r.findings.slice(0, 10)) lines.push(`  - ${clip(f, 200)}`);
    });
  } else {
    lines.push("MEDICAL REPORTS: none received yet.");
  }

  if (e.voiceNotes.length) {
    lines.push("", "VOICE NOTES FROM THE PATIENT (newest first; English where translated):");
    for (const v of e.voiceNotes.slice(0, 10)) {
      const text = v.english ?? v.transcript;
      lines.push(`- ${day(v.at)}: ${clip(text, 800)}`);
      if (v.summary) lines.push(`  (summary: ${clip(v.summary, 300)})`);
    }
  }
  if (e.messages.length) {
    lines.push("", "WHATSAPP MESSAGES FROM THE PATIENT (newest first):");
    for (const m of e.messages.slice(0, 20)) lines.push(`- ${day(m.at)}: ${clip(m.text, 400)}`);
  }
  return lines.join("\n");
}

const SPECIFIC_TEST =
  /\b(mri|ct|x-?ray|scan|ultrasound|ecg|echo|blood|biopsy|angiogra|pet|histopath|lab|test|bone density|dexa)\w*/i;

/**
 * Drops "missing information" items the case already has: reports when reports
 * were received (unless a specific newer test is asked for), and person details
 * that are on file. The AI is told the same; this is the safety net.
 */
export function cleanMissingInfo(items: readonly string[], e: CaseEvidence): string[] {
  const p = e.person;
  return items.filter((raw) => {
    const item = raw.toLowerCase();
    if (
      e.reports.length &&
      /\b(reports?|records?|documents?)\b/.test(item) &&
      !SPECIFIC_TEST.test(item)
    )
      return false;
    if (p.nationality && /national/.test(item)) return false;
    if (p.countryOfResidence && /(country|residen|where .* live)/.test(item)) return false;
    if (p.city && /\bcity\b/.test(item)) return false;
    if (p.name && /\bname\b/.test(item)) return false;
    if (p.age !== null && /\b(age|date of birth|dob)\b/.test(item)) return false;
    if (p.gender && /\b(gender|sex)\b/.test(item)) return false;
    if (p.email && /\be-?mail\b/.test(item)) return false;
    if (p.phoneKnown && /(phone|contact number|whatsapp|mobile)/.test(item)) return false;
    return true;
  });
}
