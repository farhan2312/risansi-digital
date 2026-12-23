import { DeptAnalysisButton } from "@/components/risansi/dept-analysis-button";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { CalendarClock } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { asTestViewer, seesTestOrders, TEST_SOS_COOKIE, testSosOn } from "@/lib/test-orders-shared";
import { TestSosSwitch } from "@/components/risansi/test-sos-switch";
import { listPumpSummaries } from "@/lib/pump-summary";
import {
  canEditSection,
  canViewDepartment,
  isCentral,
  isRep,
  reminderDeptForTable,
} from "@/lib/roles";
import { listItemsForSectionPage,
  orderEcKind,
  parseQueueSort,
  resolveFocusOrderId,
  listDeptCompletions,
  listOrderListOptions,
} from "@/lib/orders";
import { parsePage, parseQuery } from "@/lib/pagination";
import { parseDeptFilter, scopeToRep } from "@/lib/order-list-filter";
import { cardBaseGet } from "@/lib/kpis";
import { listRemindersForDepartment } from "@/lib/reminders";
import { PLANNING_CONTEXT_FIELDS, SECTION_BY_TABLE } from "@/lib/order-schema";
import { unreadByOrder } from "@/lib/order-messages";
import { DepartmentWorkspace } from "@/components/risansi/department-workspace";
import { countEcDocuments } from "@/lib/drawing-docs-db";
import { RemindersPanel } from "@/components/risansi/reminders-panel";
import { deptKpiCards } from "@/lib/orders";
import { ReportDialogButton } from "@/components/risansi/report-dialog";
import { WeekPlanButton } from "@/components/risansi/week-plan-dialog";
import { withoutClient } from "@/lib/client-visibility";
import { canSeeClient } from "@/lib/roles";
import { alignmentRestrict, pickAlignment } from "@/lib/assembly";
import { boiItemRestrict, parsePurchaseFilter } from "@/lib/purchase-filter";
import { ecDrawingRestrict, parseDrawingFilter } from "@/lib/drawing-filter";
import { PageHeading } from "@/components/risansi/page-heading";
import { VIEW_MODE_COOKIE, viewModeOf } from "@/lib/view-mode";

export const metadata: Metadata = {
  title: "Planning | Risansi",
};

export const dynamic = "force-dynamic";

const TABLE = "order_planning" as const;

export default async function PlanningWorkspacePage({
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
  // Spare (the SO view, the default) or Pump (one row per pump EC).
  const focusOrderId = await resolveFocusOrderId(params.focus ?? thread ?? edit);
  // Spare or Pump: as asked, else — following a link to an SO — the side it is on.
  const ecKind: "spare" | "pump" = params.type
    ? /pump/i.test(params.type) ? "pump" : "spare"
    : (await orderEcKind(focusOrderId)) ?? "spare";
  const filter = scopeToRep(
    { ...parseDeptFilter((key) => params[key], "planning"), types: ecKind === "pump" ? ["Pump", "ROLB"] : ["Spare"] },
    user
  );
  // The cards count over the filter bar as set, less the card clicked.
  filter.kpiFilter = parseDeptFilter(cardBaseGet((key) => params[key]), "planning");
  if (testSos) {
    filter.testOnly = true;
    filter.showTest = true;
  }
  // A notification links to an EC (item id) or an SO; either way the queue
  // must open on the page that holds it.
  // Which SO a notification link should open on. Without a link this is
  // immediate; everything else below loads side by side.
  // A reminder (?focus=) lands on its SO in this queue, like a notification.
  const section = SECTION_BY_TABLE.get(TABLE)!;
  // Pump: the base plate, wooden box, bought-out items and drawings asked for, list and cards alike.
  const pumpRestrict = `${alignmentRestrict(pickAlignment((key) => params[key]))} AND ${boiItemRestrict(parsePurchaseFilter((key) => params[key]))} AND ${ecDrawingRestrict(parseDrawingFilter((key) => params[key]))}`;
  const [queue, reminders, filterOptions] = await Promise.all([
    listItemsForSectionPage(
      TABLE,
      PLANNING_CONTEXT_FIELDS.map((f) => ({
        column: f.column,
        type: f.type,
        // A context field can name its own source table (e.g. Assembly
        // reading Planning's Assembly Date); SO-level context defaults to orders.
        from: f.from ?? ("orders" as const),
      }))
    ,
      {
        kpis: deptKpiCards("planning", ecKind === "pump" ? ["Pump"] : ["Spare"]),
        ...(ecKind === "pump" ? { extraRestrict: pumpRestrict, kpiRestrict: pumpRestrict } : {}),
        page: parsePage(page),
        search: parseQuery(q),
        noClientSearch: !canSeeClient(user.role),
        focusOrderId,
        filter,
        sort: parseQueueSort(params.sort),
      }
    ),
    isRep(user.role) ? Promise.resolve([]) : listRemindersForDepartment(reminderDeptForTable(TABLE)!),
    listOrderListOptions(filter),
  ]);

  // Unread discussion messages per SO, for the row badge. Rows are ECs in
  // the item-scope workspaces (order_id) and SOs in the SO-scope ones (id).
  // This department's sign-offs for the SOs on this page, for the Complete
  // column. Rows are ECs in the item-scope workspaces and SOs in the others,
  // so the order id comes from whichever the row carries.
  // The rows' sign-offs unread messages and drawing documents all hang off the queue's SOs and
  // not off one another, so they load together.
  // Who the client is never reaches this department (lib/client-visibility).
  queue.rows = queue.rows.map((r) => withoutClient(r, user.role));
  const orderIds = [...new Set(queue.rows.map((o) => String(o.order_id ?? o.id)))];
  const [completions, unreadThreads, drawingDocCounts, pumpSummaries] = await Promise.all([
    listDeptCompletions(orderIds),
    unreadByOrder(orderIds, user),
    // Drawing documents shared with Planning, per EC, for the button badge.
    countEcDocuments(queue.rows.map((o) => String(o.id)), user.role),
    // The Pump view reads on past Planning: Assembly & Packing, slips, dispatch.
    ecKind === "pump" ? listPumpSummaries(orderIds) : Promise.resolve(undefined),
  ]);

  // The PDF report carries the queue's filter, search and sort — not which
  // page is open, nor a row being edited.
  // Spare or Pump as shown, said outright: each has its own report.
  const reportQuery = new URLSearchParams([
    ...Object.entries(params).filter(
      (e): e is [string, string] =>
        !!e[1] && !["page", "edit", "thread", "focus", "type"].includes(e[0])
    ),
    ["type", ecKind],
  ]).toString();
  const reportHref = `/risansi/departments/planning/report${reportQuery ? `?${reportQuery}` : ""}`;

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading
        icon={<CalendarClock />}
        title="Planning"
        description="Dispatch dates (set by Central Visibility) are shown for reference; update readiness dates and planning status."
      />
      {seesTestOrders(viewer.role) && <TestSosSwitch on={testSos} />}
      <div className="mb-3 flex flex-wrap items-center justify-end gap-3">
        {/* Every SO in the queue as filtered: a pop-up to view, then PDF or Excel. */}
        <div className="ml-auto flex items-center gap-2">
          {/* The readiness dates, Monday to Sunday, over these SOs. */}
          <DeptAnalysisButton user={user} dept="planning" params={params} kind={ecKind} />
          <WeekPlanButton href={reportHref} plans={["readiness"]} />
          <ReportDialogButton title={ecKind === "pump" ? "Pump planning report" : "Spare planning report"} href={reportHref} />
          {/* The parts each EC is short of: Pump's for the assembly plan, Spare's alike. */}
          <ReportDialogButton title="Shortage report" href={`${reportHref}&report=shortage`} />
        </div>
      </div>

      <RemindersPanel reminders={reminders.map((r) => withoutClient(r, user.role))} showClient={false} focusInQueue />

      <DepartmentWorkspace
        split={viewModeOf((await cookies()).get(VIEW_MODE_COOKIE)?.value) === "split"}
        canEdit={canEditSection(user.role, TABLE)}
        completions={completions}
        openThreadId={thread}
        focusOrderId={focusOrderId ?? undefined}
        role={user.role}
        unreadThreads={unreadThreads}
        table={TABLE}
        fields={section.fields}
        queue={queue}
        kpis={queue.kpis}
        filterOptions={filterOptions}
        readonlyFields={PLANNING_CONTEXT_FIELDS}
        canEditCentral={isCentral(user.role)}
        openOrderId={edit}
        drawingDocCounts={drawingDocCounts}
        ecKind={ecKind}
        pumpSummaries={pumpSummaries}
      />
    </div>
  );
}
