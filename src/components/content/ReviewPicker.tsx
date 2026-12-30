import { Link } from "@tanstack/react-router";
import { useQuery, type QueryKey } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PageState } from "@/components/common/PageState";
import { Button } from "@/components/ui/button";
import { useSaving } from "@/hooks/use-saving";
import { listReviewsForPost, showReviewInPost } from "@/lib/content.functions";

/** Approved reviews only. The chosen one replaces the text of the draft. */
export function ReviewPicker({
  postId,
  queryKey,
  onClose,
}: {
  postId: string;
  queryKey: QueryKey;
  onClose: () => void;
}) {
  const fetchReviews = useServerFn(listReviewsForPost);
  const show = useServerFn(showReviewInPost);
  const { data, error } = useQuery({
    queryKey: ["reviews-for-post"],
    queryFn: () => fetchReviews(),
  });
  const showing = useSaving(
    queryKey,
    (reviewId: string) => show({ data: { id: postId, reviewId } }),
    onClose,
  );
  if (!data) return <PageState error={error} />;
  if (!data.length) {
    return (
      <p className="text-sm text-muted-foreground">
        There is no approved review yet. Add one in the{" "}
        <Link to="/reviews" className="text-primary underline underline-offset-2">
          review library
        </Link>
        .
      </p>
    );
  }
  return (
    <div className="space-y-2 text-sm">
      <p className="text-muted-foreground">The review replaces the text of this draft.</p>
      <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border px-3">
        {data.map((review) => (
          <li key={review.id} className="flex flex-wrap items-start gap-3 py-3">
            <div className="min-w-0 flex-1 basis-56 space-y-1">
              <bdi className="block font-medium">{review.who}</bdi>
              <p lang="ar" dir="rtl" className="line-clamp-3 break-words">
                {review.textAr}
              </p>
              {review.problem ? (
                <p className="text-[13px] text-warning">Not possible: {review.problem}.</p>
              ) : null}
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-11 sm:h-9"
              disabled={Boolean(review.problem) || showing.isPending}
              onClick={() => showing.mutate(review.id)}
            >
              Use this
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
