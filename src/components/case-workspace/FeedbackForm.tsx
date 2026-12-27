import { useId, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { recordCaseFeedback } from "@/lib/case-journey.functions";

/** What the patient said at the end, with an optional score. */
export function FeedbackForm({ caseId }: { caseId: string }) {
  const save = useServerFn(recordCaseFeedback);
  const id = useId();
  const [feedback, setFeedback] = useState("");
  const [rating, setRating] = useState<number | null>(null);
  const mutation = useLeadMutation(
    () => save({ data: { caseId, feedback, rating } }),
    () => {
      setFeedback("");
      setRating(null);
    },
  );
  return (
    <form
      className="space-y-2 rounded-lg border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate(undefined);
      }}
    >
      <Label htmlFor={id}>Patient feedback</Label>
      <Textarea
        id={id}
        dir="auto"
        rows={2}
        maxLength={2000}
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Score (optional)</span>
        {[1, 2, 3, 4, 5].map((score) => (
          <Button
            key={score}
            type="button"
            size="sm"
            variant={rating === score ? "default" : "outline"}
            aria-pressed={rating === score}
            aria-label={`${score} of 5`}
            onClick={() => setRating(rating === score ? null : score)}
          >
            {score}
          </Button>
        ))}
        <Button
          type="submit"
          size="sm"
          className="ml-auto"
          disabled={!feedback.trim() || mutation.isPending}
        >
          {mutation.isPending ? "Saving…" : "Save feedback"}
        </Button>
      </div>
    </form>
  );
}
