import { DeptAnalysisButton } from "@/components/risansi/dept-analysis-button";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { VIEW_MODE_COOKIE, viewModeOf } from "@/lib/view-mode";
import { PackageCheck } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import {
  canEditChild,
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
import { deptKpiCards } from "@/lib/orders";
import { homeFor, mayOpenPage } from "@/lib/view-pages";
import { PageHeading } from "@/components/risansi/page-heading";

export const metadata: Metadata = {
  title: "Dispatch | Risansi",
};

export const dynamic = "force-dynamic";

const TABLE = "order_dispatch" as const;

export default async function DispatchWorkspacePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canViewDepartment(user.role, TABLE)) redirect("/risansi/dashboard");
  // 360° View: only the pages picked for them.
  if (!mayOpenPage(user, "/risansi/departments/dispatch")) redirect(homeFor(user));

  const params = await searchParams;
  const { edit, thread, page, q } = params;
  // This department's own filter bar, with the department pinned. "Ready to
  // dispatch" is the one it adds: the orders Assembly & Packing has packed.
  // A Rep sees only their own SOs.
  const filter = scopeToRep(parseDeptFilter((key) => params[key], "dispatch"), user);
  // The cards count over the filter bar as set, less the card clicked.
  filter.kpiFilter = parseDeptFilter(cardBaseGet((key) => params[key]), "dispatch");
  // Which SO a notification link should open on. Without a link this is
  // immediate; everything else below loads side by side.
  const focusOrderId = await resolveFocusOrderId(thread ?? edit);
  // The same per-SO page Billing reads: it carries each SO's invoice cards,
  // which are this department's work.
  const [queue, filterOptions] = await Promise.all([
    listOrdersForBillingPage({
      kpis: deptKpiCards("dispatch", filter.types, false),
      inHand: true,
      page: parsePage(page),
      search: parseQuery(q),
      focusOrderId,
      sort: parseQueueSort(params.sort),
      filter,
      // Nothing to send before Assembly & Packing files a packing slip.
      onlyPacked: true,
    }),
    listOrderListOptions(filter),
  ]);

  const ids = [...new Set(queue.rows.map((o) => String(o.id)))];
  const [completions, unreadThreads] = await Promise.all([
    listDeptCompletions(ids),
    unreadByOrder(ids, user),
  ]);

  // The report carries the queue's filter, search and sort — not which
  // page is open, nor a row being edited.
  const reportQuery = new URLSearchParams(
    Object.entries(params).filter(
      (e): e is [string, string] =>
        !!e[1] && !["page", "edit", "thread", "focus"].includes(e[0])
    )
  ).toString();
  const reportHref = `/risansi/departments/dispatch/report${reportQuery ? `?${reportQuery}` : ""}`;

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading
        icon={<PackageCheck />}
        title="Dispatch"
        description={<>What leaves the works, once Assembly &amp; Packing has packed it: an invoice (or challan) card per dispatch, its transporter and vehicle, the docket and charges, and the LR. The order&apos;s dispatch status follows from these.</>}
      />
      <div className="mb-3 flex flex-wrap items-center justify-end gap-3">
        {/* Every SO in the queue as filtered: the PDF or the Excel. */}
        <div className="ml-auto flex items-center gap-2">
          <DeptAnalysisButton user={user} dept="dispatch" params={params} kind={/pump/i.test(params.type ?? "") ? "pump" : "spare"} />
          <ReportDialogButton title="Dispatch report" href={reportHref} />
        </div>
      </div>

      <BillingWorkspace
        mode="dispatch"
        completions={completions}
        openThreadId={thread}
        focusOrderId={focusOrderId ?? undefined}
        role={user.role}
        unreadThreads={unreadThreads}
        queue={queue}
        kpis={queue.kpis}
        orderInHand={queue.inHand}
        filterOptions={filterOptions}
        canEdit={canEditChild(user.role, "order_invoices")}
        openOrderId={edit}
        split={viewModeOf((await cookies()).get(VIEW_MODE_COOKIE)?.value) === "split"}
      />
    </div>
  );
}
