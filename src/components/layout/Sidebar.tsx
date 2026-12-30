import { Link, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Radar,
  UserPlus,
  Users,
  FolderKanban,
  Brain,
  Activity,
  Building2,
  Star,
  Stethoscope,
  MessageSquareQuote,
  FileText,
  Filter,
  Megaphone,
  Gift,
  GraduationCap,
  Handshake,
  Palette,
  CalendarDays,
  ChartNoAxesColumn,
  ClipboardList,
  Lightbulb,
  CalendarClock,
  Wallet,
  BarChart3,
  Files,
  MessagesSquare,
  ShieldCheck,
  Plug,
  Workflow,
  Settings,
  Siren,
  X,
  LogOut,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { useSignOut } from "@/hooks/use-sign-out";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getMyProfile } from "@/lib/me.functions";
import { isAdminOnlyPath } from "@/lib/auth-access";

/**
 * Set to `true` to show the modules that are parked while the core spine
 * (Leads → Patients → Opinions → Proposals → Finance + Follow-ups) is built.
 * Hidden modules stay reachable by URL; they are only left out of the menu.
 */
const SHOW_PARKED_MODULES = false;

interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  group: "Patients" | "Partners" | "Office" | "System";
  /** Parked modules are hidden unless SHOW_PARKED_MODULES is true. */
  parked?: boolean;
}

const ALL_NAV: NavItem[] = [
  { label: "Command Center", to: "/command-center", icon: Radar, group: "Patients" },
  { label: "Handover", to: "/handover", icon: ClipboardList, group: "Patients" },
  { label: "Dashboard", to: "/", icon: LayoutDashboard, group: "Patients" },
  { label: "Lead Management", to: "/leads", icon: UserPlus, group: "Patients" },
  { label: "Patients", to: "/patients", icon: Users, group: "Patients" },
  {
    label: "Case Workspace",
    to: "/case-workspace",
    icon: FolderKanban,
    group: "Patients",
    parked: true,
  },
  {
    label: "Hospital Opinions",
    to: "/hospital-opinions",
    icon: MessageSquareQuote,
    group: "Patients",
  },

  {
    label: "Medical Intelligence",
    to: "/medical-intelligence",
    icon: Brain,
    group: "Partners",
    parked: true,
  },
  {
    label: "Disease Engine",
    to: "/disease-engine",
    icon: Activity,
    group: "Partners",
    parked: true,
  },
  { label: "Hospitals", to: "/hospitals", icon: Building2, group: "Partners" },
  { label: "Doctors", to: "/doctors", icon: Stethoscope, group: "Partners" },

  { label: "Clinic partners", to: "/clinic-partners", icon: Handshake, group: "Partners" },

  { label: "Quotations", to: "/quotations", icon: FileText, group: "Office" },
  { label: "Follow-ups", to: "/follow-ups", icon: CalendarClock, group: "Office" },
  { label: "Weekly review", to: "/weekly-review", icon: ChartNoAxesColumn, group: "Office" },
  { label: "Funnel", to: "/funnel", icon: Filter, group: "Office" },
  { label: "Patient insights", to: "/insights", icon: Lightbulb, group: "Office" },
  { label: "Content calendar", to: "/content", icon: CalendarDays, group: "Office" },
  { label: "Brand kit", to: "/brand-kit", icon: Palette, group: "Office" },
  { label: "Training", to: "/training", icon: GraduationCap, group: "Office" },
  { label: "Review library", to: "/reviews", icon: Star, group: "Office" },
  { label: "Greetings", to: "/settings/greetings", icon: Gift, group: "Office" },
  { label: "Funnel ads", to: "/funnel-ads", icon: Megaphone, group: "Office" },
  { label: "Finance", to: "/finance", icon: Wallet, group: "Office" },
  { label: "Incident review", to: "/incidents", icon: Siren, group: "Office" },
  { label: "Reports", to: "/reports", icon: BarChart3, group: "Office", parked: true },
  { label: "Documents", to: "/documents", icon: Files, group: "Office", parked: true },
  {
    label: "Communication",
    to: "/communication",
    icon: MessagesSquare,
    group: "Office",
    parked: true,
  },

  {
    label: "Administration",
    to: "/administration",
    icon: ShieldCheck,
    group: "System",
    parked: true,
  },
  { label: "Automation Engine", to: "/automation", icon: Workflow, group: "System", parked: true },
  { label: "Integration Hub", to: "/integrations", icon: Plug, group: "System" },
  { label: "Settings", to: "/settings", icon: Settings, group: "System" },
];

const NAV = ALL_NAV.filter((item) => SHOW_PARKED_MODULES || !item.parked);

const GROUPS: NavItem["group"][] = ["Patients", "Partners", "Office", "System"];

interface Props {
  collapsed: boolean;
  mobileOpen: boolean;
  onMobileClose: () => void;
  userEmail?: string | null;
}

export function Sidebar({ collapsed, mobileOpen, onMobileClose, userEmail = null }: Props) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { signOut, signingOut } = useSignOut();
  const fetchProfile = useServerFn(getMyProfile);
  const profile = useQuery({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
    staleTime: 5 * 60_000,
  });
  const isAdmin = profile.data?.isAdmin === true;
  const visibleNav = NAV.filter((item) => isAdmin || !isAdminOnlyPath(item.to));

  return (
    <>
      {/* mobile overlay */}
      <div
        onClick={onMobileClose}
        className={cn(
          "fixed inset-0 z-40 bg-black/40 transition-opacity lg:hidden",
          mobileOpen ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        aria-hidden
      />

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex flex-col print:hidden border-r border-sidebar-border bg-sidebar transition-[width,transform] duration-300 ease-out",
          "w-[264px] lg:w-[248px]",
          collapsed && "lg:w-[76px]",
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
        )}
      >
        {/* Brand */}
        <div
          className={cn(
            "flex items-center gap-2 px-3 pb-1 pt-4",
            collapsed && "lg:justify-center lg:px-2",
          )}
        >
          <Link
            to="/command-center"
            onClick={onMobileClose}
            aria-label="RiayahOS, Command Center"
            className={cn(
              "block overflow-hidden rounded-2xl bg-white",
              collapsed
                ? "min-w-0 flex-1 px-3 py-2 lg:h-12 lg:w-12 lg:flex-none lg:p-1"
                : "min-w-0 flex-1 px-3 py-2",
            )}
          >
            <img
              src="/brand/riayahcare-logo-horizontal.svg"
              alt=""
              className={cn(
                "w-full",
                collapsed && "lg:h-10 lg:w-10 lg:object-cover lg:object-left",
              )}
            />
          </Link>
          <button
            onClick={onMobileClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-sidebar-foreground hover:bg-sidebar-accent lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Nav */}
        <ScrollArea className="flex-1">
          <nav className="px-2 py-4">
            {GROUPS.map((group) => {
              const items = visibleNav.filter((n) => n.group === group);
              if (items.length === 0) return null;
              return (
                <div key={group} className="mb-4">
                  {!collapsed && (
                    <div className="px-3 pb-1.5 text-xs text-sidebar-foreground/80">{group}</div>
                  )}
                  <ul className="space-y-0.5">
                    {items.map((item) => {
                      const active =
                        pathname === item.to ||
                        (item.to !== "/" && pathname.startsWith(`${item.to}/`));
                      const Icon = item.icon;
                      return (
                        <li key={item.to}>
                          <Link
                            to={item.to}
                            onClick={onMobileClose}
                            className={cn(
                              "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors max-lg:min-h-11",
                              active
                                ? "bg-sidebar-primary font-medium text-sidebar-primary-foreground"
                                : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                              collapsed && "lg:justify-center lg:px-2",
                            )}
                            aria-current={active ? "page" : undefined}
                            title={collapsed ? item.label : undefined}
                          >
                            <Icon className="h-[18px] w-[18px] shrink-0" />
                            {!collapsed && <span className="truncate">{item.label}</span>}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </nav>
        </ScrollArea>

        {/* Footer */}
        <div className="space-y-3 border-t border-sidebar-border p-3">
          <div className="flex items-center gap-2">
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs text-sidebar-foreground/80">Signed in as</div>
                <div
                  className="truncate text-xs font-medium leading-4 text-sidebar-foreground"
                  title={userEmail ?? undefined}
                >
                  {userEmail ?? "Verifying session…"}
                </div>
              </div>
            )}
            <Button
              variant="ghost"
              size={collapsed ? "icon" : "sm"}
              className={cn(
                "shrink-0 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                !collapsed && "ml-auto",
              )}
              onClick={() => void signOut()}
              disabled={signingOut}
              aria-label={userEmail ? `Sign out ${userEmail}` : "Sign out"}
              title={collapsed ? `Sign out${userEmail ? ` · ${userEmail}` : ""}` : undefined}
            >
              <LogOut />
              {!collapsed && <span>{signingOut ? "Signing out…" : "Sign out"}</span>}
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}
