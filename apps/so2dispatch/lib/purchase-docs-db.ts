import "server-only";
import { query } from "@/lib/db";
import { drawingDocStatus, drawingVersions } from "@/lib/dept-view";
import { splitLinks } from "@/lib/doc-links";
import { docsForItems, purchaseDocsOf, type PurchaseDocState } from "@/lib/purchase-docs";

/**
 * Each EC's purchase documents as Drawing has them, one by one — status and
 * version, the latest version's SharePoint links and remarks — for
 * Purchase's SO view. ECs asking for none are left out.
 */
export async function listPurchaseDocStates(itemIds: string[]): Promise<Record<string, PurchaseDocState[]>> {
  if (itemIds.length === 0) return {};
  const res = await query<{ item_id: string; ec_link: string | null; purchase_docs_required: string | null; purchase_docs: string | null; revs: Record<string, unknown>[] }>(
    `SELECT it.id AS item_id, it.ec_link, it.purchase_docs_required, it.purchase_docs,
            COALESCE((SELECT jsonb_agg(to_jsonb(rv) ORDER BY rv.seq)
                        FROM order_drawing_revisions rv
                       WHERE rv.item_id = it.id AND rv.doc_type NOT IN ('GAD', 'Performance Curve')), '[]'::jsonb) AS revs
       FROM order_items it
      WHERE it.id = ANY($1)
        AND lower(COALESCE(it.purchase_docs_required, '')) = 'yes'`,
    [itemIds]
  );
  const out: Record<string, PurchaseDocState[]> = {};
  for (const r of res.rows) {
    const docs = purchaseDocsOf(r);
    if (docs.length === 0) continue;
    out[r.item_id] = docs.map((doc) => {
      const st = drawingDocStatus(r.revs, doc, undefined, r.ec_link);
      const last = drawingVersions(r.revs, doc).at(-1);
      return {
        doc,
        label: st.label,
        tone: st.tone,
        version: st.version,
        links: splitLinks(String(last?.doc_link ?? "")),
        remarks: String(last?.remarks ?? ""),
      };
    });
  }
  return out;
}

/** An EC's BOI items by name ("Others" by what was typed), in the order they were listed. */
export async function boiItemNames(itemId: string): Promise<string[]> {
  const r = await query<{ name: string }>(
    `SELECT CASE WHEN b.boi_item = 'Others' THEN COALESCE(NULLIF(btrim(b.boi_item_other), ''), 'Others') ELSE btrim(b.boi_item) END AS name
       FROM order_boi_items b WHERE b.item_id = $1 AND NULLIF(btrim(b.boi_item), '') IS NOT NULL
      ORDER BY b.created_at, b.id`,
    [itemId]
  );
  return r.rows.map((x) => x.name);
}

/** The purchase documents an EC may ask for: two for each of its BOI items. */
export async function purchaseDocOptions(itemId: string): Promise<string[]> {
  return docsForItems(await boiItemNames(itemId));
}
