import { useState } from "react";
import { toast } from "sonner";
import { REPLY_BOX_ID } from "./ReplyBox";
import type { UsedSuggestion } from "./ReplyCoach";

/** The text in the reply box, and the coach's suggestion it began with. */
export function useReplyDraft() {
  const [draft, setDraft] = useState<{ text: string; coach: UsedSuggestion | null }>({
    text: "",
    coach: null,
  });
  return {
    ...draft,
    /** An emptied box starts afresh: what follows is no longer the suggestion. */
    setText: (text: string) =>
      setDraft((before) => ({ text, coach: text.trim() ? before.coach : null })),
    use: (coach: UsedSuggestion) => {
      const before = draft;
      setDraft({ text: coach.text, coach });
      if (before.text.trim() && before.text !== coach.text) {
        toast("Your text was replaced.", {
          action: { label: "Undo", onClick: () => setDraft(before) },
        });
      }
      const box = document.getElementById(REPLY_BOX_ID);
      box?.scrollIntoView({ behavior: "smooth", block: "center" });
      box?.focus({ preventScroll: true });
    },
  };
}
