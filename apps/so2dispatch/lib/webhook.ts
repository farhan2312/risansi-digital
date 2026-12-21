import "server-only";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { after } from "next/server";
import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { erpOrders } from "@/lib/erp-api";
import { erpPick } from "@/lib/erp-fields";
import { packingItemsOf, partItemsOf } from "@/lib/order-validation";
import { WEBHOOK_PACKING_FIELDS, WEBHOOK_PART_FIELDS, WEBHOOK_SO_FIELDS, WEBHOOK_WATCHED, type WebhookScope } from "@/lib/webhook-fields";

/**
 * The order webhook (docs/so2dispatch-order-payload.md): SO to Dispatch tells
 * another system about each SO it makes or changes, by POSTing the SO's full
 * snapshot to WEBHOOK_URL, signed with WEBHOOK_SECRET.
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
 * Nothing runs unless WEBHOOK_URL and WEBHOOK_SECRET are set here AND an admin
 * has switched it on (webhook.settings, Admin > Webhooks). The switch's scope
 * can limit it to test SOs.
 */

type Row = Record<string, unknown>;

/** Seconds to wait after the 1st, 2nd, 3rd… failed try (the last repeats), within 24 hours. */
const BACKOFF_S = [5, 15, 60, 300, 900, 1800, 3600, 7200, 14400, 21600];
/** How long the receiver has to answer. */
const TIMEOUT_MS = 10_000;
/** In one run, wait for a retry due within this long (the 5 s and 15 s ones). */
const QUICK_RETRY_WINDOW_MS = 40_000;

export type WebhookConfig = { url: string; secret: string; authorization: string | null };

/**
 * WEBHOOK_URL and WEBHOOK_SECRET, or null when either is missing (then nothing
 * is ever sent from here). WEBHOOK_AUTHORIZATION, when set, is sent whole as
 * the Authorization header — the receiver's own credential (e.g. "token
 * <api key>:<api secret>"). Server-only, like the secret: never NEXT_PUBLIC.
 */
export function webhookConfig(): WebhookConfig | null {
  const url = process.env.WEBHOOK_URL?.trim();
  const secret = process.env.WEBHOOK_SECRET?.trim();
  if (!url || !secret) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  } catch {
    return null;
  }
  const authorization = process.env.WEBHOOK_AUTHORIZATION?.trim() || null;
  return { url, secret, authorization };
}

/** Whether the receiver's Authorization header is set (never its value). */
export function webhookHasAuthorization(): boolean {
  return !!webhookConfig()?.authorization;
}

/** The receiver's address without any path or query (shown on the Webhooks page). */
export function webhookTarget(): string | null {
  const cfg = webhookConfig();
  if (!cfg) return null;
  const u = new URL(cfg.url);
  return `${u.protocol}//${u.host}${u.pathname}`;
}

/** The webhook's schema is not there (migration 0055 not applied). */
function missingSchema(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === "3F000" || code === "42P01" || code === "42883";
}

// ── Settings ──────────────────────────────────────────────────────

export type WebhookSettings = {
  enabled: boolean;
  scope: WebhookScope;
  updatedAt: string | null;
  updatedBy: string | null;
};

/** The switch, or null when the webhook's tables are not there yet. */
export async function getWebhookSettings(): Promise<WebhookSettings | null> {
  try {
    const r = await query<{ enabled: boolean; scope: WebhookScope; updated_at: Date; updated_by: string | null }>(
      `SELECT enabled, scope, updated_at, updated_by FROM webhook.settings WHERE id = 1`
    );
    const s = r.rows[0];
    if (!s) return null;
    return { enabled: s.enabled, scope: s.scope, updatedAt: s.updated_at?.toISOString() ?? null, updatedBy: s.updated_by };
  } catch (e) {
    if (missingSchema(e)) return null;
    throw e;
  }
}

export async function setWebhookSettings(patch: { enabled?: boolean; scope?: WebhookScope }, by: string): Promise<void> {
  await query(
    `UPDATE webhook.settings
        SET enabled = COALESCE($1, enabled), scope = COALESCE($2, scope), updated_at = now(), updated_by = $3
      WHERE id = 1`,
    [patch.enabled ?? null, patch.scope ?? null, by]
  );
}

// ── The payload ───────────────────────────────────────────────────

/** An SO's `data` as the webhook sends it, and whether it is a test SO; null if it is not there. */
export async function buildWebhookData(orderId: string): Promise<{ data: Row; isTest: boolean } | null> {
  const [[erp], t, packs] = await Promise.all([
    erpOrders([orderId]),
    query<{ is_test: boolean }>(`SELECT is_test FROM orders WHERE id = $1`, [orderId]),
    query<{ id: string; packing_items: unknown; part_items: unknown }>(
      `SELECT id::text, packing_items, part_items FROM order_items WHERE order_id = $1`,
      [orderId]
    ),
  ]);
  if (!erp || !t.rows[0]) return null;
  const data: Row = {};
  for (const f of WEBHOOK_SO_FIELDS) data[f.name] = erp[f.name] ?? null;
  data.payment_terms = erp.payment_terms ?? [];
  // Each EC with, after tag_no, a pump's packing accessories and then a
  // Spare's part details (blank remarks null; each list empty on the other type).
  const rowOf = new Map(packs.rows.map((r) => [r.id, r]));
  data.ecs = ((erp.ecs ?? []) as Row[]).map((ec) => {
    const spare = String(ec.item_type ?? "") === "Spare";
    const row = rowOf.get(String(ec.id));
    const packing = spare ? [] : packingItemsOf(row?.packing_items).map((p) => erpPick(WEBHOOK_PACKING_FIELDS, p));
    const parts = spare ? partItemsOf(row?.part_items).map((p) => erpPick(WEBHOOK_PART_FIELDS, p)) : [];
    const out: Row = {};
    for (const [k, v] of Object.entries(ec)) {
      out[k] = v;
      if (k === "tag_no") {
        out.packing_items = packing;
        out.part_items = parts;
      }
    }
    if (!("packing_items" in out)) out.packing_items = packing;
    if (!("part_items" in out)) out.part_items = parts;
    return out;
  });
  return { data, isTest: !!t.rows[0].is_test };
}

/** What counts as "changed": the payload without updated_at (a workflow edit moves it too). */
function fingerprint(data: Row): string {
  return createHash("sha256").update(JSON.stringify({ ...data, updated_at: null })).digest("hex");
}

export function signBody(body: string, secret: string): string {
  return "sha256=" + createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

type OrderState = { revision: number; payload_hash: string | null; is_deleted: boolean; so_no: string | null };

/** Queue one event and move the SO's state on, in the caller's transaction. */
async function queueEvent(
  c: PoolClient,
  e: {
    orderId: string;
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
    `INSERT INTO webhook.events (event_id, event_type, order_id, so_no, revision, body, resent_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [eventId, e.type, e.orderId, soNo, e.revision, body, e.resentBy ?? null]
  );
  await c.query(
    `INSERT INTO webhook.order_state AS s (order_id, so_no, revision, payload_hash, is_deleted)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (order_id) DO UPDATE
        SET so_no = excluded.so_no, revision = excluded.revision, payload_hash = excluded.payload_hash,
            is_deleted = excluded.is_deleted, updated_at = now()`,
    [e.orderId, soNo, e.revision, e.hash, e.type === "order.deleted"]
  );
  return eventId;
}

/** One SO at a time, whichever server instance gets there (the rest wait). */
async function lockOrder(c: PoolClient, orderId: string): Promise<void> {
  await c.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`webhook:${orderId}`]);
}

async function stateOf(c: PoolClient, orderId: string): Promise<OrderState | null> {
  const r = await c.query<OrderState>(
    `SELECT revision, payload_hash, is_deleted, so_no FROM webhook.order_state WHERE order_id = $1`,
    [orderId]
  );
  return r.rows[0] ?? null;
}

/** Turn an SO's change notes into an event, if its payload really changed. */
async function processOrder(orderId: string, scope: WebhookScope): Promise<void> {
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
      // Deleted: the receiver hears of it only if it had the SO.
      if (st && !st.is_deleted) {
        await queueEvent(c, {
          orderId,
          type: "order.deleted",
          revision: st.revision + 1,
          data: { id: orderId, so_no: st.so_no ?? p.so_no },
          hash: null,
          occurredAt,
        });
      }
    } else if ((scope === "all" || built.isTest) && built.data.so_no) {
      // Nothing is sent before the SO has its SO No.
      const hash = fingerprint(built.data);
      if (!st || st.is_deleted || st.payload_hash !== hash) {
        await queueEvent(c, {
          orderId,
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

type DueEvent = { event_id: string; order_id: string; revision: number; event_type: string; body: string; attempts: number };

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

/** Send what is due. Each is claimed first, so two server instances never send one twice at once. */
async function deliverDue(cfg: WebhookConfig): Promise<void> {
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
               WHERE (status = 'pending' AND next_attempt_at <= clock_timestamp())
                  OR (status = 'sending' AND locked_until < clock_timestamp())
               ORDER BY created_at
               LIMIT 20
               FOR UPDATE SKIP LOCKED)
        RETURNING event_id, order_id, revision, event_type, body, attempts`
    );
    if (due.rows.length === 0) return;
    // Oldest first, so an SO's events reach the receiver in order.
    for (const ev of due.rows.sort((a, b) => a.revision - b.revision)) await deliverOne(cfg, ev);
    if (due.rows.length < 20) return;
  }
}

/** One pass: changes into events, then deliveries. Returns seconds until the next retry is due, if any. */
async function runOnce(cfg: WebhookConfig): Promise<number | null> {
  const s = (
    await query<{ enabled: boolean; scope: WebhookScope; has_work: boolean }>(
      `SELECT s.enabled, s.scope,
              EXISTS (SELECT 1 FROM webhook.pending)
              OR EXISTS (SELECT 1 FROM webhook.events
                          WHERE (status = 'pending' AND next_attempt_at <= clock_timestamp())
                             OR (status = 'sending' AND locked_until < clock_timestamp())) AS has_work
         FROM webhook.settings s WHERE s.id = 1`
    )
  ).rows[0];
  if (!s?.enabled || !s.has_work) return null;

  for (let round = 0; round < 10; round++) {
    const ids = await query<{ order_id: string }>(
      `SELECT order_id FROM webhook.pending GROUP BY order_id ORDER BY min(id) LIMIT 25`
    );
    for (const { order_id } of ids.rows) {
      try {
        await processOrder(order_id, s.scope);
      } catch (e) {
        console.error(`[webhook] could not process SO ${order_id}:`, e);
      }
    }
    if (ids.rows.length < 25) break;
  }

  await deliverDue(cfg);
  const next = await query<{ secs: number | null }>(
    `SELECT extract(epoch FROM min(next_attempt_at) - clock_timestamp())::float8 AS secs FROM webhook.events WHERE status = 'pending'`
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
  const cfg = webhookConfig();
  if (!cfg) return Promise.resolve();
  running = (async () => {
    const until = Date.now() + QUICK_RETRY_WINDOW_MS;
    try {
      for (;;) {
        again = false;
        const soonest = await runOnce(cfg);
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
 * picks up the later retries. Does nothing without WEBHOOK_URL/WEBHOOK_SECRET.
 */
export function kickWebhooks(opts?: { minGapMs?: number }): void {
  if (!webhookConfig()) return;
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

export type WebhookOverview = {
  settings: WebhookSettings;
  target: string | null;
  /** The receiver's Authorization header is set (WEBHOOK_AUTHORIZATION). */
  authorization: boolean;
  counts: Record<WebhookEventStatus, number>;
  pendingSos: number;
  sentSos: number;
  /** Payload columns a trigger does not watch (or a missing trigger): edits to them would not send an event. */
  drift: string[];
  events: WebhookEventRow[];
};

/** The Webhooks page: the switch, counts, trigger check and the latest events. Null when migration 0055 is missing. */
export async function getWebhookOverview(filter: { status?: WebhookEventStatus | null; soNo?: string | null }): Promise<WebhookOverview | null> {
  const settings = await getWebhookSettings();
  if (!settings) return null;

  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.status) {
    params.push(filter.status);
    where.push(`e.status = $${params.length}`);
  }
  if (filter.soNo?.trim()) {
    params.push(`%${filter.soNo.trim()}%`);
    where.push(`e.so_no ILIKE $${params.length}`);
  }

  const [counts, sos, trig, events] = await Promise.all([
    query<{ status: WebhookEventStatus; n: number }>(`SELECT status, count(*)::int AS n FROM webhook.events GROUP BY status`),
    query<{ pending: number; sent: number }>(
      `SELECT (SELECT count(DISTINCT order_id) FROM webhook.pending)::int AS pending,
              (SELECT count(*) FROM webhook.order_state)::int AS sent`
    ),
    query<{ table_name: string; args: Buffer }>(
      `SELECT c.relname AS table_name, t.tgargs AS args
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE t.tgname = 'webhook_mark' AND n.nspname = 'public'`
    ),
    query<{
      event_id: string; event_type: string; order_id: string; so_no: string | null; revision: number;
      status: WebhookEventStatus; attempts: number; last_status: number | null; last_error: string | null;
      next_attempt_at: Date | null; created_at: Date; delivered_at: Date | null; resent_by: string | null; body: string;
      tries: { at: string; http_status: number | null; error: string | null; ms: number | null }[] | null;
    }>(
      `SELECT e.event_id, e.event_type, e.order_id, e.so_no, e.revision, e.status, e.attempts, e.last_status,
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

  const count = (s: WebhookEventStatus) => counts.rows.find((r) => r.status === s)?.n ?? 0;
  return {
    settings,
    target: webhookTarget(),
    authorization: webhookHasAuthorization(),
    counts: {
      pending: count("pending"),
      sending: count("sending"),
      delivered: count("delivered"),
      failed: count("failed"),
      superseded: count("superseded"),
    },
    pendingSos: sos.rows[0]?.pending ?? 0,
    sentSos: sos.rows[0]?.sent ?? 0,
    drift,
    events: events.rows.map((e) => ({
      eventId: e.event_id,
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
 * receiver that missed it or was reset. Within the switch's scope only.
 */
export async function resendWebhookOrder(
  soNo: string,
  by: string
): Promise<{ ok: true; soNo: string; type: string } | { ok: false; error: string }> {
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
  if (settings.scope === "test" && !o.is_test) {
    return { ok: false, error: `${o.so_no} is a real SO, and the webhook is set to test SOs only.` };
  }
  const type = await withTransaction(async (c) => {
    await lockOrder(c, o.id);
    const built = await buildWebhookData(o.id);
    if (!built) return null;
    const st = await stateOf(c, o.id);
    const t = st ? "order.updated" : "order.created";
    await queueEvent(c, {
      orderId: o.id,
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
  return { ok: true, soNo: o.so_no, type };
}
