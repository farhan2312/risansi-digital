"use client";

import { EcLink } from "./ec-link";
import { Fragment, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ExternalLink, FileCheck2, Link2, Loader2, MessageSquare, X } from "lucide-react";
import { DEPT_VIEWS, dispatchRowTone } from "@/lib/dept-view";
import { isWebLink, splitLinks } from "@/lib/doc-links";
import { given, linksFromRows, qcDocsStatus, qcStatusTone, requiredQcDocs, QC_AWAITING, QC_PARTIAL, QC_SUBMITTED, type QcLink, type QcTone } from "@/lib/qc-docs";
import type { EcQcLot, EcQuality } from "@/lib/ec-assembly";
import type { OrderListOptions } from "@/lib/orders";
import type { PageResult } from "@/lib/pagination";
import type { DeptCompletion } from "@/lib/dept-completion";
import type { KpiCard } from "@/lib/kpis";
import { saveQcLinksAction } from "@/app/risansi/orders/qc-actions";
import { HoldBadge } from "./hold-badge";
import { QapTag } from "./qap-tag";
import { isQapSo } from "@/lib/qap";
import { canEditQapFiles } from "@/lib/roles";
import { VersionTag } from "./version-tag";
import { SortHeader } from "./sort-header";
import { LotTbdCell } from "./lot-tbd-cell";
import { UrlPagination, UrlSearchInput, useUrlTable } from "./url-table";
import { OrderListFilterBar } from "./order-list-filter-bar";
import { useConsumeFocusParam, useFocusRow } from "./use-focus-row";
import { OrderThreadModal } from "./order-thread-modal";
import { GadCell } from "./gad-cell";
import { PartDrawingCell, PartDrawingView } from "./part-drawing";
import { completionFor, DeptCompleteCheck } from "./dept-complete-check";
import { KpiStrip } from "./kpi-strip";
import { MultiSelectFilter } from "./multi-select-filter";
import {
  QC_ASSEMBLY_STATES,
  QC_EC_STATUSES,
  QC_FILTER_KEYS,
  QC_PUMP_STATUSES,
  QC_SO_STATES,
  QC_TAT_FILTERS,
  QC_TAT_OTHERS,
  QC_TAT_REASONS,
  QC_TAT_REASON_FROM,
  ecQcOverdueDays,
  ecQcStatus,
  lotDocsDoneOn,
  lotOverdue,
  overdueByText,
  qcTat,
  qcTatMissing,
  soQcState,
} from "@/lib/qc-filter";
import { ALIGNMENT_KEY, ALIGNMENT_STATUSES, alignmentLotsOf, ecAlignStatus } from "@/lib/assembly";
import { PendencyCell } from "./pendency-cell";
import type { Pendency } from "@/lib/pendency";
import type { EcAssembly } from "@/lib/ec-assembly";
import { EcBasePlate } from "./alignment-cell";
import { EcFocus, PanelSection, Portrait, SplitShell, type SplitCol } from "./split-view";
import { DispatchStatusWithReason } from "./dispatch-status-pill";

type Row = Record<string, unknown>;
type Group = { key: string; head: Row; ecs: Row[] };
/**
 * An EC column that, for some ECs, the table joins with the ones after it
 * into one "—" cell (a Spare has no drawings, an EC no assembly yet): `join`
 * says how many columns it spans. The panel still shows each column's "—".
 */
type EcCol = SplitCol<Row> & { join?: (row: Row) => number | null };
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const rowsOf = (v: unknown) => (Array.isArray(v) ? (v as Row[]) : []);

function formatDate(value: unknown): string {
  const s = str(value).slice(0, 10);
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
const todayIso = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

const TONE: Record<QcTone, string> = {
  done: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  part: "bg-sky-50 text-sky-700 ring-sky-200",
  pending: "bg-amber-50 text-amber-700 ring-amber-200",
  na: "bg-slate-100 text-slate-600 ring-slate-200",
  late: "bg-rose-50 text-rose-700 ring-rose-200",
};

/** Plan over actual, each with its word: two days in one cell. */
function Days({ exp, act }: { exp: string | null; act: string | null }) {
  return (
    <span className="flex flex-col text-[11px] leading-tight">
      <span className="text-muted">Plan {exp ? formatDate(exp) : "—"}</span>
      <span className={act ? "font-semibold text-foreground" : "text-muted"}>Actual {act ? formatDate(act) : "—"}</span>
    </span>
  );
}
/** A day, or a muted "—". */
function Day({ v, strong = false }: { v: string | null | undefined; strong?: boolean }) {
  return v ? <span className={strong ? "font-semibold text-foreground" : ""}>{formatDate(v)}</span> : <span className="text-muted">—</span>;
}
/**
 * An EC with several lots: one day per lot ("L1 17 Dec 2026"), as the
 * Quality Target. `pick` is the lot's day — none ("—") when it has no such
 * day yet, or none to have (its alignment Not needed).
 */
function LotDays({ lots, pick, strong = false }: { lots: EcQcLot[]; pick: (l: EcQcLot) => string | null | undefined; strong?: boolean }) {
  return (
    <span className="flex flex-col gap-0.5">
      {lots.map((l) => (
        <span key={l.id}>
          <span className="font-semibold text-muted-foreground">L{l.n} </span>
          <Day v={pick(l)} strong={strong} />
        </span>
      ))}
    </span>
  );
}
/** The EC's lots when it has more than one: its dates go lot by lot. */
const multiLots = (row: Row): EcQcLot[] | null => {
  const lots = trailOf(row)?.lots ?? [];
  return lots.length > 1 ? lots : null;
};
/** How many of the EC's pumps: green once all are. */
function Count({ n, of }: { n: number | undefined; of: number | undefined }) {
  if (n === undefined) return <span className="text-muted">—</span>;
  return <span className={of && n >= of ? "font-semibold text-emerald-700" : ""}>{n}</span>;
}
/** The EC's alignment: Not needed (none of it needs aligning), Not set yet, Pending, Partially aligned or Aligned. */
const alignStatus = (t: EcQuality) => ecAlignStatus(t.align);
const trailOf = (row: Row) => (row.qc_trail ?? null) as EcQuality | null;
function Chip({ label, tone }: { label: string; tone: QcTone }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${TONE[tone]}`}>
      {tone === "done" && <CheckCircle2 className="h-3 w-3" />}
      {label}
    </span>
  );
}

/**
 * Quality's queue: each SO once, with the QC documents it needs; its ECs
 * beside it, each with how many of those documents are in and a pop-up to
 * give them as SharePoint links.
 */
export function QcWorkspace({
  queue,
  canEdit,
  openItemId,
  openThreadId,
  focusOrderId,
  role,
  unreadThreads = {},
  completions = [],
  filterOptions,
  kpis = [],
  embedded = false,
  assembly = {},
  pendency = {},
  split: splitView = false,
  qcNo = false,
}: {
  /** Quality No: the SOs with Quality not required, a PDI for each EC. */
  qcNo?: boolean;
  /** The split view (the profile menu's switch): the SO list, the SO picked beside it. */
  split?: boolean;
  /** Why each Open SO is still pending with Quality (remarks), by SO id. */
  pendency?: Record<string, Pendency>;
  /** How far Assembly has got on each pump EC, by EC id. */
  assembly?: Record<string, EcAssembly>;
  queue: PageResult<Row>;
  canEdit: boolean;
  openItemId?: string;
  openThreadId?: string;
  focusOrderId?: string;
  role: string;
  unreadThreads?: Record<string, number>;
  completions?: DeptCompletion[];
  filterOptions?: OrderListOptions;
  kpis?: KpiCard[];
  /** Inside a pop-up (the Orders list's): one SO's rows — no filter bar, cards or paging. */
  embedded?: boolean;
}) {
  const rows = queue.rows;
  const { get: getParam, getList, setParams } = useUrlTable();
  const emptyMessage = getParam("q") ? "No orders match your search." : "No orders yet.";
  const [docsFor, setDocsFor] = useState<string | null>(() =>
    openItemId && rows.some((r) => r.id === openItemId) ? openItemId : null
  );
  const [threadFor, setThreadFor] = useState<{ orderId: string; soLabel: string } | null>(() => {
    const row = openThreadId ? rows.find((r) => str(r.order_id) === openThreadId) : null;
    return row && openThreadId ? { orderId: openThreadId, soLabel: str(row.so_no ?? row.sl_no) } : null;
  });
  const [partsFor, setPartsFor] = useState<string | null>(null);
  const focusClass = useFocusRow([openItemId, focusOrderId], rows.length > 0);
  useConsumeFocusParam(queue.page);

  const groups: Group[] = [];
  for (const r of rows) {
    const key = str(r.order_id);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.ecs.push(r);
    else groups.push({ key, head: r, ecs: [r] });
  }

  // The columns, listed once: the table draws them across, the split view's
  // panel stands the same ones upright (SO, then each EC).
  const soCols: SplitCol<Group>[] = [
    { key: "sl", label: "Sl.", head: <SortHeader label="Sl." sortKey="sl" />, tdClass: "font-medium tabular-nums", cell: (g) => str(g.head.sl_no), list: true },
    {
      key: "so",
      label: "SO No.",
      head: <SortHeader label="SO No." sortKey="so_no" />,
      thClass: "sticky-so",
      tdClass: "sticky-so whitespace-nowrap",
      cell: (g) => (
        <>
          <span className="font-semibold">{str(g.head.so_no) || "—"}</span>
          <VersionTag order={g.head} />
          <HoldBadge order={g.head} />
          {/* A QAP SO: some documents come before assembly; its QAP and datasheet links from Central. */}
          {isQapSo(g.head) && (
            <span className="block">
              <QapTag orderId={g.key} soLabel={str(g.head.so_no) || `#${str(g.head.sl_no)}`} kinds={g.head.qap_files} required={g.head.qap_required_kinds} canEdit={canEditQapFiles(role)} />
            </span>
          )}
        </>
      ),
      list: true,
    },
    {
      key: "so_date",
      label: "SO Date",
      head: <SortHeader label="SO Date" sortKey="so_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => formatDate(g.head.so_date),
    },
    {
      key: "chat",
      label: "Chat",
      cell: (g) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setThreadFor({ orderId: g.key, soLabel: str(g.head.so_no ?? g.head.sl_no) });
          }}
          aria-label="Chat"
          className="relative inline-flex h-7 w-7 items-center justify-center rounded-lg border border-input-border hover:bg-background"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          {(unreadThreads[g.key] ?? 0) > 0 && (
            <span className="absolute -right-1.5 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
              {unreadThreads[g.key]}
            </span>
          )}
        </button>
      ),
    },
    {
      // Central Visibility's date for it to go out (Dispatch Plan).
      key: "tbd",
      label: "To Be Dispatch Date",
      head: <SortHeader label="To Be Dispatch Date" sortKey="final_dispatch_target_date" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => <LotTbdCell lots={g.head.lot_tbd} so={g.head.final_dispatch_target_date} />,
    },
    {
      key: "needed",
      label: "Docs Needed",
      thClass: "whitespace-nowrap",
      cell: (g) => {
        const needed = requiredQcDocs(g.head);
        return needed.length ? (
          <span className="flex flex-wrap gap-1">
            {needed.map((d) => (
              <span key={d} className="rounded-full bg-background px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ring-card-border">
                {d}
              </span>
            ))}
          </span>
        ) : (
          <span className="text-xs text-muted">Not specified</span>
        );
      },
    },
    {
      // Third-party inspection on the SO: set in its Terms & Conditions; Quality reads it.
      key: "tpi",
      label: "TPI",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => <TpiValue value={str(g.head.qc_tpi)} />,
      list: true,
    },
    {
      key: "state",
      label: "SO Status",
      thClass: "whitespace-nowrap",
      cell: (g) =>
        // Closed once every EC has all its documents in — from all its ECs, before a filter.
        (str(g.head.qc_so_state) || soQcState(g.ecs)) === "Closed" ? (
          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Closed</span>
        ) : (
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">Open</span>
        ),
      list: true,
    },
    {
      key: "pendency",
      label: "Pendency Remarks",
      thClass: "whitespace-nowrap",
      // Why an open SO is still pending, in Quality's remarks; a closed one has none.
      cell: (g) =>
        (str(g.head.qc_so_state) || soQcState(g.ecs)) === "Closed" ? (
          <span className="text-muted">—</span>
        ) : (
          <PendencyCell
            orderId={g.key}
            soLabel={str(g.head.so_no) || `#${str(g.head.sl_no)}`}
            dept="qc"
            pendency={pendency[g.key]}
            canEdit={canEdit}
          />
        ),
    },
    {
      // Where Dispatch has got to on the SO; a Hold / Final lot pending with why.
      key: "dispatch_status",
      label: "Dispatch Status",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (g) => (
        <DispatchStatusWithReason
          status={g.head.so_dispatch_status}
          override={g.head.status_override}
          reason={g.head.status_reason}
          reached={g.head.in_dispatch}
        />
      ),
    },
  ];
  // The documents each EC needs are the SO's (every EC row carries them).
  const docsStatus = (row: Row) => {
    const docs = qcDocsStatus(requiredQcDocs(row), linksFromRows(row.qc_links).filter((l) => !l.lot_id));
    const label = ecQcStatus(row);
    // A pump EC with lots: how many lots are in.
    const lots = trailOf(row)?.lots ?? [];
    return { ...docs, label, tone: qcStatusTone(label), lots: lots.length, lotsIn: lots.filter((l) => l.submitted).length };
  };
  const ecCols: EcCol[] = [
    {
      key: "ec",
      label: "EC No.",
      thClass: "border-l border-card-border",
      tdClass: "border-l border-card-border whitespace-nowrap font-semibold",
      cell: (row) => (
        <>
          {str(row.ec_no) || "—"}
          <EcLink href={row.ec_link} at={row.ec_link_at} links={row.ec_links} latest />
        </>
      ),
    },
    { key: "ecdate", label: "EC Date", head: <SortHeader label="EC Date" sortKey="ec_date" />, tdClass: "whitespace-nowrap text-muted", cell: (row) => formatDate(row.ec_date) },
    { key: "pump", label: "Pump Type", tdClass: "whitespace-nowrap", cell: (row) => str(row.pump_type) || "—" },
    { key: "model", label: "Internal Model", tdClass: "whitespace-nowrap", cell: (row) => str(row.internal_model) || "—" },
    // Drawing's work on the EC, to read: a Spare has none.
    {
      key: "gad",
      label: "GAD",
      tdClass: "whitespace-nowrap",
      join: (row) => (row.is_spare ? 2 : null),
      cell: (row) => (row.is_spare ? "—" : <GadCell versions={rowsOf(row.gad_versions)} gadRequired={row.gad_required} ecLink={row.ec_link} />),
    },
    {
      key: "parts",
      label: "Part Drawing",
      thClass: "whitespace-nowrap",
      cell: (row) =>
        row.is_spare ? (
          "—"
        ) : rowsOf(row.part_drawings).length > 0 ? (
          <button type="button" onClick={() => setPartsFor(str(row.id))} title="See the parts" className="text-left">
            <PartDrawingCell required={row.part_drawing} parts={rowsOf(row.part_drawings)} />
          </button>
        ) : (
          <PartDrawingCell required={row.part_drawing} parts={[]} />
        ),
    },
    // The EC's way to its PDI: how many are ready and assembled; Assembly's
    // plan and actual days; the base plate (at Fabrication, its plan and
    // actual days); the alignment's status, plan and actual days; then the
    // Quality target.
    {
      key: "qty",
      label: "Qty",
      tdClass: "tabular-nums",
      join: (row) => (assembly[str(row.id)] ? null : 10),
      cell: (row) => assembly[str(row.id)]?.qty || "—",
    },
    { key: "ready", label: "Ready", tdClass: "tabular-nums", cell: (row) => <Count n={assembly[str(row.id)]?.ready} of={assembly[str(row.id)]?.qty} /> },
    { key: "assembled", label: "Assembled", tdClass: "tabular-nums", cell: (row) => <Count n={assembly[str(row.id)]?.assembled} of={assembly[str(row.id)]?.qty} /> },
    {
      key: "asm_plan",
      label: "Assembly Plan Date",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (row) => {
        const lots = multiLots(row);
        return lots ? <LotDays lots={lots} pick={(l) => l.asm_plan} /> : <Day v={trailOf(row)?.asm_plan} />;
      },
    },
    {
      // The day its last pump was assembled, once all are (lot by lot: each lot's).
      key: "asm_actual",
      label: "Assembly Actual Date",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (row) => {
        const lots = multiLots(row);
        if (lots) return <LotDays lots={lots} pick={(l) => l.asm_actual} strong />;
        const a = assembly[str(row.id)];
        return <Day v={a && a.qty > 0 && a.assembled >= a.qty ? a.lastAssembled : null} strong />;
      },
    },
    // Its base plate, lot by lot, as on Assembly & Packing: the stage and its
    // day; at Fabrication, its plan and actual days instead.
    {
      key: "base_plate",
      label: "Base Plate",
      tdClass: "whitespace-nowrap",
      cell: (row) => {
        const id = str(row.id);
        const al = assembly[id]?.alignment;
        const lots = alignmentLotsOf(((al ?? {}) as Row).lots).filter((l) => l.ecs.some((e) => e.item_id === id));
        // No alignment lot with it: the SO's own base plate.
        if (lots.length === 0) return <EcBasePlate alignment={al} ecId={id} />;
        return (
          <span className="flex flex-col items-start gap-1">
            {lots.map((l) => {
              if (l.base_plate !== "Yes") return <span key={l.id} className="text-xs text-muted">{l.base_plate === "No" ? "No" : "—"}</span>;
              const st = l.base_plate_status || "Pending";
              return (
                <span key={l.id} className="flex flex-col items-start gap-0.5">
                  {lots.length > 1 && <span className="text-[11px] font-semibold text-muted">Lot {l.n}</span>}
                  <span
                    className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      st === "Manufactured" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                    }`}
                  >
                    {st}
                  </span>
                  {st === "Fabrication" ? (
                    <Days exp={l.fabrication_plan_date || null} act={l.fabrication_done_date || null} />
                  ) : (
                    l.base_plate_date && <span className="text-[11px] text-muted">{formatDate(l.base_plate_date)}</span>
                  )}
                </span>
              );
            })}
          </span>
        );
      },
    },
    {
      key: "alignment",
      label: "Alignment",
      tdClass: "whitespace-nowrap",
      cell: (row) => {
        const t = trailOf(row);
        if (!t) return "—";
        const st = alignStatus(t);
        const cls =
          st === "Aligned"
            ? "bg-emerald-50 text-emerald-700"
            : st === "Partially aligned"
              ? "bg-sky-50 text-sky-700"
              : st === "Pending"
                ? "bg-amber-50 text-amber-700"
                : "bg-slate-100 text-slate-600";
        return (
          <span className="flex flex-col items-start gap-0.5">
            <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{st}</span>
            {st === "Partially aligned" && <span className="text-[11px] text-muted">{t.align.aligned}/{t.align.yes} aligned</span>}
          </span>
        );
      },
    },
    {
      key: "align_plan",
      label: "Alignment Plan Date",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (row) => {
        const t = trailOf(row);
        // Lot by lot: a lot whose alignment is Not needed has none.
        const lots = multiLots(row);
        if (lots && t && t.align.yes > 0) return <LotDays lots={lots} pick={(l) => (l.final_alignment === "Yes" ? l.align_plan : null)} />;
        return <Day v={t && t.align.yes > 0 ? t.align_plan : null} />;
      },
    },
    {
      // The day its last pump was aligned, once all that need it are.
      key: "align_actual",
      label: "Alignment Actual Date",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (row) => {
        const t = trailOf(row);
        const lots = multiLots(row);
        if (lots && t && t.align.yes > 0) return <LotDays lots={lots} pick={(l) => (l.final_alignment === "Yes" ? l.align_actual : null)} strong />;
        return <Day v={t && t.align.yes > 0 && t.align.aligned >= t.align.yes ? t.align.last : null} strong />;
      },
    },
    {
      // Each lot aligned (or assembled, where it needs no aligning) and not yet in: its own target, aligned + 1 working day.
      key: "qc_target",
      label: "Quality Target",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (row) => {
        // Each lot's own target, while its documents are not all in — red once past.
        const lots = trailOf(row)?.lots ?? [];
        const open = lots.filter((l) => l.ready && !l.submitted && l.target);
        // None to show: all in, a lot waiting with no target (alignment Not needed), or none aligned yet.
        if (open.length === 0)
          return (
            <span className="text-[11px] text-muted">
              {ecQcStatus(row) === QC_SUBMITTED || lots.some((l) => l.ready && !l.submitted) ? "—" : "After a lot is aligned"}
            </span>
          );
        const today = todayIso();
        return (
          <span className="flex flex-col gap-0.5">
            {open.map((l) => (
              <span key={l.id} className={lotOverdue(l, today) ? "font-semibold text-rose-600" : ""}>
                {lots.length > 1 && <span className="font-semibold text-muted-foreground">L{l.n} </span>}
                {formatDate(l.target)}
              </span>
            ))}
          </span>
        );
      },
    },
    {
      // Its pumps by lot: docs in, due (aligned, docs not in — red past 24 hours), not aligned yet.
      key: "pumps_docs",
      label: "Pumps for Docs",
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (row) => {
        const t = trailOf(row);
        const lots = t?.lots ?? [];
        if (!t || lots.length === 0) return <span className="text-[11px] text-muted">{row.is_spare ? "—" : "No lots yet"}</span>;
        const today = todayIso();
        const sum = (ls: EcQcLot[]) => ls.reduce((n, l) => n + l.qty, 0);
        const names = (ls: EcQcLot[]) => ls.map((l) => `Lot ${l.n}`).join(", ");
        const done = lots.filter((l) => l.submitted);
        const due = lots.filter((l) => !l.submitted && l.ready);
        const wait = lots.filter((l) => !l.submitted && !l.ready);
        const late = due.some((l) => !!l.target && today > l.target);
        const unplanned = Math.max(0, t.qty - sum(lots));
        return (
          <button type="button" onClick={() => setDocsFor(str(row.id))} title="Open the QC documents" className="flex flex-col items-start gap-0.5 text-left text-[11px]">
            <span className="text-xs font-semibold text-foreground">
              {t.qty} pump{t.qty === 1 ? "" : "s"} · {sum(lots.filter((l) => l.ready))} aligned
            </span>
            {done.length > 0 && (
              <span className="text-emerald-700">
                Docs in: {sum(done)} ({names(done)})
              </span>
            )}
            {due.length > 0 && (
              <span className={`font-semibold ${late ? "text-rose-600" : "text-amber-700"}`}>
                Due: {sum(due)} ({names(due)})
              </span>
            )}
            {wait.length > 0 && (
              <span className="text-muted">
                Not aligned: {sum(wait)} ({names(wait)})
              </span>
            )}
            {unplanned > 0 && <span className="text-muted">Not in a lot: {unplanned}</span>}
          </button>
        );
      },
    },
    {
      key: "docs",
      label: "Documents",
      cell: (row) => {
        const st = docsStatus(row);
        // Overdue is no status: Pending / Partially submitted past its 24 hours, said under it.
        const late = ecQcOverdueDays(trailOf(row)?.lots ?? []);
        return (
          <button type="button" onClick={() => setDocsFor(str(row.id))} className="flex flex-col items-start gap-0.5 text-left" title="Open the QC documents">
            <Chip label={st.label} tone={st.tone} />
            {late > 0 && <span className="text-[11px] font-semibold text-rose-600">{overdueByText(late)}</span>}
            {/* Quality's 24-hour TAT: each lot whose documents are in — within 24h, or late and why. */}
            {(trailOf(row)?.lots ?? []).flatMap((l) => {
              const t = l.done && l.aligned !== false ? qcTat(l.ready, l.done, "") : null;
              if (!t) return [];
              if (t.late <= 0)
                return [
                  <span key={l.id} className="text-[11px] text-emerald-700" title="Quality TAT: documents in within 24 hours of alignment (Sunday not counted)">
                    <span className="font-semibold">L{l.n}</span> In within 24h
                  </span>,
                ];
              const why = l.tat_reason
                ? l.tat_reason === QC_TAT_OTHERS && l.tat_remarks ? `Others — ${l.tat_remarks}` : l.tat_reason
                : (l.done ?? "") >= QC_TAT_REASON_FROM ? "Reason pending" : "";
              return [
                <span key={l.id} className="max-w-[12rem] whitespace-normal text-[11px] text-rose-700" title="Quality TAT: documents in within 24 hours of alignment (Sunday not counted)">
                  <span className="font-semibold">L{l.n}</span> In late by {t.late}d{why ? ` · ${why}` : ""}
                </span>,
              ];
            })}
            {st.lots > 0 ? (
              <span className="text-[11px] text-muted">
                {st.lotsIn}/{st.lots} lot{st.lots > 1 ? "s" : ""} in
              </span>
            ) : (
              st.total > 0 && <span className="text-[11px] text-muted">{st.done}/{st.total} in</span>
            )}
          </button>
        );
      },
    },
    {
      key: "submitted",
      label: "Submitted On",
      head: <SortHeader label="Submitted On" sortKey="qc_submitted" />,
      thClass: "whitespace-nowrap",
      tdClass: "whitespace-nowrap",
      cell: (row) => formatDate(row.qc_doc_actual_date),
    },
    {
      key: "actions",
      label: "Actions",
      head: null,
      tdClass: "whitespace-nowrap",
      cell: (row) => {
        const ecId = str(row.id);
        return (
          <span className="inline-flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDocsFor(ecId)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary hover:text-primary-foreground"
            >
              <FileCheck2 className="h-3.5 w-3.5" />
              QC Docs
            </button>
            <DeptCompleteCheck
              scopeId={ecId}
              dept="quality"
              label={str(row.ec_no ?? row.id)}
              completion={completionFor(completions, "quality", ecId, true)}
              canEdit={canEdit}
            />
          </span>
        );
      },
    },
  ];
  const headOf = <R,>(c: SplitCol<R>) => ("head" in c ? c.head : c.label);
  // The EC cells of one row, with the joined ones drawn as one "—" cell.
  const ecCells = (row: Row, ecCell: string) => {
    const out: ReactNode[] = [];
    for (let i = 0; i < ecCols.length; i++) {
      const c = ecCols[i];
      const span = c.join?.(row) ?? null;
      if (span) {
        out.push(
          <td key={c.key} colSpan={span} className={`${ecCell} text-muted`}>
            —
          </td>
        );
        i += span - 1;
      } else {
        out.push(
          <td key={c.key} className={`${ecCell} ${c.tdClass ?? ""}`}>
            {c.cell(row)}
          </td>
        );
      }
    }
    return out;
  };
  // Split view (not inside a pop-up): the SO picked, the first until another is.
  const split = splitView && !embedded;
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // A reminder or notification (?focus=) picks its SO; else the first.
  const focusGroup = split
    ? (groups.find((g) => g.key === focusKey) ?? groups.find((g) => String(g.head.order_id ?? "") === focusOrderId) ?? groups[0] ?? null)
    : null;
  const listCols = soCols.filter((c) => c.list);

  return (
    <div>
      {!embedded && (
        <div className="mb-3 inline-flex rounded-lg border border-border bg-surface p-0.5" role="group" aria-label="Quality required">
          {([
            ["Quality Yes", false],
            ["Quality No", true],
          ] as const).map(([label, no]) => (
            <button
              key={label}
              type="button"
              aria-pressed={qcNo === no}
              onClick={() => qcNo !== no && setParams({ qcq: no ? "no" : null })}
              className={`rounded-md px-3 py-1.5 text-sm font-semibold transition-colors ${
                qcNo === no ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-background hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className={embedded ? "hidden" : "mb-3"}>
        {filterOptions ? (
          <OrderListFilterBar
            options={filterOptions}
            total={queue.total}
            dept="quality"
            hasTarget={DEPT_VIEWS["quality"].hasTarget}
            searchPlaceholder="Search SO, EC…"
            noTypeFilter
            noStatusFilter
            extraKeys={[...Object.values(QC_FILTER_KEYS), ALIGNMENT_KEY]}
            extraFilters={
              <>
                <MultiSelectFilter
                  label="SO status"
                  allLabel="Any"
                  options={QC_SO_STATES}
                  selected={getList(QC_FILTER_KEYS.so)}
                  onChange={(next) => setParams({ [QC_FILTER_KEYS.so]: next })}
                />
                <MultiSelectFilter
                  label="EC status"
                  allLabel="Any"
                  options={QC_EC_STATUSES}
                  selected={getList(QC_FILTER_KEYS.ec)}
                  onChange={(next) => setParams({ [QC_FILTER_KEYS.ec]: next })}
                />
                <MultiSelectFilter
                  label="Pump status"
                  allLabel="Any"
                  options={QC_PUMP_STATUSES}
                  selected={getList(QC_FILTER_KEYS.pump)}
                  onChange={(next) => setParams({ [QC_FILTER_KEYS.pump]: next })}
                />
                {/* Quality's 24-hour TAT: ready to documents in, lot by lot. */}
                <MultiSelectFilter
                  label="Quality TAT (24h)"
                  allLabel="Any"
                  options={QC_TAT_FILTERS.map((t) => t.label)}
                  selected={getList(QC_FILTER_KEYS.tat).map((v) => QC_TAT_FILTERS.find((t) => t.value === v)?.label ?? v)}
                  onChange={(next) => setParams({ [QC_FILTER_KEYS.tat]: QC_TAT_FILTERS.filter((t) => next.includes(t.label)).map((t) => t.value) })}
                />
                <MultiSelectFilter
                  label="Assembly"
                  allLabel="Any"
                  options={QC_ASSEMBLY_STATES}
                  selected={getList(QC_FILTER_KEYS.asm)}
                  onChange={(next) => setParams({ [QC_FILTER_KEYS.asm]: next })}
                />
                <MultiSelectFilter
                  label="Alignment"
                  allLabel="Any"
                  options={ALIGNMENT_STATUSES}
                  selected={getList(ALIGNMENT_KEY)}
                  onChange={(next) => setParams({ [ALIGNMENT_KEY]: next })}
                />
              </>
            }
          />
        ) : (
          <UrlSearchInput placeholder="Search SO, EC…" />
        )}
      </div>

      {!embedded && <KpiStrip cards={kpis} />}

      <SplitShell
        split={split}
        focusKey={focusGroup?.key ?? null}
        focusLabel={focusGroup ? str(focusGroup.head.so_no) || `#${str(focusGroup.head.sl_no)}` : null}
        list={
      <div className="rounded-xl border border-card-border bg-surface shadow-sm">
        <div className="overflow-x-auto" data-sticky-head={embedded ? undefined : ""}>
          {split ? (
            // Split view: the SO's identity and state; the rest is the panel's.
            <table className="w-full text-sm">
              <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
                <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                  {listCols.map((c) => (
                    <th key={c.key} className={`px-3 py-2 ${c.thClass ?? ""}`}>{headOf(c)}</th>
                  ))}
                  <th className="px-3 py-2">ECs</th>
                </tr>
              </thead>
              <tbody>
                {groups.length === 0 && (
                  <tr>
                    <td colSpan={listCols.length + 1} className="px-4 py-10 text-center text-sm text-muted">
                      {emptyMessage}
                    </td>
                  </tr>
                )}
                {groups.map((g) => (
                  <tr
                    key={g.key}
                    data-focus-row={g.key}
                    onClick={() => setFocusKey(g.key)}
                    className={`cursor-pointer text-foreground ${dispatchRowTone(g.head) ?? "hover:bg-background/40"} ${
                      focusGroup?.key === g.key ? "outline-2 -outline-offset-2 outline-primary/50" : ""
                    } ${focusClass(g.key)}`}
                  >
                    {listCols.map((c) => (
                      <td key={c.key} className={`border-b border-card-border px-3 py-2 align-top ${c.tdClass ?? ""}`}>
                        {c.cell(g)}
                      </td>
                    ))}
                    <td className="border-b border-card-border px-3 py-2 align-top tabular-nums">{g.ecs.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
          <table className="w-full min-w-[2100px] text-sm">
            <thead className="relative z-10 bg-surface data-[stuck=1]:shadow-[0_2px_6px_-2px_rgba(0,0,0,0.18)] [&_th]:bg-surface">
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-muted">
                <th colSpan={soCols.length} className="px-3 pt-2.5 pb-1">SO</th>
                <th colSpan={ecCols.length} className="border-l border-card-border px-3 pt-2.5 pb-1 text-center">EC</th>
              </tr>
              <tr className="border-b border-card-border text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                {[...soCols, ...ecCols].map((c) => (
                  <th key={c.key} className={`px-3 py-2 ${c.thClass ?? ""}`}>{headOf(c as SplitCol<unknown>)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.length === 0 && (
                <tr>
                  <td colSpan={soCols.length + ecCols.length} className="px-4 py-10 text-center text-sm text-muted">
                    {emptyMessage}
                  </td>
                </tr>
              )}
              {groups.map((g) => {
                const span = g.ecs.length;
                const soCell = "px-3 py-2 align-top border-b border-card-border";
                return (
                  <Fragment key={g.key}>
                    {g.ecs.map((row, k) => {
                      const last = k === g.ecs.length - 1;
                      const ecCell = `px-3 py-2 align-top ${last ? "border-b border-card-border" : "border-b border-card-border/50"}`;
                      const ecId = str(row.id);
                      return (
                        <tr key={ecId} data-focus-row={ecId} className={`text-foreground ${dispatchRowTone(g.head) ?? "hover:bg-background/40"} ${focusClass(ecId)}`}>
                          {k === 0 &&
                            soCols.map((c, i) => (
                              <td
                                key={c.key}
                                rowSpan={span}
                                data-focus-row={i === 0 ? g.key : undefined}
                                className={`${soCell} ${c.tdClass ?? ""} ${i === 0 ? focusClass(g.key) : ""}`}
                              >
                                {c.cell(g)}
                              </td>
                            ))}
                          {ecCells(row, ecCell)}
                        </tr>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          )}
        </div>
        {!embedded && <UrlPagination page={queue.page} totalPages={queue.totalPages} from={queue.from} to={queue.to} total={queue.total} />}
      </div>
        }
        panel={
          focusGroup ? (
            <>
              <PanelSection title="SO">
                <Portrait cols={soCols} row={focusGroup} />
              </PanelSection>
              {/* The ECs: all, or one picked from the chips. */}
              <EcFocus key={focusGroup.key} ecs={focusGroup.ecs} keyOf={(ec) => str(ec.id)} labelOf={(ec) => str(ec.ec_no) || "—"}>
                {(ec) => (
                <PanelSection key={str(ec.id)} title={`EC ${str(ec.ec_no) || "—"}`}>
                  <Portrait cols={ecCols} row={ec} />
                </PanelSection>
                )}
              </EcFocus>
            </>
          ) : null
        }
      />

      {(() => {
        const ec = docsFor ? rows.find((r) => r.id === docsFor) : null;
        if (!ec) return null;
        return <QcDocsModal key={str(ec.id)} ec={ec} canEdit={canEdit} onClose={() => setDocsFor(null)} />;
      })()}

      {(() => {
        const ec = partsFor ? rows.find((r) => r.id === partsFor) : null;
        if (!ec) return null;
        return <PartDrawingView key={str(ec.id)} itemId={str(ec.id)} label={str(ec.ec_no) || "EC"} parts={rowsOf(ec.part_drawings)} onClose={() => setPartsFor(null)} />;
      })()}

      {threadFor && (
        <OrderThreadModal orderId={threadFor.orderId} role={role} soLabel={threadFor.soLabel} onClose={() => setThreadFor(null)} />
      )}
    </div>
  );
}

const input =
  "h-10 w-full rounded-lg border border-input-border bg-surface px-3 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:bg-background disabled:text-muted";

/**
 * One EC's QC documents: a card for each the SO needs — its links, the day it
 * went in, remarks. A pump EC with readiness lots gives them lot by lot, each
 * lot due 24 hours after it is aligned (or assembled, needing no alignment).
 */
function QcDocsModal({ ec, canEdit, onClose }: { ec: Row; canEdit: boolean; onClose: () => void }) {
  const router = useRouter();
  const needed = requiredQcDocs(ec);
  const trail = trailOf(ec);
  const lots: EcQcLot[] = trail?.lots ?? [];
  const byLot = lots.length > 0;
  const scopes = byLot ? lots.map((l) => l.id) : [""];
  const saved = linksFromRows(ec.qc_links);
  const initial = (): QcLink[] =>
    scopes.flatMap((lot) =>
      needed.map((d) => {
        const s = saved.find((l) => l.doc_type === d && (l.lot_id ?? "") === lot);
        return s ? { ...s, lot_id: lot } : { doc_type: d, link: "", submitted_date: "", remarks: "", lot_id: lot };
      })
    );
  const [links, setLinks] = useState<QcLink[]>(initial);
  // Quality's 24-hour TAT: why a lot's documents went in late, lot by lot.
  const initialTat = () => Object.fromEntries(lots.map((l) => [l.id, { reason: l.tat_reason ?? "", remarks: l.tat_remarks ?? "" }]));
  const [tat, setTat] = useState<Record<string, { reason: string; remarks: string }>>(initialTat);
  const setLotTat = (id: string, patch: Partial<{ reason: string; remarks: string }>) =>
    setTat((t) => ({ ...t, [id]: { ...(t[id] ?? { reason: "", remarks: "" }), ...patch } }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(links) !== JSON.stringify(initial()) || JSON.stringify(tat) !== JSON.stringify(initialTat());
  const ro = !canEdit;
  const set = (i: number, patch: Partial<QcLink>) => setLinks((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));

  // Each lot's status, by its documents as now given.
  const today = todayIso();
  const lotLinks = (id: string) => links.filter((l) => l.lot_id === id);
  // A lot's documents: the day they were all in, as now given and as saved, and its TAT.
  const tatOf = (lot: EcQcLot) => {
    const done = lotDocsDoneOn(needed, lotLinks(lot.id), today);
    const was = lotDocsDoneOn(needed, initial().filter((l) => l.lot_id === lot.id), today);
    // Alignment Not needed (an older lot): no clock.
    return { done, was, t: done && lot.aligned !== false ? qcTat(lot.ready, done, "") : null };
  };
  const lotState = (l: EcQcLot): string => {
    if (qcDocsStatus(needed, lotLinks(l.id)).label === QC_SUBMITTED) return QC_SUBMITTED;
    if (!l.ready) return QC_AWAITING;
    return lotLinks(l.id).some(given) ? QC_PARTIAL : "Pending";
  };
  // The EC's status: lot by lot (the twin of ecQcStatusSql), else by its
  // documents as now given, unless it awaits alignment or is past its target.
  let label: string;
  if (byLot) {
    const states = lots.map(lotState);
    const qtyIn = lots.reduce((n, l, i) => n + (states[i] === QC_SUBMITTED ? l.qty : 0), 0);
    const open = lots.filter((l, i) => l.ready && states[i] !== QC_SUBMITTED);
    label =
      needed.length > 0 && (trail?.qty ?? 0) > 0 && qtyIn >= (trail?.qty ?? 0)
        ? QC_SUBMITTED
        : open.length
            ? links.some((l) => l.lot_id && given(l))
              ? QC_PARTIAL
              : "Pending"
            : QC_AWAITING;
  } else {
    const docs = qcDocsStatus(needed, links);
    const was = ecQcStatus(ec);
    label = docs.label !== QC_SUBMITTED && was === QC_AWAITING ? was : docs.label;
  }

  async function save() {
    setError(null);
    // A lot whose documents go in past the 24 hours says why.
    if (byLot) {
      for (const lot of lots) {
        if (!lot.ready) continue;
        const { done, was } = tatOf(lot);
        const problem = qcTatMissing({ n: lot.n, ready: lot.ready, done, reason: tat[lot.id]?.reason, remarks: tat[lot.id]?.remarks }, was);
        if (problem) {
          setError(problem);
          return;
        }
      }
    }
    setSaving(true);
    const res = await saveQcLinksAction(
      str(ec.id),
      links,
      byLot ? lots.map((l) => ({ lot_id: l.id, reason: tat[l.id]?.reason ?? "", remarks: tat[l.id]?.remarks ?? "" })) : []
    );
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.refresh();
    onClose();
  }

  // A lot not yet aligned (or assembled, needing no alignment) is locked: its pumps are not ready for inspection.
  const docCard = (l: QcLink, i: number, locked = false) => {
    const off = ro || locked;
    const opens = splitLinks(l.link).filter(isWebLink);
    const isIn = given(l);
    return (
      <section key={`${l.lot_id}:${l.doc_type}`} className={`rounded-xl border p-4 ${isIn ? "border-emerald-200 bg-emerald-50/30" : "border-card-border bg-surface"}`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Link2 className="h-4 w-4" />
            </span>
            {l.doc_type}
          </p>
          {opens.length > 0 ? (
            <span className="flex flex-wrap justify-end gap-x-3 gap-y-1">
              {opens.map((href, k) => (
                <a key={k} href={href} target="_blank" rel="noopener noreferrer" title={href} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                  {opens.length > 1 ? `Link ${k + 1}` : "Open"} <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ))}
            </span>
          ) : isIn ? (
            <span className="text-xs font-semibold text-emerald-700">Submitted · no link</span>
          ) : (
            <span className="text-xs text-muted">Not in yet</span>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted-foreground">SharePoint Links, one on each line</span>
            <textarea
              value={l.link}
              disabled={off}
              rows={2}
              onChange={(e) => set(i, { link: e.target.value, submitted_date: l.submitted_date || (e.target.value.trim() ? todayIso() : "") })}
              placeholder="https://…sharepoint.com/…"
              className={`${input} h-auto py-2`}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-muted-foreground">Submitted On</span>
            <input type="date" value={l.submitted_date} disabled={off} onChange={(e) => set(i, { submitted_date: e.target.value })} className={input} />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-[11px] font-medium text-muted-foreground">Remarks</span>
            <input value={l.remarks} disabled={off} onChange={(e) => set(i, { remarks: e.target.value })} className={input} />
          </label>
        </div>
      </section>
    );
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="QC documents" className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">QC documents · EC {str(ec.ec_no) || "—"}</h2>
            <p className="text-xs text-muted">
              {[ec.so_no, ec.pump_type, ec.internal_model].map(str).filter(Boolean).join(" · ")}
              {byLot && ` · lot by lot (${lots.length} lot${lots.length > 1 ? "s" : ""})`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Chip label={label} tone={qcStatusTone(label)} />
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-background hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {needed.length === 0 ? (
          <p className="rounded-xl border border-dashed border-card-border px-4 py-8 text-center text-sm text-muted">
            The SO does not name any QC documents yet — they are set under Document Required on the order.
          </p>
        ) : byLot ? (
          <div className="space-y-4">
            {lots.map((lot) => {
              const st = lotState(lot);
              return (
                <div key={lot.id} className="rounded-2xl border border-card-border bg-background/50 p-3">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
                    <p className="text-sm font-semibold text-foreground">
                      Lot {lot.n} <span className="font-normal text-muted">· Qty {lot.qty}</span>
                    </p>
                    <span className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                      {lot.ready ? (
                        <>
                          <span>{lot.aligned === false ? "Assembled" : "Aligned"} {formatDate(lot.ready)}</span>
                          {lot.aligned === false ? (
                            <span>Alignment not needed · no target</span>
                          ) : (
                            <span className={lotOverdue(lot, today) && st !== QC_SUBMITTED ? "font-semibold text-rose-600" : ""}>Target {formatDate(lot.target)}</span>
                          )}
                        </>
                      ) : (
                        <span>Not aligned yet</span>
                      )}
                      <Chip label={st} tone={qcStatusTone(st)} />
                      {lotOverdue(lot, today) && st !== QC_SUBMITTED && (
                        <span className="font-semibold text-rose-600">{overdueByText(ecQcOverdueDays([lot], today))}</span>
                      )}
                    </span>
                  </div>
                  {!lot.ready && canEdit && (
                    <p className="mb-2 px-1 text-[11px] text-muted">Upload opens once this lot is aligned.</p>
                  )}
                  {(() => {
                    // Quality's 24-hour TAT, once the lot's documents are all in.
                    const { done, was, t } = tatOf(lot);
                    if (!lot.ready || !t) return null;
                    const late = t.late > 0;
                    const owes = late && done !== was;
                    const r = tat[lot.id] ?? { reason: "", remarks: "" };
                    return (
                      <div className="mb-3 px-1">
                        <p className="text-[11px] text-muted">
                          24-hour TAT: documents by {formatDate(t.due)} · in {formatDate(done)}
                          {late ? (
                            <span className="font-semibold text-rose-600"> · late by {t.late} working day{t.late === 1 ? "" : "s"}</span>
                          ) : (
                            <span className="text-emerald-700"> · within TAT</span>
                          )}
                        </p>
                        {late && (
                          <div className="mt-2 grid gap-3 sm:grid-cols-2">
                            <label className="block">
                              <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                                Reason TAT (24 hours) was missed{owes ? " *" : ""}
                              </span>
                              <select
                                aria-label={`Lot ${lot.n} reason TAT was missed`}
                                value={r.reason}
                                disabled={ro}
                                onChange={(e) => setLotTat(lot.id, { reason: e.target.value })}
                                className={input}
                              >
                                <option value="">—</option>
                                {QC_TAT_REASONS.map((s) => (
                                  <option key={s}>{s}</option>
                                ))}
                              </select>
                            </label>
                            {r.reason === QC_TAT_OTHERS && (
                              <label className="block">
                                <span className="mb-1 block text-[11px] font-medium text-muted-foreground">TAT remarks *</span>
                                <input
                                  aria-label={`Lot ${lot.n} TAT remarks`}
                                  value={r.remarks}
                                  disabled={ro}
                                  onChange={(e) => setLotTat(lot.id, { remarks: e.target.value })}
                                  className={input}
                                />
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  <div className={`space-y-3 ${lot.ready ? "" : "opacity-60"}`}>{links.map((l, i) => (l.lot_id === lot.id ? docCard(l, i, !lot.ready) : null))}</div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-3">{links.map((l, i) => docCard(l, i))}</div>
        )}

        {canEdit && needed.length > 0 && (
          <div className="mt-4 flex items-center justify-end gap-3">
            {error && <span className="text-sm text-rose-600">{error}</span>}
            <button
              type="button"
              onClick={save}
              disabled={saving || !dirty}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** The SO's TPI (third-party inspection), as its Terms & Conditions say: read only. */
function TpiValue({ value }: { value: string }) {
  const tone = value === "Yes" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-slate-100 text-slate-700 ring-slate-200";
  return value ? <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${tone}`}>{value}</span> : <span className="text-muted">—</span>;
}
