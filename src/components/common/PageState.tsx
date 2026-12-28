import { Loader2 } from "lucide-react";

/** What a page shows while its data is loading, or when it did not arrive. */
export function PageState({ error }: { error: Error | null }) {
  return error ? (
    <p className="text-sm text-destructive">{error.message}</p>
  ) : (
    <p className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…
    </p>
  );
}
