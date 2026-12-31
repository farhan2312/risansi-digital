"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlarmClock,
  Archive,
  Bell,
  Bug,
  CalendarDays,
  ChevronsUpDown,
  ClipboardList,
  Eye,
  FilePlus2,
  Gauge,
  Inbox,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MessageSquareWarning,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  ScrollText,
  Sun,
  Users,
  type LucideIcon,
} from "lucide-react";
import "./DashboardLayout.css";
import "@/styles/polish.css"; // shared visual polish for every signed-in screen
import { useAuth } from "@/contexts/AuthContext";
import { useNewRequisition } from "@/components/requisition/NewRequisitionDialog";
import { useTheme } from "@/contexts/ThemeContext";
import EditPasswordModal from "@/components/ui/EditPasswordModal";
import ReportBugModal from "@/components/ui/ReportBugModal";
import { Avatar, AvatarFallback } from "@/components/shadcn/avatar";
import { Badge } from "@/components/shadcn/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/shadcn/breadcrumb";
import { Button } from "@/components/shadcn/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/shadcn/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/shadcn/popover";
import { Separator } from "@/components/shadcn/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/shadcn/sidebar";
import { getBugNotifications, getUnreadBugReportCount, listPendingUsers, markBugNotificationsRead } from "@/services/adminService";
import { logout as logoutRequest } from "@/services/authService";
import { recordPageView } from "@/services/auditService";
import { getTargetDateAlerts } from "@/services/testingService";
import { formatDate } from "@/lib/formUtils";
import { cn } from "@/lib/utils";
import type { BugNotification, TargetDateAlertItem } from "@/types/testing";

const PENDING_REQUESTS_POLL_MS = 30000;

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  hideFor?: string[];
  opensPopup?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  // Not a page: opens the New Requisition pop-up (components/requisition/NewRequisitionDialog).
  { href: "/requisitions/new", label: "New Requisition", icon: FilePlus2, hideFor: ["view_360"], opensPopup: true },
  { href: "/requisitions", label: "All Requisitions", icon: ClipboardList },
  { href: "/pumps", label: "Report Compilation", icon: Layers },
  { href: "/reports", label: "Report Archive", icon: Archive },
  { href: "/performance", label: "VE & ME Performance", icon: Gauge },
  { href: "/calendar", label: "Testing Calendar", icon: CalendarDays },
];

/** The pages that create or change something: raise / edit a requisition, fill /
 *  edit a report. 360° View sees a note there instead of the form. */
const isFormPage = (path: string): boolean =>
  path === "/requisitions/new" ||
  /^\/requisitions\/[^/]+\/(edit|report)(\/|$)/.test(path) ||
  path === "/reports/new" ||
  path.startsWith("/reports/new/") ||
  /^\/reports\/[^/]+\/edit$/.test(path);

const ROLE_LABELS: Record<string, string> = {
  admin: "System Admin",
  "central-admin": "Central Admin",
  source: "Source Team",
  testing: "Testing Team",
  view_360: "360° View",
};

interface Crumb {
  label: string;
  /** Omitted on the last crumb (the current page) -- everything before it
   * is a real link back up the page's own hierarchy, not just to Dashboard. */
  href?: string;
}

/** Full breadcrumb trail for the top bar, most-specific pattern checked
 * first (an edit/curve/report sub-route before its bare [id] parent) so
 * every route in the app resolves to something meaningful. Nested pages
 * (report/requisition sub-routes) get their immediate parent as a real
 * clickable link, not just "Risansi" -- previously the only clickable
 * crumb from anywhere was the Dashboard link itself. */
const pageTrail = (pathname: string): Crumb[] => {
  if (pathname === "/dashboard") return [{ label: "Dashboard" }];
  if (pathname === "/requisitions") return [{ label: "All Requisitions" }];
  if (pathname === "/pumps") return [{ label: "Report Compilation" }];
  if (/^\/pumps\/[^/]+\/compare$/.test(pathname)) {
    return [
      { label: "Report Compilation", href: "/pumps" },
      { label: "Pump Detail", href: pathname.replace(/\/compare$/, "") },
      { label: "Compare Reports" },
    ];
  }
  if (pathname.startsWith("/pumps/")) {
    return [{ label: "Report Compilation", href: "/pumps" }, { label: "Pump Detail" }];
  }
  if (pathname === "/reports") return [{ label: "Report Archive" }];
  if (pathname === "/performance") return [{ label: "VE & ME Performance" }];
  if (pathname === "/calendar") return [{ label: "Testing Calendar" }];
  if (pathname === "/reports/new/observation") {
    return [{ label: "Report Archive", href: "/reports" }, { label: "New Observation Sheet" }];
  }
  if (pathname === "/reports/new/viscosity-chart") {
    return [{ label: "Report Archive", href: "/reports" }, { label: "New Viscosity Correction Chart" }];
  }
  if (pathname === "/reports/new") {
    return [{ label: "Report Archive", href: "/reports" }, { label: "New Report" }];
  }
  let m = pathname.match(/^\/reports\/([^/]+)\/edit$/);
  if (m) {
    return [
      { label: "Report Archive", href: "/reports" },
      { label: "Report Detail", href: `/reports/${m[1]}` },
      { label: "Edit Report" },
    ];
  }
  m = pathname.match(/^\/reports\/([^/]+)\/curve$/);
  if (m) {
    return [
      { label: "Report Archive", href: "/reports" },
      { label: "Report Detail", href: `/reports/${m[1]}` },
      { label: "Performance Curve" },
    ];
  }
  if (/^\/reports\/[^/]+$/.test(pathname)) {
    return [{ label: "Report Archive", href: "/reports" }, { label: "Report Detail" }];
  }
  if (pathname === "/requisitions/new") return [{ label: "New Requisition" }];
  m = pathname.match(/^\/requisitions\/([^/]+)\/edit$/);
  if (m) {
    return [
      { label: "All Requisitions", href: "/requisitions" },
      { label: "Requisition Detail", href: `/requisitions/${m[1]}` },
      { label: "Edit Requisition" },
    ];
  }
  m = pathname.match(/^\/requisitions\/([^/]+)\/report\/observation$/);
  if (m) {
    return [
      { label: "All Requisitions", href: "/requisitions" },
      { label: "Requisition Detail", href: `/requisitions/${m[1]}` },
      { label: "Fill Observation Sheet" },
    ];
  }
  m = pathname.match(/^\/requisitions\/([^/]+)\/report\/viscosity-chart$/);
  if (m) {
    return [
      { label: "All Requisitions", href: "/requisitions" },
      { label: "Requisition Detail", href: `/requisitions/${m[1]}` },
      { label: "Fill Viscosity Correction Chart" },
    ];
  }
  m = pathname.match(/^\/requisitions\/([^/]+)\/report$/);
  if (m) {
    return [
      { label: "All Requisitions", href: "/requisitions" },
      { label: "Requisition Detail", href: `/requisitions/${m[1]}` },
      { label: "Fill Test Report" },
    ];
  }
  if (/^\/requisitions\/[^/]+$/.test(pathname)) {
    return [{ label: "All Requisitions", href: "/requisitions" }, { label: "Requisition Detail" }];
  }
  if (pathname === "/admin/users") return [{ label: "Users & Access" }];
  if (pathname === "/admin/bug-reports") return [{ label: "Bug Reports" }];
  if (pathname === "/admin/audit-log") return [{ label: "Audit Log" }];
  if (pathname === "/admin/documentation") return [{ label: "Documentation" }];
  if (pathname === "/admin/action-registry") return [{ label: "Action Registry" }];
  if (pathname === "/my-bug-reports") return [{ label: "My Bug Reports" }];
  return [{ label: "Pump Testing Portal" }];
};

/** The nav entry a page belongs to: itself, or for a nested page (a report's
 * detail, a requisition's edit form) the section its breadcrumb starts from. */
const activeNavHref = (pathname: string): string => pageTrail(pathname)[0]?.href ?? pathname;

/** A red count on a nav entry or a top-bar icon. */
const CountBadge = ({ count, className }: { count: number; className?: string }) =>
  count > 0 ? (
    <span
      className={cn(
        "pointer-events-none absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-neg px-1 text-[10px] leading-none font-bold text-white ring-2 ring-surface",
        className
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  ) : null;

/** A profile-menu row on the sidebar's navy instead of the light popover colours. */
const PROFILE_ITEM =
  "text-sidebar-foreground focus:bg-sidebar-accent focus:text-white [&_svg:not([class*='text-'])]:text-sidebar-foreground";

/** Logo chip at the top of the sidebar; a compact mark once it is collapsed to icons. */
const SidebarBrand = () => {
  const { state } = useSidebar();
  return (
    <Link href="/dashboard" className="block" aria-label="Pump Testing Portal - Dashboard">
      {state === "collapsed" ? (
        <span className="flex size-8 items-center justify-center rounded-md bg-white text-sm font-black text-[#0a3d8f]">R</span>
      ) : (
        <span className="flex items-center justify-center rounded-xl bg-white px-3 py-2.5 shadow-[0_10px_24px_-14px_rgba(0,0,0,0.7)]">
          <img src="/logo.png" alt="Risansi Industries" className="h-auto w-[110px] object-contain" />
        </span>
      )}
    </Link>
  );
};

/** Collapses the sidebar to its icons (and back). The same toggle as the top
 * bar's panel button and Ctrl+B, placed where people look for it. */
const SidebarCollapseButton = () => {
  const { state, toggleSidebar } = useSidebar();
  const collapsed = state === "collapsed";
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        onClick={toggleSidebar}
        tooltip="Expand sidebar"
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        className="h-9 text-sidebar-foreground/70 hover:text-white"
      >
        {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        <span>Collapse sidebar</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
};

/** The shadcn sidebar writes its open/closed state to this cookie on every
 * toggle; it is read back on load so a collapsed sidebar stays collapsed. */
const readSidebarCookie = (): boolean | null => {
  const m = document.cookie.match(/(?:^|;s*)sidebar_state=(true|false)/);
  return m ? m[1] === "true" : null;
};

const DashboardLayout = ({ children }: { children: ReactNode }) => {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  // 360° View reads every Admin page and the Action Registry too (view only), so
  // the Admin nav, its counts and the bug bell follow seesAdmin, not admin alone.
  const { user, seesAdmin: isAdmin, canAssignRetest, isView360: view360, refresh, clear } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const role = user?.role ?? "testing";
  const navItems = NAV_ITEMS.filter((item) => !item.hideFor?.includes(role));
  const activeHref = activeNavHref(pathname);

  // Read after mount, not during render: the server can't see the cookie the
  // same way, and a mismatched first render would break hydration.
  const [sidebarOpen, setSidebarOpen] = useState(true);
  useEffect(() => {
    const saved = readSidebarCookie();
    if (saved !== null) setSidebarOpen(saved);
  }, []);
  // Derived directly from context on every render rather than mirrored into
  // local state -- there's nothing to go stale, since `user` is always the
  // latest verified /auth/me result.
  const mustChangePassword = user?.must_change_password ?? false;

  const [showEditPassword, setShowEditPassword] = useState(false);
  const [showReportBug, setShowReportBug] = useState(false);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const [unreadBugCount, setUnreadBugCount] = useState(0);
  const [targetDateAlerts, setTargetDateAlerts] = useState<TargetDateAlertItem[]>([]);
  const [showAlertsPanel, setShowAlertsPanel] = useState(false);
  const [isRefreshingAlerts, setIsRefreshingAlerts] = useState(false);
  // "Your bug report's status changed" notifications -- for whoever reported the bug, any role.
  const [bugNotes, setBugNotes] = useState<BugNotification[]>([]);
  const [bugNotesUnread, setBugNotesUnread] = useState(0);
  const [showBugNotes, setShowBugNotes] = useState(false);

  // Polls for pending access requests so admins see a live badge on the nav
  // item without having to open the Access Requests page to find out.
  useEffect(() => {
    if (!isAdmin) return;

    let cancelled = false;
    const poll = () => {
      listPendingUsers()
        .then((rows) => {
          if (!cancelled) setPendingRequestCount(rows.length);
        })
        .catch(() => {});
    };

    poll();
    const interval = setInterval(poll, PENDING_REQUESTS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [isAdmin]);

  // Same polling pattern, for the topbar notification bell -- counts bug
  // reports nobody's opened yet. Drops as reports get visited (see
  // GET /api/bug-reports/[id]), climbs as new ones come in.
  useEffect(() => {
    if (!isAdmin) return;

    let cancelled = false;
    const poll = () => {
      getUnreadBugReportCount()
        .then((count) => {
          if (!cancelled) setUnreadBugCount(count);
        })
        .catch(() => {});
    };

    poll();
    const interval = setInterval(poll, PENDING_REQUESTS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [isAdmin]);

  // Same polling pattern again, for the target-date bell -- open to every
  // role (not just admins), since Responsible Person can be anyone on the
  // testing team. Naturally comes back empty for anyone whose name doesn't
  // match a requisition's Responsible Person.
  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      getTargetDateAlerts()
        .then((result) => {
          if (!cancelled) setTargetDateAlerts(result.items);
        })
        .catch(() => {});
    };

    poll();
    const interval = setInterval(poll, PENDING_REQUESTS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // Same polling pattern, for the reporter's bug-report updates. Open to every role.
  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      getBugNotifications()
        .then((result) => {
          if (cancelled) return;
          setBugNotes(result.items);
          setBugNotesUnread(result.unread);
        })
        .catch(() => {});
    };

    poll();
    const interval = setInterval(poll, PENDING_REQUESTS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // Opening the panel is what "seeing" them means: the badge clears at once, while the entries keep their
  // "new" highlight until the panel is closed.
  const handleBugNotesOpenChange = (opening: boolean) => {
    setShowBugNotes(opening);
    if (opening && bugNotesUnread > 0) {
      setBugNotesUnread(0);
      markBugNotificationsRead().catch(() => {});
    }
    if (!opening) setBugNotes((items) => items.map((n) => ({ ...n, is_read: true })));
  };

  // Manual refresh for the notification icons -- the polls above already
  // catch up within 30s on their own, this just lets someone force it
  // immediately (e.g. right after raising or resolving something) rather
  // than wait out the interval.
  const handleRefreshAlerts = async () => {
    setIsRefreshingAlerts(true);
    try {
      const [alerts, bugCount] = await Promise.all([
        getTargetDateAlerts().catch(() => null),
        isAdmin ? getUnreadBugReportCount().catch(() => null) : Promise.resolve(null),
      ]);
      if (alerts) setTargetDateAlerts(alerts.items);
      if (bugCount !== null) setUnreadBugCount(bugCount);
    } finally {
      setIsRefreshingAlerts(false);
    }
  };

  // Records a page view on every route change, for the Audit Log's Usage &
  // Time tab -- fire-and-forget, never blocks navigation. Only fires once a
  // user is actually known (AuthGuard guarantees this by the time this
  // component is mounted, `user` is just defensive here).
  useEffect(() => {
    if (pathname && user) recordPageView(pathname);
  }, [pathname, user]);

  const handleLogout = async () => {
    await logoutRequest();
    clear();
    router.push("/");
  };

  const displayName = user?.name ?? user?.email ?? "Tester";
  const initial = displayName.charAt(0).toUpperCase();
  const roleLabel = ROLE_LABELS[user?.role ?? "testing"] ?? "Tester";

  const { openNewRequisition } = useNewRequisition();

  const popupNavButton = (key: string, label: string, Icon: LucideIcon) => (
    <SidebarMenuItem key={key}>
      <SidebarMenuButton type="button" onClick={openNewRequisition} tooltip={label} className="h-9">
        <Icon />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  const navLink = (href: string, label: string, Icon: LucideIcon, badge?: number) => (
    <SidebarMenuItem key={href}>
      <SidebarMenuButton
        asChild
        isActive={activeHref === href}
        tooltip={label}
        className="h-9 data-[active=true]:bg-sidebar-primary data-[active=true]:font-semibold data-[active=true]:text-white data-[active=true]:shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_10px_22px_-12px_rgba(26,92,184,0.9)]"
      >
        <Link href={href}>
          <Icon />
          <span>{label}</span>
        </Link>
      </SidebarMenuButton>
      {badge ? (
        <>
          <SidebarMenuBadge className="bg-neg text-white peer-data-[active=true]/menu-button:text-white">{badge}</SidebarMenuBadge>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1 right-1 hidden size-2 rounded-full bg-neg ring-2 ring-sidebar group-data-[collapsible=icon]:block"
          />
        </>
      ) : null}
    </SidebarMenuItem>
  );

  const trail = pageTrail(pathname);

  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen} className="testing-layout h-svh min-h-0 overflow-hidden">
      <Sidebar collapsible="icon" className="testing-sidebar border-r-0">
        <SidebarHeader className="p-3 group-data-[collapsible=icon]:p-2">
          <SidebarBrand />
        </SidebarHeader>

        <SidebarContent className="[scrollbar-color:rgba(255,255,255,0.18)_transparent] [scrollbar-width:thin]">
          <SidebarGroup>
            <SidebarGroupLabel className="text-[10px] font-semibold tracking-[0.16em] text-[var(--sidebar-accent)] uppercase">
              Testing
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {navItems.map((item) =>
                  item.opensPopup ? popupNavButton(item.href, item.label, item.icon) : navLink(item.href, item.label, item.icon)
                )}
                {/* Lives in the Testing group, not Admin -- Action Registry entries
                 * come out of Testing's own Assign Retest flow, and Central Admin
                 * (who doesn't get the rest of the Admin section, see CLAUDE.md)
                 * still needs a way in since they can Assign Retest too. */}
                {(canAssignRetest || view360) && navLink("/admin/action-registry", "Action Registry", ListChecks)}
                {/* The reports this person filed and where each one stands. Not for
                 * admins (or 360° View): they already see every report in Bug Reports. */}
                {!isAdmin && navLink("/my-bug-reports", "My Bug Reports", MessageSquareWarning)}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          {isAdmin && (
            <SidebarGroup>
              <SidebarGroupLabel className="text-[10px] font-semibold tracking-[0.16em] text-[var(--sidebar-accent)] uppercase">
                Admin
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {navLink("/admin/users", "Users & Access", Users, pendingRequestCount)}
                  {navLink("/admin/bug-reports", "Bug Reports", Bug, unreadBugCount)}
                  {navLink("/admin/audit-log", "Audit Log", ScrollText)}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )}
        </SidebarContent>

        <SidebarFooter className="gap-1 border-t border-sidebar-border">
          <SidebarMenu>
            <SidebarCollapseButton />
          </SidebarMenu>
          <SidebarMenu>
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton
                    size="lg"
                    tooltip={displayName}
                    className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                  >
                    <Avatar className="size-8 rounded-lg">
                      <AvatarFallback className="rounded-lg bg-[var(--sidebar-accent)] text-sm font-semibold text-white">{initial}</AvatarFallback>
                    </Avatar>
                    <span className="grid flex-1 text-left leading-tight">
                      <span className="truncate text-[13px] font-semibold text-white">{displayName}</span>
                      <span className="truncate text-xs">{roleLabel}</span>
                    </span>
                    <ChevronsUpDown className="ml-auto size-4" />
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="top"
                  align="start"
                  sideOffset={8}
                  className="w-(--radix-dropdown-menu-trigger-width) min-w-60 border-sidebar-border bg-sidebar text-sidebar-foreground"
                >
                  <DropdownMenuLabel className="flex flex-col gap-0.5 font-normal">
                    <span className="text-sm font-semibold text-white">{user?.name ?? "Tester"}</span>
                    <span className="truncate text-xs text-sidebar-foreground/70">{user?.email ?? ""}</span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator className="bg-sidebar-border" />
                  {/* preventDefault keeps the menu open, so the switch can be flipped back without reopening it. */}
                  <DropdownMenuItem
                    className={PROFILE_ITEM}
                    onSelect={(e) => {
                      e.preventDefault();
                      toggleTheme();
                    }}
                  >
                    {theme === "dark" ? <Moon /> : <Sun />}
                    <span className="flex-1">{theme === "dark" ? "Dark mode" : "Light mode"}</span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "relative h-5 w-9 rounded-full border transition-colors",
                        theme === "dark" ? "border-sidebar-primary bg-sidebar-primary" : "border-white/20 bg-white/10"
                      )}
                    >
                      <span
                        className={cn(
                          "absolute top-0.5 left-0.5 size-3.5 rounded-full transition-transform",
                          theme === "dark" ? "translate-x-4 bg-white" : "bg-sidebar-foreground"
                        )}
                      />
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem className={PROFILE_ITEM} onSelect={() => setShowEditPassword(true)}>
                    <KeyRound />
                    Change Password
                  </DropdownMenuItem>
                  <DropdownMenuSeparator className="bg-sidebar-border" />
                  <DropdownMenuItem variant="destructive" onSelect={handleLogout}>
                    <LogOut />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <SidebarInset className="testing-content min-h-0 min-w-0 overflow-hidden bg-background">
        <header className="testing-topbar sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface/85 px-4 backdrop-blur-md">
          <SidebarTrigger className="-ml-1 text-muted-foreground hover:text-foreground" />
          <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-5" />

          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap text-[13px]">
              <BreadcrumbItem className="hidden sm:inline-flex">
                <BreadcrumbLink asChild>
                  <Link href="/dashboard" className="font-medium">
                    Risansi
                  </Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              {trail.map((crumb, i) => (
                <Fragment key={crumb.href ?? crumb.label}>
                  <BreadcrumbSeparator className={i === 0 ? "hidden sm:block" : undefined} />
                  <BreadcrumbItem className="min-w-0">
                    {crumb.href && i < trail.length - 1 ? (
                      <BreadcrumbLink asChild>
                        <Link href={crumb.href} className="truncate font-medium">
                          {crumb.label}
                        </Link>
                      </BreadcrumbLink>
                    ) : (
                      <BreadcrumbPage className="truncate rounded-full bg-accent-soft px-2.5 py-0.5 font-semibold text-accent">
                        {crumb.label}
                      </BreadcrumbPage>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              ))}
            </BreadcrumbList>
          </Breadcrumb>

          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {view360 && (
              <Badge
                variant="outline"
                className="hidden gap-1 rounded-full border-border px-2.5 py-1 text-[12px] font-semibold text-accent md:inline-flex"
                title="360° View: you can see everything in the portal, but not change anything."
              >
                <Eye />
                360° View · view only
              </Badge>
            )}

            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={handleRefreshAlerts}
              disabled={isRefreshingAlerts}
              aria-label="Refresh notifications"
              title="Refresh notifications"
            >
              <RefreshCw className={cn(isRefreshingAlerts && "animate-spin")} />
              <span className="hidden md:inline">{isRefreshingAlerts ? "Refreshing..." : "Refresh"}</span>
            </Button>

            <Popover open={showAlertsPanel} onOpenChange={setShowAlertsPanel}>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative rounded-full text-muted-foreground hover:text-foreground"
                  aria-label={`Target date alerts${targetDateAlerts.length > 0 ? ` (${targetDateAlerts.length})` : ""}`}
                  title="Requisitions approaching their target date"
                >
                  <AlarmClock />
                  <CountBadge count={targetDateAlerts.length} />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 p-0">
                <div className="border-b border-border px-4 py-3 text-xs font-bold tracking-wide text-text-h uppercase">
                  Approaching target date
                </div>
                {targetDateAlerts.length === 0 ? (
                  <p className="m-0 px-4 py-6 text-center text-sm text-muted-foreground">Nothing due in the next 5 days.</p>
                ) : (
                  <ul className="m-0 max-h-80 list-none overflow-y-auto p-1.5">
                    {targetDateAlerts.map((item) => (
                      <li key={item.id}>
                        <Link
                          href={`/requisitions/${item.requisition_no ?? item.id}`}
                          onClick={() => setShowAlertsPanel(false)}
                          className="flex flex-col gap-0.5 rounded-md px-2.5 py-2 no-underline hover:bg-muted"
                        >
                          <span className="text-[13px] font-semibold text-text-h">{item.model}</span>
                          <span className="text-xs text-muted-foreground">
                            {item.status} &middot; due {formatDate(item.target_date)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </PopoverContent>
            </Popover>

            <Popover open={showBugNotes} onOpenChange={handleBugNotesOpenChange}>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative rounded-full text-muted-foreground hover:text-foreground"
                  aria-label={`Updates on your bug reports${bugNotesUnread > 0 ? ` (${bugNotesUnread} new)` : ""}`}
                  title="Updates on the bugs you reported"
                >
                  <Inbox />
                  <CountBadge count={bugNotesUnread} />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 p-0">
                <div className="border-b border-border px-4 py-3 text-xs font-bold tracking-wide text-text-h uppercase">Your bug reports</div>
                {bugNotes.length === 0 ? (
                  <p className="m-0 px-4 py-6 text-center text-sm text-muted-foreground">No updates on your bug reports yet.</p>
                ) : (
                  <ul className="m-0 max-h-80 list-none overflow-y-auto p-1.5">
                    {bugNotes.map((n) => (
                      <li
                        key={n.id}
                        className={cn(
                          "flex flex-col gap-0.5 rounded-md px-2.5 py-2",
                          !n.is_read && "bg-muted shadow-[inset_3px_0_0_var(--accent)]"
                        )}
                      >
                        <span className="text-[13px] font-semibold text-text-h">{n.bug_title}</span>
                        <span className="text-xs text-muted-foreground">
                          {n.old_status ? `${n.old_status} → ` : "Now "}
                          <strong className="text-foreground">{n.new_status}</strong>
                          {n.changed_by_name ? ` · by ${n.changed_by_name}` : ""} ·{" "}
                          {new Date(n.created_at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="border-t border-border p-1.5">
                  <Link
                    href={isAdmin ? "/admin/bug-reports" : "/my-bug-reports"}
                    onClick={() => handleBugNotesOpenChange(false)}
                    className="flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold text-accent no-underline hover:bg-accent-soft"
                  >
                    {isAdmin ? "Open Bug Reports" : "View all my bug reports"}
                  </Link>
                </div>
              </PopoverContent>
            </Popover>

            {isAdmin && (
              <Button
                variant="ghost"
                size="icon"
                className="relative rounded-full text-muted-foreground hover:text-foreground"
                onClick={() => router.push("/admin/bug-reports")}
                aria-label={`Bug report notifications${unreadBugCount > 0 ? ` (${unreadBugCount} unread)` : ""}`}
                title="Bug report notifications"
              >
                <Bell />
                <CountBadge count={unreadBugCount} />
              </Button>
            )}

            <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-5" />

            <Button variant="outline" size="sm" className="rounded-full" onClick={() => setShowReportBug(true)}>
              <Bug />
              <span className="hidden md:inline">Report a Bug</span>
            </Button>
          </div>
        </header>

        <div className="testing-main">
          {view360 && pathname && isFormPage(pathname) ? (
            <div className="tw-reset mx-auto max-w-xl p-10">
              <p className="rounded-lg border border-border bg-surface px-5 py-4 text-sm text-text">
                <strong className="font-semibold">360° View - view only.</strong> This page raises or changes a requisition or a
                report, so it isn&apos;t open to your role. Everything else in the portal is there to see.
              </p>
            </div>
          ) : (
            children
          )}
        </div>
      </SidebarInset>

      {showReportBug && <ReportBugModal onClose={() => setShowReportBug(false)} />}

      {mustChangePassword ? (
        <EditPasswordModal mandatory onClose={() => {}} onSuccess={() => refresh()} />
      ) : (
        showEditPassword && <EditPasswordModal onClose={() => setShowEditPassword(false)} />
      )}
    </SidebarProvider>
  );
};

export default DashboardLayout;
