import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import {
  Users,
  UserPlus,
  Stethoscope,
  Building2,
  Activity,
  BarChart3,
  Wallet,
  Files,
  FileText,
  Receipt,
  MessageSquareQuote,
  Radar,
  Workflow,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { searchLeads } from "@/lib/case-journey.functions";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

const SECTIONS = [
  {
    heading: "Workspaces",
    items: [
      { icon: Radar, label: "Command Center", to: "/command-center" },
      { icon: Workflow, label: "Automation Engine", to: "/automation" },
    ],
  },
  {
    heading: "Cases & People",
    items: [
      { icon: Users, label: "Patients", to: "/patients" },
      { icon: UserPlus, label: "Leads", to: "/leads" },
      { icon: Stethoscope, label: "Doctors", to: "/doctors" },
      { icon: Building2, label: "Hospitals", to: "/hospitals" },
    ],
  },
  {
    heading: "Medical",
    items: [
      { icon: Activity, label: "Diseases", to: "/disease-engine" },
      { icon: MessageSquareQuote, label: "Hospital Opinions", to: "/hospital-opinions" },
      { icon: FileText, label: "Proposals", to: "/proposals" },
    ],
  },
  {
    heading: "Finance & Reports",
    items: [
      { icon: Wallet, label: "Finance", to: "/finance" },
      { icon: Receipt, label: "Invoices", to: "/finance" },
      { icon: BarChart3, label: "Reports", to: "/reports" },
      { icon: Files, label: "Documents", to: "/documents" },
    ],
  },
] as const;

export function GlobalSearch({ open, onOpenChange }: Props) {
  const navigate = useNavigate();

  const findLeads = useServerFn(searchLeads);
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const leads = useQuery({
    queryKey: ["lead-search", query],
    queryFn: () => findLeads({ data: { query } }),
    enabled: open && query.length >= 2,
    staleTime: 30_000,
  });
  const isSearching = typed.trim().length >= 2 && (typed.trim() !== query || leads.isFetching);

  const go = (to: string) => {
    onOpenChange(false);
    navigate({ to });
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput
        placeholder="Lead ID, name, phone or hospital UHID…"
        maxLength={60}
        value={typed}
        onValueChange={setTyped}
      />
      <CommandList>
        <CommandEmpty>
          {isSearching
            ? "Searching…"
            : leads.error
              ? "Could not search the leads. Try again."
              : "No results found."}
        </CommandEmpty>
        {query.length >= 2 && leads.data?.length ? (
          <CommandGroup heading="Leads">
            {leads.data.map((lead) => (
              <CommandItem
                key={lead.leadId}
                // The server has matched it: what was typed keeps it in the list.
                value={`${lead.leadId} ${typed}`}
                onSelect={() => {
                  onOpenChange(false);
                  void navigate({
                    to: "/case-workspace/$caseNumber",
                    params: { caseNumber: lead.leadId },
                  });
                }}
              >
                <UserPlus className="mr-2 h-4 w-4 text-muted-foreground" />
                <span className="truncate">
                  {lead.name}{" "}
                  <span className="text-muted-foreground">
                    {[lead.leadId, lead.detail].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        {SECTIONS.map((section, idx) => (
          <div key={section.heading}>
            {idx > 0 && <CommandSeparator />}
            <CommandGroup heading={section.heading}>
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <CommandItem
                    key={`${section.heading}-${item.label}`}
                    value={`${section.heading} ${item.label}`}
                    onSelect={() => go(item.to)}
                  >
                    <Icon className="mr-2 h-4 w-4 text-muted-foreground" />
                    <span>{item.label}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </div>
        ))}
      </CommandList>
    </CommandDialog>
  );
}
