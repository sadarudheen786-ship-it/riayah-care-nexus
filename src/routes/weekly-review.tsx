import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { SelectField } from "@/components/finance/fields";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Widget } from "@/components/common/Widget";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getMyProfile } from "@/lib/me.functions";
import {
  NEEDS_INTELLIGENCE_MIGRATION,
  SUGGESTIONS_ONLY,
  formatValue,
  weekLabel,
  type WeeklyReview,
} from "@/lib/weekly-review";
import { getWeeklyReviews, previewWeeklyReview } from "@/lib/weekly-review.functions";

export const Route = createFileRoute("/weekly-review")({
  // Admin only: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Weekly review — RiayahOS" },
      { name: "description", content: "Last week in numbers, and three suggested decisions." },
    ],
  }),
  component: WeeklyReviewPage,
});

const LIVE = "live";

function WeeklyReviewPage() {
  const fetchSaved = useServerFn(getWeeklyReviews);
  const fetchLive = useServerFn(previewWeeklyReview);
  const saved = useQuery({ queryKey: ["weekly-reviews"], queryFn: () => fetchSaved() });
  const reviews = saved.data?.reviews;
  const [chosen, setChosen] = useState<string | null>(null);
  const choice = chosen ?? reviews?.[0]?.sentOn ?? LIVE;
  const live = useQuery({
    queryKey: ["weekly-review-live"],
    queryFn: () => fetchLive(),
    enabled: Boolean(saved.data) && choice === LIVE,
  });
  const kept = reviews?.find((r) => r.sentOn === choice);
  const review = choice === LIVE ? live.data : kept?.report;
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Weekly review"
        subtitle="Every Monday after 08:00 India time this comes by email and is kept here."
      />
      {!saved.data ? (
        <PageState error={saved.error} />
      ) : (
        <>
          {reviews ? (
            <SelectField
              label="Week"
              className="max-w-xs"
              value={choice}
              onChange={(e) => setChosen(e.target.value)}
            >
              <option value={LIVE}>Last week, as it is now</option>
              {reviews.map((r) => (
                <option key={r.sentOn} value={r.sentOn}>
                  {weekLabel(r.report.week)}
                </option>
              ))}
            </SelectField>
          ) : (
            <p className="surface-card p-5 text-sm text-muted-foreground">
              {NEEDS_INTELLIGENCE_MIGRATION} Until then you see last week as it is now.
            </p>
          )}
          {kept?.note ? (
            <p className="text-sm text-warning">The email did not go out: {kept.note}</p>
          ) : null}
          {review ? <Review review={review} /> : <PageState error={live.error} />}
        </>
      )}
    </div>
  );
}

function Review({ review }: { review: WeeklyReview }) {
  return (
    <>
      <Widget title="3 suggested decisions" description={SUGGESTIONS_ONLY}>
        <ol className="space-y-3">
          {review.decisions.map((decision, i) => (
            <li key={decision.text} className="flex gap-3">
              <span
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-medium text-primary"
                aria-hidden
              >
                {i + 1}
              </span>
              <div className="min-w-0">
                <p className="font-medium">{decision.text}</p>
                <p className="text-sm text-muted-foreground">{decision.because}</p>
              </div>
            </li>
          ))}
        </ol>
      </Widget>
      <div className="grid gap-4 xl:grid-cols-2">
        {review.groups.map((group) => (
          <Widget key={group.title} title={group.title} description={group.note}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-0">{weekLabel(review.week)}</TableHead>
                  <TableHead className="px-2 text-right">Week</TableHead>
                  <TableHead className="px-2 text-right">Before</TableHead>
                  <TableHead className="px-0 text-right">4-week average</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {group.rows.map((row) => (
                  <TableRow key={row.label}>
                    <TableCell className="px-0">{row.label}</TableCell>
                    <TableCell className="tabular px-2 text-right font-medium">
                      {formatValue(row.kind, row.now)}
                    </TableCell>
                    <TableCell className="tabular px-2 text-right">
                      {formatValue(row.kind, row.before)}
                    </TableCell>
                    <TableCell className="tabular px-0 text-right text-muted-foreground">
                      {formatValue(row.kind, row.average)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Widget>
        ))}
      </div>
    </>
  );
}
