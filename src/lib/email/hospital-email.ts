/**
 * Builds the email RiayahCare sends to a hospital's international desk to ask
 * for a medical opinion. Pure and client-safe so it can be tested.
 *
 * Internal-only material never goes in: no readiness score, no temperature,
 * no AI treatment options, no patient phone number or email.
 */

export type HospitalEmailInput = {
  leadId: string;
  hospitalName: string;
  patientName: string | null;
  age: number | null;
  gender: string | null;
  nationality: string | null;
  countryOfResidence: string | null;
  specialty: string | null;
  condition: string | null;
  keyFindings: string[];
  /** One short line per medical report, e.g. "MRI knee (KIMS, 12 Nov 2026): ...". */
  reportSummaries?: string[];
  attachmentNames: string[];
  coordinatorNote: string | null;
  senderName: string;
};

export type BuiltEmail = { subject: string; html: string; text: string };

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function oneLine(value: string | null | undefined, max = 90): string | null {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function ageFromBirthDate(dateOfBirth: string | null, now = new Date()): number | null {
  if (!dateOfBirth) return null;
  const birth = new Date(dateOfBirth);
  if (Number.isNaN(birth.getTime())) return null;
  let age = now.getFullYear() - birth.getFullYear();
  const beforeBirthday =
    now.getMonth() < birth.getMonth() ||
    (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate());
  if (beforeBirthday) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

export function hospitalOpinionSubject(
  input: Pick<HospitalEmailInput, "leadId" | "specialty" | "condition"> & {
    patientName?: string | null;
  },
): string {
  const parts = ["Medical opinion request", input.leadId];
  const name = oneLine(input.patientName, 50);
  if (name) parts.push(name);
  const specialty = oneLine(input.specialty, 40);
  const condition = oneLine(input.condition, 60);
  if (specialty) parts.push(specialty);
  if (condition) parts.push(condition);
  return parts.join(" – ");
}

/**
 * A short written summary of the patient for the hospital, built only from
 * what is recorded (no AI, so nothing is invented).
 */
/** Lower-cases the first letter for use mid-sentence, but keeps acronyms like "MRI". */
function lowerFirst(text: string): string {
  if (text.length > 1 && /^[A-Z]{2}/.test(text)) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

export function buildPatientSummary(
  input: Pick<
    HospitalEmailInput,
    | "patientName"
    | "age"
    | "gender"
    | "nationality"
    | "countryOfResidence"
    | "specialty"
    | "condition"
    | "keyFindings"
  >,
): string {
  const name = input.patientName?.trim() || "The patient";
  const gender = input.gender?.trim().toLowerCase();
  const genderWord =
    gender === "male" || gender === "m"
      ? "male"
      : gender === "female" || gender === "f"
        ? "female"
        : null;
  const who = [
    input.age !== null ? `${input.age}-year-old` : null,
    genderWord,
    input.nationality?.trim() || null,
  ]
    .filter(Boolean)
    .join(" ");
  let first = name;
  if (who) first += `, a ${who}${genderWord || input.nationality ? "" : " patient"},`;

  const condition = input.condition?.trim().replace(/[.\s]+$/, "");
  const sentences: string[] = [];
  sentences.push(
    condition
      ? `${first} has been referred to us with ${lowerFirst(condition)}.`
      : `${first} has shared medical reports with us for review.`,
  );
  const findings = input.keyFindings.map((f) => f.trim().replace(/[.\s]+$/, "")).filter(Boolean);
  if (findings.length) {
    const shown = findings.slice(0, 4);
    sentences.push(
      `The reports show ${shown.map(lowerFirst).join("; ")}${findings.length > shown.length ? ", among other findings" : ""}.`,
    );
  }
  const specialty = input.specialty?.trim();
  sentences.push(
    specialty
      ? `The patient is seeking ${/^[aeiou]/i.test(specialty) ? "an" : "a"} ${specialty.toLowerCase()} opinion and treatment in Kerala.`
      : "The patient is seeking a specialist opinion and treatment in Kerala.",
  );
  return sentences
    .join(" ")
    .replace(/\s+,/g, ",")
    .replace(/\s{2,}/g, " ");
}

export function buildHospitalOpinionEmail(input: HospitalEmailInput): BuiltEmail {
  const subject = hospitalOpinionSubject(input);
  const rows: Array<[string, string]> = [
    ["Lead ID", input.leadId],
    ["Patient", input.patientName?.trim() || "Not stated yet"],
    ["Age", input.age !== null ? String(input.age) : "Not stated yet"],
    ["Gender", input.gender?.trim() || "Not stated yet"],
    ["Nationality", input.nationality?.trim() || "Not stated yet"],
    ["Specialty", input.specialty?.trim() || "Not stated yet"],
  ];
  const summary = buildPatientSummary(input);
  const reports = (input.reportSummaries ?? [])
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, 6);
  const findings = input.keyFindings
    .map((f) => f.trim())
    .filter(Boolean)
    .slice(0, 12);
  const note = input.coordinatorNote?.trim() || null;
  const attachments = input.attachmentNames.length
    ? `${input.attachmentNames.length} report file(s) attached: ${input.attachmentNames.join(", ")}`
    : "No report files are attached yet; we will forward them as soon as we receive them.";

  const ask = [
    "Your medical opinion and the proposed treatment plan",
    "Estimated cost in US dollars, with what is included and not included",
    "Cost of the first evaluation (consultation and tests), if separate",
    "Expected hospital stay and total stay in India, in days, and the cost of extra days",
    "Deposit and payment terms",
    "The treating doctor's name, specialty, years of experience and languages",
    "A photo of the doctor that we may show to the patient",
    "Any further tests or reports you need",
  ];

  const text = [
    `Dear ${input.hospitalName} International Patient Desk,`,
    "",
    "We would like your medical opinion and an estimated treatment plan for the patient below.",
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    "Patient summary:",
    summary,
    ...(reports.length ? ["", "Medical report summary:", ...reports.map((r) => `- ${r}`)] : []),
    ...(findings.length ? ["", "Key findings:", ...findings.map((f) => `- ${f}`)] : []),
    ...(note ? ["", `Note from our coordinator: ${note}`] : []),
    "",
    attachments,
    "",
    "Please reply to this email (keeping the Lead ID in the subject) with:",
    ...ask.map((a) => `- ${a}`),
    "",
    "Thank you,",
    input.senderName,
    "RiayahCare",
    "www.riayahcare.com",
  ].join("\n");

  const cell = 'style="padding:6px 10px;border-bottom:1px solid #e5e7eb;font-size:14px;"';
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#f6f7f9;font-family:Arial,Helvetica,sans-serif;color:#111827;">
<div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px;border:1px solid #e5e7eb;">
<p style="margin:0 0 4px;font-size:12px;letter-spacing:1px;color:#0f766e;font-weight:bold;">RIAYAHCARE · MEDICAL OPINION REQUEST</p>
<p style="font-size:15px;">Dear ${escapeHtml(input.hospitalName)} International Patient Desk,</p>
<p style="font-size:15px;">We would like your medical opinion and an estimated treatment plan for the patient below.</p>
<table style="border-collapse:collapse;width:100%;margin:12px 0;">
${rows.map(([k, v]) => `<tr><td ${cell}><strong>${escapeHtml(k)}</strong></td><td ${cell}>${escapeHtml(v)}</td></tr>`).join("\n")}
</table>
<p style="font-size:15px;margin:16px 0 4px;"><strong>Patient summary</strong></p>
<p style="font-size:14px;margin:0;line-height:1.5;">${escapeHtml(summary)}</p>
${reports.length ? `<p style="font-size:15px;margin:16px 0 4px;"><strong>Medical report summary</strong></p><ul style="font-size:14px;margin:0;padding-left:20px;">${reports.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>` : ""}
${findings.length ? `<p style="font-size:15px;margin:16px 0 4px;"><strong>Key findings</strong></p><ul style="font-size:14px;margin:0;padding-left:20px;">${findings.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>` : ""}
${note ? `<p style="font-size:15px;margin:16px 0 4px;"><strong>Note from our coordinator</strong></p><p style="font-size:14px;margin:0;">${escapeHtml(note)}</p>` : ""}
<p style="font-size:14px;margin:16px 0;color:#374151;">${escapeHtml(attachments)}</p>
<p style="font-size:15px;margin:16px 0 4px;">Please reply to this email (keeping the Lead ID in the subject) with:</p>
<ul style="font-size:14px;margin:0;padding-left:20px;">${ask.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>
<p style="font-size:15px;margin-top:24px;">Thank you,<br>${escapeHtml(input.senderName)}<br>RiayahCare<br><a href="https://www.riayahcare.com" style="color:#0f766e;">www.riayahcare.com</a></p>
</div></body></html>`;

  return { subject, html, text };
}

export function buildHospitalReminderEmail(params: {
  originalSubject: string;
  hospitalName: string;
  leadId: string;
  senderName: string;
}): BuiltEmail {
  // "Re:" and the same subject keep the reminder in the conversation of the first email.
  const subject = /^re:/i.test(params.originalSubject)
    ? params.originalSubject
    : `Re: ${params.originalSubject}`;
  const text = [
    `Dear ${params.hospitalName} International Patient Desk,`,
    "",
    `This is a gentle reminder about our medical opinion request for patient ${params.leadId}, sent earlier.`,
    "The patient is waiting for the treatment plan and estimate. We would be grateful for your reply when possible.",
    "",
    "Thank you,",
    params.senderName,
    "RiayahCare",
  ].join("\n");
  const html = `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#111827;font-size:15px;">
<p>Dear ${escapeHtml(params.hospitalName)} International Patient Desk,</p>
<p>This is a gentle reminder about our medical opinion request for patient <strong>${escapeHtml(params.leadId)}</strong>, sent earlier.</p>
<p>The patient is waiting for the treatment plan and estimate. We would be grateful for your reply when possible.</p>
<p>Thank you,<br>${escapeHtml(params.senderName)}<br>RiayahCare</p>
</body></html>`;
  return { subject, html, text };
}

export type ReportExtractionLike = {
  diagnosis?: string | null;
  condition_summary?: string | null;
  report_date?: string | null;
  hospital_or_lab?: string | null;
  key_findings?: string[] | null;
  contains_medical_information?: boolean | null;
};

/**
 * Turns the AI readings of a lead's medical reports (newest first) into short
 * report lines, merged key findings and the most recent stated diagnosis.
 */
export function summarizeReports(items: ReportExtractionLike[]): {
  lines: string[];
  findings: string[];
  diagnosis: string | null;
} {
  const usable = items.filter((i) => i.contains_medical_information !== false);
  const lines: string[] = [];
  const findings: string[] = [];
  const seenLines = new Set<string>();
  const seenFindings = new Set<string>();
  let diagnosis: string | null = null;
  for (const item of usable) {
    const summary = (item.condition_summary ?? item.diagnosis ?? "").replace(/\s+/g, " ").trim();
    if (!diagnosis && item.diagnosis?.trim()) diagnosis = item.diagnosis.trim();
    if (summary) {
      const where = [item.hospital_or_lab?.trim(), item.report_date?.trim()]
        .filter(Boolean)
        .join(", ");
      const line = where ? `${summary} (${where})` : summary;
      const key = line.toLowerCase();
      if (!seenLines.has(key)) {
        seenLines.add(key);
        lines.push(line);
      }
    }
    for (const f of item.key_findings ?? []) {
      const text = f.replace(/\s+/g, " ").trim();
      const key = text.toLowerCase();
      if (text && !seenFindings.has(key)) {
        seenFindings.add(key);
        findings.push(text);
      }
    }
  }
  return { lines: lines.slice(0, 6), findings: findings.slice(0, 12), diagnosis };
}

/** "Sadarudheen_anwar" (a WhatsApp profile name) becomes "Sadarudheen Anwar". */
export function tidyPatientName(value: string | null | undefined): string | null {
  const cleaned = (value ?? "")
    .replace(
      /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200D|\uFE0F/gu,
      " ",
    )
    .replace(/[_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || !/\p{L}/u.test(cleaned)) return null;
  return cleaned
    .split(" ")
    .map((word) =>
      word === word.toLowerCase() && /^[a-z]/.test(word)
        ? word.charAt(0).toUpperCase() + word.slice(1)
        : word,
    )
    .join(" ");
}

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/gif": "gif",
};

/** Adds a file extension (from the MIME type) when the name has none, so it opens in email apps. */
export function withExtension(fileName: string, mimeType: string): string {
  if (/\.[a-z0-9]{2,5}$/i.test(fileName)) return fileName;
  const ext = EXTENSIONS[mimeType.split(";")[0].trim().toLowerCase()];
  return ext ? `${fileName}.${ext}` : fileName;
}
