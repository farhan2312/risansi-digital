import "server-only";
// Amendment requests (lib/amendments-shared for the rules). One request is
// one order_amendments row, posted in the requester's chat with each side it
// goes to (Order Making, Planning) as a message of kind 'amendment' pointing at
// it. Its text is edited in every copy at once; it is never deleted, so the
// Amendments report stays whole. Order Making PO (or Admin) marks it Done or
// Rejected, with a remark.

import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { chatLane } from "@/lib/roles";
import { amendmentLabel, type AmendmentStatus } from "@/lib/amendments-shared";

const ISO = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;

/** The chat sides one copy of a request sits between: as order_messages stores them. */
export type CopySides = { deptRole: string; toRole: string | null };

/**
 * Make a request: the row, and one chat copy per recipient (each in the
 * sender's chat with it). The ECs named must be the SO's; their numbers are
 * kept as they are now. Returns the request's id and its EC Nos.
 */
export async function createAmendment(input: {
  orderId: string;
  itemIds: string[];
  body: string;
  user: { id: string; full_name: string; role: string };
  side: string;
  sentTo: string[];
  copies: CopySides[];
}): Promise<{ id: string; ecNos: string[] }> {
  return withTransaction(async (c) => {
    const ecs = input.itemIds.length
      ? (
          await c.query<{ id: string; ec_no: string | null }>(
            `SELECT id::text, ec_no FROM order_items WHERE order_id = $1 AND id = ANY($2::uuid[]) ORDER BY seq`,
            [input.orderId, input.itemIds]
          )
        ).rows
      : [];
    if (ecs.length !== input.itemIds.length) throw new AmendmentError("An EC picked is not on this SO.");
    const ecNos = ecs.map((e) => e.ec_no?.trim() || "EC");
    const a = await c.query<{ id: string }>(
      `INSERT INTO order_amendments (order_id, item_ids, ec_nos, body, requested_by, requested_by_name, requested_role, requested_side, sent_to)
       VALUES ($1, $2::uuid[], $3::text[], $4, $5, $6, $7, $8, $9::text[]) RETURNING id::text`,
      [input.orderId, ecs.map((e) => e.id), ecNos, input.body, input.user.id, input.user.full_name, input.user.role, input.side, input.sentTo]
    );
    const id = a.rows[0].id;
    for (const s of input.copies) {
      await c.query(
        `INSERT INTO order_messages (order_id, dept_role, to_role, author_id, author_name, author_role, body, kind, amendment_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'amendment', $8)`,
        [input.orderId, s.deptRole, s.toRole, input.user.id, input.user.full_name, input.user.role, input.body, id]
      );
    }
    return { id, ecNos };
  });
}

/** A request's own facts, for checks. */
export async function getAmendment(id: string): Promise<{
  id: string;
  order_id: string;
  body: string;
  status: AmendmentStatus;
  requested_by: string | null;
  requested_by_name: string;
  requested_side: string;
  ec_nos: string[];
} | null> {
  const r = await query<{
    id: string;
    order_id: string;
    body: string;
    status: AmendmentStatus;
    requested_by: string | null;
    requested_by_name: string;
    requested_side: string;
    ec_nos: string[];
  }>(
    `SELECT id::text, order_id::text, body, status, requested_by::text, requested_by_name, requested_side, ec_nos
       FROM order_amendments WHERE id = $1`,
    [id]
  );
  return r.rows[0] ?? null;
}

/** The request a chat message is a copy of, if any. */
export async function amendmentOfMessage(messageId: string): Promise<string | null> {
  const r = await query<{ a: string | null }>(`SELECT amendment_id::text AS a FROM order_messages WHERE id = $1`, [messageId]);
  return r.rows[0]?.a ?? null;
}

/** Its requester changes its text — in the request and every copy — while it is Open. Null when not theirs or no longer Open. */
export async function editAmendment(id: string, authorId: string, body: string): Promise<{ was: string } | null> {
  return withTransaction(async (c) => {
    const r = await c.query<{ was: string }>(
      `UPDATE order_amendments a SET body = $3, edited_at = now()
         FROM (SELECT id, body FROM order_amendments WHERE id = $1 FOR UPDATE) old
        WHERE a.id = old.id AND a.requested_by = $2 AND a.status = 'Open'
        RETURNING old.body AS was`,
      [id, authorId, body]
    );
    if (!r.rows[0]) return null;
    await c.query(`UPDATE order_messages SET body = $2, edited_at = now() WHERE amendment_id = $1`, [id, body]);
    return r.rows[0];
  });
}

/** Mark a request Done or Rejected (with a remark), or back to Open. */
export async function decideAmendment(
  id: string,
  status: AmendmentStatus,
  remark: string,
  user: { id: string; full_name: string }
): Promise<{ was: AmendmentStatus } | null> {
  const r = await query<{ was: AmendmentStatus }>(
    `UPDATE order_amendments a
        SET status = $2, status_remark = NULLIF($3, ''),
            status_by = CASE WHEN $2 = 'Open' THEN NULL ELSE $4::uuid END,
            status_by_name = CASE WHEN $2 = 'Open' THEN NULL ELSE $5 END,
            status_at = now()
       FROM (SELECT id, status FROM order_amendments WHERE id = $1 FOR UPDATE) old
      WHERE a.id = old.id
      RETURNING old.status AS was`,
    [id, status, remark, user.id, user.full_name]
  );
  return r.rows[0] ?? null;
}

/** One request, as the Amendments report lists it. */
export type AmendmentRow = {
  id: string;
  order_id: string;
  so_no: string | null;
  sl_no: number;
  client_name: string | null;
  ec_nos: string[];
  body: string;
  requested_by_name: string;
  requested_role: string;
  requested_side: string;
  sent_to: string[];
  status: AmendmentStatus;
  status_remark: string | null;
  status_by_name: string | null;
  status_at: string | null;
  created_at: string;
  edited_at: string | null;
  /** The SO amendment that settled it, when linked on making one. */
  amendment_no: number | null;
};

export type AmendmentFilter = {
  from?: string | null;
  to?: string | null;
  sides?: string[];
  statuses?: string[];
  search?: string | null;
  orderId?: string | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The requests, newest first, as filtered (dates are India days, inclusive). */
export async function listAmendments(f: AmendmentFilter, limit = 2000): Promise<AmendmentRow[]> {
  const params: unknown[] = [];
  const add = (v: unknown) => `$${params.push(v)}`;
  const where: string[] = [];
  if (f.from && DAY.test(f.from)) where.push(`a.created_at >= (${add(f.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.to && DAY.test(f.to)) where.push(`a.created_at < ((${add(f.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.sides?.length) where.push(`a.requested_side = ANY(${add(f.sides.map(chatLane))}::text[])`);
  if (f.statuses?.length) where.push(`a.status = ANY(${add(f.statuses)}::text[])`);
  if (f.orderId) where.push(`a.order_id = ${add(f.orderId)}::uuid`);
  const term = (f.search ?? "").trim();
  if (term) {
    const like = add(`%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
    where.push(`(o.so_no ILIKE ${like} OR a.body ILIKE ${like} OR a.requested_by_name ILIKE ${like}
                 OR EXISTS (SELECT 1 FROM unnest(a.ec_nos) e WHERE e ILIKE ${like}))`);
  }
  const r = await query<AmendmentRow>(
    `SELECT a.id::text, a.order_id::text, o.so_no, o.sl_no::int AS sl_no, o.client_name, a.ec_nos, a.body,
            a.requested_by_name, a.requested_role, a.requested_side, a.sent_to, a.status, a.status_remark, a.status_by_name, a.amendment_no,
            to_char(a.status_at AT TIME ZONE 'UTC', ${ISO}) AS status_at,
            to_char(a.created_at AT TIME ZONE 'UTC', ${ISO}) AS created_at,
            to_char(a.edited_at AT TIME ZONE 'UTC', ${ISO}) AS edited_at
       FROM order_amendments a JOIN orders o ON o.id = a.order_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY a.created_at DESC
      LIMIT ${Math.min(Math.max(limit, 1), 5000)}`,
    params
  );
  return r.rows;
}

/** A request the server refuses, with the reason to show. */
export class AmendmentError extends Error {}

/** One SO amendment made, as the report lists it: who asked for it, and why. */
export type VersionRequestRow = {
  order_id: string;
  so_no: string | null;
  sl_no: number;
  client_name: string | null;
  /** The version made (the one frozen + 1). */
  version_no: number;
  reason: string;
  requested_by: string[];
  created_by_name: string | null;
  created_at: string;
  /** How many chat requests it settled (linked when it was made). */
  linked: number;
};

/** The SO versions made, newest first, as filtered (a side filter matches any requester; "client" too). */
export async function listVersionRequests(f: AmendmentFilter, limit = 2000): Promise<VersionRequestRow[]> {
  const params: unknown[] = [];
  const add = (v: unknown) => `$${params.push(v)}`;
  const where: string[] = [];
  if (f.from && DAY.test(f.from)) where.push(`v.created_at >= (${add(f.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.to && DAY.test(f.to)) where.push(`v.created_at < ((${add(f.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.sides?.length) where.push(`v.requested_by && ${add(f.sides.map((s) => (s === "client" ? s : chatLane(s))))}::text[]`);
  if (f.orderId) where.push(`v.order_id = ${add(f.orderId)}::uuid`);
  const term = (f.search ?? "").trim();
  if (term) {
    const like = add(`%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
    where.push(`(o.so_no ILIKE ${like} OR v.reason ILIKE ${like} OR v.created_by_name ILIKE ${like})`);
  }
  const r = await query<VersionRequestRow>(
    `SELECT v.order_id::text, o.so_no, o.sl_no::int AS sl_no, o.client_name, (v.version_no + 1)::int AS version_no, v.reason,
            v.requested_by, v.created_by_name, to_char(v.created_at AT TIME ZONE 'UTC', ${ISO}) AS created_at,
            (SELECT count(*) FROM order_amendments a WHERE a.order_id = v.order_id AND a.amendment_no = v.version_no + 1)::int AS linked
       FROM order_versions v JOIN orders o ON o.id = v.order_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY v.created_at DESC
      LIMIT ${Math.min(Math.max(limit, 1), 5000)}`,
    params
  );
  return r.rows;
}

/** An SO's Open requests: what a new amendment may settle. */
export type OpenRequest = { id: string; body: string; ec_nos: string[]; requested_by_name: string; requested_side: string; created_at: string };

export async function listOpenRequests(orderId: string): Promise<OpenRequest[]> {
  const r = await query<OpenRequest>(
    `SELECT id::text, body, ec_nos, requested_by_name, requested_side, to_char(created_at AT TIME ZONE 'UTC', ${ISO}) AS created_at
       FROM order_amendments WHERE order_id = $1 AND status = 'Open' ORDER BY created_at`,
    [orderId]
  );
  return r.rows;
}

/**
 * Lock the Open requests a new amendment settles (in its transaction) and
 * return who asked for them. Refused when one is no longer Open or not the SO's.
 */
export async function lockOpenRequests(
  c: PoolClient,
  orderId: string,
  ids: string[]
): Promise<{ id: string; requested_by: string | null; requested_side: string; ec_nos: string[] }[]> {
  if (ids.length === 0) return [];
  const r = await c.query<{ id: string; requested_by: string | null; requested_side: string; ec_nos: string[] }>(
    `SELECT id::text, requested_by::text, requested_side, ec_nos FROM order_amendments
      WHERE order_id = $1 AND id = ANY($2::uuid[]) AND status = 'Open' FOR UPDATE`,
    [orderId, ids]
  );
  if (r.rows.length !== ids.length) throw new AmendmentError("A request picked is no longer open. Close this and open it again.");
  return r.rows;
}

/** Mark the requests Done, settled by amendment `no`. */
export async function settleRequests(c: PoolClient, ids: string[], no: number, user: { id: string; name: string }): Promise<void> {
  if (ids.length === 0) return;
  await c.query(
    `UPDATE order_amendments
        SET status = 'Done', amendment_no = $2, status_remark = $3, status_by = $4, status_by_name = $5, status_at = now()
      WHERE id = ANY($1::uuid[])`,
    [ids, no, `Done in ${amendmentLabel(no)}`, user.id, user.name]
  );
}

/** Amendment `no` deleted: the requests it settled are Open again. */
export async function reopenSettledRequests(c: PoolClient, orderId: string, no: number): Promise<void> {
  await c.query(
    `UPDATE order_amendments
        SET status = 'Open', amendment_no = NULL, status_remark = NULL, status_by = NULL, status_by_name = NULL, status_at = now()
      WHERE order_id = $1 AND amendment_no = $2`,
    [orderId, no]
  );
}

/**
 * One line of the Amendments page: a request asked in a chat, or an SO
 * amendment Order Making made directly (asked by the client, or made before
 * requests were linked). An amendment made only to settle linked requests
 * shows through them, not again.
 */
export type AmendmentEntry = {
  key: string;
  kind: "request" | "made";
  order_id: string;
  so_no: string | null;
  sl_no: number;
  client_name: string | null;
  ec_nos: string[];
  body: string;
  /** Who asked: a person (a request), or none (an amendment made). */
  asked_by_name: string | null;
  asked_role: string | null;
  /** The requester keys: the department's side, or Client. */
  sides: string[];
  sent_to: string[];
  status: AmendmentStatus;
  /** The SO amendment: the one made, or the one that settled the request. */
  amendment_no: number | null;
  status_remark: string | null;
  status_by_name: string | null;
  status_at: string | null;
  created_at: string;
  edited_at: string | null;
};

/** Requests and amendments made, newest first, as filtered; and how many amendments were made in it. */
export async function listAmendmentEntries(f: AmendmentFilter): Promise<{ entries: AmendmentEntry[]; made: number }> {
  const [requests, versions] = await Promise.all([listAmendments(f), listVersionRequests({ ...f, sides: [] })]);
  const side = f.sides?.[0] ?? "";
  const key = (k: string) => (k === "client" ? k : chatLane(k));
  const asked = (keys: string[]) => !side || keys.some((k) => key(k) === key(side));
  const entries: AmendmentEntry[] = requests.map((a) => ({
    key: a.id,
    kind: "request",
    order_id: a.order_id,
    so_no: a.so_no,
    sl_no: a.sl_no,
    client_name: a.client_name,
    ec_nos: a.ec_nos,
    body: a.body,
    asked_by_name: a.requested_by_name,
    asked_role: a.requested_role,
    sides: [a.requested_side],
    sent_to: a.sent_to,
    status: a.status,
    amendment_no: a.amendment_no,
    status_remark: a.status_remark,
    status_by_name: a.status_by_name,
    status_at: a.status_at,
    created_at: a.created_at,
    edited_at: a.edited_at,
  }));
  let made = 0;
  for (const v of versions) {
    const sides = v.linked > 0 ? v.requested_by.filter((k) => k === "client") : v.requested_by;
    // Every amendment whose requesters (the client, the linked requests' departments) match.
    if (asked(v.requested_by)) made++;
    // Shown through its linked requests unless the client asked too (or nothing was linked).
    if (v.linked > 0 && sides.length === 0) continue;
    if (!asked(sides)) continue;
    if (f.statuses?.length && !f.statuses.includes("Done")) continue;
    entries.push({
      key: `${v.order_id}-${v.version_no}`,
      kind: "made",
      order_id: v.order_id,
      so_no: v.so_no,
      sl_no: v.sl_no,
      client_name: v.client_name,
      ec_nos: [],
      body: v.reason,
      asked_by_name: null,
      asked_role: null,
      sides,
      sent_to: [],
      status: "Done",
      amendment_no: v.version_no,
      status_remark: null,
      status_by_name: v.created_by_name,
      status_at: v.created_at,
      created_at: v.created_at,
      edited_at: null,
    });
  }
  entries.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  return { entries, made };
}
