import { useState, type ReactNode } from "react";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { PhoneDock } from "./PhoneDock";
import { cn } from "@/lib/utils";

export function AppShell({
  children,
  userEmail = null,
}: {
  children: ReactNode;
  userEmail?: string | null;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen bg-background text-foreground print:min-h-0 print:bg-white">
      <Sidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
        userEmail={userEmail}
      />

      <div
        className={cn(
          "flex min-h-screen flex-col transition-[padding] duration-300 ease-out print:block print:min-h-0 print:pl-0",
          collapsed ? "lg:pl-[76px]" : "lg:pl-[248px]",
        )}
      >
        <Header
          collapsed={collapsed}
          onToggleSidebar={() => setCollapsed((c) => !c)}
          onOpenMobile={() => setMobileOpen(true)}
        />
        <main className="flex-1 min-w-0 px-4 pb-28 pt-2 sm:px-6 lg:px-8 lg:pb-12 print:p-0">
          {children}
        </main>
      </div>
      <PhoneDock onMore={() => setMobileOpen(true)} />
    </div>
  );
}
