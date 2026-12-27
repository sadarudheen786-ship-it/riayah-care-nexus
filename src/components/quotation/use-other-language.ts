import { useEffect, useRef, useState, type FocusEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import type { QuotationDraft } from "@/lib/quotation-draft";
import { translateQuotationTexts } from "@/lib/quotation-reply.functions";
import { applyTranslations, textsToTranslate } from "@/lib/quotation-translate";

/**
 * Writes the Arabic for English typed in the form, and the other way round, when
 * the person leaves a box. Text a person typed in the other box is never changed.
 */
export function useOtherLanguage(
  quotationId: string,
  draft: QuotationDraft,
  onChange: (update: (draft: QuotationDraft) => QuotationDraft) => void,
) {
  const translate = useServerFn(translateQuotationTexts);
  /** Arabic that AI wrote since the page opened, by its English. */
  const written = useRef<Record<string, string>>({});
  const tried = useRef(new Set<string>());
  const hasFailed = useRef(false);
  const handled = useRef(0);
  const [asked, setAsked] = useState(0);

  const mutation = useMutation({
    mutationFn: (texts: { toArabic: string[]; toEnglish: string[] }) =>
      translate({ data: { id: quotationId, ...texts } }),
    onSuccess: (made) => {
      const before = written.current;
      written.current = { ...before, ...made.arabic };
      onChange((now) => applyTranslations(now, made, before));
    },
    onError: (e) => {
      // Said once; after that only the button tries again.
      hasFailed.current = true;
      toast.error(e instanceof Error ? e.message : "Could not write the other language.");
    },
  });
  const { mutate, isPending } = mutation;

  useEffect(() => {
    if (asked === handled.current || isPending) return;
    const timer = setTimeout(() => {
      handled.current = asked;
      const active = document.activeElement;
      // The box being typed in now is not finished.
      const typing =
        active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
          ? active.value.trim()
          : "";
      const isNew = (text: string) => text !== typing && !tried.current.has(text);
      const texts = textsToTranslate(draft, written.current);
      const toArabic = texts.toArabic.filter(isNew);
      const toEnglish = texts.toEnglish.filter(isNew);
      if (!toArabic.length && !toEnglish.length) return;
      for (const text of [...toArabic, ...toEnglish]) tried.current.add(text);
      mutate({ toArabic, toEnglish });
    }, 600);
    return () => clearTimeout(timer);
  }, [asked, draft, isPending, mutate]);

  const { toArabic, toEnglish } = textsToTranslate(draft, written.current);
  return {
    isWriting: isPending,
    /** How many texts still have one language only. */
    waiting: toArabic.length + toEnglish.length,
    /** Remembers Arabic from the hospital's reply, and fills what that left open. */
    remember: (arabic: Record<string, string>) => {
      written.current = { ...written.current, ...arabic };
      setAsked((n) => n + 1);
    },
    fillNow: () => {
      hasFailed.current = false;
      tried.current.clear();
      setAsked((n) => n + 1);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      const box = event.target;
      const isText =
        box instanceof HTMLTextAreaElement ||
        (box instanceof HTMLInputElement && box.type === "text");
      if (isText && !hasFailed.current) setAsked((n) => n + 1);
    },
  };
}
