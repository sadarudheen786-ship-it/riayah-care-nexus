import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  GraduationCap,
  Loader2,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/common/PageHeader";
import { PageState } from "@/components/common/PageState";
import { Widget } from "@/components/common/Widget";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useSaving } from "@/hooks/use-saving";
import { shortDate } from "@/lib/india-week";
import { NEEDS_TRAINING_MIGRATION, PASS_SCORE, QUIZ_SIZE, type PracticeCase } from "@/lib/training";
import {
  finishQuiz,
  getTraining,
  markLessonReviewed,
  startQuiz,
  type Quiz,
} from "@/lib/training.functions";
import type { LessonState, Progress } from "@/lib/training.server";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/training")({
  head: () => ({
    meta: [
      { title: "Training — RiayahOS" },
      { name: "description", content: "Short lessons about our steps, texts and rules." },
    ],
  }),
  component: Training,
});

const KEY = ["training"];

function Training() {
  const load = useServerFn(getTraining);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => load() });
  const done = data?.lessons.filter((l) => (l.best ?? 0) >= PASS_SCORE).length ?? 0;
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Office"
        title="Training"
        subtitle={`Short lessons with ${QUIZ_SIZE} questions each. They always show the steps, texts and rules that are in use now.`}
      />
      {!data ? (
        <PageState error={error} />
      ) : (
        <>
          {data.isReady ? (
            <p className="text-sm">
              You finished <strong>{done}</strong> of {data.lessons.length} lessons. A lesson is
              finished with {PASS_SCORE} right answers or more.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">{NEEDS_TRAINING_MIGRATION}</p>
          )}
          <section aria-label="Lessons" className="space-y-3">
            {data.lessons.map((lesson) => (
              <LessonCard
                key={lesson.key}
                lesson={lesson}
                isAdmin={data.isAdmin}
                isReady={data.isReady}
              />
            ))}
          </section>
          <Practice cases={data.practice} />
          {data.team ? <Team team={data.team} lessons={data.lessons} /> : null}
        </>
      )}
    </div>
  );
}

function LessonCard({
  lesson,
  isAdmin,
  isReady,
}: {
  lesson: LessonState;
  isAdmin: boolean;
  isReady: boolean;
}) {
  const review = useServerFn(markLessonReviewed);
  const reviewing = useSaving(KEY, () =>
    review({ data: { lesson: lesson.key, fingerprint: lesson.fingerprint } }),
  );
  return (
    <details className="surface-card group">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-5 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{lesson.title}</span>
          <span className="block text-[13px] text-muted-foreground">{lesson.about}</span>
        </span>
        <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
          {lesson.needsReview ? (
            <Badge variant="outline" className="border-transparent bg-warning-soft text-warning">
              Needs review
            </Badge>
          ) : null}
          {lesson.best !== null ? (
            <Badge variant={lesson.best >= PASS_SCORE ? "default" : "secondary"}>
              {lesson.best} of {QUIZ_SIZE}
            </Badge>
          ) : lesson.isOutdated ? (
            <Badge variant="secondary">Do it again</Badge>
          ) : null}
        </span>
        <ChevronDown
          className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="space-y-5 border-t border-border p-5 text-sm">
        {lesson.needsReview ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-warning-soft p-3">
            <p className="min-w-0 flex-1 basis-60">
              A step, a text or a rule in this lesson has changed. The lesson already shows the new
              version{isAdmin ? ". Read it, then confirm it." : "; the admin still has to read it."}
            </p>
            {isAdmin ? (
              <Button
                size="sm"
                variant="outline"
                className="h-11 sm:h-9"
                disabled={reviewing.isPending}
                onClick={() => reviewing.mutate()}
              >
                {reviewing.isPending ? <Loader2 className="animate-spin" /> : <Check />} I reviewed
                it
              </Button>
            ) : null}
          </div>
        ) : null}
        {lesson.isOutdated ? (
          <p>The lesson has changed since your quiz. Please do it again.</p>
        ) : null}
        <LessonText lesson={lesson} />
        {isReady ? <QuizArea key={lesson.fingerprint} lesson={lesson} /> : null}
      </div>
    </details>
  );
}

function LessonText({ lesson }: { lesson: LessonState }) {
  return (
    <>
      {lesson.steps.length ? (
        <ol className="space-y-5">
          {lesson.steps.map((s) => (
            <li key={s.step} className="flex gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-[13px] font-medium text-secondary-foreground">
                {s.step}
              </span>
              <div className="min-w-0 space-y-1.5">
                <h4 className="pt-0.5 font-medium">{s.label}</h4>
                <p>{s.todo}</p>
                {s.proof?.length ? (
                  <p className="text-muted-foreground">
                    A lead gets here only with: {s.proof.join("; ")}.
                  </p>
                ) : null}
                {s.uploads.length ? (
                  <p className="text-muted-foreground">
                    Files to upload here: {s.uploads.join(", ")}.
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {lesson.checklist.length ? (
        <div>
          <h4 className="mb-1.5 font-medium">The travel checklist</h4>
          <ul className="list-disc space-y-1 ps-5">
            {lesson.checklist.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {lesson.texts.map((t) => (
        <section key={t.name} className="space-y-2">
          <h4 className="flex flex-wrap items-center gap-2 font-medium">
            {t.name}
            {t.isUsed ? null : <Badge variant="secondary">Not switched on</Badge>}
          </h4>
          <p className="text-muted-foreground">{t.when}.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <p className="whitespace-pre-line rounded-lg bg-muted p-3" dir="rtl" lang="ar">
              {t.ar}
            </p>
            <p className="whitespace-pre-line rounded-lg bg-muted p-3">{t.en}</p>
          </div>
        </section>
      ))}
      {lesson.rules.length ? (
        <ul className="space-y-2.5">
          {lesson.rules.map((rule) => (
            <li key={rule} className="flex gap-2">
              <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
              {rule}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/* ---------- the quiz ---------- */

function QuizArea({ lesson }: { lesson: LessonState }) {
  const start = useServerFn(startQuiz);
  const starting = useMutation({ mutationFn: () => start({ data: { lesson: lesson.key } }) });
  if (starting.data) {
    return (
      <QuizForm
        key={starting.data.seed}
        lesson={lesson.key}
        quiz={starting.data}
        onAgain={() => starting.mutate()}
      />
    );
  }
  return (
    <div className="space-y-2 border-t border-border pt-5">
      <Button
        className="h-11 sm:h-9"
        disabled={starting.isPending}
        onClick={() => starting.mutate()}
      >
        {starting.isPending ? <Loader2 className="animate-spin" /> : <GraduationCap />} Start the
        quiz
      </Button>
      {starting.isError ? <p className="text-destructive">{starting.error.message}</p> : null}
    </div>
  );
}

function QuizForm({ lesson, quiz, onAgain }: { lesson: string; quiz: Quiz; onAgain: () => void }) {
  const finish = useServerFn(finishQuiz);
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<(number | null)[]>(quiz.questions.map(() => null));
  const finishing = useMutation({
    mutationFn: () =>
      finish({
        data: {
          lesson,
          fingerprint: quiz.fingerprint,
          seed: quiz.seed,
          answers: answers.map((a) => a ?? 0),
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  const result = finishing.data;
  const isComplete = answers.every((a) => a !== null);
  return (
    <form
      className="space-y-6 border-t border-border pt-5"
      onSubmit={(e) => {
        e.preventDefault();
        finishing.mutate();
      }}
    >
      {quiz.questions.map((q, i) => (
        <Choice
          key={q.ask}
          name={`${quiz.seed}-${i}`}
          ask={`${i + 1}. ${q.ask}`}
          options={q.options}
          value={answers[i]}
          right={result ? result.right[i] : null}
          onChange={(at) => setAnswers(answers.map((a, n) => (n === i ? at : a)))}
        />
      ))}
      <div className="flex flex-wrap items-center gap-3" aria-live="polite">
        {result ? (
          <>
            <p className="font-medium">
              {result.score} of {QUIZ_SIZE} right.{" "}
              {result.score >= PASS_SCORE ? "Lesson finished." : "Read the lesson and try again."}
            </p>
            <Button type="button" variant="outline" className="h-11 sm:h-9" onClick={onAgain}>
              New questions
            </Button>
          </>
        ) : (
          <Button className="h-11 sm:h-9" disabled={!isComplete || finishing.isPending}>
            {finishing.isPending ? <Loader2 className="animate-spin" /> : null} Check my answers
          </Button>
        )}
        {finishing.isError ? <p className="text-destructive">{finishing.error.message}</p> : null}
      </div>
    </form>
  );
}

/** One question. With `right` set, it shows which answer was right. */
function Choice({
  name,
  ask,
  options,
  value,
  right,
  onChange,
}: {
  name: string;
  ask: string;
  options: string[];
  value: number | null;
  right: number | null;
  onChange: (at: number) => void;
}) {
  return (
    <fieldset disabled={right !== null}>
      <legend className="mb-2 font-medium">{ask}</legend>
      <div className="space-y-1.5">
        {options.map((option, at) => {
          const isRight = right === at;
          const isWrong = right !== null && value === at && !isRight;
          return (
            <label
              key={option}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2 has-[:checked]:border-primary",
                isRight && "border-success",
                isWrong && "border-destructive",
              )}
            >
              <input
                type="radio"
                name={name}
                className="h-4 w-4 shrink-0 accent-primary"
                checked={value === at}
                onChange={() => onChange(at)}
              />
              <span className="min-w-0 flex-1">{option}</span>
              {isRight ? (
                <span className="flex items-center gap-1 text-success">
                  <Check className="h-4 w-4" aria-hidden /> Right
                </span>
              ) : isWrong ? (
                <span className="flex items-center gap-1 text-destructive">
                  <X className="h-4 w-4" aria-hidden /> Wrong
                </span>
              ) : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/* ---------- practice cases ---------- */

function Practice({ cases }: { cases: PracticeCase[] }) {
  return (
    <Widget
      title="Practice cases"
      description="Made from past cases. The names, ages and phone numbers are made up. These answers are not counted."
    >
      {cases.length ? (
        <ul className="grid gap-4 lg:grid-cols-2">
          {cases.map((c) => (
            <PracticeItem key={c.phone + c.stage} item={c} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          Practice cases come once the first patients have finished their treatment.
        </p>
      )}
    </Widget>
  );
}

function PracticeItem({ item }: { item: PracticeCase }) {
  const [answer, setAnswer] = useState<number | null>(null);
  const facts = [
    ["Country", item.country],
    ["Condition", item.condition],
    ["Hospital", item.hospital],
    ["Step now", item.stage],
  ].filter(([, value]) => value);
  return (
    <li className="space-y-3 rounded-xl border border-border p-4 text-sm">
      <div>
        <p className="font-medium">
          {item.name}, {item.age} years
        </p>
        <p className="text-[13px] text-muted-foreground">{item.phone}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Choice
        name={`practice-${item.phone}`}
        ask="What do you do now?"
        options={item.options}
        value={answer}
        right={answer === null ? null : item.right}
        onChange={setAnswer}
      />
    </li>
  );
}

/* ---------- the team ---------- */

function Team({ team, lessons }: { team: Progress[]; lessons: LessonState[] }) {
  return (
    <Widget
      title="The team"
      description="Only you see this. The best score of each person about the lesson as it is now."
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Finished</TableHead>
              {lessons.map((l) => (
                <TableHead key={l.key} className="min-w-28 whitespace-normal align-bottom">
                  {l.title}
                </TableHead>
              ))}
              <TableHead>Last quiz</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {team.map((p, i) => (
              <TableRow key={`${p.name}-${i}`}>
                <TableCell className="font-medium" dir="auto">
                  {p.name}
                </TableCell>
                <TableCell>
                  {lessons.filter((l) => (p.scores[l.key] ?? 0) >= PASS_SCORE).length} of{" "}
                  {lessons.length}
                </TableCell>
                {lessons.map((l) => {
                  const score = p.scores[l.key];
                  return (
                    <TableCell key={l.key}>
                      {score === null ? (
                        <span className="text-muted-foreground">Not yet</span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          {score} of {QUIZ_SIZE}
                          {score < PASS_SCORE ? (
                            <CircleAlert
                              className="h-4 w-4 text-warning"
                              aria-label="Not finished"
                            />
                          ) : null}
                        </span>
                      )}
                    </TableCell>
                  );
                })}
                <TableCell className="whitespace-nowrap">
                  {p.lastAt ? shortDate(p.lastAt.slice(0, 10)) : "Never"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Widget>
  );
}
