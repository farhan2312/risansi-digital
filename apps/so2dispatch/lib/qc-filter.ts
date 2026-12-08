// Quality's queue filters: the SO's Open / Closed and each EC's documents
// status — the same words in the browser (qcDocsStatus) and in SQL here, so a
// filter matches what the table shows.

import { QC_AWAITING, QC_DOC_TYPES, QC_OVERDUE, QC_PARTIAL, QC_SUBMITTED, linksFromRows, qcDocsStatus, requiredQcDocs } from "@/lib/qc-docs";
import { inListNotHeld } from "@/lib/dept-status";

export const QC_SO_STATES = ["Open", "Closed"];
/**
 * An EC on Quality's page: Awaiting alignment until all of it is aligned;
 * then Pending, Partially submitted once some of its documents are in, Fully
 * submitted once all are; Overdue past the 24 hours they are due in.
 */
export const QC_EC_STATUSES = [QC_AWAITING, "Pending", QC_PARTIAL, QC_SUBMITTED, QC_OVERDUE];
/** How far Assembly has got with an EC Quality sees. */
export const QC_ASSEMBLY_STATES = ["Partially assembled", "Assembled"];

/** The URL params Quality's own filters live under. */
export const QC_FILTER_KEYS = { so: "qc_so", ec: "qc_ec", asm: "qc_asm" } as const;

export type QcFilter = { so: string[]; ec: string[]; asm: string[] };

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
  };
}

export function qcFilterActive(f: QcFilter): boolean {
  return f.so.length + f.ec.length + f.asm.length > 0;
}

type Row = Record<string, unknown>;

/** An EC's status as the table shows it: the server's (qc_status, ecQcStatusSql), else by its documents alone. */
export function ecQcStatus(r: Row): string {
  if (r.qc_status) return String(r.qc_status);
  return qcDocsStatus(requiredQcDocs(r), linksFromRows(r.qc_links)).label;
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

/**
 * The day a pump EC (alias it) is ready for Quality's PDI: its last lot's
 * alignment day (or assembly day, for a lot that needs no alignment), once
 * every one of its pumps is in a lot so done; null until then. Documents go
 * once per EC, after its last lot.
 */
export function qcReadySql(it: string): string {
  const done = `((rl.final_alignment = 'Yes' AND rl.alignment_date IS NOT NULL) OR (rl.final_alignment = 'No' AND rl.assembled_date IS NOT NULL))`;
  return `(SELECT CASE WHEN COALESCE(${it}.quantity, 0) > 0
                        AND COALESCE(sum(rl.qty) FILTER (WHERE ${done}), 0) >= ${it}.quantity
                   THEN max(CASE WHEN rl.final_alignment = 'Yes' THEN rl.alignment_date ELSE rl.assembled_date END) FILTER (WHERE ${done})
              END
             FROM order_ready_lots rl WHERE rl.item_id = ${it}.id AND COALESCE(rl.qty, 0) > 0)`;
}

/** The EC's Quality target: the day after it is ready for PDI (24 hours). */
export function qcTargetSql(it: string): string {
  return `(${qcReadySql(it)} + 1)`;
}

/** An EC's (alias it, its SO o) status in SQL — the twin of ecQcStatus. */
export function ecQcStatusSql(it: string, o: string): string {
  const total = `(SELECT count(*) FROM ${neededSql(o)} n)`;
  const done = `(SELECT count(DISTINCT lower(ql.doc_type)) FROM order_qc_doc_links ql
                  WHERE ql.item_id = ${it}.id AND (btrim(ql.link) ~* '^https?://' OR ql.submitted_date IS NOT NULL)
                    AND lower(ql.doc_type) IN ${neededSql(o)})`;
  const pump = `(${it}.item_type IN ('Pump', 'ROLB'))`;
  // Documents are mandatory where Quality is required: none named reads Pending.
  // A pump EC waits for its last lot's alignment; then 24 hours, then Overdue.
  // Some documents in (not all): Partially submitted, unless Overdue.
  const partial = `(CASE WHEN ${done} > 0 THEN ${lit(QC_PARTIAL)} ELSE 'Pending' END)`;
  return `(CASE WHEN ${total} > 0 AND ${done} >= ${total} THEN ${lit(QC_SUBMITTED)}
                WHEN NOT ${pump} THEN ${partial}
                WHEN ${qcReadySql(it)} IS NULL THEN ${lit(QC_AWAITING)}
                WHEN ${TODAY_IST} > ${qcTargetSql(it)} THEN ${lit(QC_OVERDUE)}
                ELSE ${partial} END)`;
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
  if (f.asm.length) {
    parts.push(`EXISTS (SELECT 1 FROM order_items s WHERE s.order_id = ${o}.id AND ${ecAssemblySql("s")} IN (${f.asm.map(lit).join(", ")}))`);
  }
  return parts.length ? parts.join(" AND ") : "TRUE";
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
