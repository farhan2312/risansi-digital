// A QAP SO: Quality required, its QC Documents anything but Test Report
// alone. Central Visibility picks which of the two documents it needs — the
// client-approved QAP, the technical datasheet, or both (both until it picks)
// — and gives them as SharePoint links; the SO is pending with Central until
// those are in. Quality reads them, the SO tagged QAP in red (some of its
// documents come before assembly). Shared by the browser and the server.

import { requiredQcDocs } from "@/lib/qc-docs";

export const QAP_KINDS = ["QAP", "Technical Datasheet"] as const;
export type QapKind = (typeof QAP_KINDS)[number];

/** What each document is, as Central and Quality read it. */
export const QAP_KIND_LABEL: Record<QapKind, string> = {
  QAP: "Client-approved QAP",
  "Technical Datasheet": "Technical Datasheet",
};

export function isQapKind(v: string): v is QapKind {
  return (QAP_KINDS as readonly string[]).includes(v);
}

/** The SO (or an EC row carrying its SO's columns) needs a QAP: Quality required, its documents not Test Report alone. */
export function isQapSo(order: Record<string, unknown>): boolean {
  if (String(order.qc_required ?? "") !== "Yes") return false;
  const docs = requiredQcDocs(order);
  return !(docs.length === 1 && docs[0] === "Test Report");
}

/** orders.qap_required_kinds when Central ticked neither document: the SO needs no QAP. */
export const QAP_NONE = "None";

/** Central ticked neither document: the SO needs no QAP. */
export const qapNotNeeded = (v: unknown) => String(v ?? "").trim() === QAP_NONE;

/** The documents Central picked for the SO (orders.qap_required_kinds); both until it picks; none when it ticked neither. */
export function qapRequiredKinds(v: unknown): QapKind[] {
  if (qapNotNeeded(v)) return [];
  const picked = String(v ?? "").split(",").map((s) => s.trim()).filter(isQapKind);
  return picked.length ? QAP_KINDS.filter((k) => picked.includes(k)) : [...QAP_KINDS];
}

/** Of the documents it needs (`required`, orders.qap_required_kinds), those not in yet (`kinds`: the kinds it has a link for). */
export function qapMissing(kinds: unknown, required?: unknown): QapKind[] {
  const have = Array.isArray(kinds) ? kinds.map(String) : [];
  return qapRequiredKinds(required).filter((k) => !have.includes(k));
}

/** The SO (alias o) is a QAP SO, in SQL — the twin of isQapSo. */
export function qapSoSql(o: string): string {
  return `(COALESCE(${o}.qc_required, '') = 'Yes'
           AND lower(regexp_replace(COALESCE(${o}.qc_documents, ''), '[[:space:]]', '', 'g')) <> 'testreport')`;
}

/**
 * A QAP SO (alias o), still open (not fully dispatched, cancelled or
 * diverted), without a link for each document it needs: pending with Central.
 * Central ticking neither document means no QAP: never pending.
 */
export function qapPendingSql(o: string): string {
  return `(${qapSoSql(o)}
           AND COALESCE(btrim(${o}.qap_required_kinds), '') <> '${QAP_NONE}'
           AND COALESCE(${o}.dispatch_status, '') <> 'Fully dispatch'
           AND COALESCE(${o}.status_override, '') NOT IN ('Cancelled by client', 'Diverted')
           AND EXISTS (SELECT 1 FROM unnest(string_to_array(COALESCE(NULLIF(btrim(${o}.qap_required_kinds), ''), '${QAP_KINDS.join(",")}'), ',')) k
                        WHERE NOT EXISTS (SELECT 1 FROM order_qap_links ql
                                           WHERE ql.order_id = ${o}.id AND ql.kind = btrim(k) AND btrim(ql.link) <> '')))`;
}
