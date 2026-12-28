import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Loader2, MessageSquareQuote, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NEEDS_SALES_MIGRATION } from "@/lib/first-reply";
import {
  approvePatientReview,
  listPatientReviews,
  removePatientReview,
  type ReviewItem,
} from "@/lib/trust-pack.functions";

const KEY = ["patient-reviews"];

function useReviewMutation<V>(run: (vars: V) => Promise<{ message: string }>, onDone?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: async (done) => {
      await queryClient.invalidateQueries({ queryKey: KEY });
      onDone?.();
      toast.success(done.message);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Admin: which patient feedback other patients may read in a trust pack. */
export function PatientReviews() {
  const fetchReviews = useServerFn(listPatientReviews);
  const { data, error, isLoading } = useQuery({ queryKey: KEY, queryFn: () => fetchReviews() });
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section className="surface-card p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <MessageSquareQuote className="h-4 w-4 text-primary" aria-hidden /> Patient reviews for the
        trust pack
      </h2>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
        Feedback that staff wrote down in a case. A trust pack shows a review only after you approve
        it, for the same treatment, and without the patient&apos;s name.
      </p>
      {isLoading ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : error ? (
        <p className="mt-3 text-sm text-destructive">{error.message}</p>
      ) : !data ? (
        <p className="mt-3 text-sm text-muted-foreground">{NEEDS_SALES_MIGRATION}</p>
      ) : data.length ? (
        <ul className="mt-2 divide-y divide-border">
          {data.map((item) => (
            <li key={item.feedbackId} className="space-y-3 py-4 last:pb-0">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1 basis-72 space-y-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                    <Link
                      to="/case-workspace/$caseNumber"
                      params={{ caseNumber: item.leadId }}
                      className="text-primary underline underline-offset-2"
                    >
                      {item.leadId}
                    </Link>
                    {item.condition ? <bdi>{item.condition}</bdi> : null}
                    {item.rating ? <span>{item.rating} of 5</span> : null}
                    <Badge variant={item.review ? "secondary" : "outline"}>
                      {item.review ? "Approved" : "Not shown"}
                    </Badge>
                  </div>
                  <p dir="auto" className="whitespace-pre-line break-words">
                    {item.review?.textAr ?? item.feedback}
                  </p>
                </div>
                {editing === item.feedbackId ? null : (
                  <Button size="sm" variant="outline" onClick={() => setEditing(item.feedbackId)}>
                    <Pencil /> {item.review ? "Edit" : "Check and approve"}
                  </Button>
                )}
              </div>
              {editing === item.feedbackId ? (
                <ReviewForm item={item} onClose={() => setEditing(null)} />
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          No feedback yet. Staff write it down at the end of a case.
        </p>
      )}
    </section>
  );
}

function ReviewForm({ item, onClose }: { item: ReviewItem; onClose: () => void }) {
  const approve = useServerFn(approvePatientReview);
  const remove = useServerFn(removePatientReview);
  const [form, setForm] = useState(
    item.review ?? {
      treatment: item.condition,
      countryAr: "",
      textAr: item.feedback.slice(0, 400),
    },
  );
  const [hasAgreed, setHasAgreed] = useState(false);
  const saving = useReviewMutation(
    () => approve({ data: { ...form, feedbackId: item.feedbackId, patientAgreed: true } }),
    onClose,
  );
  const removing = useReviewMutation(
    () => remove({ data: { feedbackId: item.feedbackId } }),
    onClose,
  );
  const isBusy = saving.isPending || removing.isPending;
  const id = (name: string) => `review-${item.feedbackId}-${name}`;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={id("treatment")}>Treatment, in English (e.g. knee replacement)</Label>
          <Input
            id={id("treatment")}
            required
            maxLength={200}
            value={form.treatment}
            onChange={(e) => setForm({ ...form, treatment: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={id("country")}>Country, in Arabic (can stay empty)</Label>
          <Input
            id={id("country")}
            dir="rtl"
            lang="ar"
            maxLength={60}
            placeholder="عُمان"
            value={form.countryAr}
            onChange={(e) => setForm({ ...form, countryAr: e.target.value })}
          />
        </div>
        <div className="space-y-1.5 md:col-span-2">
          <Label htmlFor={id("text")}>Review in Arabic, without names</Label>
          <Textarea
            id={id("text")}
            dir="rtl"
            lang="ar"
            required
            rows={4}
            maxLength={400}
            value={form.textAr}
            onChange={(e) => setForm({ ...form, textAr: e.target.value })}
          />
        </div>
      </div>
      <Label className="flex min-h-11 items-center gap-3 font-normal sm:min-h-0">
        <Checkbox checked={hasAgreed} onCheckedChange={(on) => setHasAgreed(on === true)} />
        The patient agreed that we show this to other patients.
      </Label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isBusy || !hasAgreed}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : <Check />} Approve
        </Button>
        <Button type="button" variant="outline" disabled={isBusy} onClick={onClose}>
          Cancel
        </Button>
        {item.review ? (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive"
            disabled={isBusy}
            onClick={() => removing.mutate(undefined)}
          >
            <Trash2 /> Stop showing it
          </Button>
        ) : null}
      </div>
    </form>
  );
}
