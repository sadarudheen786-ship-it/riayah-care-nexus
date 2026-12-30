import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Loader2,
  Pencil,
  RotateCcw,
  Send,
  SkipForward,
  Sparkles,
  Star,
} from "lucide-react";
import { BrandNotes } from "@/components/common/BrandNotes";
import { CopyButton } from "@/components/common/CopyButton";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { PostEditor } from "@/components/content/PostEditor";
import { ReviewPicker } from "@/components/content/ReviewPicker";
import { Button } from "@/components/ui/button";
import { useSaving } from "@/hooks/use-saving";
import {
  GULF_TIME,
  KIND_LABEL,
  PLATFORM_LABEL,
  STATUS_LABEL,
  captionToPost,
  contentActions,
  sceneTime,
  type ContentAction,
  type ContentStatus,
} from "@/lib/content";
import {
  continueContentWeek,
  decideContentPost,
  getContentWeek,
  makeContentWeek,
  type ContentPost,
  type ContentWeek,
} from "@/lib/content.functions";
import { addDays, shortDate } from "@/lib/india-week";
import { NEEDS_MARKETING_MIGRATION } from "@/lib/opinion";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/content")({
  head: () => ({
    meta: [
      { title: "Content calendar — RiayahOS" },
      { name: "description", content: "Five post drafts a week, from what patients ask." },
    ],
  }),
  component: ContentPage,
});

const KEY = "content-week";
const weekday = (date: string, length: "long" | "short") =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: length, timeZone: "UTC" });

function ContentPage() {
  const fetchWeek = useServerFn(getContentWeek);
  const make = useServerFn(makeContentWeek);
  const [chosen, setChosen] = useState<string | null>(null);
  const { data, error } = useQuery({
    queryKey: [KEY, chosen],
    queryFn: () => fetchWeek({ data: { week: chosen } }),
    placeholderData: (previous) => previous,
    refetchInterval: 60_000,
  });
  const making = useSaving([KEY], (week: string) => make({ data: { week } }));
  const canMake =
    data?.isReady &&
    data.isAdmin &&
    (data.week === data.thisWeek || data.week === addDays(data.thisWeek, 7));
  const hasDrafts = data?.posts.some((post) => post.status === "draft");
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Content calendar"
        subtitle="Five post drafts a week, from what patients ask most. An admin approves; you post them yourself."
        actions={
          canMake ? (
            <Button
              size="sm"
              className="h-11 sm:h-9"
              disabled={making.isPending || data.left > 0}
              onClick={() => making.mutate(data.week)}
            >
              {making.isPending || data.left ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {hasDrafts && !data.left ? "Write the drafts again" : "Make this week"}
            </Button>
          ) : null
        }
      />
      {!data || error ? (
        <PageState error={error} />
      ) : !data.isReady ? (
        <p className="surface-card p-5 text-sm text-muted-foreground">
          {NEEDS_MARKETING_MIGRATION}
        </p>
      ) : (
        <Week data={data} onChoose={setChosen} />
      )}
    </div>
  );
}

function Week({ data, onChoose }: { data: ContentWeek; onChoose: (week: string) => void }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(data.week, i));
  const last = addDays(data.thisWeek, 7);
  return (
    <>
      <section className="surface-card p-4">
        <div className="flex items-center justify-between gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11"
            aria-label="The week before"
            onClick={() => onChoose(addDays(data.week, -7))}
          >
            <ChevronLeft />
          </Button>
          <h2 className="text-center font-medium">
            {shortDate(data.week)} to {shortDate(days[6])}
            {data.week === data.thisWeek ? (
              <span className="text-muted-foreground"> (this week)</span>
            ) : null}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11"
            aria-label="The week after"
            disabled={data.week >= last}
            onClick={() => onChoose(addDays(data.week, 7))}
          >
            <ChevronRight />
          </Button>
        </div>
        <ol className="mt-3 grid grid-cols-7 gap-1 sm:gap-2">
          {days.map((day) => {
            const own = data.posts.filter((post) => post.postOn === day);
            return (
              <li key={day} className="min-h-24 rounded-lg bg-muted p-1.5 sm:p-2">
                <p className="text-center text-[13px] text-muted-foreground sm:text-left">
                  <span className="block font-medium text-foreground sm:inline">
                    {weekday(day, "short")}
                  </span>{" "}
                  {Number(day.slice(8))}
                </p>
                {own.map((post) => (
                  <a
                    key={post.id}
                    href={`#post-${post.id}`}
                    aria-label={`${KIND_LABEL[post.kind]}, ${STATUS_LABEL[post.status]}`}
                    className={cn(
                      "mt-1 flex min-h-11 items-center justify-center rounded-md text-center text-xs font-medium leading-tight sm:justify-start sm:px-2 sm:text-left sm:text-[13px]",
                      STATUS_STYLE[post.status],
                    )}
                  >
                    {post.kind === "image" ? "Image" : KIND_LABEL[post.kind]}
                    <span className="hidden lg:inline">, {PLATFORM_LABEL[post.platform]}</span>
                  </a>
                ))}
              </li>
            );
          })}
        </ol>
        <Writing data={data} />
      </section>
      {data.posts.length ? (
        <>
          <p className="text-sm text-muted-foreground">Times are {GULF_TIME}.</p>
          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
            {data.posts.map((post) => (
              <Post key={post.id} post={post} week={data} />
            ))}
          </div>
        </>
      ) : data.left ? null : (
        <p className="surface-card p-5 text-sm text-muted-foreground">
          {data.week < data.thisWeek
            ? "There were no posts in this week."
            : data.isAdmin
              ? "No posts yet. They come by themselves on Monday, or press “Make this week”."
              : "No posts yet. They come by themselves on Monday."}
        </p>
      )}
    </>
  );
}

const STATUS_STYLE: Record<ContentStatus, string> = {
  draft: "bg-warning-soft text-warning",
  approved: "bg-primary text-primary-foreground",
  posted: "bg-secondary text-secondary-foreground",
  skipped: "bg-background text-muted-foreground line-through",
};

/** Goes on with the week while an admin has the page open; the server does it slowly otherwise. */
function Writing({ data }: { data: ContentWeek }) {
  const step = useServerFn(continueContentWeek);
  const queryClient = useQueryClient();
  const [isPaused, setIsPaused] = useState(false);
  const stepping = useMutation({
    mutationFn: () => step({ data: { week: data.week } }),
    onSuccess: async ({ outcome }) => {
      setIsPaused(outcome === "paused" || outcome === "busy");
      await queryClient.invalidateQueries({ queryKey: [KEY] });
    },
    onError: () => setIsPaused(true),
  });
  const { mutate, isPending, submittedAt } = stepping;
  const { left, isAdmin } = data;
  useEffect(() => {
    if (!left || !isAdmin || isPending) return;
    const timer = setTimeout(() => mutate(), isPaused ? 60_000 : 300);
    return () => clearTimeout(timer);
  }, [left, isAdmin, isPending, isPaused, mutate, submittedAt]);
  if (!left && !data.note) return null;
  return (
    <div className="mt-4 space-y-1 text-sm" aria-live="polite">
      {left ? (
        <p className="flex items-center gap-2 font-medium">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden />
          {left} {left === 1 ? "post is" : "posts are"} still being written
        </p>
      ) : null}
      {data.note ? <p className="text-muted-foreground">{data.note}</p> : null}
    </div>
  );
}

const ACTIONS: Record<ContentAction, { label: string; icon: typeof Check }> = {
  approve: { label: "Approve", icon: Check },
  posted: { label: "Mark as posted", icon: Send },
  reopen: { label: "Back to draft", icon: RotateCcw },
  skip: { label: "Skip", icon: SkipForward },
};

function Post({ post, week }: { post: ContentPost; week: ContentWeek }) {
  const decide = useServerFn(decideContentPost);
  const [isEditing, setIsEditing] = useState(false);
  const [isPicking, setIsPicking] = useState(false);
  const deciding = useSaving([KEY], (action: ContentAction) =>
    decide({ data: { id: post.id, action, captionAr: post.captionAr } }),
  );
  const canEdit = post.status === "draft" || post.status === "approved";
  return (
    <article id={`post-${post.id}`} className="surface-card scroll-mt-20 space-y-4 p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-medium">
            {KIND_LABEL[post.kind]} for {PLATFORM_LABEL[post.platform]}
          </h3>
          <p className="text-sm text-muted-foreground">
            {weekday(post.postOn, "long")} {shortDate(post.postOn)}, {post.postTime}
          </p>
        </div>
        <span
          className={cn(
            "rounded-full px-3 py-1 text-[13px] font-medium",
            STATUS_STYLE[post.status],
          )}
        >
          {STATUS_LABEL[post.status]}
        </span>
      </header>
      <p className="text-sm">
        {post.hasReview ? (
          <span className="text-muted-foreground">Shows a review from the review library</span>
        ) : (
          <>
            <span className="text-muted-foreground">Answers the question:</span> {post.questionEn}{" "}
            <bdi lang="ar" className="text-muted-foreground">
              {post.questionAr}
            </bdi>
          </>
        )}
      </p>
      {isEditing ? (
        <PostEditor
          post={post}
          week={week.week}
          queryKey={[KEY]}
          onClose={() => setIsEditing(false)}
        />
      ) : (
        <>
          <PostText post={post} />
          {post.problem && post.status !== "skipped" ? (
            <p className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              It cannot be approved, because {post.problem}. Please edit it.
            </p>
          ) : null}
          {post.status === "draft" ? (
            <BrandNotes
              text={[
                post.captionAr,
                post.captionEn,
                ...post.scenes.flatMap((s) => [s.ar, s.en]),
                post.sticker?.ar ?? "",
                post.sticker?.en ?? "",
              ].join("\n")}
            />
          ) : null}
          <footer className="flex flex-wrap gap-2">
            {contentActions(post.status, week.isAdmin).map((action) => {
              const { label, icon: Icon } = ACTIONS[action];
              return (
                <Button
                  key={action}
                  size="sm"
                  className="h-11 sm:h-9"
                  variant={action === "approve" || action === "posted" ? "default" : "ghost"}
                  disabled={deciding.isPending || (action === "approve" && Boolean(post.problem))}
                  onClick={() => deciding.mutate(action)}
                >
                  <Icon /> {label}
                </Button>
              );
            })}
            <CopyButton text={captionToPost(post)} label="Copy caption" />
            {canEdit ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-11 sm:h-9"
                onClick={() => setIsEditing(true)}
              >
                <Pencil /> Edit
              </Button>
            ) : null}
            {week.isAdmin && post.kind === "image" && post.status === "draft" ? (
              <Button
                size="sm"
                variant="ghost"
                className="h-11 sm:h-9"
                aria-expanded={isPicking}
                onClick={() => setIsPicking((on) => !on)}
              >
                <Star /> Use a review
              </Button>
            ) : null}
          </footer>
          {isPicking && post.status === "draft" ? (
            <ReviewPicker postId={post.id} queryKey={[KEY]} onClose={() => setIsPicking(false)} />
          ) : null}
        </>
      )}
    </article>
  );
}

function PostText({ post }: { post: ContentPost }) {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p lang="ar" dir="rtl" className="whitespace-pre-line break-words leading-relaxed">
          {post.captionAr}
        </p>
        <p dir="rtl" className="break-words text-sm text-primary">
          {post.hashtags.map((tag) => (
            <bdi key={tag} className="me-2 inline-block">
              {tag}
            </bdi>
          ))}
        </p>
        <p className="whitespace-pre-line text-sm text-muted-foreground">{post.captionEn}</p>
      </div>
      {post.sticker ? (
        <Part title="Question sticker">
          <p lang="ar" dir="rtl">
            {post.sticker.ar}
          </p>
          <p className="text-muted-foreground">{post.sticker.en}</p>
        </Part>
      ) : null}
      {post.scenes.length ? (
        <Part title="Script, 30 seconds">
          <ol className="space-y-3">
            {post.scenes.map((scene, i) => (
              <li key={i} className="grid gap-x-4 gap-y-1 sm:grid-cols-[4.5rem_1fr]">
                <span className="font-medium tabular-nums">{sceneTime(i, post.scenes.length)}</span>
                <div className="space-y-1">
                  <p>{scene.show}</p>
                  <p lang="ar" dir="rtl">
                    {scene.ar}
                  </p>
                  <p className="text-muted-foreground">{scene.en}</p>
                </div>
              </li>
            ))}
          </ol>
        </Part>
      ) : null}
      <Part title="Suggested visual">
        <p>{post.visual}</p>
      </Part>
    </div>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="text-sm">
      <h4 className="mb-1 text-[13px] font-medium text-muted-foreground">{title}</h4>
      {children}
    </section>
  );
}
