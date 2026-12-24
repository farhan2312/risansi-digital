import { DeptAnalysisButton } from "@/components/risansi/dept-analysis-button";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { VIEW_MODE_COOKIE, viewModeOf } from "@/lib/view-mode";
import { ClipboardCheck } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { asTestViewer, seesTestOrders, TEST_SOS_COOKIE, testSosOn } from "@/lib/test-orders-shared";
import { TestSosSwitch } from "@/components/risansi/test-sos-switch";
import {
  canEditQcDocuments,
  canViewDepartment,
  isRep,
  reminderDeptForTable,
} from "@/lib/roles";
import {
  listItemsForSectionPage,
  parseQueueSort,
  resolveFocusOrderId,
  listDeptCompletions,
  listOrderListOptions,
} from "@/lib/orders";
import { parsePage, parseQuery } from "@/lib/pagination";
import { parseDeptFilter, scopeToRep } from "@/lib/order-list-filter";
import { listRemindersForDepartment } from "@/lib/reminders";
import { QC_CONTEXT_FIELDS } from "@/lib/order-schema";
import { unreadByOrder } from "@/lib/order-messages";
import { QcWorkspace } from "@/components/risansi/qc-workspace";
import { listPendency } from "@/lib/pendency-db";
import { qapKindsByOrder } from "@/lib/qap-links";
import { listEcAssembly, listEcQuality } from "@/lib/ec-assembly";
import { alignmentRestrict, ecAlignStatus, ecStageStatus, pickAlignment } from "@/lib/assembly";
import { RemindersPanel } from "@/components/risansi/reminders-panel";
import { cardBaseGet, type KpiCardDef } from "@/lib/kpis";
import {
  ecPumpQty,
  ecQcOverdue,
  ecQcStatus,
  ecQcTatMatches,
  parseQcFilter,
  qcFilterActive,
  qcFilterSql,
  soQcState,
} from "@/lib/qc-filter";
import { qcCards } from "@/lib/dept-cards";
import { qualityNoQueueSql } from "@/lib/dept-view";
import { withoutClient } from "@/lib/client-visibility";
import { canSeeClient } from "@/lib/roles";
import { PageHeading } from "@/components/risansi/page-heading";

export const metadata: Metadata = {
  title: "Quality | Risansi",
};

export const dynamic = "force-dynamic";

const TABLE = "order_qc" as const;

export default async function QcWorkspacePage({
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
  const filter = scopeToRep(parseDeptFilter((key) => params[key], "quality"), user);
  // The cards count over the filter bar as set, less the card clicked.
  const cardGet = cardBaseGet((key) => params[key]);
  filter.kpiFilter = parseDeptFilter(cardGet, "quality");
  if (testSos) {
    filter.testOnly = true;
    filter.showTest = true;
  }
  // A notification links to an EC (item id) or an SO; either way the queue
  // must open on the page that holds it.
  // Which SO a notification link should open on. Without a link this is
  // immediate; everything else below loads side by side.
  // A reminder (?focus=) lands on its SO in this queue, like a notification.
  const focusOrderId = await resolveFocusOrderId(params.focus ?? thread ?? edit);
  // Quality gives the documents the SO names (Central and Admin may too).
  const canEdit = canEditQcDocuments(user.role);
  // Quality's own filters: the SO's Open / Closed and each EC's documents status.
  const qcFilter = parseQcFilter((key) => params[key]);
  // Quality Yes (the SO names its documents) or Quality No (a PDI for each EC).
  const qcNo = params.qcq === "no";
  const { alignment } = pickAlignment((key) => params[key]);
  // The cards: SOs open and closed (and overdue), then the ECs by documents
  // status — those count ECs, and filter like the rest.
  const qcKpiCards = (): KpiCardDef[] => qcCards();
  const [queue, reminders, filterOptions] = await Promise.all([
    listItemsForSectionPage(
      TABLE,
      QC_CONTEXT_FIELDS.map((f) => ({
        column: f.column,
        type: f.type,
        // A context field can name its own source table (e.g. Assembly
        // reading Planning's Assembly Date); SO-level context defaults to orders.
        from: f.from ?? ("orders" as const),
      }))
    ,
      {
        page: parsePage(page),
        search: parseQuery(q),
        noClientSearch: !canSeeClient(user.role),
        queueSql: qcNo ? qualityNoQueueSql("o", testSos) : undefined,
        focusOrderId,
        filter,
        sort: parseQueueSort(params.sort),
        kpis: qcKpiCards(),
        // …and its pump ECs' alignment.
        extraRestrict: `${qcFilterSql(qcFilter)} AND ${alignmentRestrict({ basePlate: [], woodenBox: [], alignment })}`,
        kpiRestrict: `${qcFilterSql(parseQcFilter(cardGet))} AND ${alignmentRestrict({ basePlate: [], woodenBox: [], alignment: pickAlignment(cardGet).alignment })}`,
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
  // Each SO's Open / Closed from all its ECs — worked out before a filter
  // narrows the ECs shown; then only the ECs at the status asked.
  // Every EC of an SO that needs Quality, assembled or not; its assembly shown beside it.
  // Who the client is never reaches this department (lib/client-visibility).
  queue.rows = queue.rows.map((r) => withoutClient(r, user.role));
  const ecIds = queue.rows.map((r) => String(r.id));
  const [assembly, quality] = await Promise.all([listEcAssembly(ecIds), listEcQuality(ecIds)]);
  // Each EC's status (Awaiting alignment, Pending, Overdue, Submitted) and its trail to the Quality target.
  for (const r of queue.rows) {
    const q = quality[String(r.id)];
    Object.assign(r, { qc_status: q?.status ?? null, qc_trail: q ?? null });
  }
  {
    const byOrder = new Map<string, typeof queue.rows>();
    for (const r of queue.rows) byOrder.set(String(r.order_id), [...(byOrder.get(String(r.order_id)) ?? []), r]);
    for (const [, ecs] of byOrder) {
      const st = soQcState(ecs);
      for (const r of ecs) Object.assign(r, { qc_so_state: st });
    }
  }
  // Partially or fully assembled, as asked: only the ECs that are.
  if (qcFilter.asm.length) {
    queue.rows = queue.rows.filter((r) => {
      const a = assembly[String(r.id)];
      return !!a && qcFilter.asm.includes(ecStageStatus(a.assembled, a.qty, "assembly"));
    });
  }
  // An alignment asked: only the pump ECs at it.
  if (alignment.length) {
    queue.rows = queue.rows.filter((r) => {
      const q = quality[String(r.id)];
      return !!assembly[String(r.id)] && !!q && alignment.includes(ecAlignStatus(q.align));
    });
  }
  if (qcFilterActive(qcFilter) && qcFilter.ec.length) {
    queue.rows = queue.rows.filter((r) => qcFilter.ec.includes(ecQcStatus(r)));
  }
  // Pumps awaiting docs: only the ECs with a lot aligned whose documents are not in.
  if (qcFilter.due) {
    queue.rows = queue.rows.filter((r) => (quality[String(r.id)]?.lots ?? []).some((l) => l.ready && !l.submitted));
  }
  // Pumps at a status (a Pump status card): only the pump ECs with pumps at it.
  const pumpAsked = qcFilter.pump ?? [];
  if (pumpAsked.length) {
    queue.rows = queue.rows.filter((r) => {
      const q = quality[String(r.id)];
      return !r.is_spare && !!q && pumpAsked.some((st) => ecPumpQty(st, q.qty, q.lots, ecQcStatus(r)) > 0);
    });
  }
  // Overdue (the filter bar's, or a card's): only the ECs past their 24 hours.
  if (qcFilter.late || filter.overdue) {
    queue.rows = queue.rows.filter((r) => ecQcOverdue(quality[String(r.id)]?.lots ?? []));
  }
  // Quality's TAT (the filter bar's, or a card's): only the ECs with a lot at it — not their SO's other ECs.
  if (qcFilter.tat?.length) {
    const asked = qcFilter.tat;
    queue.rows = queue.rows.filter((r) => ecQcTatMatches(quality[String(r.id)]?.lots ?? [], asked));
  }
  const orderIds = [...new Set(queue.rows.map((o) => String(o.order_id ?? o.id)))];
  const [completions, unreadThreads, pendency, qap] = await Promise.all([
    listDeptCompletions(orderIds),
    unreadByOrder(orderIds, user),
    listPendency(orderIds, "qc"),
    qapKindsByOrder(orderIds),
  ]);
  // A QAP SO's files in, by kind (its red tag).
  for (const r of queue.rows) Object.assign(r, { qap_files: qap[String(r.order_id)] ?? [] });

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <PageHeading
        icon={<ClipboardCheck />}
        title="Quality"
        description={
          qcNo
            ? "SOs with Quality not required: give a PDI for each EC (link, date, remarks), once its last lot is aligned: within 24 hours, after which it is overdue."
            : "The QC documents each SO needs are set on the order. Give them per EC, lot by lot once aligned: within 24 hours (its Quality target), after which it is overdue."
        }
      />
      {seesTestOrders(viewer.role) && <TestSosSwitch on={testSos} />}

      {/* This department's analysis, in a pop-up from the top bar's Analysis button. */}
      <DeptAnalysisButton user={user} dept="quality" params={params} kind="pump" />

      <RemindersPanel reminders={reminders.map((r) => withoutClient(r, user.role))} showClient={false} focusInQueue />

      <QcWorkspace
        queue={queue}
        kpis={queue.kpis}
        canEdit={canEdit}
        completions={completions}
        assembly={assembly}
        openThreadId={thread}
        openItemId={edit}
        focusOrderId={focusOrderId ?? undefined}
        role={user.role}
        unreadThreads={unreadThreads}
        filterOptions={filterOptions}
        pendency={pendency}
        qcNo={qcNo}
        split={viewModeOf((await cookies()).get(VIEW_MODE_COOKIE)?.value) === "split"}
      />
    </div>
  );
}
