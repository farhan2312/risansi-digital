import "server-only";
// The ERP API's data: an SO as the Order details pop-up has it — its own
// fields, its payment terms and its ECs (lib/erp-fields). Read only.

import { query, withTransaction } from "@/lib/db";
import { ERP_API_VERSION, ERP_BOI_FIELDS, ERP_EC_FIELDS, ERP_SO_FIELDS, ERP_TERM_FIELDS, erpPick, erpTrackedColumns } from "@/lib/erp-fields";

type Row = Record<string, unknown>;

export type ErpOrderResult =
  | { ok: true; body: { api_version: string; order: Row } }
  | { ok: false; status: 400 | 404 | 409; error: string };

let columnsSynced: Promise<void> | null = null;

/**
 * Keeps the DB's erp_api_columns (what its triggers watch to stamp
 * orders.erp_changed_at) the same as the fields the API gives — once per
 * server start, so a field added in a release is watched from its first call.
 */
export function syncErpColumns(): Promise<void> {
  columnsSynced ??= (async () => {
    const want = erpTrackedColumns();
    const have = await query<{ tbl: string; col: string }>(`SELECT tbl, col FROM erp_api_columns`);
    const key = (t: string, c: string) => `${t}.${c}`;
    const haveSet = new Set(have.rows.map((r) => key(r.tbl, r.col)));
    if (have.rows.length === want.length && want.every(([t, c]) => haveSet.has(key(t, c)))) return;
    await withTransaction(async (c) => {
      await c.query(`DELETE FROM erp_api_columns`);
      await c.query(`INSERT INTO erp_api_columns (tbl, col) SELECT * FROM unnest($1::text[], $2::text[])`, [
        want.map((w) => w[0]),
        want.map((w) => w[1]),
      ]);
    });
  })().catch((e) => {
    columnsSynced = null;
    throw e;
  });
  return columnsSynced;
}

/** SOs in a day's list, per page. */
export const ERP_PAGE_SIZE = 50;

/** The SOs, each with its payment terms and ECs (and their BOI items), in the order of the ids given. */
async function erpOrders(ids: string[]): Promise<Row[]> {
  if (ids.length === 0) return [];
  const [sos, terms, ecs, bois] = await Promise.all([
    query<{ o: Row }>(`SELECT to_jsonb(o) AS o FROM orders o WHERE o.id = ANY($1::uuid[])`, [ids]),
    query<{ t: Row }>(`SELECT to_jsonb(t) AS t FROM order_payment_terms t WHERE t.order_id = ANY($1::uuid[]) ORDER BY t.seq`, [ids]),
    query<{ it: Row }>(`SELECT to_jsonb(it) AS it FROM order_items it WHERE it.order_id = ANY($1::uuid[]) ORDER BY it.seq`, [ids]),
    query<{ item_id: string; b: Row }>(
      `SELECT b.item_id, to_jsonb(b) AS b FROM order_boi_items b JOIN order_items it ON it.id = b.item_id
        WHERE it.order_id = ANY($1::uuid[]) ORDER BY b.created_at, b.id`,
      [ids]
    ),
  ]);
  // updated_at: the last change to a field given here (not department work).
  const byId = new Map(sos.rows.map((r) => [String(r.o.id), { ...r.o, updated_at: r.o.erp_changed_at ?? r.o.updated_at }]));
  return ids.flatMap((id) => {
    const order = byId.get(id);
    if (!order) return [];
    // seq: the line's place on the SO (an EC's BOI items: on the EC), 1, 2, 3…
    const boiOf = (ecId: unknown) =>
      bois.rows.filter((r) => r.item_id === ecId).map((r, i) => erpPick(ERP_BOI_FIELDS, { ...r.b, seq: i + 1 }));
    return [
      {
        ...erpPick(ERP_SO_FIELDS, order),
        payment_terms: terms.rows.filter((r) => r.t.order_id === id).map((r, i) => erpPick(ERP_TERM_FIELDS, { ...r.t, seq: i + 1 })),
        ecs: ecs.rows
          .filter((r) => r.it.order_id === id)
          .map((r, i) => ({ ...erpPick(ERP_EC_FIELDS, { ...r.it, seq: i + 1 }), boi_items: boiOf(r.it.id) })),
      },
    ];
  });
}

/** An SO found by its SO No. or by one of its EC Nos. (case and outer spaces ignored). */
export async function getErpOrder(by: { soNo?: string | null; ecNo?: string | null }): Promise<ErpOrderResult> {
  const soNo = String(by.soNo ?? "").trim();
  const ecNo = String(by.ecNo ?? "").trim();
  if (!soNo && !ecNo) return { ok: false, status: 400, error: "Give so_no, ec_no, created_on or updated_on." };
  if (soNo.length > 100 || ecNo.length > 100) return { ok: false, status: 400, error: "so_no / ec_no is too long." };
  await syncErpColumns();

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
  const [order] = await erpOrders([found.rows[0].id]);
  if (!order) return { ok: false, status: 404, error: "SO not found." };
  return { ok: true, body: { api_version: ERP_API_VERSION, order } };
}

export type ErpDayResult =
  | {
      ok: true;
      body: {
        api_version: string;
        created_on?: string;
        updated_on?: string;
        page: number;
        per_page: number;
        total: number;
        next_page: number | null;
        orders: Row[];
      };
    }
  | { ok: false; status: 400; error: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A day's SOs (India time), each in full: those created in the portal that
 * day, or those whose latest change to a field given here — the SO's, an
 * EC's, a payment term's or a BOI item's (orders.erp_changed_at, stamped by
 * DB triggers) — was that day, or that were made that day. Department work
 * does not count. By Sl. No.
 */
export async function getErpOrdersForDay(by: { kind: "created" | "updated"; day: string; page?: string | null }): Promise<ErpDayResult> {
  const name = `${by.kind}_on`;
  const day = by.day.trim();
  const valid = DAY.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day);
  if (!valid) return { ok: false, status: 400, error: `${name} must be a date as YYYY-MM-DD.` };
  const pageRaw = String(by.page ?? "").trim() || "1";
  if (!/^\d{1,6}$/.test(pageRaw) || Number(pageRaw) < 1) return { ok: false, status: 400, error: "page must be 1 or more." };
  const page = Number(pageRaw);
  await syncErpColumns();

  // The day's start and end, India time.
  const inDay = (col: string) =>
    `(${col} >= ($1::date::timestamp AT TIME ZONE 'Asia/Kolkata') AND ${col} < (($1::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))`;
  const where =
    by.kind === "created"
      ? inDay("o.created_at")
      : `(${inDay("o.created_at")} OR ${inDay("o.erp_changed_at")})`;
  const found = await query<{ id: string; total: string }>(
    `SELECT o.id, count(*) OVER () AS total FROM orders o WHERE ${where}
      ORDER BY o.sl_no, o.id LIMIT ${ERP_PAGE_SIZE} OFFSET ${(page - 1) * ERP_PAGE_SIZE}`,
    [day]
  );
  // Past the last page there are no rows to carry the count; count again.
  const total = found.rows[0]
    ? Number(found.rows[0].total)
    : Number((await query<{ n: string }>(`SELECT count(*) AS n FROM orders o WHERE ${where}`, [day])).rows[0]?.n ?? 0);
  const orders = await erpOrders(found.rows.map((r) => r.id));
  return {
    ok: true,
    body: {
      api_version: ERP_API_VERSION,
      [name]: day,
      page,
      per_page: ERP_PAGE_SIZE,
      total,
      next_page: page * ERP_PAGE_SIZE < total ? page + 1 : null,
      orders,
    },
  };
}
