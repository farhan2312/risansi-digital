// Purchase documents: what a pump EC's bought-out items need sent to the
// client for approval. Each EC says whether it needs any and which
// (order_items.purchase_docs_required / purchase_docs) — Central Visibility
// sets them, Drawing can too. The choices are the EC's own BOI items, two
// documents each: "<item> Datasheet" and "<item> Drawing" (Motor → Motor
// Datasheet, Motor Drawing). Drawing keeps each document in its own versions
// — rows of order_drawing_revisions with doc_type the document's name — and
// records the client's answer (Approved / Resubmit) with SharePoint links and
// remarks. Purchase sees where each stands.

/** The two documents each bought-out item can need. */
export const PURCHASE_DOC_KINDS = ["Datasheet", "Drawing"] as const;
/** A purchase document's name: "Motor Datasheet". */
export type PurchaseDocType = string;
/** Chosen before the documents followed the BOI items: still read where saved. */
const LEGACY_DOCS = ["Special Drawing"];
/** Names a purchase document never takes: Drawing's own documents and tabs. */
const RESERVED = ["GAD", "Performance Curve", "Part Drawing"];

/** A bought-out item's documents, in order: its Datasheet, then its Drawing (no comma in a name: the list is comma separated). */
export function docsForItem(item: string): string[] {
  const name = item.replace(/,/g, " ").replace(/\s+/g, " ").trim();
  return name ? PURCHASE_DOC_KINDS.map((k) => `${name} ${k}`) : [];
}

/** The documents an EC's BOI items offer, each item once, in the items' order. */
export function docsForItems(items: string[]): string[] {
  return [...new Set(items.flatMap(docsForItem))];
}

/** Whether a document name is a purchase document (not GAD, Performance Curve or Part Drawing). */
export function isPurchaseDoc(value: unknown): value is PurchaseDocType {
  const s = String(value ?? "").trim();
  if (!s || s.length > 160 || RESERVED.includes(s)) return false;
  return LEGACY_DOCS.includes(s) || / (Datasheet|Drawing)$/.test(s);
}

/** The purchase documents an EC asks for: none unless its Purchase Docs Required is Yes. */
export function purchaseDocsOf(ec: Record<string, unknown>): PurchaseDocType[] {
  if (String(ec.purchase_docs_required ?? "").trim().toLowerCase() !== "yes") return [];
  return [
    ...new Set(
      String(ec.purchase_docs ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter(isPurchaseDoc)
    ),
  ];
}

/** Every purchase document any of these ECs asks for, first seen first. */
export function purchaseDocsOfAll(ecs: Record<string, unknown>[]): PurchaseDocType[] {
  return [...new Set(ecs.flatMap((e) => purchaseDocsOf(e)))];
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
