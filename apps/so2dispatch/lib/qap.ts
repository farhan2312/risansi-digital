// A QAP SO: its QC Documents name QAP. Central Visibility gives two
// documents for it as SharePoint links — the client-approved QAP and the
// technical datasheet — and it is pending with Central until both are in; Quality reads them, the SO tagged
// QAP in red (some of its documents come before assembly). Shared by the
// browser and the server.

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

/** The SO (or an EC row carrying its SO's columns) needs a QAP: Quality required, QAP among its QC Documents. */
export function isQapSo(order: Record<string, unknown>): boolean {
  if (order.qc_required !== undefined && String(order.qc_required ?? "") !== "Yes") return false;
  return requiredQcDocs(order).includes("QAP");
}

/** Of the two documents, those not in yet (`kinds`: the kinds it has a link for). */
export function qapMissing(kinds: unknown): QapKind[] {
  const have = Array.isArray(kinds) ? kinds.map(String) : [];
  return QAP_KINDS.filter((k) => !have.includes(k));
}

/** The SO (alias o) is a QAP SO, in SQL — the twin of isQapSo. */
export function qapSoSql(o: string): string {
  return `(COALESCE(${o}.qc_required, '') = 'Yes'
           AND 'qap' IN (SELECT lower(btrim(x)) FROM unnest(string_to_array(COALESCE(${o}.qc_documents, ''), ',')) x))`;
}

/** A QAP SO (alias o) without both its links: pending with Central. */
export function qapPendingSql(o: string): string {
  return `(${qapSoSql(o)} AND (SELECT count(*) FROM order_qap_links ql WHERE ql.order_id = ${o}.id AND btrim(ql.link) <> '') < ${QAP_KINDS.length})`;
}
