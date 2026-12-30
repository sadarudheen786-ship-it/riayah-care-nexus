import { useState } from "react";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Pencil,
  Plus,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { CopyButton } from "@/components/common/CopyButton";
import { ListFilter } from "@/components/common/ListFilter";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { ReviewForm } from "@/components/reviews/ReviewForm";
import { Button } from "@/components/ui/button";
import { useSaving } from "@/hooks/use-saving";
import { indiaDate } from "@/lib/india-week";
import { getMyProfile } from "@/lib/me.functions";
import {
  CONSENTS,
  NEW_REVIEW,
  REVIEW_LANGUAGES,
  REVIEW_TYPES,
  filterReviews,
  mayShowLink,
  reviewCopy,
  reviewWho,
  type LibraryFilter,
  type LibraryReview,
  type ReviewDraft,
} from "@/lib/review-library";
import { getReviewLibrary, getReviewSummary, removeReview } from "@/lib/review-library.functions";
import type { Library, NewFeedback } from "@/lib/review-library.server";
import type { Counted } from "@/lib/review-summary";
import { NEEDS_REVIEWS_MIGRATION } from "@/lib/reviews";

export const Route = createFileRoute("/reviews")({
  // Admin only, because of the names: the server refuses everyone else too.
  beforeLoad: async () => {
    const profile = await getMyProfile();
    if (!profile.isAdmin) throw redirect({ to: "/" });
  },
  head: () => ({
    meta: [
      { title: "Review library — RiayahOS" },
      { name: "description", content: "Reviews and testimonials that may be shown to others." },
    ],
  }),
  component: ReviewsPage,
});

const KEY = ["review-library"];

function ReviewsPage() {
  const fetchLibrary = useServerFn(getReviewLibrary);
  const { data, error, isSuccess } = useQuery({ queryKey: KEY, queryFn: () => fetchLibrary() });
  const [isAdding, setIsAdding] = useState(false);
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Review library"
        subtitle="Reviews and testimonials that patients let us show. Trust packs and the content calendar pick only from here."
        actions={
          data ? (
            <Button className="h-11 sm:h-9" onClick={() => setIsAdding(true)}>
              <Plus /> Add a review
            </Button>
          ) : null
        }
      />
      {isSuccess && !data ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">{NEEDS_REVIEWS_MIGRATION}</p>
      ) : !data ? (
        <PageState error={error} />
      ) : (
        <>
          {isAdding ? (
            <section aria-label="New review" className="surface-card p-5">
              <h2 className="mb-4 font-medium">New review</h2>
              <ReviewForm
                draft={NEW_REVIEW}
                hospitals={data.hospitals}
                queryKey={KEY}
                onClose={() => setIsAdding(false)}
              />
            </section>
          ) : null}
          <Waiting library={data} />
          <Approved library={data} />
          <MonthlySummary />
        </>
      )}
    </div>
  );
}

/** Feedback from the cases and copied reviews that nobody has approved yet. */
function Waiting({ library }: { library: Library }) {
  const pending = library.reviews.filter((r) => !r.isApproved);
  const [isAll, setIsAll] = useState(false);
  const total = pending.length + library.feedback.length;
  if (!total) return null;
  const feedback = isAll ? library.feedback : library.feedback.slice(0, 5);
  return (
    <section aria-label="Waiting for you" className="surface-card p-5">
      <h2 className="font-medium">Waiting for you ({total})</h2>
      <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
        Not used anywhere yet. Approve one only when the patient agreed.
      </p>
      <ul className="mt-2 divide-y divide-border">
        {pending.map((review) => (
          <Item key={review.id} review={review} library={library} />
        ))}
        {feedback.map((item) => (
          <Feedback key={item.feedbackId} item={item} library={library} />
        ))}
      </ul>
      {feedback.length < library.feedback.length ? (
        <Button variant="ghost" className="mt-2 h-11 sm:h-9" onClick={() => setIsAll(true)}>
          Show all ({library.feedback.length - feedback.length} more)
        </Button>
      ) : null}
    </section>
  );
}

const CaseLink = ({ leadId }: { leadId: string }) => (
  <Link
    to="/case-workspace/$caseNumber"
    params={{ caseNumber: leadId }}
    className="text-primary underline underline-offset-2"
  >
    {leadId}
  </Link>
);

function Feedback({ item, library }: { item: NewFeedback; library: Library }) {
  const [isOpen, setIsOpen] = useState(false);
  const isArabic = /[\u0621-\u064a]/.test(item.feedback);
  const draft: ReviewDraft = {
    ...NEW_REVIEW,
    kind: "text",
    feedbackId: item.feedbackId,
    treatment: item.condition,
    country: item.country,
    hospitalId: item.hospitalId,
    language: isArabic ? "ar" : "en",
    textAr: isArabic ? item.feedback : "",
    textEn: isArabic ? "" : item.feedback,
  };
  return (
    <li className="space-y-3 py-4 last:pb-0">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-72 space-y-1 text-sm">
          <p className="flex flex-wrap gap-x-2 text-[13px] text-muted-foreground">
            <span>Feedback in</span> <CaseLink leadId={item.leadId} />
            {item.rating ? <span>{item.rating} of 5</span> : null}
          </p>
          <p dir="auto" className="whitespace-pre-line break-words">
            {item.feedback}
          </p>
        </div>
        {isOpen ? null : (
          <Button
            size="sm"
            variant="outline"
            className="h-11 sm:h-9"
            onClick={() => setIsOpen(true)}
          >
            <Pencil /> Check and approve
          </Button>
        )}
      </div>
      {isOpen ? (
        <ReviewForm
          draft={draft}
          hospitals={library.hospitals}
          queryKey={KEY}
          onClose={() => setIsOpen(false)}
        />
      ) : null}
    </li>
  );
}

function Approved({ library }: { library: Library }) {
  const [filter, setFilter] = useState<LibraryFilter>({ treatment: "", country: "", hospital: "" });
  const approved = library.reviews.filter((r) => r.isApproved);
  const shown = filterReviews(approved, filter);
  const choices = (values: (string | null)[]) =>
    [...new Map(values.flatMap((v) => (v ? [[v.trim().toLowerCase(), v.trim()]] : []))).values()]
      .sort((a, b) => a.localeCompare(b))
      .map((value) => ({ value, label: value }));
  const used = new Set(approved.map((r) => r.hospitalId));
  return (
    <section aria-label="Approved reviews" className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <h2 className="mr-auto self-center font-medium">
          Approved ({shown.length === approved.length ? "" : `${shown.length} of `}
          {approved.length})
        </h2>
        <ListFilter
          label="Treatment"
          every="Every treatment"
          value={filter.treatment || null}
          choices={choices(approved.map((r) => r.treatment))}
          onChange={(value) => setFilter({ ...filter, treatment: value ?? "" })}
        />
        <ListFilter
          label="Country"
          every="Every country"
          value={filter.country || null}
          choices={choices(approved.map((r) => r.country))}
          onChange={(value) => setFilter({ ...filter, country: value ?? "" })}
        />
        <ListFilter
          label="Hospital"
          every="Every hospital"
          value={filter.hospital || null}
          choices={library.hospitals
            .filter((h) => used.has(h.id))
            .map((h) => ({ value: h.id, label: h.name }))}
          onChange={(value) => setFilter({ ...filter, hospital: value ?? "" })}
        />
      </div>
      {shown.length ? (
        <ul className="surface-card divide-y divide-border px-5">
          {shown.map((review) => (
            <Item key={review.id} review={review} library={library} />
          ))}
        </ul>
      ) : (
        <p className="surface-card p-5 text-sm text-muted-foreground">
          {approved.length
            ? "No review fits these filters."
            : "No approved review yet. Add one, or approve the feedback of a patient."}
        </p>
      )}
    </section>
  );
}

function Item({ review, library }: { review: LibraryReview; library: Library }) {
  const remove = useServerFn(removeReview);
  const [isEditing, setIsEditing] = useState(false);
  const removing = useSaving(KEY, () => remove({ data: { id: review.id } }));
  const tags = [
    REVIEW_TYPES[review.kind],
    review.hospital,
    REVIEW_LANGUAGES[review.language],
    review.consent
      ? `Agreed: ${CONSENTS[review.consent].toLowerCase()}`
      : review.isApproved
        ? "Agreed, but not written down how"
        : "No consent yet",
  ].filter(Boolean);
  return (
    <li className="space-y-3 py-4">
      <div className="min-w-0 space-y-2 text-sm">
        <bdi className="block w-fit max-w-full break-words font-medium">{reviewWho(review).en}</bdi>
        <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
          {tags.map((tag) => (
            <li
              key={tag}
              className="rounded-full bg-secondary px-2.5 py-0.5 text-[13px] text-secondary-foreground"
            >
              <bdi>{tag}</bdi>
            </li>
          ))}
        </ul>
        {review.textAr ? (
          <p lang="ar" dir="rtl" className="whitespace-pre-line break-words leading-relaxed">
            {review.textAr}
          </p>
        ) : null}
        {review.textEn ? (
          <p className="whitespace-pre-line break-words text-muted-foreground">{review.textEn}</p>
        ) : null}
        {review.consentNote ? (
          <p className="break-words text-[13px] text-muted-foreground">
            Consent: <bdi>{review.consentNote}</bdi>
          </p>
        ) : null}
        {review.link && !mayShowLink(review) ? (
          <p className="text-[13px] text-muted-foreground">
            The link stays hidden: the patient has not agreed to show the name or the face.
          </p>
        ) : null}
      </div>
      {isEditing ? (
        <ReviewForm
          draft={{ ...review, feedbackId: null }}
          hospitals={library.hospitals}
          queryKey={KEY}
          onClose={() => setIsEditing(false)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {review.isApproved && reviewCopy(review) ? (
            <CopyButton text={reviewCopy(review)} label="Copy text" />
          ) : null}
          {mayShowLink(review) ? (
            <Button asChild size="sm" variant="ghost" className="h-11 sm:h-9">
              <a href={review.link} target="_blank" rel="noopener noreferrer">
                <ExternalLink /> {review.kind === "video" ? "Watch" : "Open"}
              </a>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className="h-11 sm:h-9"
            onClick={() => setIsEditing(true)}
          >
            <Pencil /> {review.isApproved ? "Edit" : "Check and approve"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-11 text-destructive sm:h-9"
            disabled={removing.isPending}
            onClick={() => {
              if (window.confirm("Remove this review from the library?")) removing.mutate();
            }}
          >
            <Trash2 /> Remove
          </Button>
          {review.leadId ? (
            <span className="ml-auto text-[13px]">
              <CaseLink leadId={review.leadId} />
            </span>
          ) : null}
        </div>
      )}
    </li>
  );
}

/** "2026-12" plus a number of months. */
function addMonths(month: string, count: number): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + count, 1)).toISOString().slice(0, 7);
}

function MonthlySummary() {
  const thisMonth = indiaDate(new Date()).slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const fetchSummary = useServerFn(getReviewSummary);
  const { data, error } = useQuery({
    queryKey: ["review-summary", month],
    queryFn: () => fetchSummary({ data: { month } }),
  });
  const name = new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <section aria-label="Month in short" className="surface-card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-medium">What patients say, {name}</h2>
          <p className="text-sm text-muted-foreground">
            For us only. Counted from ratings, feedback and complaints, without names.
          </p>
        </div>
        <div className="flex gap-1">
          <Button
            size="icon"
            variant="ghost"
            className="h-11 w-11 sm:h-9 sm:w-9"
            aria-label="Month before"
            onClick={() => setMonth(addMonths(month, -1))}
          >
            <ChevronLeft />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-11 w-11 sm:h-9 sm:w-9"
            aria-label="Next month"
            disabled={month >= thisMonth}
            onClick={() => setMonth(addMonths(month, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
      {!data ? (
        <PageState error={error} />
      ) : data.heard ? (
        <>
          <p className="text-sm">
            {data.heard} {data.heard === 1 ? "answer" : "answers"}
            {data.average === null ? "" : `, ${data.average} of 5 on average`}
          </p>
          <div className="grid gap-6 md:grid-cols-2">
            <Topics title="Praised most" icon={ThumbsUp} topics={data.praise} />
            <Topics title="Complained about most" icon={ThumbsDown} topics={data.complaints} />
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">No patient said anything in this month.</p>
      )}
    </section>
  );
}

function Topics({
  title,
  icon: Icon,
  topics,
}: {
  title: string;
  icon: LucideIcon;
  topics: Counted[];
}) {
  return (
    <div className="min-w-0 text-sm">
      <h3 className="mb-2 flex items-center gap-2 font-medium">
        <Icon className="h-4 w-4 text-primary" aria-hidden /> {title}
      </h3>
      {topics.length ? (
        <ol className="space-y-3">
          {topics.map((t) => (
            <li key={t.topic}>
              <p className="flex justify-between gap-3">
                <span>{t.topic}</span> <span className="tabular font-medium">{t.count}</span>
              </p>
              {t.examples.map((example, i) => (
                <p key={i} dir="auto" className="break-words text-[13px] text-muted-foreground">
                  “{example}”
                </p>
              ))}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted-foreground">Nothing in this month.</p>
      )}
    </div>
  );
}
