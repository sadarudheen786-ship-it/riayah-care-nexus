import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import type { LeadActionKind } from "@/lib/case-workspace";
import { cn } from "@/lib/utils";

/** The action the page was opened for (?action=…), e.g. from the daily brief. */
const AskedAction = createContext<LeadActionKind | null>(null);
export const AskedActionProvider = AskedAction.Provider;

/**
 * Marks where an action is done. When the page was opened for it, the page scrolls
 * here, outlines it and puts the keyboard on its button. It never presses it.
 */
export function ActionTarget({
  actions,
  children,
  className,
}: {
  actions: LeadActionKind[];
  children: ReactNode;
  className?: string;
}) {
  const asked = useContext(AskedAction);
  const isAsked = asked !== null && actions.includes(asked);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isAsked) return;
    // After the router's own scrolling, and once the parts inside have loaded.
    const timer = setTimeout(() => {
      const box = ref.current;
      if (!box) return;
      box.scrollIntoView({ behavior: "smooth", block: "center" });
      const control =
        box.querySelector<HTMLElement>("[data-main-action]") ??
        box.querySelector<HTMLElement>("textarea, input, button:not(:disabled), a[href]");
      control?.focus({ preventScroll: true });
    }, 600);
    return () => clearTimeout(timer);
  }, [isAsked, asked]);
  return (
    <div
      ref={ref}
      data-asked={isAsked || undefined}
      className={cn(
        className,
        isAsked && "rounded-lg ring-2 ring-primary ring-offset-4 ring-offset-background",
      )}
    >
      {children}
    </div>
  );
}
