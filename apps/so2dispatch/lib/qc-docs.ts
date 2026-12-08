// Quality's documents: the SO says which it needs (MTC, IIR, Dimensional
// Report — each Yes / No on the order), and Quality gives each one per EC as
// SharePoint links with the day it was submitted. Shared by the browser and
// the server.

import { isWebLink, splitLinks } from "@/lib/doc-links";

// (QAP is not one of them: Central gives a QAP SO's documents, lib/qap.)
// PDI is a Quality No SO's one document — never named on the order.
export const QC_DOC_TYPES = ["MTC", "IIR", "Dimensional Report", "Test Report", "Photos", "PDI"] as const;
export type QcDocType = (typeof QC_DOC_TYPES)[number];

type Row = Record<string, unknown>;

/**
 * The documents an SO (or an EC row carrying its SO's columns) needs: its QC
 * Documents; with Quality not required (a row that carries qc_required), its PDI.
 */
export function requiredQcDocs(order: Row): QcDocType[] {
  if (order.qc_required !== undefined && String(order.qc_required ?? "") !== "Yes") return ["PDI"];
  const picked = String(order.qc_documents ?? "").split(",").map((v) => v.trim().toLowerCase());
  return QC_DOC_TYPES.filter((d) => d !== "PDI" && picked.includes(d.toLowerCase()));
}

/** One document's links (lot_id: the pump EC's lot it is for; "" for the whole EC). */
export type QcLink = { doc_type: string; link: string; submitted_date: string; remarks: string; lot_id?: string };

export function linksFromRows(rows: unknown): QcLink[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => {
    const x = (r ?? {}) as Row;
    return {
      doc_type: String(x.doc_type ?? ""),
      link: String(x.link ?? ""),
      submitted_date: String(x.submitted_date ?? "").slice(0, 10),
      remarks: String(x.remarks ?? ""),
      lot_id: String(x.lot_id ?? ""),
    };
  });
}

/** A document counts once it is in: its link given, or the day it was submitted (a link is not a must). */
export const given = (l: QcLink | undefined) =>
  !!l && (/^https?:\/\//i.test(l.link.trim()) || !!l.submitted_date.trim());

export type QcTone = "done" | "part" | "pending" | "na" | "late";

/**
 * A pump EC Quality has nothing to inspect yet: not all of it aligned (or,
 * where a lot needs no alignment, assembled). Its documents go once, after
 * its last lot.
 */
export const QC_AWAITING = "Awaiting alignment";
/** Aligned, documents not all in, more than 24 hours on: past its Quality target. */
export const QC_OVERDUE = "Overdue";
/** Some of its documents in, not all. */
export const QC_PARTIAL = "Partially submitted";
/** Every document it needs in. */
export const QC_SUBMITTED = "Fully submitted";

/** An EC's Quality status as a chip's tone. */
export function qcStatusTone(label: string): QcTone {
  if (label === QC_SUBMITTED) return "done";
  if (label === QC_PARTIAL) return "part";
  if (label === QC_OVERDUE) return "late";
  if (label === QC_AWAITING) return "na";
  return "pending";
}

/**
 * Where an EC's documents stand, by the documents alone: Fully submitted once
 * every needed one is in, Partially submitted between, else Pending. (The
 * EC's status on Quality's page also reads its alignment: qc-filter.)
 */
export function qcDocsStatus(required: QcDocType[], links: QcLink[]): { label: string; tone: QcTone; done: number; total: number } {
  const total = required.length;
  const done = required.filter((d) => given(links.find((l) => l.doc_type === d))).length;
  if (total > 0 && done === total) return { label: QC_SUBMITTED, tone: "done", done, total };
  if (done > 0) return { label: QC_PARTIAL, tone: "part", done, total };
  return { label: "Pending", tone: "pending", done, total };
}

/** The links, one on each line, or "" — every link Quality gives must be a web address. */
export function cleanLink(v: unknown): string {
  const links = splitLinks(v);
  return links.every(isWebLink) ? links.map((l) => l.slice(0, 2000)).join("\n") : "";
}
