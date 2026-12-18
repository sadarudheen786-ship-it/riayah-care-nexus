import { Link } from "@tanstack/react-router";
import {
  Plus,
  UserPlus,
  CalendarClock,
  Users,
  MessageSquareQuote,
  FileText,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const ACTIONS = [
  { icon: UserPlus, label: "Leads", to: "/leads" },
  { icon: CalendarClock, label: "Follow-ups", to: "/follow-ups" },
  { icon: Users, label: "Patients", to: "/patients" },
  { icon: MessageSquareQuote, label: "Hospital Opinions", to: "/hospital-opinions" },
  { icon: FileText, label: "Proposals", to: "/proposals" },
  { icon: Wallet, label: "Finance", to: "/finance" },
] as const;

export function QuickActions() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" className="hidden gap-1.5 sm:inline-flex">
          <Plus className="h-4 w-4" />
          Quick Actions
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>Jump to…</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {ACTIONS.map((a) => {
          const Icon = a.icon;
          return (
            <DropdownMenuItem key={a.label} asChild>
              <Link to={a.to}>
                <Icon className="mr-2 h-4 w-4 text-primary" />
                {a.label}
              </Link>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
