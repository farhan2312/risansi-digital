// Purchase documents: what an SO's bought-out items need sent to the client
// for approval (Document Required → Purchase Docs Required = Yes, then which).
// Drawing sends them all at once, as one document kept in versions on every
// pump EC — rows of order_drawing_revisions with doc_type "Purchase Docs" —
// and records the client's answer (Approved / Resubmit) with SharePoint links
// and remarks. Purchase sees where they stand on its SO view.

/** The documents an SO can ask for. */
export const PURCHASE_DOC_TYPES = ["Special Drawing", "Motor Datasheet"] as const;

/** The one document Drawing keeps them as, sent together. */
export const PURCHASE_DOCS = "Purchase Docs" as const;
export type PurchaseDocsKind = typeof PURCHASE_DOCS;

export function isPurchaseDoc(value: unknown): value is PurchaseDocsKind {
  return String(value ?? "") === PURCHASE_DOCS;
}

/** The purchase documents an SO asks for: none unless Purchase Docs Required is Yes. */
export function purchaseDocsOf(order: Record<string, unknown>): string[] {
  if (String(order.purchase_docs_required ?? "").trim().toLowerCase() !== "yes") return [];
  const picked = String(order.purchase_docs ?? "")
    .split(",")
    .map((v) => v.trim());
  return PURCHASE_DOC_TYPES.filter((d) => picked.includes(d));
}

/** An EC's purchase documents, as Purchase sees them: which, and where they stand together. */
export type PurchaseDocState = {
  docs: string[];
  label: string;
  tone: "done" | "part" | "pending" | "rework" | "awaited";
  version: number;
  links: string[];
  remarks: string;
};
