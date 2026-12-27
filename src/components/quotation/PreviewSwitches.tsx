import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { FileText, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { QuotationLanguage } from "@/lib/quotation";

type Preview = "/quotations/preview" | "/quotations/preview/mobile";
type Options = { hospitals: number; lang: QuotationLanguage };

const VIEWS: { to: Preview; label: string; icon: typeof FileText }[] = [
  { to: "/quotations/preview", label: "A4 / PDF", icon: FileText },
  { to: "/quotations/preview/mobile", label: "Phone", icon: Smartphone },
];
const LANGUAGES: { value: QuotationLanguage; label: string }[] = [
  { value: "ar", label: "Arabic first" },
  { value: "en", label: "English first" },
];

/** Switches of the design preview: A4 or phone, leading language, number of hospitals. */
export function PreviewSwitches({ view, options }: { view: Preview; options: Options }) {
  const choice = (
    key: string,
    to: Preview,
    search: Options,
    isCurrent: boolean,
    label: ReactNode,
  ) => (
    <Button key={key} asChild size="sm" variant={isCurrent ? "default" : "outline"}>
      <Link to={to} search={search} aria-current={isCurrent ? "page" : undefined}>
        {label}
      </Link>
    </Button>
  );
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-2 print:hidden">
      <nav aria-label="Version" className="flex gap-2">
        {VIEWS.map(({ to, label, icon: Icon }) =>
          choice(
            to,
            to,
            options,
            to === view,
            <>
              <Icon className="mr-1 h-4 w-4" /> {label}
            </>,
          ),
        )}
      </nav>
      <nav aria-label="Leading language" className="flex gap-2">
        {LANGUAGES.map(({ value, label }) =>
          choice(value, view, { ...options, lang: value }, value === options.lang, label),
        )}
      </nav>
      <nav aria-label="Number of hospitals" className="flex gap-2">
        {[1, 2, 3].map((count) =>
          choice(
            String(count),
            view,
            { ...options, hospitals: count },
            count === options.hospitals,
            `${count} ${count === 1 ? "hospital" : "hospitals"}`,
          ),
        )}
      </nav>
    </div>
  );
}
