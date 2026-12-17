import "server-only";
// The Amendments page's filter (read off its URL) and its report sheet: the
// requests asked in SO chats and the SO amendments made, in one list.

import { AMENDMENT_STATUSES, REQUEST_SIDES, amendmentLabel, requesterLabel } from "@/lib/amendments-shared";
import { listAmendmentEntries, type AmendmentEntry } from "@/lib/amendments";
import { canSeeClient, roleLabel } from "@/lib/roles";
import type { ReportSheet, Tone } from "@/lib/planning-report-sheet";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the page shows: the filter (one requester, one status). */
export type AmendmentPageFilter = {
  from: string | null;
  to: string | null;
  side: string;
  status: string;
  /** A card's pick: the requests only, or what an amendment was made for. */
  kind: "" | "request" | "amended";
  search: string | null;
  orderId: string | null;
};

/** The page's filter, from its URL: from, to, dept (or client), status, q, order. */
export function parseAmendmentFilter(get: (k: string) => string | undefined): AmendmentPageFilter {
  const from = (get("from") ?? "").trim();
  const to = (get("to") ?? "").trim();
  const side = (get("dept") ?? "").trim();
  const status = (get("status") ?? "").trim();
  const order = (get("order") ?? "").trim();
  const kind = (get("kind") ?? "").trim();
  const sides: string[] = ["client", ...REQUEST_SIDES];
  return {
    from: DAY.test(from) ? from : null,
    to: DAY.test(to) ? to : null,
    side: sides.includes(side) ? side : "",
    status: (AMENDMENT_STATUSES as readonly string[]).includes(status) ? status : "",
    kind: kind === "request" || kind === "amended" ? kind : "",
    search: (get("q") ?? "").trim().slice(0, 100) || null,
    orderId: UUID.test(order) ? order : null,
  };
}

/**
 * The requests and amendments made the filter picks (`entries`); `all`, the
 * same without the status and card picks (what the cards count); and how many
 * amendments were made.
 */
export async function selectAmendmentEntries(f: AmendmentPageFilter): Promise<{ entries: AmendmentEntry[]; all: AmendmentEntry[]; made: number }> {
  const { entries: all, made } = await listAmendmentEntries({ from: f.from, to: f.to, sides: f.side ? [f.side] : [], search: f.search, orderId: f.orderId });
  const entries = all.filter(
    (e) =>
      (!f.status || e.status === f.status) &&
      (f.kind === "request" ? e.kind === "request" : f.kind === "amended" ? e.kind === "made" || e.amendment_no !== null : true)
  );
  return { entries, all, made };
}

/** "Done · Amd 2", "Amd 2 made", or the request's status. */
export function entryStatus(e: AmendmentEntry): string {
  if (e.kind === "made") return `${amendmentLabel(e.amendment_no)} made`;
  return e.status === "Done" && e.amendment_no ? `Done · ${amendmentLabel(e.amendment_no)}` : e.status;
}

/** Who asked: the person and their role (a request), or the requesters named on an amendment made. */
export function entryAskedBy(e: AmendmentEntry): string {
  if (e.kind === "request") return [e.asked_by_name, e.asked_role ? roleLabel(e.asked_role) : null].filter(Boolean).join("\n");
  return e.sides.length ? e.sides.map(requesterLabel).join(", ") : "Not recorded";
}

const shortDay = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" });

/** "SO SO26/1/2092 · from 01 Dec 26 · asked by Purchase · Open" — what the filter picked. */
export function describeAmendmentFilter(f: AmendmentPageFilter, soNo: string | null): string {
  const parts = [
    soNo ? `SO ${soNo}` : null,
    f.from && f.to ? `${shortDay(f.from)} – ${shortDay(f.to)}` : f.from ? `from ${shortDay(f.from)}` : f.to ? `to ${shortDay(f.to)}` : null,
    f.side ? `asked by ${requesterLabel(f.side)}` : null,
    f.status ? f.status : null,
    f.kind === "request" ? "requests only" : f.kind === "amended" ? "amendments made" : null,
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

export function amendmentsSheet(rows: AmendmentEntry[], made: number, filterLine: string, role: string): ReportSheet {
  const cols: Col<AmendmentEntry>[] = [
    { label: "Asked on", width: 13, cell: (r) => when(r.created_at) },
    { label: "SO No.", width: 14, cell: (r) => r.so_no ?? `#${r.sl_no}`, bold: true },
    ...(canSeeClient(role) ? [{ label: "Client", width: 20, cell: (r: AmendmentEntry) => r.client_name ?? "" }] : []),
    { label: "ECs", width: 18, cell: (r) => (r.ec_nos.length ? r.ec_nos.join("\n") : r.kind === "made" ? "" : "Whole SO") },
    { label: "Asked by", width: 18, cell: entryAskedBy },
    { label: "Department", width: 14, cell: (r) => r.sides.map(requesterLabel).join(", ") },
    { label: "Request / reason", width: 40, cell: (r) => r.body + (r.edited_at ? "\n(edited)" : "") },
    { label: "Sent to", width: 14, cell: (r) => r.sent_to.map(requesterLabel).join(", ") },
    { label: "Status", width: 13, cell: entryStatus, tone: (r) => statusTone(r.status) },
    {
      label: "Decided / made",
      width: 26,
      cell: (r) => (r.status === "Open" ? "" : [r.status_by_name, when(r.status_at), r.status_remark].filter(Boolean).join("\n")),
    },
  ];
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const by = tally(rows.flatMap((r) => r.sides.map(requesterLabel)));
  return sheet("Amendments", filterLine, cols, rows, {
    tiles: [
      { label: "Requests", value: rows.filter((r) => r.kind === "request").length },
      { label: "Open", value: count("Open"), tone: "amber" },
      { label: "Done", value: count("Done"), tone: "green" },
      { label: "Rejected", value: count("Rejected"), tone: "red" },
      { label: "Amendments made", value: made },
    ],
    counts: by ? [{ label: "Asked by", text: by }] : [],
  });
}
