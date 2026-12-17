import "server-only";
// The Amendments page's filter (read off its URL) and its report sheets: on
// one tab the requests asked in SO chats, on the other the SO amendments made
// with who asked for each.

import { AMENDMENT_STATUSES, REQUEST_SIDES, amendmentLabel, requesterLabel } from "@/lib/amendments-shared";
import { listAmendments, listVersionRequests, type AmendmentRow, type VersionRequestRow } from "@/lib/amendments";
import { canSeeClient, roleLabel } from "@/lib/roles";
import type { ReportSheet, Tone } from "@/lib/planning-report-sheet";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The page's tabs: the requests, or the amendments made. */
export type AmendmentView = "requests" | "amendments";

/** What the page shows: its tab, and the filter (one requester, one status). */
export type AmendmentPageFilter = {
  view: AmendmentView;
  from: string | null;
  to: string | null;
  side: string;
  status: string;
  search: string | null;
  orderId: string | null;
};

/** The page's filter, from its URL: view, from, to, dept (or client, on Amendments), status, q, order. */
export function parseAmendmentFilter(get: (k: string) => string | undefined): AmendmentPageFilter {
  const v = get("view");
  const view: AmendmentView = v === "amendments" || v === "versions" ? "amendments" : "requests";
  const from = (get("from") ?? "").trim();
  const to = (get("to") ?? "").trim();
  const side = (get("dept") ?? "").trim();
  const status = (get("status") ?? "").trim();
  const order = (get("order") ?? "").trim();
  const sides: string[] = view === "amendments" ? ["client", ...REQUEST_SIDES] : [...REQUEST_SIDES];
  return {
    view,
    from: DAY.test(from) ? from : null,
    to: DAY.test(to) ? to : null,
    side: sides.includes(side) ? side : "",
    status: view === "requests" && (AMENDMENT_STATUSES as readonly string[]).includes(status) ? status : "",
    search: (get("q") ?? "").trim().slice(0, 100) || null,
    orderId: UUID.test(order) ? order : null,
  };
}

/** The requests the filter picks (`rows`), and `all`: the same before the status picks (what the cards count). */
export async function selectRequests(f: AmendmentPageFilter): Promise<{ rows: AmendmentRow[]; all: AmendmentRow[] }> {
  const all = await listAmendments({ from: f.from, to: f.to, sides: f.side ? [f.side] : [], search: f.search, orderId: f.orderId });
  return { rows: f.status ? all.filter((a) => a.status === f.status) : all, all };
}

/** The amendments made the filter picks (a requester matches the Client or any department that asked). */
export async function selectAmendmentsMade(f: AmendmentPageFilter): Promise<VersionRequestRow[]> {
  return listVersionRequests({ from: f.from, to: f.to, sides: f.side ? [f.side] : [], search: f.search, orderId: f.orderId });
}

/** Open, Rejected, or Done ("Done · Amd 2" when an amendment settled it). */
export function requestStatus(a: Pick<AmendmentRow, "status" | "amendment_no">): string {
  return a.status === "Done" && a.amendment_no ? `Done · ${amendmentLabel(a.amendment_no)}` : a.status;
}

const shortDay = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" });

/** "SO SO26/1/2092 · from 01 Dec 26 · asked by Purchase · Open" — what the filter picked. */
export function describeAmendmentFilter(f: AmendmentPageFilter, soNo: string | null): string {
  const parts = [
    soNo ? `SO ${soNo}` : null,
    f.from && f.to ? `${shortDay(f.from)} – ${shortDay(f.to)}` : f.from ? `from ${shortDay(f.from)}` : f.to ? `to ${shortDay(f.to)}` : null,
    f.side ? `asked by ${requesterLabel(f.side)}` : null,
    f.status ? f.status : null,
    f.search ? `"${f.search}"` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "All";
}

/** Date and time in India, "12 Dec 26, 14:05". */
export function when(iso: string | null): string {
  if (!iso) return "";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "";
  return t.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
}

const statusTone = (s: string): Tone | null => (s === "Done" ? "green" : s === "Rejected" ? "red" : s === "Open" ? "amber" : null);

type Col<R> = { label: string; width: number; cell: (r: R) => string; tone?: (r: R) => Tone | null; bold?: boolean };

function sheet<R>(title: string, filterLine: string, cols: Col<R>[], rows: R[], summary: ReportSheet["summary"]): ReportSheet {
  return {
    title,
    filterLine,
    summary,
    columns: cols.map((c) => ({ label: c.label, width: c.width })),
    rows: rows.map((r) => ({ cells: cols.map((c) => c.cell(r)), tones: cols.map((c) => c.tone?.(r) ?? null), bold: cols.map((c) => !!c.bold) })),
  };
}

const tally = (keys: string[]) => {
  const m = new Map<string, number>();
  for (const k of keys) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}: ${n}`).join("   ·   ");
};

export function requestsSheet(rows: AmendmentRow[], filterLine: string, role: string): ReportSheet {
  const cols: Col<AmendmentRow>[] = [
    { label: "Asked on", width: 13, cell: (r) => when(r.created_at) },
    { label: "SO No.", width: 14, cell: (r) => r.so_no ?? `#${r.sl_no}`, bold: true },
    ...(canSeeClient(role) ? [{ label: "Client", width: 20, cell: (r: AmendmentRow) => r.client_name ?? "" }] : []),
    { label: "ECs", width: 18, cell: (r) => (r.ec_nos.length ? r.ec_nos.join("\n") : "Whole SO") },
    { label: "Asked by", width: 16, cell: (r) => `${r.requested_by_name}\n${roleLabel(r.requested_role)}` },
    { label: "Department", width: 14, cell: (r) => requesterLabel(r.requested_side) },
    { label: "Request", width: 40, cell: (r) => r.body + (r.edited_at ? "\n(edited)" : "") },
    { label: "Sent to", width: 14, cell: (r) => r.sent_to.map(requesterLabel).join(", ") },
    { label: "Status", width: 12, cell: requestStatus, tone: (r) => statusTone(r.status) },
    { label: "Decided", width: 26, cell: (r) => (r.status === "Open" ? "" : [r.status_by_name, when(r.status_at), r.status_remark].filter(Boolean).join("\n")) },
  ];
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const by = tally(rows.map((r) => requesterLabel(r.requested_side)));
  return sheet("Amendment requests", filterLine, cols, rows, {
    tiles: [
      { label: "Requests", value: rows.length },
      { label: "Open", value: count("Open"), tone: "amber" },
      { label: "Done", value: count("Done"), tone: "green" },
      { label: "Rejected", value: count("Rejected"), tone: "red" },
    ],
    counts: by ? [{ label: "Asked by", text: by }] : [],
  });
}

export function amendmentsMadeSheet(rows: VersionRequestRow[], filterLine: string, role: string): ReportSheet {
  const cols: Col<VersionRequestRow>[] = [
    { label: "Made on", width: 13, cell: (r) => when(r.created_at) },
    { label: "SO No.", width: 14, cell: (r) => r.so_no ?? `#${r.sl_no}`, bold: true },
    ...(canSeeClient(role) ? [{ label: "Client", width: 20, cell: (r: VersionRequestRow) => r.client_name ?? "" }] : []),
    { label: "Amendment", width: 10, cell: (r) => amendmentLabel(r.version_no) },
    { label: "Asked by", width: 22, cell: (r) => (r.requested_by.length ? r.requested_by.map(requesterLabel).join(", ") : "Not recorded") },
    { label: "Reason", width: 44, cell: (r) => r.reason },
    { label: "Requests settled", width: 10, cell: (r) => (r.linked ? String(r.linked) : "") },
    { label: "Made by", width: 16, cell: (r) => r.created_by_name ?? "" },
  ];
  const by = tally(rows.flatMap((r) => r.requested_by.map(requesterLabel)));
  return sheet("Amendments made", filterLine, cols, rows, {
    tiles: [
      { label: "Amendments", value: rows.length },
      { label: "Asked by Client", value: rows.filter((r) => r.requested_by.includes("client")).length },
    ],
    counts: by ? [{ label: "Asked by", text: by }] : [],
  });
}
