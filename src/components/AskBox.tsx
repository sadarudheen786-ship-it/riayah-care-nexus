import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Loader2, Search } from "lucide-react";
import { Widget } from "@/components/common/Widget";
import { useCanManageLeads } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EXAMPLES } from "@/lib/assistant";
import { askCrm } from "@/lib/assistant.functions";

/** Short questions to the CRM, the same as on the admin's WhatsApp. It only reads. */
export function AskBox() {
  const isStaff = useCanManageLeads();
  const ask = useServerFn(askCrm);
  const [question, setQuestion] = useState("");
  const asking = useMutation({ mutationFn: (q: string) => ask({ data: { question: q } }) });
  if (!isStaff) return null;
  const send = (q: string) => {
    setQuestion(q);
    if (q.trim() && !asking.isPending) asking.mutate(q.trim());
  };
  return (
    <Widget
      title="Ask"
      description='Type "status" and a name or lead ID, or choose a question. It only reads.'
      className="mb-6"
    >
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(question);
        }}
      >
        <Input
          aria-label="Your question"
          className="h-11 sm:h-9"
          placeholder="status RC-…"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <Button className="h-11 sm:h-9" disabled={asking.isPending || !question.trim()}>
          {asking.isPending ? <Loader2 className="animate-spin" /> : <Search />} Ask
        </Button>
      </form>
      <div className="mt-3 flex flex-wrap gap-2">
        {EXAMPLES.map((example) => (
          <Button
            key={example}
            type="button"
            variant="outline"
            size="sm"
            className="h-11 sm:h-8"
            disabled={asking.isPending}
            onClick={() => send(example)}
          >
            {example}
          </Button>
        ))}
      </div>
      <div aria-live="polite">
        {asking.isError ? (
          <p className="mt-4 text-sm text-destructive">{asking.error.message}</p>
        ) : asking.data ? (
          <div className="mt-4 rounded-xl bg-muted/60 p-4 text-sm">
            <p dir="auto" className="whitespace-pre-line break-words">
              {asking.data.text}
            </p>
            <Link
              to={asking.data.path}
              className="mt-2 inline-flex min-h-11 items-center gap-1.5 font-medium text-primary underline-offset-2 hover:underline sm:min-h-0"
            >
              Open the page <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        ) : null}
      </div>
    </Widget>
  );
}
