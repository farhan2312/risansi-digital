import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardList, LayoutDashboard } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { DEPARTMENT_NAV } from "@/components/risansi/nav-config";
import { canSeeCentralDashboard, canSeeDispatchSummaryValues, canViewAll, canViewDepartment, roleLabel } from "@/lib/roles";
import { listRemindersForRole } from "@/lib/reminders";
import { RemindersPanel } from "@/components/risansi/reminders-panel";
import { ordersKind, parseOrderListFilter, scopeToRep, withOrdersKind } from "@/lib/order-list-filter";
import { getSpareDashboard } from "@/lib/spare-dashboard";
import { getPumpDashboard } from "@/lib/pump-dashboard";
import { OrderListFilterBar } from "@/components/risansi/order-list-filter-bar";
import { KpiStrip } from "@/components/risansi/kpi-strip";
import { SpareDashboardView } from "@/components/risansi/spare-dashboard/spare-dashboard";
import { PumpDashboardView } from "@/components/risansi/spare-dashboard/pump-dashboard";
import { cardBaseGet } from "@/lib/kpis";
import { PageHeading } from "@/components/risansi/page-heading";
import { DispatchSummaryButton } from "@/components/risansi/dispatch-summary-dialog";

export const metadata: Metadata = {
  title: "Dashboard | Risansi",
};

export const dynamic = "force-dynamic";

/**
 * The dashboard, Spare or Pump as its toggle says: the Orders list's filters
 * and cards over every SO of that kind, then where they stand, how dispatch
 * is going, each Rep's book — and on Pump, every department's progress. Central Visibility, Admin, CRM, and Reps (their
 * own SOs). Order Making and the departments land on their own pages.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Order Making has no dashboard: its page is its work.
  if (user.role === "order_making" || user.role === "order_making_so") redirect("/risansi/departments/order-making");
  // Nor does any department account: it lands on its own page.
  if (!canViewAll(user.role)) {
    const own = DEPARTMENT_NAV.find((d) => d.table !== "orders" && canViewDepartment(user.role, d.table));
    if (own) redirect(own.href);
  }

  if (!canSeeCentralDashboard(user.role)) {
    const reminders = await listRemindersForRole(user.role);
    return (
      <div className="px-4 py-6 sm:px-8 sm:py-8">
        <PageHeading
          title={<>Welcome, {user.full_name}</>}
          description={<>You&apos;re signed in as {roleLabel(user.role)}. Use the sidebar to open your department workspace.</>}
        />
        {/* Assembly, Planning, Purchase and Quality see no client names. */}
        <RemindersPanel reminders={reminders} showClient={!["assembly", "planning", "purchase", "qc"].includes(user.role)} />
      </div>
    );
  }

  const params = await searchParams;
  // Spare or Pump, as the toggle says (Spare when it says nothing).
  const kind = ordersKind(params.type);
  // The Orders list's filters, pinned to that kind; a Rep sees only their own SOs.
  const filter = scopeToRep(withOrdersKind(parseOrderListFilter((key) => params[key], { noDispatchTarget: true }), params.type), user);
  // The cards count over the filter bar as set, less the card clicked.
  filter.kpiFilter = parseOrderListFilter(cardBaseGet((key) => params[key]), { noDispatchTarget: true });
  // On Pump, the card picked narrows the SOs, as on the Orders list.
  const data = kind === "pump" ? await getPumpDashboard(filter, params.pk ?? null) : await getSpareDashboard(filter);
  const kindLabel = kind === "pump" ? "Pump" : "Spare";

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8" data-plain-head>
      <PageHeading
        icon={<LayoutDashboard />}
        title={`${kindLabel} Dashboard`}
        description={
          <>
            {kind === "pump"
              ? "Where every pump SO stands, department by department, from drawing to dispatch"
              : "Where every Spare SO stands, from planning to dispatch"}{" "}
            · as of {data.asOf} IST
          </>
        }
      />
      <div className="mb-3 flex flex-wrap items-center justify-end gap-3">
        {/* Month-wise Pump & Spare dispatches with values and clients, company-wide. */}
        {canSeeDispatchSummaryValues(user.role) && <DispatchSummaryButton valued />}
        <Link
          href={kind === "pump" ? "/risansi/orders?type=pump" : "/risansi/orders?type=spare"}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-input-border bg-surface px-4 text-sm font-semibold text-foreground transition-colors hover:bg-background"
        >
          <ClipboardList className="h-4 w-4" />
          Open the Orders list
        </Link>
      </div>

      <OrderListFilterBar options={data.options} total={data.total} noDispatchTarget noTypeFilter kindToggle={kind} />
      <KpiStrip cards={data.kpis} panels />

      <div className="mt-5">
        {"depts" in data ? <PumpDashboardView data={data} /> : <SpareDashboardView data={data} />}
      </div>
    </div>
  );
}
