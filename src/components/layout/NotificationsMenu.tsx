import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { formatDistanceToNow } from "date-fns";
import {
  Bell,
  AlertTriangle,
  CheckCircle2,
  Info,
  FileText,
  Sparkles,
  UserPlus,
  Wallet,
  Activity as ActivityIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { getMyNotifications, markNotificationsRead, type MyNotification } from "@/lib/me.functions";

type Category = "Urgent" | "Medical" | "Operations" | "Finance";

const TYPE_META: Record<
  string,
  { icon: typeof Bell; tone: "warning" | "info" | "success" | "danger"; category: Category }
> = {
  sla_breach: { icon: AlertTriangle, tone: "danger", category: "Urgent" },
  follow_up_due: { icon: AlertTriangle, tone: "warning", category: "Urgent" },
  new_lead: { icon: UserPlus, tone: "info", category: "Operations" },
  case_update: { icon: Info, tone: "info", category: "Operations" },
  task_assigned: { icon: CheckCircle2, tone: "info", category: "Operations" },
  document_uploaded: { icon: FileText, tone: "info", category: "Medical" },
  ai_insight: { icon: Sparkles, tone: "info", category: "Medical" },
  quotation_response: { icon: FileText, tone: "success", category: "Finance" },
  payment_received: { icon: Wallet, tone: "success", category: "Finance" },
  system: { icon: Info, tone: "info", category: "Operations" },
};
const FALLBACK_META = TYPE_META.system;

const TONE: Record<"warning" | "info" | "success" | "danger", string> = {
  warning: "bg-warning-soft text-warning",
  info: "bg-info/10 text-info",
  success: "bg-success/10 text-success",
  danger: "bg-destructive/10 text-destructive",
};

const TABS: Array<"All" | Category> = ["All", "Urgent", "Medical", "Operations", "Finance"];

function metaFor(n: MyNotification) {
  return TYPE_META[n.type] ?? FALLBACK_META;
}

export function NotificationsMenu() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("All");
  const queryClient = useQueryClient();
  const fetchNotifications = useServerFn(getMyNotifications);
  const markRead = useServerFn(markNotificationsRead);

  const notifications = useQuery({
    queryKey: ["my-notifications"],
    queryFn: () => fetchNotifications(),
    refetchInterval: 60_000,
  });

  const markAll = useMutation({
    mutationFn: () => markRead({ data: {} }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["my-notifications"] }),
  });

  const items = useMemo(() => notifications.data ?? [], [notifications.data]);
  const unread = items.filter((n) => !n.readAt).length;
  const filtered = useMemo(
    () => (tab === "All" ? items : items.filter((n) => metaFor(n).category === tab)),
    [items, tab],
  );

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label="Notifications">
          <Bell className="h-5 w-5" />
          {unread > 0 && (
            <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(400px,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <div className="font-display text-sm font-semibold">Notifications</div>
            <div className="text-xs text-muted-foreground">
              {notifications.isLoading ? "Loading…" : `${unread} unread`}
            </div>
          </div>
          {unread > 0 && (
            <button
              className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
              onClick={() => markAll.mutate()}
              disabled={markAll.isPending}
            >
              Mark all read
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto border-b border-border px-2 py-2">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                tab === t ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {t}
            </button>
          ))}
        </div>

        <ScrollArea className="max-h-[420px]">
          {notifications.isError ? (
            <div className="px-4 py-10 text-center text-xs text-destructive">
              Notifications couldn't load.
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <ActivityIcon className="h-6 w-6 text-muted-foreground" />
              <div className="text-sm font-medium text-foreground">You're all caught up</div>
              <div className="text-xs text-muted-foreground">
                {tab === "All"
                  ? "No notifications yet."
                  : `No ${tab.toLowerCase()} notifications right now.`}
              </div>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {filtered.map((n) => {
                const meta = metaFor(n);
                const Icon = meta.icon;
                return (
                  <li
                    key={n.id}
                    className={cn(
                      "flex gap-3 px-4 py-3 transition-colors hover:bg-muted/50",
                      !n.readAt && "bg-primary/[0.03]",
                    )}
                  >
                    <div
                      className={cn(
                        "grid h-9 w-9 shrink-0 place-items-center rounded-lg",
                        TONE[meta.tone],
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {!n.readAt && (
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                        )}
                        <div className="truncate text-sm font-medium text-foreground">
                          {n.title}
                        </div>
                      </div>
                      {n.body && (
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                          {n.body}
                        </p>
                      )}
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                        <span>{meta.category}</span>
                        <span>·</span>
                        <span>
                          {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
