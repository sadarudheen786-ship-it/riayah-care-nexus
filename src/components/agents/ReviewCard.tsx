import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, Loader2, MessageSquareHeart, RotateCcw, X } from "lucide-react";
import { MessageDraft, UnsureNote, type Contact } from "@/components/agents/MessageDraft";
import { useCanManageLeads, useLeadMutation } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { indiaDate, shortDate } from "@/lib/india-week";
import { stageIndex } from "@/lib/lead-stages";
import { REVIEW_KIND_LABEL, REVIEW_SITES, type ReviewSite } from "@/lib/reviews";
import {
  decideReviewDraft,
  getCaseReview,
  listReviewDrafts,
  markReviewPosted,
  setCompanion,
  setHomeDay,
} from "@/lib/reviews.functions";
import type { CaseReview, ReviewItem } from "@/lib/reviews.server";

/** From the discharge on: the review of one patient, from the date at home to "posted". */
export function ReviewCard({
  caseId,
  stage,
  contact,
}: {
  caseId: string;
  stage: string;
  contact: Contact;
}) {
  const canManage = useCanManageLeads();
  const isDue = stageIndex(stage) >= stageIndex("discharge");
  const fetchReview = useServerFn(getCaseReview);
  const { data: review } = useQuery({
    queryKey: ["case-review", caseId],
    queryFn: () => fetchReview({ data: { caseId } }),
    enabled: canManage && isDue,
    refetchInterval: 60_000,
  });
  if (!isDue || !review) return null;
  const drafts = review.requests.filter((r) => r.status === "draft");
  const sent = review.requests.filter((r) => r.status === "sent");
  return (
    <section aria-label="Patient review" className="surface-card min-w-0 space-y-4 p-4">
      <h2 className="flex items-center gap-2 font-medium">
        <MessageSquareHeart className="h-4 w-4 text-primary" aria-hidden /> Patient review
      </h2>
      {review.isPosted ? null : <p className="text-sm">{statusLine(review)}</p>}
      {review.block || !review.hasLink
        ? null
        : drafts.map((draft) => (
            <Draft
              key={draft.id}
              draft={draft}
              contact={
                draft.kind === "companion"
                  ? {
                      phone: review.companion.phone,
                      whatsapp: review.companion.phone,
                      replyUntil: null,
                    }
                  : contact
              }
            />
          ))}
      {sent.length ? (
        <ul className="space-y-1 text-sm text-muted-foreground">
          {sent.map((r) => (
            <li key={r.id}>
              {REVIEW_KIND_LABEL[r.kind]} sent
              {r.decidedAt ? ` on ${shortDate(indiaDate(r.decidedAt))}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <Posted caseId={caseId} review={review} />
      {review.isPosted ? null : (
        <div className="grid gap-4 border-t border-border pt-3 sm:grid-cols-2">
          <HomeDay key={review.homeOn} caseId={caseId} homeOn={review.homeOn} />
          <Companion
            key={review.companion.phone + review.companion.name}
            caseId={caseId}
            companion={review.companion}
          />
        </div>
      )}
    </section>
  );
}

function statusLine(review: CaseReview): string {
  if (review.block) return review.block;
  if (!review.hasLink) {
    return "No request is prepared yet: an admin has to add our Google review link in Settings > Agents.";
  }
  if (review.requests.some((r) => r.status === "draft")) return "Check the message, then send it.";
  if (review.requests.some((r) => r.status === "sent")) {
    return "The patient was asked. Look on Google now and then, and tick it below when you see it.";
  }
  if (review.requests.length) return "The request was skipped. Nobody asks this patient again.";
  if (!review.askFrom)
    return "Fill in the day the patient came home, then the request is prepared.";
  return review.askFrom > indiaDate(new Date())
    ? `The request is prepared on ${shortDate(review.askFrom)}, ${review.days} days after coming home.`
    : "The request is prepared within 15 minutes. Patients who came home more than 90 days ago are not asked.";
}

function Draft({ draft, contact }: { draft: ReviewItem; contact: Contact }) {
  const decide = useServerFn(decideReviewDraft);
  const deciding = useLeadMutation(
    (decision: { kind: "send" | "phone"; text: string } | { kind: "skip" }) =>
      decide({ data: { caseId: draft.caseId, requestId: draft.id, decision } }),
  );
  return (
    <div className="space-y-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{REVIEW_KIND_LABEL[draft.kind]}</span>
        <span className="rounded-full bg-info/10 px-2.5 py-0.5 text-[13px] font-medium text-info">
          Draft: check and approve
        </span>
      </p>
      {draft.isUnsure ? <UnsureNote /> : null}
      <MessageDraft
        id={`review-${draft.id}`}
        label="Message"
        text={draft.text.ar}
        english={draft.text.en}
        contact={contact}
        byHand={
          draft.kind === "companion"
            ? "This goes to the companion's own number, so you send it from WhatsApp."
            : undefined
        }
        isPending={deciding.isPending}
        onSend={(text) => deciding.mutate({ kind: "send", text })}
        onSentByPhone={(text) => deciding.mutate({ kind: "phone", text })}
      />
      <Button
        variant="ghost"
        className="h-11 sm:h-9"
        disabled={deciding.isPending}
        onClick={() => deciding.mutate({ kind: "skip" })}
      >
        <X /> Skip
      </Button>
    </div>
  );
}

/** Staff saw the review: where, and its words for the library. */
function Posted({ caseId, review }: { caseId: string; review: CaseReview }) {
  const mark = useServerFn(markReviewPosted);
  const [site, setSite] = useState<ReviewSite>("google");
  const [words, setWords] = useState("");
  const marking = useLeadMutation((to: ReviewSite | null) =>
    mark({ data: { caseId, site: to, words: to ? words : "" } }),
  );
  if (review.posted) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="flex items-center gap-2 font-medium">
          <CircleCheck className="h-4 w-4 shrink-0 text-success" aria-hidden />
          Review posted: {REVIEW_SITES[review.posted.site]}, seen on{" "}
          {shortDate(indiaDate(review.posted.at))}
        </p>
        <Button
          size="sm"
          variant="ghost"
          className="h-11 sm:h-8"
          disabled={marking.isPending}
          onClick={() => marking.mutate(null)}
        >
          <RotateCcw /> Take back
        </Button>
      </div>
    );
  }
  return (
    <details className="text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium sm:min-h-9">
        I saw the review: mark as posted
      </summary>
      <form
        className="space-y-3 pt-1"
        onSubmit={(e) => {
          e.preventDefault();
          marking.mutate(site);
        }}
      >
        <div className="flex flex-wrap gap-2" role="group" aria-label="Where it is posted">
          {(Object.keys(REVIEW_SITES) as ReviewSite[]).map((key) => (
            <Button
              key={key}
              type="button"
              className="h-11 sm:h-9"
              variant={site === key ? "default" : "outline"}
              aria-pressed={site === key}
              onClick={() => setSite(key)}
            >
              {REVIEW_SITES[key]}
            </Button>
          ))}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`posted-${caseId}`}>
            Copy the review here for the review library (optional)
          </Label>
          <Textarea
            id={`posted-${caseId}`}
            dir="auto"
            rows={3}
            maxLength={2000}
            value={words}
            onChange={(e) => setWords(e.target.value)}
          />
        </div>
        <Button className="h-11 sm:h-9" disabled={marking.isPending}>
          {marking.isPending ? <Loader2 className="animate-spin" /> : <CircleCheck />} Review posted
        </Button>
      </form>
    </details>
  );
}

function HomeDay({ caseId, homeOn }: { caseId: string; homeOn: string | null }) {
  const save = useServerFn(setHomeDay);
  const [day, setDay] = useState(homeOn ?? "");
  const saving = useLeadMutation(() => save({ data: { caseId, homeOn: day } }));
  return (
    <form
      className="space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      <Label htmlFor={`home-${caseId}`}>Back home on</Label>
      <div className="flex gap-2">
        <Input
          id={`home-${caseId}`}
          type="date"
          required
          max={indiaDate(new Date())}
          className="min-w-0 flex-1"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
        <Button
          variant="outline"
          className="h-11 sm:h-9"
          disabled={!day || day === homeOn || saving.isPending}
        >
          Save
        </Button>
      </div>
      <p className="text-[13px] text-muted-foreground">
        Without a date, the day the lead reached Aftercare counts.
      </p>
    </form>
  );
}

function Companion({ caseId, companion }: { caseId: string; companion: CaseReview["companion"] }) {
  const save = useServerFn(setCompanion);
  const [form, setForm] = useState(companion);
  const saving = useLeadMutation(() => save({ data: { caseId, ...form } }));
  const isSame = form.name === companion.name && form.phone === companion.phone;
  return (
    <form
      className="space-y-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate(undefined);
      }}
    >
      <Label htmlFor={`companion-${caseId}`}>Companion (optional)</Label>
      <Input
        id={`companion-${caseId}`}
        dir="auto"
        maxLength={100}
        placeholder="Name"
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
      />
      <div className="flex gap-2">
        <Input
          type="tel"
          dir="ltr"
          maxLength={40}
          aria-label="WhatsApp number of the companion, with the country code"
          placeholder="+968 9000 0000"
          className="min-w-0 flex-1"
          value={form.phone}
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
        />
        <Button variant="outline" className="h-11 sm:h-9" disabled={isSame || saving.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** Command Center: review requests that wait for approval. */
export function ReviewsList() {
  const canManage = useCanManageLeads();
  const fetchDrafts = useServerFn(listReviewDrafts);
  const { data: drafts } = useQuery({
    queryKey: ["review-drafts"],
    queryFn: () => fetchDrafts(),
    enabled: canManage,
    refetchInterval: 60_000,
  });
  if (!drafts?.length) return null;
  return (
    <section aria-label="Reviews to ask for" className="min-w-0 print:hidden">
      <h2 className="mb-3 flex items-center gap-2 px-1.5 font-medium">
        <MessageSquareHeart className="h-[18px] w-[18px]" aria-hidden />
        <span className="flex-1">Reviews to ask for</span>
        <span className="tabular min-w-7 rounded-full bg-surface px-2 py-0.5 text-center text-sm">
          {drafts.length}
        </span>
      </h2>
      <ul className="surface-card divide-y divide-border px-4">
        {drafts.map((draft) => (
          <li key={draft.id}>
            <Link
              to="/case-workspace/$caseNumber"
              params={{ caseNumber: draft.leadId }}
              className="group flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm"
            >
              <span className="min-w-0 flex-1 basis-48">
                <bdi className="block w-fit max-w-full break-words font-medium group-hover:text-primary">
                  {draft.name}
                </bdi>
                <span className="text-[13px] text-muted-foreground">
                  {draft.leadId} · {REVIEW_KIND_LABEL[draft.kind]}
                </span>
              </span>
              <span className="rounded-full bg-info/10 px-2.5 py-0.5 text-[13px] font-medium text-info">
                Check and approve
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
