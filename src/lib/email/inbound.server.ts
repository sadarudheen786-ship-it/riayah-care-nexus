/**
 * Saves hospital replies on the right lead. A copy of each reply reaches
 * Resend's receiving address (forwarded from the RiayahCare mailbox), Resend
 * calls our webhook, and this fetches the email, finds the Lead ID in the
 * subject and records the reply. Emails without a known Lead ID are ignored and
 * nothing of them is stored.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { untypedDb } from "@/lib/whatsapp/attachments.server";
import { leadDisplayId } from "@/lib/phone-country";
import {
  emailAddressOf,
  findLeadId,
  pickRepliedRequest,
  stripQuotedReply,
  type HospitalRequestCandidate,
} from "@/lib/email/inbound";
import { captureDoctorCallReply } from "@/lib/doctor-calls.server";
import { queueReply } from "@/lib/hospital-reply-jobs.server";
import { senderMailbox } from "@/lib/email/resend.server";

type Admin = SupabaseClient<Database>;

type ReceivedEmail = {
  id: string;
  from: string | null;
  subject: string | null;
  text: string | null;
  html: string | null;
  headers?: Record<string, string> | null;
  in_reply_to?: string | null;
  references?: string | null;
  attachments?: Array<{ filename?: string | null; size?: number | null }> | null;
};

/** The reply's In-Reply-To and References headers as one string, for matching the request. */
function threadHeaders(email: ReceivedEmail): string | null {
  const headers = email.headers ?? {};
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const parts = [lower["in-reply-to"], lower["references"], email.in_reply_to, email.references]
    .filter((part): part is string => typeof part === "string" && part.trim() !== "")
    .map((part) => part.trim());
  return parts.length ? parts.join(" ") : null;
}

export type InboundResult =
  | { status: "saved"; caseId: string; hospital: string | null }
  | { status: "ignored"; reason: string };

export function receivingKey(): string | null {
  return (
    process.env["RESEND_RECEIVING_API_KEY"]?.trim() || process.env["RESEND_API_KEY"]?.trim() || null
  );
}

/**
 * Fetches a received email from Resend. Throws when it can't, so the webhook
 * answers with an error and Resend delivers the event again later.
 */
async function fetchReceivedEmail(emailId: string): Promise<ReceivedEmail> {
  const key = receivingKey();
  if (!key) throw new Error("No Resend receiving API key is set.");
  const response = await fetch(
    `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`,
    { headers: { Authorization: `Bearer ${key}` } },
  );
  if (!response.ok) {
    console.error(`[inbound-email] could not fetch a received email (${response.status}).`);
    throw new Error(`Resend returned ${response.status} for a received email.`);
  }
  return (await response.json()) as ReceivedEmail;
}

/** Plain text from HTML when an email has no text part. */
function htmlToText(html: string | null): string {
  if (!html) return "";
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"');
}

/** When a reply was forwarded, the original sender may be in these headers. */
function originalSender(email: ReceivedEmail): string | null {
  const headers = email.headers ?? {};
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return (
    emailAddressOf(lower["x-original-from"]) ??
    emailAddressOf(lower["reply-to"]) ??
    emailAddressOf(email.from)
  );
}

/**
 * The addresses that actually sent the email: From, or X-Original-From on a
 * forwarded copy. Not Reply-To, which a sender can set to anything.
 */
function senderAddresses(email: ReceivedEmail): string[] {
  const headers = email.headers ?? {};
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return [emailAddressOf(lower["x-original-from"]), emailAddressOf(email.from)].filter(
    (address): address is string => !!address,
  );
}

export async function handleReceivedEmail(admin: Admin, emailId: string): Promise<InboundResult> {
  const db = untypedDb(admin);

  // The same email can be delivered to the webhook twice.
  const { data: existing } = await admin
    .from("communications")
    .select("id")
    .eq("provider", "resend_inbound")
    .eq("external_message_id", emailId)
    .maybeSingle();
  if (existing) return { status: "ignored", reason: "already saved" };

  const email = await fetchReceivedEmail(emailId);

  const leadId = findLeadId(email.subject);
  if (!leadId) return { status: "ignored", reason: "no Lead ID in the subject" };

  const caseNumber = leadId.toUpperCase().replace(/^RC-/, "RC-");
  const { data: byNumber } = await admin
    .from("cases")
    .select("id, case_number, person_id")
    .eq("case_number", caseNumber)
    .maybeSingle();
  let caseRow = byNumber;
  if (!caseRow && /^RC-[0-9a-f]{8}$/i.test(leadId)) {
    // Fallback IDs are the first 8 characters of the case id.
    const { data: rows } = await admin
      .from("cases")
      .select("id, case_number, person_id")
      .is("case_number", null)
      .limit(500);
    caseRow =
      (rows ?? []).find(
        (r) => leadDisplayId(r.case_number, r.id).toLowerCase() === leadId.toLowerCase(),
      ) ?? null;
  }
  if (!caseRow) return { status: "ignored", reason: "no lead with that ID" };

  const from = originalSender(email);
  // Our own copies (the BCC of what we sent) are not replies.
  if (from && from === senderMailbox().toLowerCase()) {
    return { status: "ignored", reason: "our own copy" };
  }

  // Which hospital request is this a reply to?
  const { data: requests } = await db
    .from("hospital_case_emails")
    .select("id, hospital_name, to_email, status, sent_at, provider_message_id")
    .eq("case_id", caseRow.id)
    .order("sent_at", { ascending: false });
  const list = (requests ?? []) as Array<HospitalRequestCandidate & { hospital_name: string }>;
  // The request named in the reply's headers, else the latest still-waiting request
  // to exactly the sender's address. Anything else is saved as "Reply received".
  const match = pickRepliedRequest({
    threadHeaders: threadHeaders(email),
    senders: senderAddresses(email),
    requests: list,
  });

  const bodyText = stripQuotedReply(email.text || htmlToText(email.html));
  const attachmentNames = (email.attachments ?? [])
    .map((a) => a.filename?.trim())
    .filter((n): n is string => !!n);
  const header = match ? `Reply from ${match.hospital_name}` : "Reply received";
  const body = [
    `${header}${from ? ` (${from})` : ""}:`,
    "",
    bodyText || "(No text in the email; see attachments.)",
    ...(attachmentNames.length
      ? ["", `Attachments (in your RiayahCare inbox): ${attachmentNames.join(", ")}`]
      : []),
  ].join("\n");

  const { data: saved, error } = await admin
    .from("communications")
    .insert({
      case_id: caseRow.id,
      person_id: caseRow.person_id,
      channel: "email",
      direction: "incoming",
      subject: email.subject,
      body,
      from_identifier: from,
      to_identifier: senderMailbox(),
      provider: "resend_inbound",
      external_message_id: emailId,
      // Which hospital request this reply answers, so pages show it under that request.
      provider_payload: match ? { hospital_case_email_id: match.id } : null,
      occurred_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error) throw error;
  const isAboutCall = await captureDoctorCallReply(db, {
    caseId: caseRow.id,
    requestId: match?.id ?? null,
    senders: senderAddresses(email),
    text: bodyText,
    html: email.html ?? "",
    hasFiles: attachmentNames.length > 0,
  }).catch(() => {
    console.error("[inbound-email] a reply could not be noted on the doctor call.");
    return false;
  });
  // The timed job reads it and prepares the quotation within about 15 minutes.
  await queueReply(db, saved.id, caseRow.id, !isAboutCall);

  if (match && match.status === "sent") {
    await db
      .from("hospital_case_emails")
      .update({ status: "replied", replied_at: new Date().toISOString() })
      .eq("id", match.id);
  }

  return { status: "saved", caseId: caseRow.id, hospital: match?.hospital_name ?? null };
}
