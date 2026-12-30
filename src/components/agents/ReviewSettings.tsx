import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, MessageSquareHeart } from "lucide-react";
import { PageState } from "@/components/common/PageState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSaving } from "@/hooks/use-saving";
import {
  MAX_REVIEW_DAYS,
  NEEDS_REVIEWS_MIGRATION,
  type ReviewSettings as Settings,
} from "@/lib/reviews";
import { getReviewSettings, saveReviewSettings } from "@/lib/reviews.functions";

const KEY = ["review-settings"];

/** Admin: where patients write their review, and when staff may ask. */
export function ReviewSettings() {
  const fetchSettings = useServerFn(getReviewSettings);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => fetchSettings() });
  return (
    <section className="surface-card p-5">
      <h2 className="flex items-center gap-2 font-medium">
        <MessageSquareHeart className="h-4 w-4 text-primary" aria-hidden /> Asking for reviews
      </h2>
      <p className="mb-4 mt-1 max-w-3xl text-sm text-muted-foreground">
        RiayahOS prepares a short message when a patient is back home and content. Staff approve it.
        Nobody is asked after a rating of 1 to 3 or with an open complaint. Reviews you may show to
        others are in the{" "}
        <Link to="/reviews" className="text-primary underline underline-offset-2">
          review library
        </Link>
        .
      </p>
      {!data ? (
        <PageState error={error} />
      ) : data.isReady ? (
        <Form key={JSON.stringify(data.settings)} saved={data.settings} />
      ) : (
        <p className="text-sm text-muted-foreground">{NEEDS_REVIEWS_MIGRATION}</p>
      )}
    </section>
  );
}

function Form({ saved }: { saved: Settings }) {
  const save = useServerFn(saveReviewSettings);
  const [form, setForm] = useState({ ...saved, days: String(saved.days) });
  const days = Number(form.days);
  const isDaysFine = /^\d+$/.test(form.days) && days <= MAX_REVIEW_DAYS;
  const saving = useSaving(KEY, () => save({ data: { ...form, days } }));
  return (
    <form
      className="grid max-w-3xl gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="google-review">Our Google review link</Label>
        <Input
          id="google-review"
          type="url"
          dir="ltr"
          placeholder="https://g.page/r/…/review"
          value={form.googleUrl}
          onChange={(e) => setForm({ ...form, googleUrl: e.target.value })}
        />
        <p className="text-[13px] text-muted-foreground">
          In your Google Business Profile, press “Ask for reviews” and copy the link. Without it, no
          request is prepared.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="facebook-review">Facebook link (optional)</Label>
        <Input
          id="facebook-review"
          type="url"
          dir="ltr"
          placeholder="https://www.facebook.com/…/reviews"
          value={form.facebookUrl}
          onChange={(e) => setForm({ ...form, facebookUrl: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="review-days">Days to wait after coming home</Label>
        <Input
          id="review-days"
          inputMode="numeric"
          aria-invalid={!isDaysFine}
          value={form.days}
          onChange={(e) => setForm({ ...form, days: e.target.value })}
        />
        {isDaysFine ? null : (
          <p className="text-[13px] text-destructive">
            A whole number from 0 to {MAX_REVIEW_DAYS}.
          </p>
        )}
      </div>
      <div className="sm:col-span-2">
        <Button className="h-11 sm:h-9" disabled={!isDaysFine || saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
        </Button>
      </div>
    </form>
  );
}
