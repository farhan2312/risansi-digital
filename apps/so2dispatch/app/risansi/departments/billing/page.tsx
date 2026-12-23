import { DeptAnalysisButton } from "@/components/risansi/dept-analysis-button";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { VIEW_MODE_COOKIE, viewModeOf } from "@/lib/view-mode";
import { Receipt } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { asTestViewer, seesTestOrders, TEST_SOS_COOKIE, testSosOn } from "@/lib/test-orders-shared";
import { TestSosSwitch } from "@/components/risansi/test-sos-switch";
import {
  canEditChild,
  canEditSection,
  canViewDepartment,
} from "@/lib/roles";
import {
  listOrdersForBillingPage,
  parseQueueSort,
  resolveFocusOrderId,
  listDeptCompletions,
  listOrderListOptions,
} from "@/lib/orders";
import { parsePage, parseQuery } from "@/lib/pagination";
import { parseDeptFilter, scopeToRep } from "@/lib/order-list-filter";
import { cardBaseGet } from "@/lib/kpis";
import { unreadByOrder } from "@/lib/order-messages";
import { BillingWorkspace } from "@/components/risansi/billing-workspace";
import { ReportDialogButton } from "@/components/risansi/report-dialog";
import { parsePendencyFilter } from "@/lib/pendency";
import { listPendency, pendencyFilterSql } from "@/lib/pendency-db";
import { deptKpiCards } from "@/lib/orders";
import { DEPT_VIEWS } from "@/lib/dept-view";
import { PageHeading } from "@/components/risansi/page-heading";
import { PaymentReminderButton } from "@/components/risansi/payment-reminder-dialog";
import { listPaymentReminders } from "@/lib/payment-reminders";

export const metadata: Metadata = {
  title: "Proforma Invoice | Risansi",
};

export const dynamic = "force-dynamic";

const TABLE = "order_billing" as const;

export default async function BillingWorkspacePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login");
  if (!canViewDepartment(viewer.role, TABLE)) redirect("/risansi/dashboard");

  const params = await searchParams;
  // The Test SOs switch (Admin, 360° View): the test orders only, which a
  // 360° View account works as Admin does (lib/test-orders).
  const testSos = testSosOn(viewer.role, (await cookies()).get(TEST_SOS_COOKIE)?.value);
  const user = testSos ? asTestViewer(viewer) : viewer;
  const { edit, thread, page, q } = params;
  // This department's own filter bar, with the department pinned.
  // A Rep sees only their own SOs.
  const filter = scopeToRep(parseDeptFilter((key) => params[key], "billing"), user);
  // The cards count over the filter bar as set, less the card clicked.
  filter.kpiFilter = parseDeptFilter(cardBaseGet((key) => params[key]), "billing");
  if (testSos) {
    filter.testOnly = true;
    filter.showTest = true;
  }
  // A notification links to an SO; open the page that holds it.
  // Which SO a notification link should open on. Without a link this is
  // immediate; everything else below loads side by side.
  const focusOrderId = await resolveFocusOrderId(thread ?? edit);
  const [queue, filterOptions, reminders] = await Promise.all([
    listOrdersForBillingPage({
      kpis: deptKpiCards("billing", filter.types, DEPT_VIEWS.billing.hasTarget),
      page: parsePage(page),
      search: parseQuery(q),
      focusOrderId,
      sort: parseQueueSort(params.sort),
      filter,
      // Proforma Invoice's own: the pendency reason.
      extraRestrict: pendencyFilterSql("billing", parsePendencyFilter((key) => params[key], "billing")),
    }),
    listOrderListOptions(filter),
    // PIs unpaid 7 days after their PI date; a Rep sees only their own SOs.
    listPaymentReminders((filter as { repScope?: string[] }).repScope),
  ]);

  // Unread discussion messages per SO, for the row badge.
  // Billing's sign-offs for the SOs on this page.
  // Billing rows are SOs, so the row id is the order id.
  // The rows' sign-offs and unread messages both hang off the queue's SOs and
  // not off each other, so they load together.
  const orderIds = [...new Set(queue.rows.map((o) => String(o.id)))];
  const [completions, unreadThreads, pendency] = await Promise.all([
    listDeptCompletions(orderIds),
    unreadByOrder(orderIds, user),
    listPendency(orderIds, "billing"),
  ]);

  // The report carries the queue's filter, search and sort — not which
  // page is open, nor a row being edited.
  const reportQuery = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => !!e[1] && !["page", "edit", "thread", "focus"].includes(e[0]))
  ).toString();
  const reportHref = `/risansi/departments/billing/report${reportQuery ? `?${reportQuery}` : ""}`;

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading
        icon={<Receipt />}
        title="Proforma Invoice"
        description="Add one or more PIs per SO and fill their document fields (PI No./Date/Value). Challan orders are not listed here — Dispatch files their challans. Payment fields are filled by Accounts."
      />
      {seesTestOrders(viewer.role) && <TestSosSwitch on={testSos} />}

      <div className="mb-3 flex flex-wrap items-center justify-end gap-3">
        {/* Every SO in the queue as filtered: the PDF or the Excel. */}
        <div className="ml-auto flex items-center gap-2">
          <PaymentReminderButton
            reminders={reminders}
            canEdit={canEditChild(user.role, "order_billing_docs") || canEditSection(user.role, "order_accounts")}
          />
          <DeptAnalysisButton user={user} dept="billing" params={params} kind={/pump/i.test(params.type ?? "") ? "pump" : "spare"} />
          <ReportDialogButton title="Proforma Invoice report" href={reportHref} />
        </div>
      </div>

      <BillingWorkspace
        completions={completions}
        pendency={pendency}
        openThreadId={thread}
        focusOrderId={focusOrderId ?? undefined}
        role={user.role}
        unreadThreads={unreadThreads}
        queue={queue}
        kpis={queue.kpis}
        filterOptions={filterOptions}
        canEdit={canEditChild(user.role, "order_billing_docs")}
        openOrderId={edit}
        split={viewModeOf((await cookies()).get(VIEW_MODE_COOKIE)?.value) === "split"}
      />
    </div>
  );
}
