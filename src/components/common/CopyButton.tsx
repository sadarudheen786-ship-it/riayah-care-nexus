import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Copies a text, and says so on the button for a moment. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [isCopied, setIsCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setIsCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [isCopied]);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-11 sm:h-9"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => setIsCopied(true),
          () => toast.error("The browser did not allow copying. Select the text and copy it."),
        )
      }
    >
      {isCopied ? <Check /> : <Copy />} {isCopied ? "Copied" : label}
    </Button>
  );
}
