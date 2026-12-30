import { useState } from "react";
import {
  Check,
  CheckCheck,
  ChevronRight,
  Loader2,
  MessageCircle,
  Pencil,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { BrandNotes } from "@/components/common/BrandNotes";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { whatsappChatUrl } from "@/lib/case-workspace";

export type Contact = { phone: string | null; whatsapp: string | null; replyUntil: string | null };

/** What staff see when a try to send was cut short. */
export function UnsureNote() {
  return (
    <p className="rounded-xl bg-warning-soft p-3 text-sm text-warning">
      Sending was cut short, so it may have gone out already. Look in the conversation before you
      send it again.
    </p>
  );
}

/**
 * A message that waits for approval: read it, change it, and send it. After 24 hours
 * WhatsApp takes nothing from here, so the text is copied and sent from the phone.
 */
export function MessageDraft({
  id,
  text: first,
  label,
  isArabic = true,
  english,
  contact,
  byHand,
  hasTemplate = false,
  isPending,
  onSend,
  onSentByPhone,
}: {
  id: string;
  text: string;
  label: string;
  isArabic?: boolean;
  english?: string;
  /** Null for an email, which can always be sent. */
  contact: Contact | null;
  /** Why it is always sent by hand, for somebody whose chat is not in RiayahOS. */
  byHand?: string;
  /** Meta approved this text as it is, so it can go out after the 24 hours too. */
  hasTemplate?: boolean;
  isPending: boolean;
  onSend: (text: string) => void;
  onSentByPhone?: (text: string) => void;
}) {
  const [text, setText] = useState(first);
  const [isEditing, setIsEditing] = useState(false);
  const chatUrl = contact && whatsappChatUrl(contact.whatsapp);
  const usesTemplate = contact?.replyUntil === null && hasTemplate;
  const canSend = !contact || contact.replyUntil !== null || (usesTemplate && text === first);
  const isEmpty = !text.trim();
  const language = isArabic ? { dir: "rtl", lang: "ar" } : { dir: "ltr", lang: "en" };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Text copied. Paste it in the chat, then press “I sent it”.");
    } catch {
      toast.error("The text could not be copied. Select it and copy it yourself.");
    }
  };
  return (
    <div className="space-y-3 text-sm">
      {isEditing ? (
        <div className="space-y-1.5">
          <Label htmlFor={id}>{label}</Label>
          <Textarea
            id={id}
            {...language}
            rows={12}
            maxLength={4000}
            value={text}
            disabled={isPending}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      ) : (
        <p
          {...language}
          className="whitespace-pre-line break-words rounded-2xl bg-muted px-4 py-3 text-[15px] leading-relaxed"
        >
          {text}
        </p>
      )}
      {english ? (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-[13px] text-muted-foreground sm:min-h-9">
            <ChevronRight className="h-4 w-4 group-open:rotate-90" aria-hidden />
            In English{text === first ? "" : " (before your changes)"}
          </summary>
          <p className="whitespace-pre-line break-words text-muted-foreground">{english}</p>
        </details>
      ) : null}
      <BrandNotes text={text} />
      {usesTemplate ? (
        <p className="text-[13px] text-muted-foreground">
          {text === first
            ? "The patient last wrote more than 24 hours ago. It goes out as the template that Meta approved."
            : "You changed the text. Meta approved only the first one, so send this one from your phone."}
        </p>
      ) : null}
      {canSend || usesTemplate ? null : (
        <p className="text-[13px] text-muted-foreground">
          {byHand ??
            "The patient last wrote more than 24 hours ago, so WhatsApp does not let RiayahOS send this."}
          {chatUrl
            ? " Open WhatsApp: the text is copied for you to paste."
            : " This lead has no full WhatsApp number."}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canSend ? (
          <Button
            className="h-11 sm:h-9"
            disabled={isPending || isEmpty}
            onClick={() => onSend(text)}
          >
            {isPending ? <Loader2 className="animate-spin" /> : <Send />} Approve and send
          </Button>
        ) : (
          <>
            {chatUrl && !isEmpty ? (
              <Button asChild className="h-11 sm:h-9">
                <a
                  href={chatUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => void copy()}
                >
                  <MessageCircle /> Open WhatsApp
                </a>
              </Button>
            ) : null}
            {onSentByPhone ? (
              <Button
                variant="outline"
                className="h-11 sm:h-9"
                disabled={isPending || isEmpty}
                onClick={() => onSentByPhone(text)}
              >
                <CheckCheck /> I sent it
              </Button>
            ) : null}
          </>
        )}
        <Button variant="outline" className="h-11 sm:h-9" onClick={() => setIsEditing((on) => !on)}>
          {isEditing ? <Check /> : <Pencil />} {isEditing ? "Done editing" : "Edit"}
        </Button>
      </div>
    </div>
  );
}
