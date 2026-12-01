// Purchase documents: what a pump EC's bought-out items need sent to the
// client for approval. Each EC says whether it needs any and which
// (order_items.purchase_docs_required / purchase_docs) — Central Visibility
// sets them, Drawing can too. Drawing keeps each document in its own versions
// — rows of order_drawing_revisions with doc_type the document's name — and
// records the client's answer (Approved / Resubmit) with SharePoint links and
// remarks. Purchase sees where each stands.

/** The documents an EC can ask for. */
export const PURCHASE_DOC_TYPES = ["Special Drawing", "Motor Datasheet"] as const;
export type PurchaseDocType = (typeof PURCHASE_DOC_TYPES)[number];

export function isPurchaseDoc(value: unknown): value is PurchaseDocType {
  return (PURCHASE_DOC_TYPES as readonly string[]).includes(String(value ?? ""));
}

/** The purchase documents an EC asks for: none unless its Purchase Docs Required is Yes. */
export function purchaseDocsOf(ec: Record<string, unknown>): PurchaseDocType[] {
  if (String(ec.purchase_docs_required ?? "").trim().toLowerCase() !== "yes") return [];
  const picked = String(ec.purchase_docs ?? "")
    .split(",")
    .map((v) => v.trim());
  return PURCHASE_DOC_TYPES.filter((d) => picked.includes(d));
}

/** Every purchase document any of these ECs asks for, in the list's order. */
export function purchaseDocsOfAll(ecs: Record<string, unknown>[]): PurchaseDocType[] {
  const all = new Set(ecs.flatMap((e) => purchaseDocsOf(e)));
  return PURCHASE_DOC_TYPES.filter((d) => all.has(d));
}

/** One of an EC's purchase documents, as Purchase sees it: Drawing's status, version, links and remarks. */
export type PurchaseDocState = {
  doc: string;
  label: string;
  tone: "done" | "part" | "pending" | "rework" | "awaited";
  version: number;
  links: string[];
  remarks: string;
};
