// Order Making's Excel report: one row per EC (an SO with no EC yet gets one
// row of its own), the SO's columns repeated on each so the sheet filters
// cleanly. Kept out of the route so the shape can be exercised on its own.
import ExcelJS from "exceljs";
import { isClosedStatus } from "@/lib/dept-view";
import { isTestSo, listOrdersForOrderMaking, type OrderMakingRow } from "@/lib/orders";
import { parseQuery } from "@/lib/pagination";
import { isOrderMakingFiltered, parseOrderMakingFilter } from "@/lib/order-making-filter";
import { ONLY_BILLING, omTat, orderTypeText } from "@/lib/order-schema";
import { soReassignTexts } from "@/lib/so-assignment";

const HEAD_BG = "FF1F3864";
const RULE = "FFBFC9D9";

export type Cell = string | number | Date | null;

function text(v: unknown): string | null {
  return v == null || String(v).trim() === "" ? null : String(v);
}
function date(v: unknown): Date | null {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}
function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export const COLUMNS: { header: string; width: number; date?: boolean }[] = [
  { header: "PO Receiving Date", width: 14, date: true },
  { header: "Client Code", width: 13 },
  { header: "Client Name", width: 34 },
  { header: "Rep", width: 18 },
  { header: "Zone", width: 10 },
  { header: "Order Type", width: 11 },
  { header: "Bill Mode", width: 15 },
  { header: "Purchase Order No.", width: 20 },
  { header: "Complaint No.", width: 15 },
  { header: "Item Qty", width: 9 },
  { header: "SO No.", width: 16 },
  { header: "SO Date", width: 12, date: true },
  { header: "File No.", width: 14 },
  { header: "EC No.", width: 16 },
  { header: "EC Date", width: 12, date: true },
  { header: "SO Sent to Operation", width: 14, date: true },
  { header: "48h TAT", width: 24 },
  { header: "Assigned Person", width: 18 },
  { header: "Assigned Date", width: 12, date: true },
  { header: "Assignment History", width: 40 },
  { header: "Reason for Delay", width: 34 },
  { header: "Remarks", width: 40 },
  { header: "SO Details", width: 11 },
];

const dayText = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const dateText = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? "" : String(v));

/**
 * The SO's 48-hour TAT (PO Receiving Date to SO Sent to Operation) in words,
 * as the list's column: "Within TAT"; "Late by 3d" and its reason; "Past by
 * 2d" and when it was due; "Due 18 Dec 2026". The first line is the verdict.
 */
export function omTatText(o: OrderMakingRow, today: string): string | null {
  if (o.bill_mode === ONLY_BILLING) return "N/A";
  const po = o.po_received_date;
  const t = omTat(po instanceof Date ? isoOf(po) : dateText(po), o.ec_sent_operation_date instanceof Date ? isoOf(o.ec_sent_operation_date) : dateText(o.ec_sent_operation_date), today);
  if (!t) return null;
  if (t.sent) return t.late ? `Late by ${t.late}d\n${text(o.om_tat_reason) ?? "Reason pending"}` : "Within TAT";
  return t.late ? `Past by ${t.late}d\nwas due ${dayText(t.due)}` : `Due ${dayText(t.due)}`;
}
/** A DATE column's day (read at local midnight), as YYYY-MM-DD. */
function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** One line per EC (or per SO with none): its cells, and whether the SO details are filled. */
/** "21-Oct-26 Hold: …" per Clear / Hold that carried one, a line each; null with none. */
function historyText(o: OrderMakingRow, key: "reason" | "remarks"): string | null {
  const h = Array.isArray(o.om_history) ? (o.om_history as Record<string, unknown>[]) : [];
  const lines = h
    .filter((e) => String(e[key] ?? "").trim())
    .map((e) => `${String(e.at ?? "")} ${String(e.status ?? "")}: ${String(e[key]).trim()}`);
  return lines.length ? lines.join("\n") : null;
}

export function orderMakingReportLines(rows: OrderMakingRow[], history: Record<string, string> = {}): { cells: Cell[]; filled: boolean }[] {
  const out: { cells: Cell[]; filled: boolean }[] = [];
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  for (const o of rows) {
    const filled = (o.so_missing ?? []).length === 0;
    const so: Cell[] = [
      date(o.po_received_date),
      text(o.client_code),
      text(o.client_name),
      text(o.reps),
      text(o.zone),
      text(orderTypeText(o)),
      text(o.bill_mode),
      text(o.po_no),
      text(o.complaint_no),
    ];
    const tail: Cell[] = [
      // An Only Billing SO never goes to Operation: N/A. On Order Making's
      // hold it has not gone yet: HOLD, not a date.
      o.bill_mode === ONLY_BILLING ? "N/A" : o.om_status === "Hold" ? "HOLD" : date(o.ec_sent_operation_date),
      omTatText(o, today),
      text(o.so_assignee_name) ?? (o.so_migrated ? "Migrated" : null),
      // When it was assigned (blank before, and for a migrated SO).
      o.so_assignee_id ? date(o.so_assigned_at) : null,
      // Who had it before, and why it moved: blank when never reassigned.
      text(history[o.id]),
      // Every reason of delay and every remark the SO has had, oldest first.
      historyText(o, "reason") ?? text(o.om_hold_reason),
      historyText(o, "remarks") ?? text(o.om_hold_remarks),
      filled ? "Filled" : "Pending",
    ];
    const items = o.items ?? [];
    const lines = items.length
      ? items.map((i) => [num(i.quantity), text(o.so_no), date(o.so_date), text(o.file_no), text(i.ec_no), date(i.ec_date)])
      : [[num(o.total_quantity), text(o.so_no), date(o.so_date), text(o.file_no), null, null]];
    for (const line of lines) out.push({ cells: [...so, ...line, ...tail], filled });
  }
  return out;
}

/**
 * The report as the page has it filtered and searched, every page. An Order
 * Making SO member gets only the SOs assigned to them, as on the page.
 */
export async function loadOrderMakingReport(
  user: { id: string; role: string },
  get: (key: string) => string | undefined
): Promise<{ rows: OrderMakingRow[]; history: Record<string, string>; scope: string; filtered: boolean; today: string }> {
  const filter = parseOrderMakingFilter(get);
  const search = parseQuery(get("q"));
  const { rows: listed } = await listOrdersForOrderMaking({
    page: 1,
    all: true,
    search,
    // As the page: every SO, the filter as set.
    filter,
  });
  // Not a test SO, nor one cancelled by the client or diverted: the report is the real work.
  const rows = listed.filter((o) => !isTestSo(o.so_no) && !isClosedStatus(o.status_override));
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const filtered = isOrderMakingFiltered(filter) || !!search;
  const scope = `${filtered ? "filtered view" : "all SOs"}${search ? ` matching "${search}"` : ""} · ${rows.length} SOs · ${today}`;
  const history = await soReassignTexts(rows.map((o) => o.id));
  return { rows, history, scope, filtered, today };
}

/**
 * The report's columns and lines, less the columns named in `omit` (an
 * Order Making SO member does not see SO Sent to Operation).
 */
export function orderMakingReport(rows: OrderMakingRow[], omit: string[] = [], history: Record<string, string> = {}) {
  const keep = COLUMNS.map((c, i) => (omit.includes(c.header) ? -1 : i)).filter((i) => i >= 0);
  return {
    columns: keep.map((i) => COLUMNS[i]),
    lines: orderMakingReportLines(rows, history).map((l) => ({ ...l, cells: keep.map((i) => l.cells[i]) })),
  };
}

export function buildOrderMakingWorkbook(rows: OrderMakingRow[], scope: string, omit: string[] = [], history: Record<string, string> = {}): ExcelJS.Workbook {
  const { columns: COLS, lines } = orderMakingReport(rows, omit, history);
  const wb = new ExcelJS.Workbook();
  wb.creator = "Risansi SO to Dispatch";
  wb.created = new Date();
  const ws = wb.addWorksheet("Order Making", { views: [{ state: "frozen", ySplit: 2 }] });

  // A line saying what the sheet holds, then the header.
  const title = ws.addRow([`Order Making report — ${scope}`]);
  title.font = { bold: true, size: 12 };
  ws.mergeCells(1, 1, 1, COLS.length);

  const head = ws.addRow(COLS.map((c) => c.header));
  head.height = 30;
  head.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEAD_BG } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  COLS.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.width;
    if (c.date) col.numFmt = "dd-mmm-yyyy";
  });

  for (const { cells, filled } of lines) {
    const r = ws.addRow(cells);
    r.alignment = { vertical: "top", wrapText: true };
    r.getCell(COLS.length).font = { bold: true, color: { argb: filled ? "FF047857" : "FFB45309" } };
  }

  const last = ws.rowCount;
  for (let r = 2; r <= last; r++) {
    ws.getRow(r).eachCell({ includeEmpty: true }, (cell) => {
      cell.border = {
        top: { style: "thin", color: { argb: RULE } },
        bottom: { style: "thin", color: { argb: RULE } },
        left: { style: "thin", color: { argb: RULE } },
        right: { style: "thin", color: { argb: RULE } },
      };
    });
  }
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: Math.max(2, last), column: COLS.length } };
  return wb;
}
