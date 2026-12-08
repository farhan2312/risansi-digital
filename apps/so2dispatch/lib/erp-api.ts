import "server-only";
// The ERP API's data: one SO as the Order details pop-up has it — its own
// fields, its payment terms and its ECs (lib/erp-fields). Read only.

import { query } from "@/lib/db";
import { ERP_API_VERSION, ERP_BOI_FIELDS, ERP_EC_FIELDS, ERP_SO_FIELDS, ERP_TERM_FIELDS, erpPick } from "@/lib/erp-fields";

type Row = Record<string, unknown>;

export type ErpOrderResult =
  | { ok: true; body: { api_version: string; order: Row } }
  | { ok: false; status: 400 | 404 | 409; error: string };

/** An SO found by its SO No. or by one of its EC Nos. (case and outer spaces ignored). */
export async function getErpOrder(by: { soNo?: string | null; ecNo?: string | null }): Promise<ErpOrderResult> {
  const soNo = String(by.soNo ?? "").trim();
  const ecNo = String(by.ecNo ?? "").trim();
  if (!soNo && !ecNo) return { ok: false, status: 400, error: "Give so_no or ec_no." };
  if (soNo.length > 100 || ecNo.length > 100) return { ok: false, status: 400, error: "so_no / ec_no is too long." };

  const found = await query<{ id: string }>(
    soNo
      ? `SELECT o.id FROM orders o WHERE upper(btrim(o.so_no)) = upper($1) ORDER BY o.sl_no`
      : `SELECT DISTINCT o.id, o.sl_no FROM orders o JOIN order_items it ON it.order_id = o.id
          WHERE upper(btrim(it.ec_no)) = upper($1) ORDER BY o.sl_no`,
    [soNo || ecNo]
  );
  if (found.rows.length === 0) return { ok: false, status: 404, error: soNo ? `No SO ${soNo}.` : `No EC ${ecNo}.` };
  if (found.rows.length > 1) {
    return { ok: false, status: 409, error: `${found.rows.length} SOs match ${soNo || ecNo}; ask the portal team to correct the duplicate.` };
  }
  const id = found.rows[0].id;

  const [so, terms, ecs, bois] = await Promise.all([
    query<{ o: Row }>(`SELECT to_jsonb(o) AS o FROM orders o WHERE o.id = $1`, [id]),
    query<{ t: Row }>(`SELECT to_jsonb(t) AS t FROM order_payment_terms t WHERE t.order_id = $1 ORDER BY t.seq`, [id]),
    query<{ it: Row }>(`SELECT to_jsonb(it) AS it FROM order_items it WHERE it.order_id = $1 ORDER BY it.seq`, [id]),
    query<{ item_id: string; b: Row }>(
      `SELECT b.item_id, to_jsonb(b) AS b FROM order_boi_items b JOIN order_items it ON it.id = b.item_id
        WHERE it.order_id = $1 ORDER BY b.created_at, b.id`,
      [id]
    ),
  ]);
  // Each EC's BOI items, in the order they were added.
  const boiOf = (ecId: unknown) =>
    bois.rows.filter((r) => r.item_id === ecId).map((r, i) => erpPick(ERP_BOI_FIELDS, { ...r.b, seq: i + 1 }));
  const order = so.rows[0]?.o;
  if (!order) return { ok: false, status: 404, error: "SO not found." };
  return {
    ok: true,
    body: {
      api_version: ERP_API_VERSION,
      order: {
        ...erpPick(ERP_SO_FIELDS, order),
        // seq: the line's place on the SO, 1, 2, 3…
        payment_terms: terms.rows.map((r, i) => erpPick(ERP_TERM_FIELDS, { ...r.t, seq: i + 1 })),
        ecs: ecs.rows.map((r, i) => ({ ...erpPick(ERP_EC_FIELDS, { ...r.it, seq: i + 1 }), boi_items: boiOf(r.it.id) })),
      },
    },
  };
}
