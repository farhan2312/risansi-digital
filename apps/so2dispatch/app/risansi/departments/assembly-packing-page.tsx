import { DeptAnalysisButton } from "@/components/risansi/dept-analysis-button";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { Boxes, PackageCheck } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { asTestViewer, seesTestOrders, TEST_SOS_COOKIE, testSosOn } from "@/lib/test-orders-shared";
import { TestSosSwitch } from "@/components/risansi/test-sos-switch";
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
import { listRemindersForDepartment } from "@/lib/reminders";
import { ASSEMBLY_CONTEXT_FIELDS, SECTION_BY_TABLE } from "@/lib/order-schema";
import {
  alignmentRestrict,
  otherStageKeys,
  pickAlignment,
  pickStageStatuses,
  pumpViewRestrict,
} from "@/lib/assembly";
import { unreadByOrder } from "@/lib/order-messages";
import { DepartmentWorkspace } from "@/components/risansi/department-workspace";
import { DRAWING_FILTER_KEYS, ecDrawingRestrict, parseDrawingFilter } from "@/lib/drawing-filter";
import { RemindersPanel } from "@/components/risansi/reminders-panel";
import { ReportDialogButton } from "@/components/risansi/report-dialog";
import { WeekPlanButton } from "@/components/risansi/week-plan-dialog";
import { deptKpiCards } from "@/lib/orders";
import { cardBaseGet, type KpiCardDef } from "@/lib/kpis";
import { assemblyPumpCards as assemblyPumpCardDefs } from "@/lib/dept-cards";
import { withoutClient } from "@/lib/client-visibility";
import { canSeeClient } from "@/lib/roles";
import { PageHeading } from "@/components/risansi/page-heading";
import { VIEW_MODE_COOKIE, viewModeOf } from "@/lib/view-mode";

const TABLE = "order_assembly_dispatch" as const;

export const STAGE_HREF = { assembly: "/risansi/departments/assembly", packing: "/risansi/departments/packing" } as const;

/**
 * Assembly or Packing — once one page, Assembly & Packing; the same data and
 * the same Assembly accounts, each page its half. Assembly: pump SOs only
 * (a Spare has no assembly) — assembly, base plate, drawings. Packing: Spare
 * and Pump — packing, wooden box, packing slips, dispatch.
 */
export async function AssemblyPackingPage({
  stage,
  searchParams,
}: {
  stage: "assembly" | "packing";
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login");
  if (!canViewDepartment(viewer.role, TABLE)) redirect("/risansi/dashboard");

  // The other page's filters dropped: one not shown here never narrows the list.
  const drop = otherStageKeys(stage, [DRAWING_FILTER_KEYS.gad, DRAWING_FILTER_KEYS.part]);
  const params = Object.fromEntries(Object.entries(await searchParams).filter(([k]) => !drop.includes(k)));
  // The Test SOs switch (Admin, 360° View): the test orders only, which a
  // 360° View account works as Admin does (lib/test-orders).
  const testSos = testSosOn(viewer.role, (await cookies()).get(TEST_SOS_COOKIE)?.value);
  const user = testSos ? asTestViewer(viewer) : viewer;
  const { edit, thread, page, q } = params;
  // This department's own filter bar, with the department pinned.
  // A Rep sees only their own SOs.
  // Spare or Pump, as on Planning: the Pump view is assembly (then packing)
  // of the SOs Planning has In plan, Partial or Fully ready.
  const focusOrderId = await resolveFocusOrderId(params.focus ?? thread ?? edit);
  // Spare or Pump: as asked, else — following a link to an SO — the side it is on.
  // Assembly: Pump only.
  const ecKind: "spare" | "pump" =
    stage === "assembly"
      ? "pump"
      : params.type
        ? /pump/i.test(params.type) ? "pump" : "spare"
        : (await orderEcKind(focusOrderId)) ?? "spare";
  const filter = scopeToRep(
    { ...parseDeptFilter((key) => params[key], "assembly", { stage }), types: ecKind === "pump" ? ["Pump", "ROLB"] : ["Spare"] },
    user
  );
  // The cards count over the filter bar as set, less the card clicked.
  const cardGet = cardBaseGet((key) => params[key]);
  filter.kpiFilter = parseDeptFilter(cardGet, "assembly", { stage });
  if (testSos) {
    filter.testOnly = true;
    filter.showTest = true;
  }
  const get = (k: string) => params[k];
  const assemblyStatuses = pickStageStatuses(get, "assembly");
  const packingStatuses = pickStageStatuses(get, "packing");
  // …and as the cards count them: the bar's, less the card clicked.
  const cardAssembly = pickStageStatuses(cardGet, "assembly");
  const cardPacking = pickStageStatuses(cardGet, "packing");
  // The Pump view's cards: the SOs' assembly, then their packing.
  const assemblyPumpCards = (): KpiCardDef[] => assemblyPumpCardDefs(stage);
  // The Pump view's SOs: those Planning has In plan, Partial or Fully ready.
  // …and the base plate and wooden box asked for (cards too: the filter bar's, not a card's).
  // …and the drawings asked for: one pump EC both (GAD, Part drawing), as on Planning.
  const alignment = `${alignmentRestrict(pickAlignment((key) => params[key]))} AND ${ecDrawingRestrict(parseDrawingFilter((key) => params[key]))}`;
  const pumpRestrict = ecKind === "pump" ? `${pumpViewRestrict(assemblyStatuses, packingStatuses, stage)} AND ${alignment}` : undefined;
  // A notification links to an EC (item id) or an SO; either way the queue
  // must open on the page that holds it.
  // Which SO a notification link should open on. Without a link this is
  // immediate; everything else below loads side by side.
  // A reminder (?focus=) lands on its SO in this queue, like a notification.
  const section = SECTION_BY_TABLE.get(TABLE)!;
  const [queue, reminders, filterOptions] = await Promise.all([
    listItemsForSectionPage(
      TABLE,
      ASSEMBLY_CONTEXT_FIELDS.map((f) => ({
        column: f.column,
        type: f.type,
        // A context field can name its own source table (e.g. Assembly
        // reading Planning's Assembly Date); SO-level context defaults to orders.
        from: f.from ?? ("orders" as const),
      }))
    ,
      {
        kpis: ecKind === "pump" ? assemblyPumpCards() : deptKpiCards("assembly", ["Spare"]),
        kpiRestrict: ecKind === "pump" ? `${pumpViewRestrict(cardAssembly, cardPacking, stage)} AND ${alignment}` : undefined,
        page: parsePage(page),
        search: parseQuery(q),
        noClientSearch: !canSeeClient(user.role),
        focusOrderId,
        filter,
        // By ready date (Planning's readiness date, which a Spare's lots keep).
        sort: parseQueueSort(params.sort),
        extraRestrict: pumpRestrict,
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
  // The rows' sign-offs and unread messages both hang off the queue's SOs and
  // not off each other, so they load together.
  // Who the client is never reaches this department (lib/client-visibility).
  queue.rows = queue.rows.map((r) => withoutClient(r, user.role));
  const orderIds = [...new Set(queue.rows.map((o) => String(o.order_id ?? o.id)))];
  const [completions, unreadThreads] = await Promise.all([
    listDeptCompletions(orderIds),
    unreadByOrder(orderIds, user),
  ]);

  // The report carries the queue's filter, search and sort — not which
  // page is open, nor a row being edited. Spare or Pump as shown, said
  // outright: each has its own report.
  const reportQuery = new URLSearchParams([
    ...Object.entries(params).filter(
      (e): e is [string, string] =>
        !!e[1] && !["page", "edit", "thread", "focus", "type"].includes(e[0])
    ),
    ["type", ecKind],
    ["stage", stage],
  ]).toString();
  const reportHref = `/risansi/departments/assembly-dispatch/report?${reportQuery}`;
  const kindLabel = ecKind === "pump" ? "Pump" : "Spare";

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading
        icon={stage === "assembly" ? <Boxes /> : <PackageCheck />}
        title={stage === "assembly" ? "Assembly" : "Packing"}
        description={
          stage === "assembly"
            ? "Assemble the pump ECs Planning has ready, lot by lot, and their base plates. Packing takes it from there."
            : "Pack the ECs, lot by lot: wooden boxes and packing slips. Dispatch takes it from there."
        }
      />
      {seesTestOrders(viewer.role) && <TestSosSwitch on={testSos} />}
      <div className="mb-3 flex flex-wrap items-center justify-end gap-3">
        {/* Every SO in the queue as filtered: the PDF or the Excel. */}
        <div className="ml-auto flex items-center gap-2">
          {/* What is planned, Monday to Sunday, over these SOs: Assembly's assembly and alignment days, Packing's packing days. */}
          <DeptAnalysisButton user={user} dept={stage} params={params} kind={ecKind} />
          <WeekPlanButton href={reportHref} plans={stage === "assembly" ? ["assembly", "alignment"] : ["packing"]} />
          <ReportDialogButton
            title={`${kindLabel} ${stage} report`}
            href={reportHref}
          />
          {/* Planning's Shortage report, for this page's ECs: the parts each is short of. */}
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
        readonlyFields={ASSEMBLY_CONTEXT_FIELDS}
        canEditCentral={isCentral(user.role)}
        openOrderId={edit}
        ecKind={ecKind}
        stage={stage}
      />
    </div>
  );
}
