"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  ChevronsUpDown,
  LayoutDashboard,
  LogOut,
  Menu,
  MonitorSmartphone,
  Moon,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  User,
  UserCircle,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { clearSession, isAdminRole, useStoredUser } from "@/lib/api";
import { SessionProvider, useSession } from "@/lib/session-context";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/cn";
import { Avatar, Skeleton } from "@/components/ui/primitives";
import { formatAgo } from "@/lib/format";
import { useNow } from "@/lib/use-api";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV: NavItem[] = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, adminOnly: true },
  { href: "/dashboard/me", label: "My activity", icon: User },
  { href: "/dashboard/profile", label: "Profile", icon: UserCircle },
  { href: "/dashboard/users", label: "People", icon: Users, adminOnly: true },
  { href: "/dashboard/users/manage", label: "Manage users", icon: UserCog, adminOnly: true },
  { href: "/dashboard/agents", label: "Agents", icon: MonitorSmartphone, adminOnly: true },
  { href: "/dashboard/policies", label: "Policies", icon: ShieldCheck, adminOnly: true },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

function isItemActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") return pathname === "/dashboard";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function getCurrentNavItem(pathname: string, items: NavItem[]): NavItem | undefined {
  const matches = items.filter((n) => isItemActive(pathname, n.href));
  return matches.sort((a, b) => b.href.length - a.href.length)[0];
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useSession();
  const items = NAV.filter((n) => !n.adminOnly || isAdminRole(user.role));

  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center gap-3 px-5 h-16 border-b border-border">
        <span className="w-9 h-9 rounded-xl bg-brand text-brand-fg flex items-center justify-center shadow-card">
          <Activity className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <div className="font-semibold text-sm leading-tight tracking-tight">Oozee</div>
          <div className="text-[11px] text-muted truncate">{user.companyName || "Enterprise"}</div>
        </div>
      </div>

      <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
        {items.map(({ href, label, icon: Icon }) => {
          const active = isItemActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-3 px-3 h-10 rounded-xl text-sm font-medium transition-colors",
                active ? "bg-brand-soft text-brand-soft-fg" : "text-fg-2 hover:bg-surface-2 hover:text-fg"
              )}
            >
              <Icon className={cn("w-4 h-4 shrink-0", active ? "" : "text-muted")} />
              {label}
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-border">
        <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-xl hover:bg-surface-2 transition-colors">
          <Link href="/dashboard/profile" onClick={onNavigate} className="flex items-center gap-3 min-w-0 flex-1" title="View profile">
            <Avatar name={user.name} src={user.avatarUrl ?? undefined} size={34} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium truncate">{user.name}</div>
              <div className="text-[11px] text-muted truncate capitalize">{user.role.toLowerCase()}</div>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => {
              clearSession();
              router.replace("/login");
            }}
            className="p-2 rounded-lg text-muted hover:text-danger hover:bg-danger-soft transition-colors shrink-0"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

function Topbar({ onMenu }: { onMenu: () => void }) {
  const pathname = usePathname();
  const { resolved, toggle } = useTheme();
  const { user, metrics } = useSession();
  const now = useNow(15000);
  const current = getCurrentNavItem(pathname, NAV);
  const showRefresh = isAdminRole(user.role);

  return (
    <header className="sticky top-0 z-20 h-16 border-b border-border bg-bg/80 backdrop-blur flex items-center gap-3 px-4 sm:px-6">
      <button
        type="button"
        onClick={onMenu}
        className="lg:hidden p-2 -ml-2 rounded-lg text-muted hover:text-fg hover:bg-surface-2"
        aria-label="Open navigation"
      >
        <Menu className="w-5 h-5" />
      </button>
      <div className="flex items-center gap-2 text-sm min-w-0">
        <span className="text-muted hidden sm:inline">{user.companyName || "Oozee"}</span>
        <ChevronsUpDown className="w-3.5 h-3.5 text-muted-2 hidden sm:inline rotate-90" />
        <span className="font-medium truncate">{current?.label ?? "Dashboard"}</span>
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        {showRefresh && (
          <button
            type="button"
            onClick={() => metrics.refresh()}
            className="hidden sm:inline-flex items-center gap-2 h-9 px-3 rounded-lg text-xs text-muted hover:text-fg hover:bg-surface-2"
            title="Refresh data"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", metrics.refreshing && "animate-spin")} />
            {metrics.updatedAt ? `Updated ${formatAgo(new Date(metrics.updatedAt).toISOString(), now)}` : "Refresh"}
          </button>
        )}
        <button
          type="button"
          onClick={toggle}
          className="p-2 rounded-lg text-muted hover:text-fg hover:bg-surface-2"
          aria-label="Toggle theme"
          title={resolved === "dark" ? "Switch to light" : "Switch to dark"}
        >
          {resolved === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useSession();
  const current = getCurrentNavItem(pathname, NAV);
  const forbidden = Boolean(current?.adminOnly) && !isAdminRole(user.role);

  useEffect(() => {
    if (forbidden) router.replace("/dashboard/me");
  }, [forbidden, router]);

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <aside className="hidden lg:block fixed inset-y-0 left-0 w-64 border-r border-border bg-surface">
        <Sidebar />
      </aside>

      {open && (
        <div className="lg:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 bg-surface border-r border-border shadow-pop animate-fade-up">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="absolute top-4 right-3 p-2 rounded-lg text-muted hover:text-fg hover:bg-surface-2"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </div>
        </div>
      )}

      <div className="lg:pl-64 flex flex-col min-h-dvh">
        <Topbar onMenu={() => setOpen(true)} />
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">{forbidden ? null : children}</main>
      </div>
    </div>
  );
}

function ShellSkeleton() {
  return (
    <div className="min-h-dvh bg-bg">
      <aside className="hidden lg:block fixed inset-y-0 left-0 w-64 border-r border-border bg-surface p-4 space-y-3">
        <Skeleton className="h-9 w-36" />
        <div className="pt-4 space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-9" />
          ))}
        </div>
      </aside>
      <div className="lg:pl-64">
        <div className="h-16 border-b border-border" />
        <div className="p-8 space-y-4">
          <Skeleton className="h-7 w-48" />
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const user = useStoredUser();

  useEffect(() => {
    if (user === null) {
      clearSession();
      router.replace("/login");
    }
  }, [user, router]);

  if (!user) return <ShellSkeleton />;

  return (
    <SessionProvider user={user}>
      <Shell>{children}</Shell>
    </SessionProvider>
  );
}
