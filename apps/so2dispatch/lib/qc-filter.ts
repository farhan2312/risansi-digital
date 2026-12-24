// Quality's queue filters: the SO's Open / Closed and each EC's documents
// status — the same words in the browser (qcDocsStatus) and in SQL here, so a
// filter matches what the table shows.

import { QC_AWAITING, QC_DOC_TYPES, QC_PARTIAL, QC_SUBMITTED, given, linksFromRows, qcDocsStatus, requiredQcDocs, type QcLink } from "@/lib/qc-docs";
import { inListNotHeld } from "@/lib/dept-status";
import { addWorkdays, addWorkdaysSql, workdaysBetween, workdaysBetweenSql } from "@/lib/workdays";

export const QC_SO_STATES = ["Open", "Closed"];
/**
 * An EC on Quality's page: Awaiting alignment until a lot of it is aligned;
 * then Pending, Partially submitted once some of its documents are in, Fully
 * submitted once all are. Overdue is no status: a Pending or Partially
 * submitted EC past the 24 hours its documents are due in (ecQcOverdueSql).
 */
export const QC_EC_STATUSES = [QC_AWAITING, "Pending", QC_PARTIAL, QC_SUBMITTED];
/** A pump, lot by lot: not aligned yet, aligned with no document in, some in, all in. */
export const QC_PUMP_STATUSES = [QC_AWAITING, "Pending", QC_PARTIAL, QC_SUBMITTED];
/** How far Assembly has got with an EC Quality sees. */
export const QC_ASSEMBLY_STATES = ["Partially assembled", "Assembled"];

/** The URL params Quality's own filters live under. */
export const QC_FILTER_KEYS = { so: "qc_so", ec: "qc_ec", asm: "qc_asm", due: "qc_due", pump: "qc_pump", late: "qc_late", tat: "qc_tat" } as const;

// ---- Quality's 24-hour TAT: a pump lot's documents all in within 1 working
// day (Sunday not counted) of the day it was ready — the same clock as
// Overdue, which watches only the lots still waiting. TAT also judges the
// lots already in, and asks why when late.
export const QC_TAT_DAYS = 1;
/** Lots whose documents went in late from this day on owe a reason; older ones are not asked. */
export const QC_TAT_REASON_FROM = "2026-12-24";
export const QC_TAT_OTHERS = "Others";
/** Why a lot's documents went in past the 24 hours. */
export const QC_TAT_REASONS = [
  "Third party inspection pending",
  "Test report awaited",
  "Client witness pending",
  "Documents awaited from vendor",
  "Manpower not available",
  "SO on hold",
  "Due to Holiday",
  QC_TAT_OTHERS,
];
/** Quality's TAT filter. URL `qc_tat`. "Aligned, past 24h, not in" is Overdue. */
export const QC_TAT_FILTERS = [
  { value: "met", label: "Submitted within 24h" },
  { value: "running", label: "Aligned, within 24h, not in" },
  { value: "pending_late", label: "Aligned, past 24h, not in" },
  { value: "sent_late", label: "Submitted after 24h" },
  { value: "reason_pending", label: "Submitted after 24h, reason pending" },
] as const;
export type QcTatValue = (typeof QC_TAT_FILTERS)[number]["value"];

const isoDay = (v: string | null | undefined) => (/^\d{4}-\d{2}-\d{2}/.test(v ?? "") ? (v ?? "").slice(0, 10) : "");

/**
 * Quality's TAT on one lot: its deadline (aligned + 1 working day) and working
 * days past it — of the day its documents were all in, or of today while they
 * are not. Null until it is ready.
 */
export function qcTat(readyOn: string | null | undefined, doneOn: string | null | undefined, today: string): { due: string; late: number; done: boolean } | null {
  const r = isoDay(readyOn);
  const due = r ? addWorkdays(r, QC_TAT_DAYS) : null;
  if (!r || !due) return null;
  const d = isoDay(doneOn);
  const at = d || isoDay(today) || r;
  return { due, late: Math.max(0, (workdaysBetween(r, at) ?? 0) - QC_TAT_DAYS), done: !!d };
}

/** The day a lot's needed documents were all in: the last Submitted On (today for one given without); "" while any is missing. */
export function lotDocsDoneOn(needed: readonly string[], links: QcLink[], today = todayIst()): string {
  if (needed.length === 0) return "";
  const days: string[] = [];
  for (const d of needed) {
    const l = links.find((x) => x.doc_type === d);
    if (!given(l)) return "";
    days.push(isoDay(l!.submitted_date) || today);
  }
  return days.sort().pop() ?? "";
}

/**
 * What a lot being saved owes Quality's TAT, as an error, or null: its
 * documents completed (or their day changed) past the 24 hours need a reason
 * (Others, remarks too).
 */
export function qcTatMissing(lot: { n: number; ready: string | null; done: string; reason?: string; remarks?: string }, doneBefore: string): string | null {
  const reason = (lot.reason ?? "").trim();
  if (reason && !QC_TAT_REASONS.includes(reason)) return `Lot ${lot.n}: choose why its documents were late.`;
  if (!lot.done || lot.done === doneBefore) return null;
  const t = qcTat(lot.ready, lot.done, "");
  if (!t || t.late <= 0) return null;
  if (!reason) return `Lot ${lot.n}: documents in past the 24-hour TAT (aligned + 1 working day): choose why.`;
  if (reason === QC_TAT_OTHERS && !(lot.remarks ?? "").trim()) return `Lot ${lot.n}: Others needs TAT remarks.`;
  return null;
}

/**
 * The EC has a lot at one of these TAT states — the twin of qcTatSql, on its
 * lots as Quality follows them (EcQcLot): only lots aligned run the clock.
 */
export function ecQcTatMatches(
  lots: { ready: string | null; aligned?: boolean; submitted: boolean; done?: string | null; tat_reason?: string | null }[],
  values: readonly string[],
  today = todayIst()
): boolean {
  return lots.some((l) => {
    if (!l.aligned || !l.ready) return false;
    if (l.submitted && l.done) {
      const t = qcTat(l.ready, l.done, "");
      if (!t) return false;
      if (t.late <= 0) return values.includes("met");
      return values.includes("sent_late") || (values.includes("reason_pending") && l.done >= QC_TAT_REASON_FROM && !(l.tat_reason ?? "").trim());
    }
    if (l.submitted) return false;
    const t = qcTat(l.ready, "", today);
    return !!t && values.includes(t.late > 0 ? "pending_late" : "running");
  });
}

/** The lot as saved: its reason kept only when its documents went in late, its remarks only for Others. */
export function qcTatKept(ready: string | null, done: string, reason0?: string, remarks?: string): { reason: string; remarks: string } {
  const t = qcTat(ready, done, "");
  const reason = t && t.done && t.late > 0 ? (reason0 ?? "").trim() : "";
  return { reason, remarks: reason === QC_TAT_OTHERS ? (remarks ?? "").trim() : "" };
}

/**
 * `due`: only the ECs with pumps aligned whose documents are not in (a lot ready, not submitted).
 * `pump`: only the ECs with pumps at these statuses. `late`: only the ECs overdue.
 */
export type QcFilter = { so: string[]; ec: string[]; asm: string[]; due?: boolean; pump?: string[]; late?: boolean; tat?: string[] };

const pick = (raw: string | undefined, allowed: string[]) =>
  (raw ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => allowed.includes(v));

export function parseQcFilter(get: (key: string) => string | undefined): QcFilter {
  return {
    so: pick(get(QC_FILTER_KEYS.so), QC_SO_STATES),
    ec: pick(get(QC_FILTER_KEYS.ec), QC_EC_STATUSES),
    asm: pick(get(QC_FILTER_KEYS.asm), QC_ASSEMBLY_STATES),
    due: get(QC_FILTER_KEYS.due) === "1",
    pump: pick(get(QC_FILTER_KEYS.pump), QC_PUMP_STATUSES),
    // "1" from the EC Overdue card, "pumps" from the Pump one: the same ECs.
    late: ["1", "pumps"].includes(get(QC_FILTER_KEYS.late) ?? ""),
    tat: pick(get(QC_FILTER_KEYS.tat), QC_TAT_FILTERS.map((t) => t.value)),
  };
}

export function qcFilterActive(f: QcFilter): boolean {
  return f.so.length + f.ec.length + f.asm.length + (f.pump?.length ?? 0) + (f.tat?.length ?? 0) > 0 || !!f.due || !!f.late;
}

type Row = Record<string, unknown>;

/** An EC's status as the table shows it: the server's (qc_status, ecQcStatusSql), else by its documents alone. */
export function ecQcStatus(r: Row): string {
  if (r.qc_status) return String(r.qc_status);
  return qcDocsStatus(requiredQcDocs(r), linksFromRows(r.qc_links)).label;
}

/** A pump EC's lot as Quality follows it (EcQcLot). */
type QcLotLike = { qty: number; ready: string | null; target: string | null; submitted: boolean; partial?: boolean };
const todayIst = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

/** A lot ready, its documents not all in, past its target (the working day after it was ready; a Sunday is not counted). */
export const lotOverdue = (l: QcLotLike, today = todayIst()) => !!l.ready && !l.submitted && !!l.target && (workdaysBetween(l.target, today) ?? 0) > 0;

/** The EC is overdue (Pending or Partially submitted, a lot past its 24 hours) — the twin of ecQcOverdueSql. */
export const ecQcOverdue = (lots: QcLotLike[]) => lots.some((l) => lotOverdue(l));

/** How many working days the EC is overdue: since its earliest lot's target passed; 0 when it is not. */
export function ecQcOverdueDays(lots: QcLotLike[], today = todayIst()): number {
  const first = lots.filter((l) => lotOverdue(l, today)).map((l) => l.target!).sort()[0];
  return first ? Math.max(0, workdaysBetween(first, today) ?? 0) : 0;
}

/** "Overdue by N day(s)". */
export const overdueByText = (days: number) => `Overdue by ${days} day${days === 1 ? "" : "s"}`;

/** How many of a pump EC's pumps are at this status — the twin of ecPumpQtySql. `status`: its EC status. */
export function ecPumpQty(want: string, qty: number, lots: QcLotLike[], status: string): number {
  const sum = (ls: QcLotLike[]) => ls.reduce((n, l) => n + l.qty, 0);
  const open = lots.filter((l) => l.ready && !l.submitted);
  const submitted = Math.min(qty, lots.length ? sum(lots.filter((l) => l.submitted)) : status === QC_SUBMITTED ? qty : 0);
  const pending = sum(open.filter((l) => !l.partial));
  const partial = sum(open.filter((l) => l.partial));
  if (want === QC_SUBMITTED) return submitted;
  if (want === "Pending") return pending;
  if (want === QC_PARTIAL) return partial;
  return Math.max(0, qty - submitted - pending - partial);
}

/** The SO is Closed once every EC on it has all its documents submitted; Open until then. */
export function soQcState(ecs: Row[]): string {
  return ecs.length > 0 && ecs.every((r) => ecQcStatus(r) === QC_SUBMITTED) ? "Closed" : "Open";
}

// ---- SQL: the same rules over an EC alias and its SO's alias.

const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** The documents the SO (alias o) needs, lower-cased: those it names, of those Quality knows; with Quality not required, its PDI. */
const neededSql = (o: string) =>
  `(SELECT lower(d) FROM unnest(ARRAY[${QC_DOC_TYPES.map(lit).join(", ")}]::text[]) d
     WHERE CASE WHEN COALESCE(${o}.qc_required, '') = 'Yes'
                THEN d <> 'PDI' AND lower(d) IN (SELECT lower(btrim(x)) FROM unnest(string_to_array(COALESCE(${o}.qc_documents, ''), ',')) x)
                ELSE d = 'PDI' END)`;

const TODAY_IST = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

const PUMP = (it: string) => `(${it}.item_type IN ('Pump', 'ROLB'))`;

/** A document link (alias ql) counts once in: its link given, or the day it was submitted. */
const givenSql = (ql: string) => `(btrim(COALESCE(${ql}.link, '')) ~* '^https?://' OR ${ql}.submitted_date IS NOT NULL)`;

/** How many documents the SO (alias o) needs. */
const totalSql = (o: string) => `(SELECT count(*) FROM ${neededSql(o)} n)`;

/**
 * The day a pump EC's lot (alias rl, an order_ready_lots row) is ready for
 * Quality's PDI: aligned (or assembled, where it needs no alignment); null
 * until then. Quality's documents go lot by lot.
 */
export function lotReadySql(rl: string): string {
  return `(CASE WHEN ${rl}.final_alignment = 'Yes' THEN ${rl}.alignment_date
                WHEN ${rl}.final_alignment = 'No' THEN ${rl}.assembled_date END)`;
}

/**
 * The day Quality's 24-hour clock starts on a lot (alias rl): its alignment.
 * An older lot marked alignment Not needed has no clock — no target, never
 * Overdue, out of the TAT — though its documents still go in.
 */
export function lotAlignedSql(rl: string): string {
  return `(CASE WHEN ${rl}.final_alignment = 'Yes' THEN ${rl}.alignment_date END)`;
}

/** The lot (alias rl) of the EC (it, its SO o) has every document it needs. */
export function lotSubmittedSql(rl: string, it: string, o: string): string {
  return `(${totalSql(o)} > 0 AND (SELECT count(DISTINCT lower(lq.doc_type)) FROM order_qc_doc_links lq
                                     WHERE lq.item_id = ${it}.id AND lq.lot_id = ${rl}.id AND ${givenSql("lq")}
                                       AND lower(lq.doc_type) IN ${neededSql(o)}) >= ${totalSql(o)})`;
}

/** The EC's (alias it) lots Quality works on: a pump EC's readiness lots with a quantity. */
const lotsOf = (it: string, rl: string) =>
  `FROM order_ready_lots ${rl} WHERE ${rl}.item_id = ${it}.id AND COALESCE(${rl}.qty, 0) > 0 AND ${PUMP(it)}`;

/** The EC (alias it) goes lot by lot: a pump EC with readiness lots. Else its documents go once, for the whole EC. */
export function ecHasLotsSql(it: string): string {
  return `EXISTS (SELECT 1 ${lotsOf(it, "hl")})`;
}

/**
 * A lot's Quality target: the working day after it was aligned (24 hours; a
 * Sunday is not counted); null until then, and for a lot whose alignment was
 * Not needed. The EC's: the earliest of its lots aligned and not yet submitted.
 */
export function qcLotTargetSql(rl: string): string {
  return addWorkdaysSql(lotAlignedSql(rl), 1);
}
export function qcTargetSql(it: string, o: string): string {
  return `(SELECT min(${qcLotTargetSql("tl")}) ${lotsOf(it, "tl")}
             AND ${lotAlignedSql("tl")} IS NOT NULL AND NOT ${lotSubmittedSql("tl", it, o)})`;
}

/** A lot of the EC (it, its SO o) ready and not yet in; `more`: a further condition on it (alias ol). */
const openReadySql = (it: string, o: string, more = "") =>
  `EXISTS (SELECT 1 ${lotsOf(it, "ol")} AND ${lotReadySql("ol")} IS NOT NULL AND NOT ${lotSubmittedSql("ol", it, o)}${more})`;

/** The lot (alias rl) of the EC (it, its SO o) has some of its documents in. */
export function lotPartialSql(rl: string, it: string, o: string): string {
  return `EXISTS (SELECT 1 FROM order_qc_doc_links pq WHERE pq.item_id = ${it}.id AND pq.lot_id = ${rl}.id
                   AND ${givenSql("pq")} AND lower(pq.doc_type) IN ${neededSql(o)})`;
}

/** How many of the EC's (it, its SO o) needed documents are in, given once for the whole EC. */
const wholeDoneSql = (it: string, o: string) => `(SELECT count(DISTINCT lower(ql.doc_type)) FROM order_qc_doc_links ql
                  WHERE ql.item_id = ${it}.id AND ql.lot_id IS NULL AND ${givenSql("ql")}
                    AND lower(ql.doc_type) IN ${neededSql(o)})`;

/**
 * An EC's (alias it, its SO o) status in SQL — the twin of ecQcStatus.
 * A pump EC with lots, lot by lot: Fully submitted once lots covering all of
 * it have every document; Pending / Partially submitted while a ready lot
 * waits on Quality; else Awaiting alignment (no lot ready that is not in).
 * Any other EC (a Spare, a pump EC with no lots yet): its documents once,
 * for the whole EC.
 */
export function ecQcStatusSql(it: string, o: string): string {
  const total = totalSql(o);
  // Lot by lot.
  const submittedQty = `(SELECT COALESCE(sum(sl.qty), 0) ${lotsOf(it, "sl")} AND ${lotSubmittedSql("sl", it, o)})`;
  const anyLotDoc = `EXISTS (SELECT 1 FROM order_qc_doc_links aq WHERE aq.item_id = ${it}.id AND aq.lot_id IS NOT NULL
                             AND ${givenSql("aq")} AND lower(aq.doc_type) IN ${neededSql(o)})`;
  const byLot = `(CASE WHEN ${total} > 0 AND COALESCE(${it}.quantity, 0) > 0 AND ${submittedQty} >= ${it}.quantity THEN ${lit(QC_SUBMITTED)}
                     WHEN ${openReadySql(it, o)} THEN (CASE WHEN ${anyLotDoc} THEN ${lit(QC_PARTIAL)} ELSE 'Pending' END)
                     ELSE ${lit(QC_AWAITING)} END)`;
  // The whole EC at once.
  const done = wholeDoneSql(it, o);
  // Documents are mandatory where Quality is required: none named reads Pending.
  // A pump EC with no lots yet waits for them.
  const whole = `(CASE WHEN ${total} > 0 AND ${done} >= ${total} THEN ${lit(QC_SUBMITTED)}
                     WHEN ${PUMP(it)} THEN ${lit(QC_AWAITING)}
                     WHEN ${done} > 0 THEN ${lit(QC_PARTIAL)} ELSE 'Pending' END)`;
  return `(CASE WHEN ${ecHasLotsSql(it)} THEN ${byLot} ELSE ${whole} END)`;
}

/** A lot (alias rl) aligned more than 1 working day ago (24 hours; a Sunday is not counted). Alignment Not needed: never. */
const lotLateSql = (rl: string) => `${workdaysBetweenSql(lotAlignedSql(rl), TODAY_IST)} > 1`;

/** The EC (it, its SO o) is overdue: a lot of it aligned more than 24 hours ago with its documents not all in. */
export function ecQcOverdueSql(it: string, o: string): string {
  return openReadySql(it, o, ` AND ${lotLateSql("ol")}`);
}

/**
 * How many of a pump EC's (it, its SO o) pumps are at this status, lot by
 * lot — or "late:Pending" / "late:Partially submitted", those of them ready
 * more than 24 hours (documents not all in). Fully
 * submitted: its lots with every document (a pump EC with no lots: all of
 * it, once its documents are in). Pending / Partially submitted: its lots
 * aligned with none / some of their documents in. Awaiting alignment: the
 * rest of its quantity. 0 for any other EC.
 */
export function ecPumpQtySql(it: string, o: string, status: string): string {
  const qty = `COALESCE(${it}.quantity, 0)`;
  const lotQty = (cond: string) => `(SELECT COALESCE(sum(pl.qty), 0) ${lotsOf(it, "pl")} AND ${cond})`;
  const open = `${lotReadySql("pl")} IS NOT NULL AND NOT ${lotSubmittedSql("pl", it, o)}`;
  const submitted = `LEAST(${qty}, CASE WHEN ${ecHasLotsSql(it)} THEN ${lotQty(lotSubmittedSql("pl", it, o))}
                     WHEN ${totalSql(o)} > 0 AND ${wholeDoneSql(it, o)} >= ${totalSql(o)} THEN ${qty} ELSE 0 END)`;
  const pending = lotQty(`${open} AND NOT ${lotPartialSql("pl", it, o)}`);
  const partial = lotQty(`${open} AND ${lotPartialSql("pl", it, o)}`);
  const expr =
    status === QC_SUBMITTED ? submitted
    : status === "Pending" ? pending
    : status === QC_PARTIAL ? partial
    : status === "late"
      ? lotQty(`${open} AND ${lotLateSql("pl")}`)
    : status.startsWith("late:")
      ? lotQty(`${open} AND ${status === `late:${QC_PARTIAL}` ? "" : "NOT "}${lotPartialSql("pl", it, o)} AND ${lotLateSql("pl")}`)
    : `GREATEST(0, ${qty} - ${submitted} - ${pending} - ${partial})`;
  return `(CASE WHEN ${PUMP(it)} THEN ${expr} ELSE 0 END)`;
}

/** The pumps of the SO's (alias o) pump ECs at this status (or "late:<status>"; none: all of them) — a card's figure. */
export function qcPumpQtySql(o: string, status?: string): string {
  return `(SELECT COALESCE(sum(${status ? ecPumpQtySql("s", o, status) : "COALESCE(s.quantity, 0)"}), 0)
             FROM order_items s WHERE s.order_id = ${o}.id AND ${PUMP("s")})`;
}

/** How many of the SO's (alias o) ECs are overdue — the Overdue card. */
export function qcOverdueEcCountSql(o: string): string {
  return `(SELECT count(*) FROM order_items s WHERE s.order_id = ${o}.id AND ${ecQcOverdueSql("s", o)})`;
}

/** The EC's (alias it) assembly — Assembled once all of its qty is, else Partially assembled — the words its chip shows. */
function ecAssemblySql(it: string): string {
  const done = `COALESCE((SELECT sum(qa.qty) FROM order_lot_assembly qa WHERE qa.item_id = ${it}.id AND qa.assembled_date IS NOT NULL), 0)`;
  return `(CASE WHEN COALESCE(${it}.quantity, 0) > 0 AND ${done} >= ${it}.quantity THEN 'Assembled'
                WHEN ${done} > 0 THEN 'Partially assembled' ELSE 'Pending' END)`;
}

/** The SO's (alias o) Open / Closed in SQL. */
export function soQcStateSql(o: string): string {
  return `(CASE WHEN EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = ${o}.id)
                 AND NOT EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = ${o}.id
                                   AND ${ecQcStatusSql("s", o)} <> ${lit(QC_SUBMITTED)})
                THEN 'Closed' ELSE 'Open' END)`;
}

/** The filter as a condition on an SO (alias o): one of its ECs at the status asked, the SO as asked. */
export function qcFilterSql(f: QcFilter, o = "o"): string {
  const parts: string[] = [];
  if (f.ec.length) {
    parts.push(`EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = ${o}.id AND ${inListNotHeld(ecQcStatusSql("s", o), f.ec, [], o, "quality")})`);
  }
  if (f.so.length) parts.push(inListNotHeld(soQcStateSql(o), f.so, [], o, "quality") /* a held SO is still Open */);
  if (f.due) parts.push(`${qcDuePumpsSql(o)} > 0`);
  if (f.late) parts.push(`EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = ${o}.id AND ${ecQcOverdueSql("s", o)})`);
  if (f.pump?.length) {
    parts.push(`EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = ${o}.id AND (${f.pump.map((st) => `${ecPumpQtySql("s", o, st)} > 0`).join(" OR ")}))`);
  }
  if (f.asm.length) {
    parts.push(`EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = ${o}.id AND ${ecAssemblySql("s")} IN (${f.asm.map(lit).join(", ")}))`);
  }
  if (f.tat?.length) parts.push(`(${f.tat.map((v) => qcTatSql(v as QcTatValue, o)).join(" OR ")})`);
  return parts.length ? parts.join(" AND ") : "TRUE";
}

/**
 * The day the lot's (alias rl, of EC it, its SO o) needed documents went in:
 * the last Submitted On (the day it was saved, for one given without). Read
 * only once they are all in (lotSubmittedSql).
 */
export function lotDocsDoneSql(rl: string, it: string, o: string): string {
  return `(SELECT max(COALESCE(dq.submitted_date, (dq.updated_at AT TIME ZONE 'Asia/Kolkata')::date)) FROM order_qc_doc_links dq
            WHERE dq.item_id = ${it}.id AND dq.lot_id = ${rl}.id AND ${givenSql("dq")} AND lower(dq.doc_type) IN ${neededSql(o)})`;
}

/** The SO's (alias o) pump lots (alias ql, its EC qi) aligned: Quality's clock runs on them. */
const tatLots = (o: string) => `FROM order_ready_lots ql JOIN order_items qi ON qi.id = ql.item_id
   WHERE qi.order_id = ${o}.id AND COALESCE(ql.qty, 0) > 0 AND ${PUMP("qi")} AND ${lotAlignedSql("ql")} IS NOT NULL`;

/** A lot (alias ql, its EC qi, SO o) at this TAT state. */
function qcTatLotSql(v: QcTatValue, o: string): string {
  const ready = lotAlignedSql("ql");
  const sub = lotSubmittedSql("ql", "qi", o);
  const done = lotDocsDoneSql("ql", "qi", o);
  const lateIn = `${workdaysBetweenSql(ready, done)} > ${QC_TAT_DAYS}`;
  const lateOpen = `${workdaysBetweenSql(ready, TODAY_IST)} > ${QC_TAT_DAYS}`;
  if (v === "met") return `${sub} AND NOT (${lateIn})`;
  if (v === "sent_late") return `${sub} AND ${lateIn}`;
  if (v === "reason_pending")
    return `${sub} AND ${lateIn} AND ${done} >= DATE ${lit(QC_TAT_REASON_FROM)} AND NULLIF(btrim(ql.qc_tat_reason), '') IS NULL`;
  if (v === "pending_late") return `NOT ${sub} AND ${lateOpen}`;
  return `NOT ${sub} AND NOT (${lateOpen})`;
}

/**
 * Quality's TAT on an SO (alias o): one of its lots at this state — Submitted
 * within 24h: its lots in, none of them late. Like Overdue, a held SO counts.
 */
export function qcTatSql(v: QcTatValue, o = "o"): string {
  if (v === "met") return `(EXISTS (SELECT 1 ${tatLots(o)} AND ${qcTatLotSql("met", o)}) AND NOT EXISTS (SELECT 1 ${tatLots(o)} AND ${qcTatLotSql("sent_late", o)}))`;
  return `EXISTS (SELECT 1 ${tatLots(o)} AND ${qcTatLotSql(v, o)})`;
}

/** How many of the SO's (alias o) lots are at this TAT state — a card's figure. */
export function qcTatLotCountSql(v: QcTatValue, o = "o"): string {
  return `(SELECT count(*) ${tatLots(o)} AND ${qcTatLotSql(v, o)})`;
}

/**
 * The pumps of the SO's (alias o) pump ECs aligned (or assembled, needing no
 * alignment) whose lot's documents are not all in: what Quality can upload
 * for now. `ecs`: how many ECs have such a lot instead.
 */
export function qcDuePumpsSql(o: string, ecs = false): string {
  const due = `FROM order_ready_lots dl WHERE dl.item_id = s.id AND COALESCE(dl.qty, 0) > 0
                  AND ${lotReadySql("dl")} IS NOT NULL AND NOT ${lotSubmittedSql("dl", "s", o)}`;
  return ecs
    ? `(SELECT count(*) FROM order_items s WHERE s.order_id = ${o}.id AND ${PUMP("s")} AND EXISTS (SELECT 1 ${due}))`
    : `(SELECT COALESCE(sum(dl.qty), 0) FROM order_items s JOIN order_ready_lots dl ON dl.item_id = s.id
         WHERE s.order_id = ${o}.id AND ${PUMP("s")} AND COALESCE(dl.qty, 0) > 0
           AND ${lotReadySql("dl")} IS NOT NULL AND NOT ${lotSubmittedSql("dl", "s", o)})`;
}

/** The SO (alias o) has an EC at this status. */
export function qcHasEcSql(o: string, status: string): string {
  return `EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = ${o}.id AND ${ecQcStatusSql("s", o)} = ${lit(status)})`;
}

/** The pumps of the SO's (alias o) ECs at this status — a card's figure. */
export function qcPumpCountSql(o: string, status: string): string {
  return `(SELECT COALESCE(sum(s.quantity), 0) FROM order_items s WHERE s.order_id = ${o}.id AND ${ecQcStatusSql("s", o)} = ${lit(status)})`;
}

/** How many of the SO's (alias o) ECs are at this status (all of them with none) — a card's figure. */
export function qcEcCountSql(o: string, status?: string): string {
  return `(SELECT count(*) FROM order_items s WHERE s.order_id = ${o}.id${
    status ? ` AND ${ecQcStatusSql("s", o)} = ${lit(status)}` : ""
  })`;
}
