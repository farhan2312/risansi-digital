import "server-only";
import { query } from "@/lib/db";
import { drawingDocStatus, drawingVersions } from "@/lib/dept-view";
import { splitLinks } from "@/lib/doc-links";
import { PURCHASE_DOC_TYPES, purchaseDocsOf, type PurchaseDocState } from "@/lib/purchase-docs";

/**
 * Each EC's purchase documents as Drawing has them — status, version, the
 * latest version's SharePoint links and remarks — for Purchase's SO view.
 * ECs whose SO asks for none are left out.
 */
export async function listPurchaseDocStates(itemIds: string[]): Promise<Record<string, PurchaseDocState[]>> {
  if (itemIds.length === 0) return {};
  const res = await query<{ item_id: string; ec_link: string | null; purchase_docs_required: string | null; purchase_docs: string | null; revs: Record<string, unknown>[] }>(
    `SELECT it.id AS item_id, it.ec_link, o.purchase_docs_required, o.purchase_docs,
            COALESCE((SELECT jsonb_agg(to_jsonb(rv) ORDER BY rv.seq)
                        FROM order_drawing_revisions rv
                       WHERE rv.item_id = it.id AND rv.doc_type = ANY($2)), '[]'::jsonb) AS revs
       FROM order_items it
       JOIN orders o ON o.id = it.order_id
      WHERE it.id = ANY($1)
        AND lower(COALESCE(o.purchase_docs_required, '')) = 'yes'`,
    [itemIds, [...PURCHASE_DOC_TYPES]]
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
