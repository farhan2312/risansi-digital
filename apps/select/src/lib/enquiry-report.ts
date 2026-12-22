// The Enquiries page's report for the User Master (user, 2026-11-04): one row per
// enquiry, in the user's column order, as a sheet to print or as an Excel. Client-safe.
import { holdReasonText } from "./clearance";
import { heldStatus } from "./enquiry-filters";
import { assignDelayDays, assignDelayText, daysText, tatHours, tatState, type TatState } from "./tat";
import type { TsmOption } from "./commercial";
import { orderSubtypeLabel, orderTypeLabel } from "./roles";
import { dotDate, esc } from "./tech-doc";
import { BAND } from "./tech-doc-excel";
import { downloadXlsx, type XlsxCell } from "./xlsx";
import type { AssignmentEntry } from "./assignment-history";
import type { ProjectRecord } from "../services/projectService";

export type EnquiryReportRow = {
  id: string;
  rilRep: string;
  client: string;
  type: string;
  /** Technical and Commercial; a spare has just its one status, with no label. */
  statuses: { label: string | null; value: string }[];
  date: string;
  /** YYYY-MM-DD, or "" when there is none: what the date sort goes by. */
  sortDate: string;
  category: string;
  /** Regular / Project (projects.enquiry_category). */
  enqCategory: string;
  /** A Project's details (projects.remarks), under "Project" (user, 2026-12-19); "" otherwise. */
  projectDetails: string;
  enquiryNo: string;
  assignee: string;
  /** When it was (re)assigned, dd.mm.yyyy in IST; "" when not known. */
  assignedOn: string;
  /** Its assignment history, newest first, one line each (user, 2026-11-25); empty
   *  unless it was ever moved (more than the one assignment it has now). */
  assignHistory: string[];
  remark: string;
  onHold: boolean;
  /** TAT (lib/tat.ts), as the Enquiries list's column has it; null = no TAT (user, 2026-12-16). */
  tat: { state: TatState; label: string; due: string; hours: string; reason: string } | null;
  /** Under TAT: "Assigned in 2 days" from the Enquiry Date (lib/tat.ts); "" without both dates. */
  assignDelay: string;
};

type TextKey = "rilRep" | "client" | "type" | "date" | "category" | "enqCategory" | "enquiryNo" | "assignee" | "remark";
export type ColumnKey = TextKey | "status" | "tat";

/** pct: share of the printed sheet's width. width: the Excel's, in characters. */
export const REPORT_COLUMNS: { key: ColumnKey; label: string; pct: number; width: number }[] = [
  { key: "rilRep", label: "RIL REP.", pct: 7, width: 11 },
  { key: "client", label: "CLIENT", pct: 15, width: 38 },
  { key: "type", label: "ENQUIRY TYPE", pct: 7, width: 13 },
  { key: "status", label: "ENQUIRY STATUS", pct: 13, width: 24 },
  { key: "date", label: "ENQUIRY DATE", pct: 7, width: 12 },
  { key: "category", label: "TYPE", pct: 6, width: 11 },
  { key: "enqCategory", label: "ENQ. CATEGORY", pct: 9, width: 30 },
  { key: "enquiryNo", label: "ENQ. NO.", pct: 11, width: 22 },
  { key: "assignee", label: "ASSIGNED TO", pct: 9, width: 18 },
  { key: "tat", label: "TAT", pct: 8, width: 18 },
  { key: "remark", label: "REMARKS", pct: 8, width: 40 },
];

const ZONE_CODES: Record<string, string> = { north: "NI", south: "SI", east: "EI", west: "WI", central: "CI", export: "EX" };

const zoneCode = (zone: string | null | undefined): string => {
  const z = (zone ?? "").trim();
  return z ? (ZONE_CODES[z.toLowerCase()] ?? z.toUpperCase()) : "";
};

/** "WI_SV": the zone's code and the rep's initials. The client's primary rep, else the
 *  TSM on the enquiry's quotation (picked by hand when a client has no rep). */
function rilRep(p: ProjectRecord, reps: TsmOption[]): string {
  const name = (p.client_primary_rep ?? "").trim();
  const known = name ? reps.find((r) => r.name.toLowerCase() === name.toLowerCase()) : undefined;
  const initials = known?.initials ?? (name ? name.split(/\s+/).map((w) => w[0]!.toUpperCase()).join("").slice(0, 5) : (p.quotation_tsm?.initials ?? ""));
  return [zoneCode(p.client_zone || known?.zone || p.quotation_tsm?.zone), initials].filter(Boolean).join("_");
}

/** Test enquiries stay off the report: "test" as a word in the client name or enquiry
 *  no. (test, test-spare, RIL/EN/26-27/test). They stay in the Enquiries list. */
const isTestEnquiry = (p: ProjectRecord): boolean => [p.name, p.project_code].some((v) => /(^|[^a-z])test([^a-z]|$)/i.test(v ?? ""));

/** An enquiry's assignment history as report lines, only when there is more than the
 *  one assignment it has now: just the date and who it was assigned to (user,
 *  2026-11-28), "dd.mm.yyyy: Name", newest first. */
export function assignHistoryLines(entries: AssignmentEntry[] | undefined): string[] {
  if (!entries || entries.length < 2) return [];
  return entries.map((e) => `${dotDate(new Date(e.at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }))}: ${e.to ?? "-"}`);
}

/** Where its TAT stands ("Overdue 2 days", "Sent on time"...), the due day, the hours and,
 *  sent late, the reason and remarks - or null with no TAT. */
function reportTat(p: ProjectRecord): EnquiryReportRow["tat"] {
  if (!p.tat_due) return null;
  const { state, late } = tatState(p.tat_due, p.first_sent_for_mail_at);
  // On Hold, not sent: paused (user, 2026-12-22).
  const paused = !p.first_sent_for_mail_at && p.clearance?.status === "Hold";
  const label = paused
    ? state === "Overdue" ? `Paused - ${daysText(late)} late` : "Paused (on Hold)"
    : state === "Overdue" ? `Overdue ${daysText(late)}` : state === "Sent late" ? `Late ${daysText(late)}` : state;
  // Only when late: a reason given on a later send (after a Reopen) doesn't count (user, 2026-12-18).
  const reason = p.tat_late_at && state === "Sent late" ? [holdReasonText(p.tat_late_reason_group, p.tat_late_reason), p.tat_late_remarks?.trim()].filter(Boolean).join(" - ") : "";
  return { state, label, due: dotDate(p.tat_due), hours: tatHours(p.tat_days ?? 2), reason };
}

export function enquiryReportRows(projects: ProjectRecord[], reps: TsmOption[], histories: Record<string, AssignmentEntry[]> = {}): EnquiryReportRow[] {
  return projects.filter((p) => !isTestEnquiry(p)).map((p) => {
    const c = p.clearance;
    const onHold = c?.status === "Hold";
    const spare = p.order_type === "spare";
    const isProject = p.enquiry_category === "project";
    return {
      id: p.id,
      rilRep: rilRep(p, reps),
      client: p.name ?? "",
      type: p.client_market_type?.trim() ?? "",
      // With the version, as on the Enquiries list (user, 2026-11-12): Technical V1 / Commercial V0.
      // Hold in place of Pending / In Progress / Completed while on Hold (user, 2026-12-22).
      statuses: spare
        ? [{ label: `V${p.commercial_version_no ?? 0}`, value: heldStatus(p.status ?? "Pending", onHold) ?? "Pending" }]
        : [
            { label: `Technical V${p.technical_version_no ?? p.version_no ?? 0}`, value: heldStatus(p.status ?? "Pending", onHold) ?? "Pending" },
            { label: `Commercial V${p.commercial_version_no ?? 0}`, value: heldStatus(p.commercial_status ?? "Pending", onHold) ?? "Pending" },
          ],
      date: dotDate(p.enquiry_date),
      sortDate: p.enquiry_date ?? "",
      // A retrofit spare says so; a plain spare and every pump keep Spare / Pump.
      category: spare && p.order_subtype === "retrofit_spare" ? orderSubtypeLabel(p.order_subtype) : orderTypeLabel(p.order_type),
      enqCategory: isProject ? "Project" : "Regular",
      projectDetails: isProject ? (p.remarks ?? "").trim() : "",
      enquiryNo: p.project_code,
      assignee: p.assigned_to_name ?? "",
      // The (re)assigned date under the name, as on the Enquiries list (user, 2026-11-12).
      assignedOn: p.assigned_to_name && p.assigned_at ? dotDate(new Date(p.assigned_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })) : "",
      assignHistory: assignHistoryLines(histories[p.id]),
      remark: [
        onHold ? `Hold: ${holdReasonText(c?.group, c?.reason) || "no reason given"}` : null,
        c?.remarks,
        p.revision_note ? `Revision: ${p.revision_note}` : null,
        // A Project's details are under Project, in Enq. Category.
        isProject ? null : p.remarks,
      ]
        .map((x) => x?.trim())
        .filter(Boolean)
        .join("\n"),
      onHold,
      tat: reportTat(p),
      assignDelay: ((d) => (d === null ? "" : assignDelayText(d)))(assignDelayDays(p.enquiry_date, p.assigned_at)),
    };
  });
}

/** The columns the report sorts on, by clicking their heading (user, 2026-11-06). */
export const SORTABLE_COLUMNS = ["rilRep", "client", "assignee", "date"] as const;
export type ReportSortBy = (typeof SORTABLE_COLUMNS)[number];
export type ReportSortDir = "asc" | "desc";
export type ReportSort = { by: ReportSortBy; dir: ReportSortDir } | null;
export const isSortable = (key: ColumnKey): key is ReportSortBy => (SORTABLE_COLUMNS as readonly string[]).includes(key);
/** A first click: names A to Z, dates newest first. */
export const firstSortDir = (by: ReportSortBy): ReportSortDir => (by === "date" ? "desc" : "asc");

/** The report in the order picked (null = as the Enquiries list has it). Blanks go last
 *  either way, and rows that tie run newest first. */
export function sortReportRows(rows: EnquiryReportRow[], sort: ReportSort): EnquiryReportRow[] {
  if (!sort) return rows;
  const sign = sort.dir === "asc" ? 1 : -1;
  const byDate = (a: EnquiryReportRow, b: EnquiryReportRow, s: number) =>
    !a.sortDate || !b.sortDate ? Number(!a.sortDate) - Number(!b.sortDate) : s * a.sortDate.localeCompare(b.sortDate);
  return [...rows].sort((a, b) => {
    if (sort.by === "date") return byDate(a, b, sign);
    const [x, y] = [a[sort.by].trim(), b[sort.by].trim()];
    if (!x || !y) return Number(!x) - Number(!y) || byDate(a, b, -1);
    return sign * x.localeCompare(y, undefined, { sensitivity: "base" }) || byDate(a, b, -1);
  });
}

export const reportCell = (r: EnquiryReportRow, key: ColumnKey): string =>
  key === "tat"
    ? [...(r.tat ? [r.tat.label, `Due ${r.tat.due} · ${r.tat.hours}`, r.tat.reason] : ["-"]), r.assignDelay].filter(Boolean).join("\n")
    : key === "enqCategory"
    ? [r.enqCategory, r.projectDetails].filter(Boolean).join("\n")
    : key === "status"
    ? r.statuses.map((s) => (s.label ? `${s.label}: ${s.value}` : s.value)).join("\n")
    : key === "assignee"
      ? [r.assignee, r.assignedOn ? `Assigned ${r.assignedOn}` : "", r.assignHistory.length ? `History:\n${r.assignHistory.join("\n")}` : ""].filter(Boolean).join("\n")
      : r[key];

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const TAT_CLASS: Record<TatState, string> = { "On track": "going", "Due today": "waiting", Overdue: "regret", "Sent on time": "done", "Sent late": "regret" };

const statusClass = (s: string) =>
  s === "Completed" || s === "Sent to client" ? "done" : s === "In Progress" ? "going" : s === "Hold" ? "hold" : s === "Not Quoted" ? "closed" : s === "Regret" ? "regret" : "waiting";

/** The printed report: a title band (styled like the Order Making report), then the
 *  table, its heading repeated on every page. On screen (`sort` given) the sortable
 *  headings carry an arrow; what prints has none. `scope`: "As filtered" etc. */
export function buildEnquiryReportHtml(rows: EnquiryReportRow[], sort?: ReportSort, scope?: string): string {
  const heading = (key: ColumnKey, label: string) => {
    if (sort === undefined || !isSortable(key)) return `<th>${esc(label)}</th>`;
    const on = sort?.by === key;
    return `<th data-col="${key}">${esc(label)} <span class="arrow${on ? " on" : ""}">${on ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}</span></th>`;
  };
  const cell = (r: EnquiryReportRow, key: ColumnKey): string => {
    if (key === "status")
      return r.statuses
        .map((s) => `<div class="st">${s.label ? `<span class="st-l">${esc(s.label)}</span>` : ""}<span class="pill ${statusClass(s.value)}">${esc(s.value)}</span></div>`)
        .join("");
    if (key === "tat")
      return `${
        r.tat
          ? `<span class="pill ${TAT_CLASS[r.tat.state]}">${esc(r.tat.label)}</span><span class="on">Due ${esc(r.tat.due)} · ${esc(r.tat.hours)}</span>${
              r.tat.reason ? `<span class="on">${esc(r.tat.reason)}</span>` : ""
            }`
          : "-"
      }${r.assignDelay ? `<span class="on">${esc(r.assignDelay)}</span>` : ""}`;
    if (key === "client") return `<b>${esc(r.client)}</b>`;
    if (key === "enqCategory" && r.projectDetails) return `<b>${esc(r.enqCategory)}</b><span class="on">${esc(r.projectDetails)}</span>`;
    if (key === "enquiryNo") return `<span class="no">${esc(r.enquiryNo)}</span>`;
    if (key === "rilRep") return `<b class="rep">${esc(r.rilRep) || "-"}</b>`;
    if (key === "assignee" && (r.assignedOn || r.assignHistory.length))
      return `${esc(r.assignee) || "-"}${r.assignedOn ? `<span class="on">Assigned ${esc(r.assignedOn)}</span>` : ""}${
        r.assignHistory.length ? `<span class="hist"><b>History</b>${r.assignHistory.map((l) => `<span>${esc(l)}</span>`).join("")}</span>` : ""
      }`;
    return esc(r[key]) || (key === "remark" ? "" : "-");
  };
  return `<!doctype html>
<html><head><meta charset="utf-8">
<title>Enquiry Report ${esc(dotDate(todayIst()))}</title>
<style>
  @page { margin: 8mm; }
  * { box-sizing: border-box; }
  html { color-scheme: light; }
  body { margin: 0; padding: 12px; background: #fff; font-family: Arial, Helvetica, sans-serif; color: #1f2937; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @media print { body { padding: 0; } }
  .sheet { max-width: 1100px; margin: 0 auto; overflow: hidden; border-radius: 10px; border: 1px solid #e2e8f0; }
  @media print { .sheet { border-radius: 0; border: 0; } }
  .band { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; padding: 14px 18px; color: #fff; background: linear-gradient(90deg, #1F3864, #2F5496); }
  .eyebrow { margin: 0; font-size: 7.5pt; font-weight: bold; letter-spacing: 0.14em; text-transform: uppercase; color: rgba(255,255,255,0.7); }
  .title { margin: 2px 0 0; font-size: 13pt; font-weight: bold; }
  .meta { margin: 0; text-align: right; font-size: 8pt; color: rgba(255,255,255,0.8); line-height: 1.5; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 8pt; color: #334155; }
  thead { display: table-header-group; }
  th { padding: 8px 6px; background: #f8fafc; color: #64748b; font-size: 7pt; font-weight: bold; letter-spacing: 0.04em; text-align: left; vertical-align: middle; border-bottom: 1px solid #e2e8f0; }
  td { padding: 7px 6px; border-bottom: 1px solid #f1f5f9; vertical-align: top; overflow-wrap: anywhere; white-space: pre-line; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  tbody tr:nth-child(even) td { background: #f8fafc; }
  td b { color: #0f172a; }
  .rep, .no { color: #1F3864; }
  .no { font-family: Consolas, Menlo, monospace; font-weight: bold; }
  .st { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 4px; }
  .st + .st { margin-top: 3px; }
  .st-l { width: 100%; font-size: 6.8pt; color: #6b7a8c; }
  .pill { padding: 1px 6px; border-radius: 9px; font-size: 7.3pt; font-weight: bold; white-space: nowrap; }
  .done { background: #dcf5e6; color: #11703d; }
  .going { background: #dcebfb; color: #0b4ea2; }
  .waiting { background: #fdf0d5; color: #9a6400; }
  .closed { background: #e9edf2; color: #4b5a6b; }
  .regret { background: #fde4e4; color: #b42318; }
  .hold { background: #fde8dc; color: #b8430f; }
  .on { display: block; margin-top: 1px; font-size: 6.8pt; color: #6b7a8c; }
  .hist { display: block; margin-top: 4px; padding-top: 3px; border-top: 1px dashed #d9dfe7; font-size: 6.5pt; line-height: 1.35; color: #4b5a6b; white-space: normal; }
  .hist b { display: block; font-size: 6.5pt; color: #6b7a8c; }
  .hist span { display: block; margin-top: 2px; }
  .empty { padding: 28px; text-align: center; color: #6b7a8c; }
  .arrow { font-size: 7pt; opacity: 0.5; white-space: nowrap; }
  .arrow.on { opacity: 1; color: #1F3864; }
</style></head>
<body><div class="sheet">
  <div class="band">
    <div><p class="eyebrow">Risansi · Enquiries</p><p class="title">Enquiry report</p></div>
    <div><p class="meta">${scope ? `${esc(scope)} · ` : ""}${esc(dotDate(todayIst()))}</p><p class="meta">${rows.length} enquiries</p></div>
  </div>
  <table>
    <colgroup>${REPORT_COLUMNS.map((c) => `<col style="width:${c.pct}%">`).join("")}</colgroup>
    <thead><tr>${REPORT_COLUMNS.map((c) => heading(c.key, c.label)).join("")}</tr></thead>
    <tbody>${
      rows.length
        ? rows.map((r) => `<tr>${REPORT_COLUMNS.map((c) => `<td>${cell(r, c.key)}</td>`).join("")}</tr>`).join("\n")
        : `<tr><td class="empty" colspan="${REPORT_COLUMNS.length}">No enquiries match the filters.</td></tr>`
    }</tbody>
  </table>
</div></body></html>`;
}

export function downloadEnquiryReportExcel(rows: EnquiryReportRow[]): void {
  const sheetRows: XlsxCell[][] = [
    REPORT_COLUMNS.map((c) => ({ value: c.label, wrap: true, ...BAND })),
    ...rows.map((r) => REPORT_COLUMNS.map((c): XlsxCell => ({ value: reportCell(r, c.key), wrap: true, bold: c.key === "rilRep" || c.key === "enquiryNo" }))),
  ];
  downloadXlsx(`Enquiry-Report_${todayIst()}.xlsx`, [{ name: "Enquiry Report", columnWidths: REPORT_COLUMNS.map((c) => c.width), printA3Landscape: true, rows: sheetRows }]);
}
