// Purchase documents: what an SO's bought-out items need sent to the client
// for approval (Document Required → Purchase Docs Required = Yes, then which).
// Drawing keeps each as versions on every pump EC — rows of
// order_drawing_revisions with that doc_type — sends them, records the
// client's answer (Approved / Resubmit) with SharePoint links and remarks.
// Purchase sees where each stands on its SO view.

export const PURCHASE_DOC_TYPES = ["Special Drawing", "Motor Datasheet"] as const;
export type PurchaseDocType = (typeof PURCHASE_DOC_TYPES)[number];

export function isPurchaseDoc(value: unknown): value is PurchaseDocType {
  return (PURCHASE_DOC_TYPES as readonly string[]).includes(String(value ?? ""));
}

/** The purchase documents an SO asks for: none unless Purchase Docs Required is Yes. */
export function purchaseDocsOf(order: Record<string, unknown>): PurchaseDocType[] {
  if (String(order.purchase_docs_required ?? "").trim().toLowerCase() !== "yes") return [];
  const picked = String(order.purchase_docs ?? "")
    .split(",")
    .map((v) => v.trim());
  return PURCHASE_DOC_TYPES.filter((d) => picked.includes(d));
}

/** One purchase document on an EC, as Purchase sees it. */
export type PurchaseDocState = {
  doc: PurchaseDocType;
  label: string;
  tone: "done" | "part" | "pending" | "rework" | "awaited";
  version: number;
  links: string[];
  remarks: string;
};
