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
  attachmentNames: string[];
  coordinatorNote: string | null;
  senderName: string;
};

export type BuiltEmail = { subject: string; html: string; text: string };

function escapeHtml(value: string): string {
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
  input: Pick<HospitalEmailInput, "leadId" | "specialty" | "condition">,
): string {
  const parts = ["Medical opinion request", input.leadId];
  const specialty = oneLine(input.specialty, 40);
  const condition = oneLine(input.condition, 60);
  if (specialty) parts.push(specialty);
  if (condition) parts.push(condition);
  return parts.join(" – ");
}

export function buildHospitalOpinionEmail(input: HospitalEmailInput): BuiltEmail {
  const subject = hospitalOpinionSubject(input);
  const rows: Array<[string, string]> = [
    ["Lead ID", input.leadId],
    ["Patient", input.patientName?.trim() || "Not stated yet"],
    ["Age", input.age !== null ? String(input.age) : "Not stated yet"],
    ["Gender", input.gender?.trim() || "Not stated yet"],
    ["Nationality", input.nationality?.trim() || "Not stated yet"],
    ["Country of residence", input.countryOfResidence?.trim() || "Not stated yet"],
    ["Specialty", input.specialty?.trim() || "Not stated yet"],
  ];
  const condition = input.condition?.trim() || "Please see the attached reports.";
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
    "Estimated cost (package, with what is included)",
    "Expected hospital stay and total stay in India",
    "The treating doctor's name",
    "Any further tests or reports you need",
  ];

  const text = [
    `Dear ${input.hospitalName} International Patient Desk,`,
    "",
    "We would like your medical opinion and an estimated treatment plan for the patient below.",
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    `Condition: ${condition}`,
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
<p style="font-size:15px;margin:16px 0 4px;"><strong>Condition</strong></p>
<p style="font-size:14px;margin:0;">${escapeHtml(condition)}</p>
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
  const subject = params.originalSubject.startsWith("Reminder:")
    ? params.originalSubject
    : `Reminder: ${params.originalSubject}`;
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
