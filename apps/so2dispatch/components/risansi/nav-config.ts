import {
  Boxes,
  Bug,
  FilePlus2,
  FilePen,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  LayoutDashboard,
  Package,
  PenTool,
  Plug,
  CalendarRange,
  Receipt,
  ScrollText,
  ShieldCheck,
  PackageCheck,
  Truck,
  UserRound,
  Wallet,
  type LucideIcon,
  Bot,
  Webhook,
} from "lucide-react";
import type { OrderTable } from "@/lib/order-schema";

/**
 * Shared navigation definitions. The desktop sidebar and the mobile bottom
 * nav both read from here so a route only ever needs adding in one place.
 */
export type NavItem = { label: string; href: string; icon: LucideIcon };
export type DeptNavItem = NavItem & { table: OrderTable };

export const PRIMARY_NAV: NavItem[] = [
  { label: "Dashboard", href: "/risansi/dashboard", icon: LayoutDashboard },
  { label: "Orders", href: "/risansi/orders", icon: ClipboardList },
];

/** Right after Orders (a department, after its own page): everyone but a Rep, CRM or Drawing — lib/roles canSeeDispatchPlan. */
export const DISPATCH_PLAN_NAV: NavItem = { label: "Dispatch Plan", href: "/risansi/dispatch-plan", icon: CalendarRange };

/** After it: the amendments asked in SO chats and the SO amendments made — Central, Order Making and Planning (lib/amendments-shared). */
export const AMENDMENTS_NAV: NavItem = { label: "Amendments", href: "/risansi/amendments", icon: FilePen };

export const DEPARTMENT_NAV: DeptNavItem[] = [
  {
    // First in the flow: the SO is created here, with its client and PO.
    label: "Order Making",
    href: "/risansi/departments/order-making",
    icon: FilePlus2,
    table: "orders",
  },
  {
    label: "Proforma Invoice",
    href: "/risansi/departments/billing",
    icon: Receipt,
    table: "order_billing",
  },
  {
    label: "Accounts",
    href: "/risansi/departments/accounts",
    icon: Wallet,
    table: "order_accounts",
  },
  {
    label: "Drawing",
    href: "/risansi/departments/drawing",
    icon: PenTool,
    table: "order_drawing",
  },
  {
    label: "Planning",
    href: "/risansi/departments/planning",
    icon: CalendarClock,
    table: "order_planning",
  },
  {
    label: "Purchase",
    href: "/risansi/departments/purchase",
    icon: Package,
    table: "order_purchase",
  },
  {
    label: "Quality",
    href: "/risansi/departments/qc",
    icon: ClipboardCheck,
    table: "order_qc",
  },
  // Assembly & Packing, as two pages (the same Assembly accounts): Assembly (Pump only), then Packing.
  {
    label: "Assembly",
    href: "/risansi/departments/assembly",
    icon: Boxes,
    table: "order_assembly_dispatch",
  },
  {
    label: "Packing",
    href: "/risansi/departments/packing",
    icon: Truck,
    table: "order_assembly_dispatch",
  },
  {
    // Last in the flow: what Packing has packed goes out here.
    label: "Dispatch",
    href: "/risansi/departments/dispatch",
    icon: PackageCheck,
    table: "order_dispatch",
  },
];

export const ADMIN_NAV: NavItem[] = [
  {
    label: "User Access Control",
    href: "/risansi/user-access-control",
    icon: ShieldCheck,
  },
  // Which account is which rep on the orders: this portal's own, not the hub's.
  { label: "Reps", href: "/risansi/reps", icon: UserRound },
  { label: "Audit Log", href: "/risansi/audit-log", icon: ScrollText },
  // Reports: off the sidebar (the page stays at its address).
  { label: "Bug Tracker", href: "/risansi/bug-reports", icon: Bug },
  // The ERP's read-only access to SOs: its keys and how to use it.
  { label: "API key", href: "/risansi/erp-api", icon: Plug },
  { label: "AI Assistant", href: "/risansi/ai-assistant", icon: Bot },
  // Sends each SO to another system as it changes (the order webhook).
  { label: "Webhooks", href: "/risansi/webhooks", icon: Webhook },
];

// All nav destinations — used to resolve the single active item by longest
// matching prefix.
export const NAV_HREFS: string[] = [
  ...PRIMARY_NAV.map((i) => i.href),
  ...DEPARTMENT_NAV.map((i) => i.href),
  "/risansi/notifications",
  "/risansi/messages",
  "/risansi/escalations",
  "/risansi/dispatched",
  DISPATCH_PLAN_NAV.href,
  AMENDMENTS_NAV.href,
  "/risansi/settings",
  ...ADMIN_NAV.map((i) => i.href),
];

/**
 * The nav href that is the longest matching prefix of `pathname`, so only the
 * most specific destination highlights (e.g. an EC detail page keeps its
 * parent Orders entry active).
 */
export function activeNavHref(pathname: string): string {
  return NAV_HREFS.filter(
    (h) => pathname === h || pathname.startsWith(h + "/")
  ).reduce((best, h) => (h.length > best.length ? h : best), "");
}
