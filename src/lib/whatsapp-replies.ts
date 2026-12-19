/**
 * Automatic WhatsApp replies: the texts and the on/off switch, in one place.
 *
 * Edit the texts here. Replies are OFF unless the Cloudflare variable
 * `WHATSAPP_AUTO_REPLY` is set to `on`.
 *
 * Rules (enforced in src/lib/whatsapp/reply-state.ts):
 * - Welcome: once, on the first message from a new contact (or one not seen for 30+ days).
 * - Report received: once, when the first report (PDF, photo or document) arrives.
 * - Never for delivery/read statuses, our own messages, or every single message.
 * - Never medical opinions, prices or AI output. Only inside Meta's 24-hour window.
 */

export type AutoReplyKind = "welcome" | "report_received";
export type ReplyLanguage = "ar" | "en";

export const WHATSAPP_REPLIES: Record<AutoReplyKind, Record<ReplyLanguage, string>> = {
  welcome: {
    ar: [
      "أهلاً وسهلاً بكم في رعاية كير 🌿",
      "شكراً لتواصلكم معنا وثقتكم بنا. نحن نساعد المرضى من دول الخليج في الحصول على أفضل علاج في أكبر مستشفيات ولاية كيرلا في الهند، ونرافقكم في كل خطوة من الاستشارة حتى التعافي.",
      "لنتمكن من خدمتكم بأفضل شكل، يُرجى إرسال:",
      "١. التقرير الطبي (ملف PDF أو صورة واضحة)",
      "٢. اسم المريض",
      "٣. الدولة والمدينة",
      "سيقوم فريقنا الطبي بمراجعة التقرير والتواصل معكم في أقرب وقت إن شاء الله.",
    ].join("\n"),
    en: [
      "Welcome to Riayah Care 🌿",
      "Thank you for reaching out and for trusting us. We help patients from the GCC receive the best treatment at Kerala's leading hospitals in India, and we stay with you at every step, from the first consultation to recovery.",
      "To help you quickly, please send:",
      "1. The medical report (PDF or a clear photo)",
      "2. The patient's name",
      "3. Your country and city",
      "Our medical team will review your report and get back to you shortly.",
    ].join("\n"),
  },
  report_received: {
    ar: [
      "شكراً لكم، تم استلام التقرير الطبي ✅",
      "سيقوم فريقنا الطبي بمراجعته، وسنتواصل معكم خلال ٢٤ ساعة إن شاء الله. إذا كانت لديكم تقارير أو صور أشعة إضافية، يمكنكم إرسالها هنا.",
    ].join("\n"),
    en: [
      "Thank you, we've received the medical report ✅",
      "Our medical team will review it and contact you within 24 hours. If you have any additional reports or scans, you can send them here.",
    ].join("\n"),
  },
};

/** `WHATSAPP_AUTO_REPLY=on` turns replies on; anything else (or unset) keeps them off. */
export function autoReplyEnabled(value: string | null | undefined): boolean {
  return (value ?? "").trim().toLowerCase() === "on";
}

export function replyText(kind: AutoReplyKind, language: ReplyLanguage): string {
  return WHATSAPP_REPLIES[kind][language];
}
