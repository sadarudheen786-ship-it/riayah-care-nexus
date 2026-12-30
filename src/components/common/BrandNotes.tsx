import { useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Palette, Sparkles } from "lucide-react";
import { useCanManageLeads } from "@/components/leads/lead-action-hooks";
import { Button } from "@/components/ui/button";
import { checkBrand } from "@/lib/brand";
import { checkTone, getBrand } from "@/lib/brand.functions";

/** Arabic words in quotes stay in their place in the English sentence. */
const Mixed = ({ text }: { text: string }) => (
  <>
    {text
      .split(/(“[^”]*”)/)
      .map((part, i) => (part.startsWith("“") ? <bdi key={i}>{part}</bdi> : part))}
  </>
);

/**
 * What does not fit Settings > Brand in a draft, with a short fix. It only warns: nothing is
 * blocked or changed. Nothing is shown while the settings are empty.
 */
export function BrandNotes({ text }: { text: string }) {
  const isStaff = useCanManageLeads();
  const fetchBrand = useServerFn(getBrand);
  const askTone = useServerFn(checkTone);
  const { data } = useQuery({
    queryKey: ["brand"],
    queryFn: () => fetchBrand(),
    enabled: isStaff,
    staleTime: 5 * 60_000,
  });
  const brand = data?.brand ?? null;
  const tone = useMutation({
    mutationFn: async (asked: string) => ({
      asked,
      warnings: (await askTone({ data: { text: asked } })).warnings,
    }),
  });
  const own = useMemo(() => checkBrand(text, brand), [text, brand]);
  if (!brand || !text.trim()) return null;
  // An answer about an older text says nothing about this one.
  const answer = tone.data?.asked === text ? tone.data.warnings : null;
  const warnings = [...own, ...(answer ?? [])];
  if (!warnings.length && !brand.tone) return null;
  return (
    <section aria-label="Brand check" className="space-y-2 text-sm" aria-live="polite">
      {warnings.length ? (
        <div className="rounded-xl bg-warning-soft p-3">
          <h4 className="flex items-center gap-2 font-medium text-warning">
            <Palette className="h-4 w-4 shrink-0" aria-hidden /> Brand check
          </h4>
          <ul className="mt-1.5 space-y-1.5">
            {warnings.map((w) => (
              <li key={w.what}>
                <Mixed text={w.what} />.{" "}
                <span className="text-muted-foreground">
                  <Mixed text={w.fix} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {brand.tone ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-11 sm:h-8"
            disabled={tone.isPending || answer !== null}
            onClick={() => tone.mutate(text)}
          >
            {tone.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />} Check the tone
          </Button>
          {tone.isError ? (
            <span className="text-destructive">{tone.error.message}</span>
          ) : answer && !answer.length ? (
            <span className="text-success">The tone fits your notes.</span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
