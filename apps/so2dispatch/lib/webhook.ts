import "server-only";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { after } from "next/server";
import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { erpOrders } from "@/lib/erp-api";
import { erpPick } from "@/lib/erp-fields";
import { packingItemsOf, partItemsOf } from "@/lib/order-validation";
import { gadStandardOf } from "@/lib/part-drawings";
import {
  WEBHOOK_ASSEMBLY_LOT_FIELDS,
  WEBHOOK_ENV,
  WEBHOOK_PACKING_FIELDS,
  WEBHOOK_PART_DRAWING_FIELDS,
  WEBHOOK_PART_FIELDS,
  WEBHOOK_SO_FIELDS,
  WEBHOOK_TARGETS,
  WEBHOOK_WATCHED,
  type WebhookTarget,
} from "@/lib/webhook-fields";

/**
 * The order webhook (docs/so2dispatch-order-payload.md): SO to Dispatch tells
 * another system about each SO it makes or changes, by POSTing the SO's full
 * snapshot to a receiver, signed with that receiver's secret. Two receivers
 * (migration 0061): test SOs go to the Test receiver (WEBHOOK_TEST_URL /
 * _SECRET / _AUTHORIZATION), every other SO to the Live receiver
 * (WEBHOOK_URL / WEBHOOK_SECRET / WEBHOOK_AUTHORIZATION). An SO goes to one
 * receiver only, so its source_revision runs on as before.
 *
 * ── How a change gets out ───────────────────────────────────────
 *
 * 1. A database trigger (migration 0055) notes "this SO changed" in
 *    webhook.pending whenever a payload column changes — whichever form,
 *    import or script made the change. Department and workflow columns
 *    never count.
 * 2. After the request that saved it (kickWebhooks → after()), the app builds
 *    the SO's payload — the ERP API's, without the workflow fields — and
 *    compares it with the last one sent. Only a real difference makes an
 *    event, with source_revision one higher, queued in webhook.events.
 * 3. The event is POSTed at once; a failure is retried 5 s and 15 s later in
 *    the same run, then 1 min, 5 min, 15 min… on the next portal activity,
 *    for 24 hours. A retry sends the same body. When an SO has a newer event
 *    waiting, the older ones are skipped (superseded): each is a full
 *    snapshot.
 *
 * A receiver gets nothing unless an admin has switched it on (webhook.settings,
 * Admin > Webhooks) AND its URL and secret are set on the server sending.
 * The database is shared, so any server may turn a change into an event; only
 * a server with that receiver's settings sends it.
 */

type Row = Record<string, unknown>;

/** Seconds to wait after the 1st, 2nd, 3rd… failed try (the last repeats), within 24 hours. */
const BACKOFF_S = [5, 15, 60, 300, 900, 1800, 3600, 7200, 14400, 21600];
/** How long the receiver has to answer. */
const TIMEOUT_MS = 10_000;
/** In one run, wait for a retry due within this long (the 5 s and 15 s ones). */
const QUICK_RETRY_WINDOW_MS = 40_000;

export type WebhookConfig = { target: WebhookTarget; url: string; secret: string; authorization: string | null };

/**
 * A receiver's URL and secret (lib/webhook-fields WEBHOOK_ENV), or null when
 * either is missing (then nothing is sent to it from here). Its Authorization,
 * when set, is sent whole as the Authorization header — the receiver's own
 * credential (e.g. "token <api key>:<api secret>"). Server-only: never NEXT_PUBLIC.
 */
export function webhookConfig(target: WebhookTarget): WebhookConfig | null {
  const env = WEBHOOK_ENV[target];
  const url = process.env[env.url]?.trim();
  const secret = process.env[env.secret]?.trim();
  if (!url || !secret) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  } catch {
    return null;
  }
  const authorization = process.env[env.authorization]?.trim() || null;
  return { target, url, secret, authorization };
}

/** The receivers set on this server. */
export function webhookConfigs(): WebhookConfig[] {
  return WEBHOOK_TARGETS.map(webhookConfig).filter((c): c is WebhookConfig => c !== null);
}

/** A receiver's address without any query (shown on the Webhooks page). */
function addressOf(cfg: WebhookConfig): string {
  const u = new URL(cfg.url);
  return `${u.protocol}//${u.host}${u.pathname}`;
}

/** The webhook's schema is not there (migration 0055 not applied). */
function missingSchema(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === "3F000" || code === "42P01" || code === "42883" || code === "42703";
}

// ── Settings ──────────────────────────────────────────────────────

export type WebhookSettings = {
  /** Each receiver's switch. */
  on: Record<WebhookTarget, boolean>;
  updatedAt: string | null;
  updatedBy: string | null;
};

/** The switches, or null when the webhook's tables (0055, 0061) are not there yet. */
export async function getWebhookSettings(): Promise<WebhookSettings | null> {
  try {
    const r = await query<{ test_enabled: boolean; live_enabled: boolean; updated_at: Date; updated_by: string | null }>(
      `SELECT test_enabled, live_enabled, updated_at, updated_by FROM webhook.settings WHERE id = 1`
    );
    const s = r.rows[0];
    if (!s) return null;
    return {
      on: { test: s.test_enabled, live: s.live_enabled },
      updatedAt: s.updated_at?.toISOString() ?? null,
      updatedBy: s.updated_by,
    };
  } catch (e) {
    if (missingSchema(e)) return null;
    throw e;
  }
}

/** Switch one receiver on or off. */
export async function setWebhookSwitch(target: WebhookTarget, on: boolean, by: string): Promise<void> {
  await query(
    `UPDATE webhook.settings
        SET ${target === "test" ? "test_enabled" : "live_enabled"} = $1, updated_at = now(), updated_by = $2
      WHERE id = 1`,
    [on, by]
  );
}

// ── The payload ───────────────────────────────────────────────────

/** An SO's `data` as the webhook sends it, and whether it is a test SO; null if it is not there. */
export async function buildWebhookData(orderId: string): Promise<{ data: Row; isTest: boolean } | null> {
  const [[erp], t, packs, drawn, lots] = await Promise.all([
    erpOrders([orderId]),
    query<{ is_test: boolean }>(`SELECT is_test FROM orders WHERE id = $1`, [orderId]),
    query<{ id: string; quantity: number | null; packing_items: unknown; part_items: unknown; part_drawing: string | null }>(
      `SELECT it.id::text, it.quantity, it.packing_items, it.part_items, pl.part_drawing
         FROM order_items it LEFT JOIN order_planning pl ON pl.item_id = it.id
        WHERE it.order_id = $1`,
      [orderId]
    ),
    query<{ item_id: string; section: string | null; part_no: string | null; part_name: string | null }>(
      `SELECT pd.item_id::text, pd.section, pd.part_no, pd.part_name
         FROM order_part_drawings pd JOIN order_items it ON it.id = pd.item_id
        WHERE it.order_id = $1
        ORDER BY pd.seq, pd.created_at`,
      [orderId]
    ),
    // Each EC's lots, numbered as the portal does (by seq among the EC's
    // lots), those it has a share of, with how much of it is assembled.
    query<{ item_id: string; lot_no: number; qty: number; assembled_qty: number; assembled_date: string | null }>(
      `SELECT x.item_id::text, x.lot_no, x.qty, COALESCE(a.done, 0)::int AS assembled_qty, a.last AS assembled_date
         FROM (SELECT rl.id, rl.item_id, rl.qty,
                      (row_number() OVER (PARTITION BY rl.item_id ORDER BY rl.seq))::int AS lot_no
                 FROM order_ready_lots rl JOIN order_items it ON it.id = rl.item_id
                WHERE it.order_id = $1) x
         LEFT JOIN LATERAL (
              SELECT sum(la.qty) FILTER (WHERE la.assembled_date IS NOT NULL) AS done,
                     to_char(max(la.assembled_date), 'YYYY-MM-DD') AS last
                FROM order_lot_assembly la WHERE la.lot_row_id = x.id) a ON true
        WHERE COALESCE(x.qty, 0) > 0
        ORDER BY x.item_id, x.lot_no`,
      [orderId]
    ),
  ]);
  if (!erp || !t.rows[0]) return null;
  const data: Row = {};
  for (const f of WEBHOOK_SO_FIELDS) data[f.name] = erp[f.name] ?? null;
  data.payment_terms = erp.payment_terms ?? [];
  // Each EC with, after tag_no, a pump's packing accessories, then a Spare's
  // part details (blank remarks null; each list empty on the other type), then
  // a pump's GAD call by Drawing and, when Non Standard, the parts it picked,
  // then a pump's assembly lot by lot (null on a Spare).
  const rowOf = new Map(packs.rows.map((r) => [r.id, r]));
  const drawnOf = new Map<string, Row[]>();
  for (const d of drawn.rows) {
    const list = drawnOf.get(d.item_id) ?? [];
    list.push(erpPick(WEBHOOK_PART_DRAWING_FIELDS, d));
    drawnOf.set(d.item_id, list);
  }
  const lotsOf = new Map<string, Row[]>();
  for (const l of lots.rows) {
    const list = lotsOf.get(l.item_id) ?? [];
    const done = Number(l.assembled_qty);
    const qty = Number(l.qty);
    const status = done >= qty ? "Assembled" : done > 0 ? "Partially assembled" : "Pending";
    list.push(erpPick(WEBHOOK_ASSEMBLY_LOT_FIELDS, { ...l, qty, assembled_qty: done, status }));
    lotsOf.set(l.item_id, list);
  }
  data.ecs = ((erp.ecs ?? []) as Row[]).map((ec) => {
    const spare = String(ec.item_type ?? "") === "Spare";
    const row = rowOf.get(String(ec.id));
    const packing = spare ? [] : packingItemsOf(row?.packing_items).map((p) => erpPick(WEBHOOK_PACKING_FIELDS, p));
    const parts = spare ? partItemsOf(row?.part_items).map((p) => erpPick(WEBHOOK_PART_FIELDS, p)) : [];
    const standard = spare ? null : gadStandardOf(row?.part_drawing);
    const partDrawings = standard === "Non Standard" ? drawnOf.get(String(ec.id)) ?? [] : [];
    const assembly = spare ? null : assemblyOf(Number(row?.quantity ?? 0), lotsOf.get(String(ec.id)) ?? []);
    const out: Row = {};
    for (const [k, v] of Object.entries(ec)) {
      out[k] = v;
      if (k === "tag_no") {
        out.packing_items = packing;
        out.part_items = parts;
        out.drawing_standard = standard;
        out.part_drawings = partDrawings;
        out.assembly = assembly;
      }
    }
    if (!("packing_items" in out)) out.packing_items = packing;
    if (!("part_items" in out)) out.part_items = parts;
    if (!("drawing_standard" in out)) out.drawing_standard = standard;
    if (!("part_drawings" in out)) out.part_drawings = partDrawings;
    if (!("assembly" in out)) out.assembly = assembly;
    return out;
  });
  return { data, isTest: !!t.rows[0].is_test };
}

/** A pump EC's assembly: how much of its quantity is assembled, and its lots. */
function assemblyOf(qty: number, lots: Row[]): Row {
  const assembled = lots.reduce((n, l) => n + Number(l.assembled_qty ?? 0), 0);
  const status = qty > 0 && assembled >= qty ? "Fully assembled" : assembled > 0 ? "Partially assembled" : "Not assembled";
  return { status, assembled_qty: assembled, pending_qty: Math.max(qty - assembled, 0), lots };
}

/** What counts as "changed": the payload without updated_at (a workflow edit moves it too). */
function fingerprint(data: Row): string {
  return createHash("sha256").update(JSON.stringify({ ...data, updated_at: null })).digest("hex");
}

export function signBody(body: string, secret: string): string {
  return "sha256=" + createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

type OrderState = { revision: number; payload_hash: string | null; is_deleted: boolean; so_no: string | null; target: WebhookTarget };

/** Queue one event and move the SO's state on, in the caller's transaction. */
async function queueEvent(
  c: PoolClient,
  e: {
    orderId: string;
    target: WebhookTarget;
    type: "order.created" | "order.updated" | "order.deleted";
    revision: number;
    data: Row;
    hash: string | null;
    occurredAt: string;
    resentBy?: string | null;
  }
): Promise<string> {
  const eventId = `evt_${randomUUID()}`;
  const soNo = (e.data.so_no as string | null) ?? null;
  const body = JSON.stringify({
    event_id: eventId,
    event_type: e.type,
    source_revision: e.revision,
    occurred_at: e.occurredAt,
    data: e.data,
  });
  await c.query(
    `INSERT INTO webhook.events (event_id, event_type, order_id, so_no, revision, body, resent_by, target)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [eventId, e.type, e.orderId, soNo, e.revision, body, e.resentBy ?? null, e.target]
  );
  await c.query(
    `INSERT INTO webhook.order_state AS s (order_id, so_no, revision, payload_hash, is_deleted, target)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (order_id) DO UPDATE
        SET so_no = excluded.so_no, revision = excluded.revision, payload_hash = excluded.payload_hash,
            is_deleted = excluded.is_deleted, target = excluded.target, updated_at = now()`,
    [e.orderId, soNo, e.revision, e.hash, e.type === "order.deleted", e.target]
  );
  return eventId;
}

/** One SO at a time, whichever server instance gets there (the rest wait). */
async function lockOrder(c: PoolClient, orderId: string): Promise<void> {
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`webhook:${orderId}`]);
}

async function stateOf(c: PoolClient, orderId: string): Promise<OrderState | null> {
  const r = await c.query<OrderState>(
    `SELECT revision, payload_hash, is_deleted, so_no, target FROM webhook.order_state WHERE order_id = $1`,
    [orderId]
  );
  return r.rows[0] ?? null;
}

/** Turn an SO's change notes into an event for its receiver, if that is on and the payload really changed. */
async function processOrder(orderId: string, on: Record<WebhookTarget, boolean>): Promise<void> {
  await withTransaction(async (c) => {
    await lockOrder(c, orderId);
    const p = (
      await c.query<{ max_id: string | null; so_no: string | null; marked_at: Date | null }>(
        `SELECT max(id)::text AS max_id,
                (array_agg(so_no ORDER BY id DESC) FILTER (WHERE so_no IS NOT NULL))[1] AS so_no,
                max(marked_at) AS marked_at
           FROM webhook.pending WHERE order_id = $1`,
        [orderId]
      )
    ).rows[0];
    if (!p?.max_id) return; // another run got here first
    const occurredAt = (p.marked_at ?? new Date()).toISOString();

    const built = await buildWebhookData(orderId);
    const st = await stateOf(c, orderId);
    if (!built) {
      // Deleted: the receiver hears of it only if it had the SO (the one it went to).
      if (st && !st.is_deleted && on[st.target]) {
        await queueEvent(c, {
          orderId,
          target: st.target,
          type: "order.deleted",
          revision: st.revision + 1,
          data: { id: orderId, so_no: st.so_no ?? p.so_no },
          hash: null,
          occurredAt,
        });
      }
    } else if (on[built.isTest ? "test" : "live"] && built.data.so_no) {
      // A test SO to the Test receiver, any other to the Live one. Nothing is
      // sent before the SO has its SO No.
      const hash = fingerprint(built.data);
      if (!st || st.is_deleted || st.payload_hash !== hash) {
        await queueEvent(c, {
          orderId,
          target: built.isTest ? "test" : "live",
          type: st ? "order.updated" : "order.created",
          revision: (st?.revision ?? 0) + 1,
          data: built.data,
          hash,
          occurredAt,
        });
      }
    }
    // Only the notes read here: one written meanwhile is the next run's.
    await c.query(`DELETE FROM webhook.pending WHERE order_id = $1 AND id <= $2::bigint`, [orderId, p.max_id]);
  });
}

// ── Delivery ──────────────────────────────────────────────────────

type DueEvent = {
  event_id: string;
  order_id: string;
  revision: number;
  event_type: string;
  body: string;
  attempts: number;
  target: WebhookTarget;
};

function errorText(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === "TimeoutError" || e.name === "AbortError") return `No answer within ${TIMEOUT_MS / 1000} s`;
    const code = (e as Error & { cause?: { code?: string } }).cause?.code;
    return (code ? `${e.message} (${code})` : e.message).slice(0, 500);
  }
  return String(e).slice(0, 500);
}

async function deliverOne(cfg: WebhookConfig, ev: DueEvent): Promise<void> {
  const started = Date.now();
  let httpStatus: number | null = null;
  let error: string | null = null;
  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "SO2Dispatch-Webhook/1",
        "X-SO2D-Event": ev.event_type,
        "X-SO2D-Event-Id": ev.event_id,
        "X-SO2D-Signature": signBody(ev.body, cfg.secret),
        ...(cfg.authorization ? { Authorization: cfg.authorization } : {}),
      },
      body: ev.body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    httpStatus = res.status;
    const text = await res.text().catch(() => "");
    if (res.status < 200 || res.status >= 300) error = (text.trim() || `HTTP ${res.status}`).slice(0, 500);
  } catch (e) {
    error = errorText(e);
  }
  const ms = Date.now() - started;
  const ok = error === null && httpStatus !== null;
  const attempts = ev.attempts + 1;

  await query(`INSERT INTO webhook.attempts (event_id, http_status, error, duration_ms) VALUES ($1, $2, $3, $4)`, [
    ev.event_id,
    httpStatus,
    error,
    ms,
  ]);
  if (ok) {
    await query(
      `UPDATE webhook.events
          SET status = 'delivered', attempts = $2, last_status = $3, last_error = NULL,
              delivered_at = clock_timestamp(), locked_until = NULL
        WHERE event_id = $1`,
      [ev.event_id, attempts, httpStatus]
    );
    await query(
      `UPDATE webhook.order_state
          SET delivered_revision = GREATEST(COALESCE(delivered_revision, 0), $2)
        WHERE order_id = $1`,
      [ev.order_id, ev.revision]
    );
  } else {
    const wait = BACKOFF_S[Math.min(attempts - 1, BACKOFF_S.length - 1)];
    await query(
      `UPDATE webhook.events
          SET attempts = $2, last_status = $3, last_error = $4, locked_until = NULL,
              next_attempt_at = clock_timestamp() + make_interval(secs => $5),
              status = CASE WHEN clock_timestamp() + make_interval(secs => $5) > give_up_at THEN 'failed' ELSE 'pending' END
        WHERE event_id = $1`,
      [ev.event_id, attempts, httpStatus, error, wait]
    );
    console.warn(`[webhook] ${ev.event_type} ${ev.event_id} try ${attempts} failed: ${error}`);
  }
}

/**
 * Send what is due to the receivers given (switched on and set here). Each is
 * claimed first, so two server instances never send one twice at once.
 */
async function deliverDue(cfgs: WebhookConfig[]): Promise<void> {
  if (cfgs.length === 0) return;
  const cfgOf = new Map(cfgs.map((c) => [c.target, c]));
  const targets = cfgs.map((c) => c.target);
  // An SO's older waiting events: its newer snapshot covers them.
  await query(
    `UPDATE webhook.events e
        SET status = 'superseded', locked_until = NULL
      WHERE e.status = 'pending'
        AND EXISTS (SELECT 1 FROM webhook.events n
                     WHERE n.order_id = e.order_id AND n.revision > e.revision AND n.status <> 'superseded')`
  );
  for (let round = 0; round < 5; round++) {
    const due = await query<DueEvent>(
      `UPDATE webhook.events
          SET status = 'sending', locked_until = clock_timestamp() + interval '2 minutes'
        WHERE event_id IN (
              SELECT event_id FROM webhook.events
               WHERE target = ANY($1::text[])
                 AND ((status = 'pending' AND next_attempt_at <= clock_timestamp())
                   OR (status = 'sending' AND locked_until < clock_timestamp()))
               ORDER BY created_at
               LIMIT 20
               FOR UPDATE SKIP LOCKED)
        RETURNING event_id, order_id, revision, event_type, body, attempts, target`,
      [targets]
    );
    if (due.rows.length === 0) return;
    // Oldest first, so an SO's events reach the receiver in order.
    for (const ev of due.rows.sort((a, b) => a.revision - b.revision)) await deliverOne(cfgOf.get(ev.target)!, ev);
    if (due.rows.length < 20) return;
  }
}

/** One pass: changes into events, then deliveries. Returns seconds until the next retry is due, if any. */
async function runOnce(cfgs: WebhookConfig[]): Promise<number | null> {
  const s = (
    await query<{ test_enabled: boolean; live_enabled: boolean; has_work: boolean }>(
      `SELECT s.test_enabled, s.live_enabled,
              EXISTS (SELECT 1 FROM webhook.pending)
              OR EXISTS (SELECT 1 FROM webhook.events
                          WHERE (status = 'pending' AND next_attempt_at <= clock_timestamp())
                             OR (status = 'sending' AND locked_until < clock_timestamp())) AS has_work
         FROM webhook.settings s WHERE s.id = 1`
    )
  ).rows[0];
  if (!s || (!s.test_enabled && !s.live_enabled) || !s.has_work) return null;
  const on: Record<WebhookTarget, boolean> = { test: s.test_enabled, live: s.live_enabled };
  // The receivers this server sends to: switched on and set here.
  const sending = cfgs.filter((c) => on[c.target]);

  for (let round = 0; round < 10; round++) {
    const ids = await query<{ order_id: string }>(
      `SELECT order_id FROM webhook.pending GROUP BY order_id ORDER BY min(id) LIMIT 25`
    );
    for (const { order_id } of ids.rows) {
      try {
        await processOrder(order_id, on);
      } catch (e) {
        console.error(`[webhook] could not process SO ${order_id}:`, e);
      }
    }
    if (ids.rows.length < 25) break;
  }

  await deliverDue(sending);
  if (sending.length === 0) return null;
  const next = await query<{ secs: number | null }>(
    `SELECT extract(epoch FROM min(next_attempt_at) - clock_timestamp())::float8 AS secs
       FROM webhook.events WHERE status = 'pending' AND target = ANY($1::text[])`,
    [sending.map((c) => c.target)]
  );
  return next.rows[0]?.secs ?? null;
}

let running: Promise<void> | null = null;
let again = false;

/** Process and send what is waiting. One run per server process at a time; a call during a run makes it go round again. */
export function runWebhooks(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  const cfgs = webhookConfigs();
  if (cfgs.length === 0) return Promise.resolve();
  running = (async () => {
    const until = Date.now() + QUICK_RETRY_WINDOW_MS;
    try {
      for (;;) {
        again = false;
        const soonest = await runOnce(cfgs);
        if (again) continue;
        if (soonest === null) break;
        const waitMs = Math.max(1000, soonest * 1000 + 250);
        if (Date.now() + waitMs > until) break;
        await new Promise((r) => setTimeout(r, waitMs));
      }
    } catch (e) {
      if (!missingSchema(e)) console.error("[webhook] run failed:", e);
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

let lastKick = 0;

/**
 * Run the webhook after this request's response (Next's after()). Called by
 * the SO saves and, at most every `minGapMs`, by the app's layout — which also
 * picks up the later retries. Does nothing on a server with no receiver set.
 */
export function kickWebhooks(opts?: { minGapMs?: number }): void {
  if (webhookConfigs().length === 0) return;
  const now = Date.now();
  if (opts?.minGapMs && now - lastKick < opts.minGapMs) return;
  lastKick = now;
  try {
    after(() => runWebhooks());
  } catch {
    // Not in a request (a script): the next request picks the change up.
  }
}

// ── Admin ─────────────────────────────────────────────────────────

export type WebhookEventStatus = "pending" | "sending" | "delivered" | "failed" | "superseded";

export type WebhookEventRow = {
  eventId: string;
  target: WebhookTarget;
  eventType: string;
  orderId: string;
  soNo: string | null;
  revision: number;
  status: WebhookEventStatus;
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  deliveredAt: string | null;
  resentBy: string | null;
  body: string;
  tries: { at: string; httpStatus: number | null; error: string | null; ms: number | null }[];
};

export type WebhookReceiver = {
  /** Its address as set on this server, or null when its URL or secret is not set here. */
  address: string | null;
  /** Its Authorization header is set here (never its value). */
  authorization: boolean;
  on: boolean;
  counts: Record<WebhookEventStatus, number>;
  /** SOs sent to it so far. */
  sentSos: number;
};

export type WebhookOverview = {
  settings: WebhookSettings;
  receivers: Record<WebhookTarget, WebhookReceiver>;
  pendingSos: number;
  /** Payload columns a trigger does not watch (or a missing trigger): edits to them would not send an event. */
  drift: string[];
  events: WebhookEventRow[];
};

/** The Webhooks page: the switch, counts, trigger check and the latest events. Null when migration 0055 is missing. */
export async function getWebhookOverview(filter: {
  status?: WebhookEventStatus | null;
  soNo?: string | null;
  target?: WebhookTarget | null;
}): Promise<WebhookOverview | null> {
  const settings = await getWebhookSettings();
  if (!settings) return null;

  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.target) {
    params.push(filter.target);
    where.push(`e.target = $${params.length}`);
  }
  if (filter.status) {
    params.push(filter.status);
    where.push(`e.status = $${params.length}`);
  }
  if (filter.soNo?.trim()) {
    params.push(`%${filter.soNo.trim()}%`);
    where.push(`e.so_no ILIKE $${params.length}`);
  }

  const [counts, sos, trig, events] = await Promise.all([
    query<{ target: WebhookTarget; status: WebhookEventStatus; n: number }>(
      `SELECT target, status, count(*)::int AS n FROM webhook.events GROUP BY target, status`
    ),
    query<{ pending: number; sent_test: number; sent_live: number }>(
      `SELECT (SELECT count(DISTINCT order_id) FROM webhook.pending)::int AS pending,
              (SELECT count(*) FROM webhook.order_state WHERE target = 'test')::int AS sent_test,
              (SELECT count(*) FROM webhook.order_state WHERE target = 'live')::int AS sent_live`
    ),
    query<{ table_name: string; args: Buffer }>(
      `SELECT c.relname AS table_name, t.tgargs AS args
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE t.tgname = 'webhook_mark' AND n.nspname = 'public'`
    ),
    query<{
      event_id: string; target: WebhookTarget; event_type: string; order_id: string; so_no: string | null; revision: number;
      status: WebhookEventStatus; attempts: number; last_status: number | null; last_error: string | null;
      next_attempt_at: Date | null; created_at: Date; delivered_at: Date | null; resent_by: string | null; body: string;
      tries: { at: string; http_status: number | null; error: string | null; ms: number | null }[] | null;
    }>(
      `SELECT e.event_id, e.target, e.event_type, e.order_id, e.so_no, e.revision, e.status, e.attempts, e.last_status,
              e.last_error, e.next_attempt_at, e.created_at, e.delivered_at, e.resent_by, e.body,
              (SELECT json_agg(json_build_object('at', a.attempted_at, 'http_status', a.http_status,
                                                 'error', a.error, 'ms', a.duration_ms) ORDER BY a.attempted_at)
                 FROM webhook.attempts a WHERE a.event_id = e.event_id) AS tries
         FROM webhook.events e
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY e.created_at DESC
        LIMIT 100`,
      params
    ),
  ]);

  const drift: string[] = [];
  for (const [table, cols] of Object.entries(WEBHOOK_WATCHED)) {
    const t = trig.rows.find((r) => r.table_name === table);
    if (!t) {
      drift.push(`${table}: no trigger`);
      continue;
    }
    const have = new Set(Buffer.from(t.args).toString("utf8").split("\0").filter(Boolean));
    const missing = cols.filter((c) => !have.has(c));
    if (missing.length) drift.push(`${table}: ${missing.join(", ")}`);
  }

  const receiver = (t: WebhookTarget): WebhookReceiver => {
    const count = (s: WebhookEventStatus) => counts.rows.find((r) => r.target === t && r.status === s)?.n ?? 0;
    const cfg = webhookConfig(t);
    return {
      address: cfg ? addressOf(cfg) : null,
      authorization: !!cfg?.authorization,
      on: settings.on[t],
      counts: {
        pending: count("pending"),
        sending: count("sending"),
        delivered: count("delivered"),
        failed: count("failed"),
        superseded: count("superseded"),
      },
      sentSos: (t === "test" ? sos.rows[0]?.sent_test : sos.rows[0]?.sent_live) ?? 0,
    };
  };
  return {
    settings,
    receivers: { test: receiver("test"), live: receiver("live") },
    pendingSos: sos.rows[0]?.pending ?? 0,
    drift,
    events: events.rows.map((e) => ({
      eventId: e.event_id,
      target: e.target,
      eventType: e.event_type,
      orderId: e.order_id,
      soNo: e.so_no,
      revision: e.revision,
      status: e.status,
      attempts: e.attempts,
      lastStatus: e.last_status,
      lastError: e.last_error,
      nextAttemptAt: e.status === "pending" ? (e.next_attempt_at?.toISOString() ?? null) : null,
      createdAt: e.created_at.toISOString(),
      deliveredAt: e.delivered_at?.toISOString() ?? null,
      resentBy: e.resent_by,
      body: e.body,
      tries: (e.tries ?? []).map((t) => ({ at: new Date(t.at).toISOString(), httpStatus: t.http_status, error: t.error, ms: t.ms })),
    })),
  };
}

/** Send a failed event again (with a fresh 24 hours of retries). */
export async function retryWebhookEvent(eventId: string): Promise<boolean> {
  const r = await query(
    `UPDATE webhook.events
        SET status = 'pending', next_attempt_at = clock_timestamp(), give_up_at = clock_timestamp() + interval '24 hours', locked_until = NULL
      WHERE event_id = $1 AND status = 'failed'`,
    [eventId]
  );
  return (r.rowCount ?? 0) > 0;
}

/**
 * Send an SO's current snapshot as a new event, changed or not — for a
 * receiver that missed it or was reset. To its receiver (Test for a test SO,
 * Live for any other), when that one is switched on.
 */
export async function resendWebhookOrder(
  soNo: string,
  by: string
): Promise<{ ok: true; soNo: string; type: string; target: WebhookTarget } | { ok: false; error: string }> {
  const settings = await getWebhookSettings();
  if (!settings) return { ok: false, error: "The webhook is not set up in the database (migration 0055)." };
  const wanted = soNo.trim();
  if (!wanted) return { ok: false, error: "Enter an SO No." };
  const found = await query<{ id: string; so_no: string; is_test: boolean }>(
    `SELECT id, so_no, is_test FROM orders WHERE upper(btrim(so_no)) = upper($1)`,
    [wanted]
  );
  if (found.rows.length === 0) return { ok: false, error: `No SO ${wanted}.` };
  if (found.rows.length > 1) return { ok: false, error: `${found.rows.length} SOs have SO No. ${wanted}.` };
  const o = found.rows[0];
  const target: WebhookTarget = o.is_test ? "test" : "live";
  if (!settings.on[target]) {
    return {
      ok: false,
      error: `${o.so_no} is a ${o.is_test ? "test" : "real"} SO and goes to the ${target === "test" ? "Test" : "Live"} receiver, which is switched off.`,
    };
  }
  const type = await withTransaction(async (c) => {
    await lockOrder(c, o.id);
    const built = await buildWebhookData(o.id);
    if (!built) return null;
    const st = await stateOf(c, o.id);
    const t = st ? "order.updated" : "order.created";
    await queueEvent(c, {
      orderId: o.id,
      target,
      type: t,
      revision: (st?.revision ?? 0) + 1,
      data: built.data,
      hash: fingerprint(built.data),
      occurredAt: new Date().toISOString(),
      resentBy: by,
    });
    return t;
  });
  if (!type) return { ok: false, error: "SO not found." };
  return { ok: true, soNo: o.so_no, type, target };
}
