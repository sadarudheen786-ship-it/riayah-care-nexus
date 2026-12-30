/**
 * Sends email through Resend (https://resend.com/docs/api-reference/emails/send-email).
 * Server-only. Needs the RESEND_API_KEY secret; the sender address comes from
 * HOSPITAL_EMAIL_FROM (default below) and must be on the verified domain.
 */

const RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "Sadarudheen Anwar · Riayahcare <sadarudheen.anwar@riayahcare.com>";

export type EmailAttachment = { filename: string; content: string /* base64 */ };

export type SendEmailInput = {
  to: string[];
  subject: string;
  html: string;
  text: string;
  bcc?: string[];
  replyTo?: string | string[];
  attachments?: EmailAttachment[];
  /** Extra email headers, e.g. References for matching replies to a request. */
  headers?: Record<string, string>;
  /** Resend sends only one email a day with the same key. */
  idempotencyKey?: string;
};

export type SendEmailResult = { ok: true; id: string | null } | { ok: false; message: string };

function env(name: string): string | null {
  return process.env[name]?.trim() || null;
}

export function emailSendingConfigured(): boolean {
  return Boolean(env("RESEND_API_KEY"));
}

export function senderAddress(): string {
  return env("HOSPITAL_EMAIL_FROM") ?? DEFAULT_FROM;
}

/** The bare address inside "Name <address>". */
export function senderMailbox(): string {
  const from = senderAddress();
  return from.match(/<([^>]+)>/)?.[1] ?? from;
}

/**
 * Where hospital replies should go: the Riayahcare mailbox, plus the CRM's
 * receiving address (HOSPITAL_REPLY_COPY_ADDRESS) so replies reach the lead.
 */
export function hospitalReplyTo(): string[] {
  const copy = env("HOSPITAL_REPLY_COPY_ADDRESS");
  return copy ? [senderMailbox(), copy] : [senderMailbox()];
}

export function senderDisplayName(): string {
  const from = senderAddress();
  const name = from.replace(/<[^>]+>/, "").trim();
  return name.split("·")[0]?.trim() || "Riayahcare";
}

/** For Settings > System health. */
async function noteEmail(isOk: boolean, note?: string): Promise<void> {
  const health = await import("@/lib/system-health.server");
  await health.noteEmail(isOk, note);
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const key = env("RESEND_API_KEY");
  if (!key) return { ok: false, message: "Email sending is not set up (RESEND_API_KEY missing)." };
  try {
    const response = await fetch(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        ...(input.idempotencyKey ? { "Idempotency-Key": input.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: senderAddress(),
        to: input.to,
        bcc: input.bcc?.length ? input.bcc : undefined,
        reply_to: input.replyTo ?? senderMailbox(),
        subject: input.subject,
        html: input.html,
        text: input.text,
        attachments: input.attachments?.length ? input.attachments : undefined,
        headers: input.headers && Object.keys(input.headers).length ? input.headers : undefined,
      }),
    });
    const body = (await response.json().catch(() => null)) as {
      id?: string;
      message?: string;
      name?: string;
    } | null;
    if (!response.ok) {
      // A wrong address is not a problem of the email service.
      if ([401, 403, 429].includes(response.status) || response.status >= 500) {
        await noteEmail(false, body?.message ?? `The email service said ${response.status}.`);
      }
      return {
        ok: false,
        message: body?.message
          ? `Email was not sent: ${body.message}`
          : `Email was not sent (${response.status}).`,
      };
    }
    await noteEmail(true);
    return { ok: true, id: body?.id ?? null };
  } catch {
    await noteEmail(false, "The email service could not be reached.");
    return { ok: false, message: "Email was not sent: the email service could not be reached." };
  }
}
