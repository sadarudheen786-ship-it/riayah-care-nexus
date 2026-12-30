/** An email to a hospital in the thread of the first request, so that a reply finds the lead. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { escapeHtml } from "./hospital-email";
import { requestThreadToken } from "./inbound";
import { hospitalReplyTo, sendEmail, senderMailbox } from "./resend.server";

/** Throws when it was not sent. Returns false when it was sent but could not be saved. */
export async function sendInHospitalThread(
  admin: SupabaseClient,
  input: {
    request: { id: string; toEmail: string; subject: string };
    caseId: string;
    personId: string;
    staffId: string | null;
    text: string;
    /** The first line of what is saved, e.g. "Doctor video call request sent to …". */
    note: string;
  },
): Promise<boolean> {
  const { request } = input;
  const subject = /^re:/i.test(request.subject) ? request.subject : `Re: ${request.subject}`;
  const token = requestThreadToken(request.id);
  const sent = await sendEmail({
    to: [request.toEmail],
    bcc: [senderMailbox()],
    replyTo: hospitalReplyTo(),
    subject,
    text: input.text,
    html: `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#111827;font-size:15px;line-height:1.6;">${input.text
      .split(/\n{2,}/)
      .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
      .join("")}</body></html>`,
    headers: { "In-Reply-To": token, References: token },
  });
  if (!sent.ok) throw new Error(`The email was not sent: ${sent.message}`);
  const { error } = await admin.from("communications").insert({
    case_id: input.caseId,
    person_id: input.personId,
    channel: "email",
    direction: "outgoing",
    subject,
    body: `${input.note}\n\n${input.text}`,
    to_identifier: request.toEmail,
    from_identifier: senderMailbox(),
    provider: "resend",
    external_message_id: sent.id,
    occurred_at: new Date().toISOString(),
    created_by: input.staffId,
  });
  return !error;
}
