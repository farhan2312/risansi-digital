import { query } from "@/lib/db";
import { identityDb } from "@/lib/db-identity";
import { ALL_ROLES, canSeeClientInChat, chatLane, hasNoChat, isCentral, isRep, parseGuestPeer, type Role } from "@/lib/roles";
import { deptQueueSql, deptViewForRole, orderOpenSql, orderStatusSql, releasedSql } from "@/lib/dept-view";
import type { AmendmentInfo } from "@/lib/amendments-shared";
import { seesTestOrders } from "@/lib/test-orders-shared";

/**
 * Per-SO discussion, as two-party conversations.
 *
 * A message names its author's side (`dept_role`) and, optionally, the
 * department it was sent to (`to_role`). A message with no recipient is
 * addressed to Central Visibility — which is the shape every message had
 * before departments could talk to each other, so nothing stored needs
 * rewriting.
 *
 * The two parties are therefore `dept_role` and `to_role ?? central`, and a
 * conversation is strictly between them. Everyone — Central included — sees
 * only the conversations they are in: a department talks to Central and to
 * each other department, Central talks to each department. Two departments
 * talking to each other is theirs alone. Each side also has a conversation
 * with itself — its own team — stored with itself on both sides
 * (dept_role = to_role).
 *
 * Its author may edit an entry (it then says so) or delete it — nobody
 * else may — see editMessage / deleteMessage.
 */

export type OrderMessage = {
  id: string;
  dept_role: string;
  /** Who it was sent to, or null for Central Visibility. */
  to_role: string | null;
  author_id: string | null;
  author_name: string;
  author_role: string;
  kind: string;
  body: string;
  created_at: string;
  /** When its author last changed it, or null. */
  edited_at: string | null;
  mine: boolean;
  /** The people it tags (@Name). */
  mentions?: { user_id: string; name: string }[];
  /** An amendment request (kind 'amendment'): the request it is a copy of. */
  amendment?: AmendmentInfo | null;
};

/** A discussion entry is a plain note or a flagged delay. */
export type MessageKind = "note" | "delay";

export function isMessageKind(value: string): value is MessageKind {
  return value === "note" || value === "delay";
}

/** One conversation on an SO — who it is with, and its activity. */
export type ConversationSummary = {
  /** The other side: a department role, or 'central_visibility'. */
  peer: string;
  total: number;
  unread: number;
  last_at: string | null;
  last_body: string | null;
};

const ISO = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`;

// Every column the UI renders for a message, aliased consistently so the
// read and the insert-returning share one shape.
const MESSAGE_COLUMNS = `m.id, m.dept_role, m.to_role, m.author_id,
            m.author_name, m.author_role, m.kind, m.body,
            to_char(m.created_at AT TIME ZONE 'UTC', ${ISO}) AS created_at,
            to_char(m.edited_at AT TIME ZONE 'UTC', ${ISO}) AS edited_at,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('user_id', mm.user_id, 'name', mu.full_name))
                        FROM order_message_mentions mm JOIN users mu ON mu.id = mm.user_id
                       WHERE mm.message_id = m.id), '[]'::jsonb) AS mentions,
            (SELECT jsonb_build_object('id', a.id, 'status', a.status, 'ec_nos', to_jsonb(a.ec_nos), 'sent_to', to_jsonb(a.sent_to),
                                       'status_remark', a.status_remark, 'status_by_name', a.status_by_name,
                                       'status_at', to_char(a.status_at AT TIME ZONE 'UTC', ${ISO}))
               FROM order_amendments a WHERE a.id = m.amendment_id) AS amendment`;

/**
 * A message's chat as the pair of its sides, in order: its author's side and
 * who it went to (no recipient: Central). A guest's access (order_chat_guests)
 * is to one such pair.
 */
export const PAIR_A = `LEAST(m.dept_role, COALESCE(m.to_role, 'central_visibility'))`;
export const PAIR_B = `GREATEST(m.dept_role, COALESCE(m.to_role, 'central_visibility'))`;
/** The message's chat as a guest names it ("g:a|b"). */
const GUEST_KEY = `('g:' || ${PAIR_A} || '|' || ${PAIR_B})`;
/** The viewer (by the user-id parameter) was tagged into the message's chat. */
const guestSql = (uidParam: string) =>
  `EXISTS (SELECT 1 FROM order_chat_guests g
            WHERE g.user_id = ${uidParam} AND g.order_id = m.order_id
              AND g.lane_a = ${PAIR_A} AND g.lane_b = ${PAIR_B})`;

export const MAX_MESSAGE_LENGTH = 2000;

/**
 * The side of a conversation a role speaks for. A Rep Manager is on the Reps'
 * side: the "rep" lane, scoped to their team's SOs by the callers (repOwns),
 * so a manager and their reps read the same conversations rather than a
 * second, empty lane.
 */
export function laneOf(role: string): string {
  // Order Making SO and PO are one side too (lib/roles chatLane).
  return chatLane(role);
}

/** The department roles a conversation can be with — every non-central role that is its own side (CRM and 360° View only read). */
export const DEPARTMENT_LANES: Role[] = ALL_ROLES.filter((r) => !isCentral(r) && !hasNoChat(r) && laneOf(r) === r);

/** Central Visibility as a conversation partner. Admin shares this side. */
export const CENTRAL_PEER = "central_visibility";

function isDepartmentLane(value: string): value is Role {
  return (DEPARTMENT_LANES as string[]).includes(value);
}

function isPeer(value: string): boolean {
  return value === CENTRAL_PEER || isDepartmentLane(value) || isGuestPeer(value);
}

/** A chat someone was tagged into, named by its two sides. */
function isGuestPeer(value: string): boolean {
  const pair = parseGuestPeer(value);
  return !!pair && pair.every((p) => p === CENTRAL_PEER || isDepartmentLane(p));
}

/**
 * Who this user can hold a conversation with on an SO.
 *
 * A department talks to its own team, every other department and Central;
 * Central talks to its own team and each department.
 */
export function peersFor(role: string): string[] {
  role = laneOf(role);
  if (isCentral(role)) return [CENTRAL_PEER, ...DEPARTMENT_LANES];
  if (!isDepartmentLane(role)) return [];
  return [role, ...DEPARTMENT_LANES.filter((r) => r !== role), CENTRAL_PEER];
}

/**
 * Whether a delay may be logged in this conversation: in any of them — with
 * Central or department to department — a department can say what is holding
 * it up, and the delay goes on the SO's delay log.
 */
export function canLogDelay(role: string, peer: string): boolean {
  return canUsePeer(role, peer);
}

/** Whether this user may open and post in the conversation with `peer`. */
export function canUsePeer(role: string, peer: string): boolean {
  return peersFor(role).includes(peer);
}

/**
 * Which messages belong to the viewer's conversation with `peer`. Both sides
 * are pinned, so nothing from a third party leaks in.
 *
 * Central is one side of every conversation it can open, and a message with no
 * recipient is exactly the one addressed to Central — so their filter is the
 * department plus that.
 *
 * `peerParam` and `roleParam` are the parameter placeholders to substitute.
 */
function conversationSql(viewerRole: string, peerParam: string, roleParam: string) {
  if (isCentral(viewerRole)) {
    // Central's own team: Central on both sides.
    return `((m.dept_role = ${peerParam} AND m.to_role IS NULL)
            OR (${peerParam} = '${CENTRAL_PEER}' AND m.dept_role = '${CENTRAL_PEER}' AND m.to_role = '${CENTRAL_PEER}'))`;
  }
  // One side wrote to the other — which, with peer = role, is the own team.
  return `((m.dept_role = ${peerParam} AND COALESCE(m.to_role, '${CENTRAL_PEER}') = ${roleParam})
           OR (m.dept_role = ${roleParam} AND COALESCE(m.to_role, '${CENTRAL_PEER}') = ${peerParam}))`;
}

/** Every message this user may see at all: their side's chats, and (given their user id) the chats they were tagged into. */
function visibleSql(viewerRole: string, roleParam: string, uidParam?: string) {
  const own = memberSql(viewerRole, roleParam);
  const seen = uidParam ? `(${own} OR ${guestSql(uidParam)})` : own;
  // A test order's chat (lib/test-orders): Admin's and 360° View's only — in no
  // one else's inbox, unread count or delay log.
  return seesTestOrders(viewerRole)
    ? seen
    : `(${seen} AND NOT EXISTS (SELECT 1 FROM orders ot WHERE ot.id = m.order_id AND ot.is_test))`;
}

/** The messages in chats the viewer's side is in. */
function memberSql(viewerRole: string, roleParam: string) {
  // Central is a party to exactly the messages that name no other recipient,
  // and to its own team's.
  if (isCentral(viewerRole)) {
    return `(m.to_role IS NULL OR (m.dept_role = '${CENTRAL_PEER}' AND m.to_role = '${CENTRAL_PEER}'))`;
  }
  return `(m.dept_role = ${roleParam}
           OR COALESCE(m.to_role, '${CENTRAL_PEER}') = ${roleParam})`;
}

/**
 * Which conversation a message counts towards for this viewer — the key its
 * read marker is stored under. Central files everything under the author's
 * department, so their unread never double-counts a department-to-department
 * message that involves two of their conversations.
 */
function peerOfSql(viewerRole: string, roleParam: string) {
  const member = memberSql(viewerRole, roleParam);
  if (isCentral(viewerRole)) return `CASE WHEN ${member} THEN m.dept_role ELSE ${GUEST_KEY} END`;
  return `CASE WHEN NOT ${member} THEN ${GUEST_KEY}
               WHEN m.to_role IS NULL THEN '${CENTRAL_PEER}'
               WHEN m.dept_role = ${roleParam} THEN m.to_role
               ELSE m.dept_role END`;
}

/**
 * Append the viewer's role to a query's parameters, but only when the SQL will
 * reference it: every predicate above collapses to a constant for Central, and
 * Postgres rejects a parameter the statement never binds.
 */
function withRole(
  viewer: { role: string },
  params: unknown[]
): { param: string; params: unknown[] } {
  if (isCentral(viewer.role)) return { param: "", params };
  return { param: `$${params.length + 1}`, params: [...params, laneOf(viewer.role)] };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** One conversation on one SO, oldest first. */
export async function listMessages(
  orderId: string,
  peer: string,
  viewer: { id: string; role: string }
): Promise<OrderMessage[]> {
  const pair = parseGuestPeer(peer);
  if (pair) {
    // Access to it is the caller's to check (canOpenChat).
    const r = await query<OrderMessage>(
      `SELECT ${MESSAGE_COLUMNS}, (m.author_id = $4) AS mine
         FROM order_messages m
        WHERE m.order_id = $1 AND ${PAIR_A} = $2 AND ${PAIR_B} = $3
        ORDER BY m.created_at ASC`,
      [orderId, pair[0], pair[1], viewer.id]
    );
    return r.rows;
  }
  if (!canUsePeer(viewer.role, peer)) return [];
  const { param, params } = withRole(viewer, [orderId, peer, viewer.id]);
  const result = await query<OrderMessage>(
    `SELECT ${MESSAGE_COLUMNS},
            (m.author_id = $3) AS mine
       FROM order_messages m
      WHERE m.order_id = $1
        AND ${conversationSql(viewer.role, "$2", param)}
      ORDER BY m.created_at ASC`,
    params
  );
  return result.rows;
}

/**
 * Every conversation the viewer may hold on one SO, including the empty ones,
 * so a department can start one with a department that has not posted yet.
 */
export async function listConversations(
  orderId: string,
  viewer: { id: string; role: string }
): Promise<ConversationSummary[]> {
  // A Spare SO is none of Drawing's, Purchase's or Quality's work, so there
  // is no conversation to hold with them about it.
  const spare = await query<{ spare: boolean }>(
    `SELECT lower(btrim(COALESCE(order_type, ''))) = 'spare' AS spare FROM orders WHERE id = $1`,
    [orderId]
  );
  const peers = peersFor(viewer.role).filter(
    (p) => !(spare.rows[0]?.spare && (p === "drawing" || p === "purchase" || p === "qc"))
  );
  if (peersFor(viewer.role).length === 0) return [];

  const { param, params } = withRole(viewer, [orderId, viewer.id]);
  const result = await query<{
    peer: string;
    total: string;
    unread: string;
    last_at: string | null;
    last_body: string | null;
  }>(
    `SELECT ${peerOfSql(viewer.role, param)} AS peer,
            COUNT(*)::text AS total,
            COUNT(*) FILTER (
              WHERE m.author_id <> $2
                AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
            )::text AS unread,
            to_char(MAX(m.created_at) AT TIME ZONE 'UTC', ${ISO}) AS last_at,
            (ARRAY_AGG(m.body ORDER BY m.created_at DESC))[1] AS last_body
       FROM order_messages m
       LEFT JOIN order_message_reads r
              ON r.user_id = $2
             AND r.order_id = m.order_id
             AND r.dept_role = ${peerOfSql(viewer.role, param)}
      WHERE m.order_id = $1
        AND ${visibleSql(viewer.role, param, "$2")}
      GROUP BY 1`,
    params
  );

  const bySlug = new Map(result.rows.map((r) => [r.peer, r]));
  // The chats on this SO the viewer was tagged into, after their own.
  const guests = await query<{ peer: string }>(
    `SELECT 'g:' || lane_a || '|' || lane_b AS peer FROM order_chat_guests
      WHERE order_id = $1 AND user_id = $2 ORDER BY created_at`,
    [orderId, viewer.id]
  );
  for (const g of guests.rows) if (!peers.includes(g.peer) && isGuestPeer(g.peer)) peers.push(g.peer);
  return peers.map((peer) => {
    const row = bySlug.get(peer);
    return {
      peer,
      total: row ? Number(row.total) : 0,
      unread: row ? Number(row.unread) : 0,
      last_at: row?.last_at ?? null,
      last_body: row?.last_body ?? null,
    };
  });
}

/**
 * Unread counts keyed by order id, for badging a list of SOs. Counts only what
 * the viewer can see, and never their own messages.
 */
export async function unreadByOrder(
  orderIds: string[],
  viewer: { id: string; role: string }
): Promise<Record<string, number>> {
  if (peersFor(viewer.role).length === 0 || orderIds.length === 0) return {};

  const { param, params } = withRole(viewer, [orderIds, viewer.id]);
  const result = await query<{ order_id: string; unread: string }>(
    `SELECT m.order_id, COUNT(*)::text AS unread
       FROM order_messages m
       LEFT JOIN order_message_reads r
              ON r.user_id = $2
             AND r.order_id = m.order_id
             AND r.dept_role = ${peerOfSql(viewer.role, param)}
      WHERE m.order_id = ANY($1)
        AND ${visibleSql(viewer.role, param, "$2")}
        AND m.author_id <> $2
        AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
      GROUP BY m.order_id`,
    params
  );

  const counts: Record<string, number> = {};
  for (const row of result.rows) counts[row.order_id] = Number(row.unread);
  return counts;
}

/**
 * The newest thing the viewer can see on one SO — a change token for the
 * long poll: the newest entry, how many there are and the latest edit, so a
 * message arriving, changed or deleted in any conversation on the order — not
 * just the one on screen — moves it.
 */
export async function latestActivity(
  orderId: string,
  viewer: { id: string; role: string }
): Promise<string | null> {
  if (peersFor(viewer.role).length === 0) return null;
  const { param, params } = withRole(viewer, [orderId, viewer.id]);
  const result = await query<{ at: string | null }>(
    `SELECT CASE WHEN count(*) = 0 THEN NULL ELSE
              concat_ws('|', to_char(MAX(m.created_at) AT TIME ZONE 'UTC', ${ISO}), count(*),
                        to_char(MAX(m.edited_at) AT TIME ZONE 'UTC', ${ISO}),
                        -- An amendment marked Done / Rejected shows on its cards too.
                        (SELECT to_char(MAX(a.status_at) AT TIME ZONE 'UTC', ${ISO}) FROM order_amendments a WHERE a.order_id = $1)) END AS at
       FROM order_messages m
      WHERE m.order_id = $1 AND ${visibleSql(viewer.role, param, "$2")}`,
    params
  );
  return result.rows[0]?.at ?? null;
}

/** One unread discussion entry, for the header inbox. */
export type InboxEntry = {
  id: string;
  order_id: string;
  so_no: string | null;
  sl_no: number;
  dept_role: string;
  to_role: string | null;
  /** The conversation it belongs to from the viewer's side. */
  peer: string;
  author_name: string;
  author_role: string;
  kind: string;
  body: string;
  created_at: string;
};

/**
 * Unread discussion entries across every SO, newest first — what the header's
 * discussion icon shows. A user never sees their own messages here.
 */
export async function listDiscussionInbox(
  viewer: { id: string; role: string },
  limit = 20
): Promise<InboxEntry[]> {
  if (peersFor(viewer.role).length === 0) return [];
  const { param, params } = withRole(viewer, [viewer.id, limit]);
  const result = await query<InboxEntry>(
    `SELECT m.id, m.order_id, o.so_no, o.sl_no::int AS sl_no, m.dept_role,
            m.to_role, ${peerOfSql(viewer.role, param)} AS peer,
            m.author_name, m.author_role, m.kind, m.body,
            to_char(m.created_at AT TIME ZONE 'UTC', ${ISO}) AS created_at
       FROM order_messages m
       JOIN orders o ON o.id = m.order_id
       LEFT JOIN order_message_reads r
              ON r.user_id = $1
             AND r.order_id = m.order_id
             AND r.dept_role = ${peerOfSql(viewer.role, param)}
      WHERE ${visibleSql(viewer.role, param, "$1")}
        AND m.author_id <> $1
        AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
      ORDER BY m.created_at DESC
      LIMIT $2`,
    params
  );
  return result.rows;
}

/** One conversation on one SO, for the Discussion list. */
export type ChatSummary = {
  order_id: string;
  so_no: string | null;
  sl_no: number;
  client_name: string | null;
  reps: string | null;
  so_assignee_id: string | null;
  /** The other side, from the viewer's (the viewer's own lane: their own team). */
  peer: string;
  total: number;
  unread: number;
  last_at: string;
  last_body: string;
  last_author: string;
  /** The last entry's kind: note, delay or amendment. */
  last_kind: string;
  /** The last word is the other side's, on an SO still going: the viewer owes a reply. */
  waiting: boolean;
};

/** One page of the Discussion list, and the unread and waiting totals across all of it. */
export type ChatPage = { chats: ChatSummary[]; hasMore: boolean; unread: number; waiting: number };

/** An SO a search found, to start a chat on. */
export type SoHit = { order_id: string; so_no: string | null; sl_no: number; client_name: string | null };

/** Who the Discussion list is narrowed to, for those who see only some SOs. */
type ChatScope = {
  /** A Rep: only SOs whose Rep is one of these. */
  repNames?: string[];
  /** An Order Making SO member: only the SOs assigned to them. */
  assigneeId?: string;
};

/** A search term as ILIKE reads it: % and _ are themselves. */
const escapeLike = (term: string) => term.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The roles on the viewer's own side of a conversation. */
function ownSideRoles(role: string): string[] {
  if (isCentral(role)) return ["admin", CENTRAL_PEER];
  if (chatLane(role) === "order_making") return ["order_making", "order_making_so"];
  return isRep(role) ? ["rep", "rep_manager"] : [role];
}

/**
 * Every conversation the viewer is in, across all SOs, latest first — the
 * Discussion list, a page at a time. Read state is the same as the SO's own
 * chat. A search matches the SO No., client, the department or any message
 * (or its author); `peerHits` are the departments whose name matched.
 */
export async function listAllChats(
  viewer: { id: string; role: string },
  opts: {
    offset?: number;
    limit?: number;
    search?: string;
    peerHits?: string[];
    unreadOnly?: boolean;
    /** Only the chats waiting on a reply from the viewer, longest wait first. */
    waitingOnly?: boolean;
  } & ChatScope = {}
): Promise<ChatPage> {
  const peers = peersFor(viewer.role);
  if (peers.length === 0) return { chats: [], hasMore: false, unread: 0, waiting: 0 };
  const limit = Math.min(Math.max(opts.limit ?? 40, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const search = (opts.search ?? "").trim();
  const params: unknown[] = [viewer.id, peers];
  const add = (v: unknown) => `$${params.push(v)}`;
  const scope: string[] = [];
  if (opts.repNames) scope.push(`lower(btrim(COALESCE(o.reps, ''))) = ANY(${add(opts.repNames.map((n) => n.trim().toLowerCase()))}::text[])`);
  if (opts.assigneeId) scope.push(`o.so_assignee_id = ${add(opts.assigneeId)}`);
  // A chat they were tagged into is theirs whatever their SOs.
  const scopeSql = scope.length ? `AND (${scope.join(" AND ")} OR ${guestSql("$1")})` : "";
  const like = search ? add(`%${escapeLike(search)}%`) : "";
  const hits = search ? add(opts.peerHits ?? []) : "";
  const outer: string[] = [];
  if (search) {
    // A department that sees no client name cannot find a chat by it either.
    outer.push(
      canSeeClientInChat(viewer.role)
        ? `(c.hit OR c.so_no ILIKE ${like} OR c.client_name ILIKE ${like} OR c.peer = ANY(${hits}::text[]))`
        : `(c.hit OR c.so_no ILIKE ${like} OR c.peer = ANY(${hits}::text[]))`
    );
  }
  if (opts.unreadOnly) outer.push("c.unread > 0");
  if (opts.waitingOnly) outer.push("c.waiting");
  const own = add(ownSideRoles(viewer.role));
  const ownPeer = add(isCentral(viewer.role) ? CENTRAL_PEER : laneOf(viewer.role));
  const lim = add(limit + 1);
  const off = add(offset);
  const { param, params: all } = withRole(viewer, params);
  const peerOf = peerOfSql(viewer.role, param);
  const result = await query<ChatSummary & { all_unread: number; all_waiting: number }>(
    `WITH c AS (
       SELECT m.order_id, o.so_no, o.sl_no::int AS sl_no, o.client_name, o.reps,
              o.so_assignee_id::text AS so_assignee_id,
              ${peerOf} AS peer,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (
                WHERE m.author_id <> $1
                  AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
              )::int AS unread,
              MAX(m.created_at) AS last_ts,
              to_char(MAX(m.created_at) AT TIME ZONE 'UTC', ${ISO}) AS last_at,
              (ARRAY_AGG(m.body ORDER BY m.created_at DESC))[1] AS last_body,
              (ARRAY_AGG(m.author_name ORDER BY m.created_at DESC))[1] AS last_author,
              (ARRAY_AGG(m.kind ORDER BY m.created_at DESC))[1] AS last_kind,
              (ARRAY_AGG(m.author_role ORDER BY m.created_at DESC))[1] AS last_role,
              bool_and(${orderOpenSql("o")} AND ${orderStatusSql("o")} <> 'Fully dispatch') AS so_live,
              ${search ? `bool_or(m.body ILIKE ${like} OR m.author_name ILIKE ${like})` : "false"} AS hit
         FROM order_messages m
         JOIN orders o ON o.id = m.order_id
         LEFT JOIN order_message_reads r
                ON r.user_id = $1
               AND r.order_id = m.order_id
               AND r.dept_role = ${peerOf}
        WHERE ${visibleSql(viewer.role, param, "$1")}
          ${scopeSql}
        GROUP BY m.order_id, o.so_no, o.sl_no, o.client_name, o.reps, o.so_assignee_id, 7
     ),
     -- Only conversations the viewer may still open.
     v AS (SELECT c.*, (c.so_live AND c.peer <> ${ownPeer}::text AND c.peer NOT LIKE 'g:%'
                        AND NOT (c.last_role = ANY(${own}::text[]))) AS waiting
             FROM c WHERE c.peer = ANY($2::text[]) OR c.peer LIKE 'g:%')
     SELECT c.*, (SELECT COALESCE(SUM(unread), 0) FROM v)::int AS all_unread,
            (SELECT COUNT(*) FROM v WHERE v.waiting)::int AS all_waiting
       FROM v c
      ${outer.length ? `WHERE ${outer.join(" AND ")}` : ""}
      ORDER BY c.last_ts ${opts.waitingOnly ? "ASC" : "DESC"}, c.order_id, c.peer
      LIMIT ${lim} OFFSET ${off}`,
    all
  );
  const rows = result.rows;
  // A filtered page may be empty while other chats are unread or waiting.
  const totals = rows[0]
    ? { unread: rows[0].all_unread, waiting: rows[0].all_waiting }
    : outer.length || offset
      ? await listAllChats(viewer, { repNames: opts.repNames, assigneeId: opts.assigneeId, limit: 1 })
      : { unread: 0, waiting: 0 };
  // Planning, Assembly & Packing, Purchase and Quality: no client name.
  const chats = rows.slice(0, limit).map((c) => (canSeeClientInChat(viewer.role) ? c : { ...c, client_name: null }));
  return { chats, hasMore: rows.length > limit, unread: totals.unread, waiting: totals.waiting };
}

/**
 * The SOs the viewer may find to start a chat on, by SO No., EC No., client or
 * client code: only those they can already see — a Rep their own, a department
 * those in its queue.
 */
export async function searchSosForChat(viewer: { id: string; role: string }, term: string, scope: ChatScope = {}): Promise<SoHit[]> {
  const search = term.trim();
  if (search.length < 2 || peersFor(viewer.role).length === 0) return [];
  const params: unknown[] = [`%${escapeLike(search)}%`, `${escapeLike(search)}%`];
  const add = (v: unknown) => `$${params.push(v)}`;
  const view = deptViewForRole(viewer.role);
  const reach = scope.repNames
    ? `lower(btrim(COALESCE(o.reps, ''))) = ANY(${add(scope.repNames.map((n) => n.trim().toLowerCase()))}::text[])`
    : scope.assigneeId
      ? `o.so_assignee_id = ${add(scope.assigneeId)}`
      : isCentral(viewer.role) || viewer.role === "order_making"
        ? // A test order (lib/test-orders): Admin's to find, nobody else's.
          viewer.role === "admin" ? "TRUE" : "NOT o.is_test"
        : view
          ? deptQueueSql(view.key, "o")
          : releasedSql("o");
  const result = await query<SoHit>(
    `SELECT o.id AS order_id, o.so_no, o.sl_no::int AS sl_no, o.client_name
       FROM orders o
      WHERE (${reach})
        AND (o.so_no ILIKE $1 ${canSeeClientInChat(viewer.role) ? "OR o.client_name ILIKE $1 OR o.client_code ILIKE $1" : ""}
             OR EXISTS (SELECT 1 FROM order_items it WHERE it.order_id = o.id AND it.ec_no::text ILIKE $1))
      ORDER BY (o.so_no ILIKE $2) DESC, o.sl_no DESC
      LIMIT 8`,
    params
  );
  // Planning, Assembly & Packing, Purchase and Quality: no client name.
  return canSeeClientInChat(viewer.role) ? result.rows : result.rows.map((r) => ({ ...r, client_name: null }));
}

/** Everything unread in the viewer's chats, read now. How many conversations it took. */
export async function markAllChatsRead(viewer: { id: string; role: string }, scope: ChatScope = {}): Promise<number> {
  const peers = peersFor(viewer.role);
  if (peers.length === 0) return 0;
  const base: unknown[] = [viewer.id, peers];
  const { param, params } = withRole(viewer, base);
  const add = (v: unknown) => `$${params.push(v)}`;
  const conds: string[] = [];
  if (scope.repNames) conds.push(`lower(btrim(COALESCE(o.reps, ''))) = ANY(${add(scope.repNames.map((n) => n.trim().toLowerCase()))}::text[])`);
  if (scope.assigneeId) conds.push(`o.so_assignee_id = ${add(scope.assigneeId)}`);
  const scopeSql = conds.length ? `AND (${conds.join(" AND ")} OR ${guestSql("$1")})` : "";
  const peerOf = peerOfSql(viewer.role, param);
  const result = await query(
    `INSERT INTO order_message_reads (user_id, order_id, dept_role, last_read_at)
     SELECT DISTINCT $1::uuid, m.order_id, ${peerOf}, now()
       FROM order_messages m
       JOIN orders o ON o.id = m.order_id
       LEFT JOIN order_message_reads r
              ON r.user_id = $1
             AND r.order_id = m.order_id
             AND r.dept_role = ${peerOf}
      WHERE ${visibleSql(viewer.role, param, "$1")}
        AND (${peerOf} = ANY($2::text[]) OR ${peerOf} LIKE 'g:%')
        AND m.author_id <> $1
        AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
        ${scopeSql}
     ON CONFLICT (user_id, order_id, dept_role) DO UPDATE SET last_read_at = now()`,
    params
  );
  return result.rowCount ?? 0;
}

/** How many unread discussion entries the viewer has, in total: for a Rep, on their own SOs only. */
type UnreadViewer = { id: string; role: string; rep_names?: string[] };

/**
 * The FROM … WHERE of every SO-chat message this user has not read yet,
 * across all their SOs: their side's chats and the chats they were tagged
 * into, others' messages only, scoped as their badge is (an Order Making SO
 * user to their assigned SOs, a Rep to their reps' SOs).
 */
function unreadFrom(viewer: UnreadViewer): { sql: string; params: unknown[] } {
  const { param, params } = withRole(viewer, [viewer.id]);
  const repScope = isRep(viewer.role)
    ? `AND (${guestSql("$1")} OR EXISTS (SELECT 1 FROM orders so WHERE so.id = m.order_id
         AND lower(btrim(COALESCE(so.reps, ''))) = ANY($${params.push((viewer.rep_names ?? []).map((n) => n.trim().toLowerCase()))}::text[])))`
    : "";
  const sql = `FROM order_messages m
       LEFT JOIN order_message_reads r
              ON r.user_id = $1
             AND r.order_id = m.order_id
             AND r.dept_role = ${peerOfSql(viewer.role, param)}
      WHERE ${visibleSql(viewer.role, param, "$1")}
        AND m.author_id <> $1
        AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
        ${viewer.role === "order_making_so" ? `AND (${guestSql("$1")} OR EXISTS (SELECT 1 FROM orders so WHERE so.id = m.order_id AND so.so_assignee_id = $1))` : ""}
        ${repScope}`;
  return { sql, params };
}

export async function countDiscussionUnread(viewer: UnreadViewer): Promise<number> {
  if (peersFor(viewer.role).length === 0) return 0;
  const { sql, params } = unreadFrom(viewer);
  const result = await query<{ n: string }>(`SELECT COUNT(*)::text AS n ${sql}`, params);
  return Number(result.rows[0]?.n ?? 0);
}

/** Age bands of an unread message, in days: under 1, 1–3, 3–7, 7–30, 30 and over. */
export const UNREAD_AGE_DAYS = [1, 3, 7, 30] as const;

/** One user's unread SO-chat messages, for the admin's unread analysis. */
export type UnreadChatStats = {
  messages: number;
  /** SOs with at least one unread message. */
  orders: number;
  /** When the oldest unread message was posted (ISO), or null. */
  oldest: string | null;
  /** Unread messages per age band (UNREAD_AGE_DAYS), five counts. */
  ages: number[];
  /** Unread messages by the side that wrote them (its chat lane). */
  bySource: Record<string, number>;
};

/** Counts only — never a message's text. Same scope as countDiscussionUnread. */
export async function unreadChatStats(viewer: UnreadViewer): Promise<UnreadChatStats> {
  const empty: UnreadChatStats = { messages: 0, orders: 0, oldest: null, ages: [0, 0, 0, 0, 0], bySource: {} };
  if (peersFor(viewer.role).length === 0) return empty;
  const { sql, params } = unreadFrom(viewer);
  const band = `CASE ${UNREAD_AGE_DAYS.map((d, i) => `WHEN m.created_at > now() - interval '${d} days' THEN ${i}`).join(" ")} ELSE ${UNREAD_AGE_DAYS.length} END`;
  const result = await query<{ order_id: string; src: string; band: number; n: number; oldest: string }>(
    `SELECT m.order_id, m.dept_role AS src, ${band} AS band, COUNT(*)::int AS n,
            to_char(MIN(m.created_at) AT TIME ZONE 'UTC', ${ISO}) AS oldest
     ${sql}
      GROUP BY 1, 2, 3`,
    params
  );
  const orders = new Set<string>();
  for (const r of result.rows) {
    empty.messages += r.n;
    empty.ages[r.band] += r.n;
    orders.add(r.order_id);
    const src = chatLane(r.src);
    empty.bySource[src] = (empty.bySource[src] ?? 0) + r.n;
    if (!empty.oldest || r.oldest < empty.oldest) empty.oldest = r.oldest;
  }
  empty.orders = orders.size;
  return empty;
}

/** One logged delay, for the delay-log table. */
export type DelayLog = {
  id: string;
  dept_role: string;
  author_name: string;
  author_role: string;
  body: string;
  created_at: string;
};

/** The delay log of one SO, with that SO's target dates for context. */
export type DelayLogReport = {
  so_no: string | null;
  sl_no: number;
  targets: Record<string, string | null>;
  logs: DelayLog[];
};

/**
 * Every delay logged against one SO, oldest first. A department sees the
 * delays in conversations it is part of; Central sees all of them.
 */
export async function listDelayLogs(
  orderId: string,
  viewer: { id: string; role: string }
): Promise<DelayLogReport> {
  const order = await query<{
    so_no: string | null;
    sl_no: number;
    drg_target_date: string | null;
    purchase_target_date: string | null;
    qc_doc_target_date: string | null;
    dispatch_team_target_date: string | null;
    dispatch_target_date: string | null;
    dispatch_target_revised_date: string | null;
  }>(
    `SELECT so_no, sl_no::int AS sl_no,
            to_char(drg_target_date, 'YYYY-MM-DD')           AS drg_target_date,
            to_char(purchase_target_date, 'YYYY-MM-DD')      AS purchase_target_date,
            to_char(qc_doc_target_date, 'YYYY-MM-DD')        AS qc_doc_target_date,
            to_char(dispatch_team_target_date, 'YYYY-MM-DD') AS dispatch_team_target_date,
            to_char(dispatch_target_date, 'YYYY-MM-DD')      AS dispatch_target_date,
            to_char(dispatch_target_revised_date, 'YYYY-MM-DD')
              AS dispatch_target_revised_date
       FROM orders WHERE id = $1`,
    [orderId]
  );
  const row = order.rows[0];
  const { so_no = null, sl_no = 0, ...targets } = row ?? {};

  if (peersFor(viewer.role).length === 0) {
    return { so_no, sl_no, targets, logs: [] };
  }

  const { param, params } = withRole(viewer, [orderId]);
  const result = await query<DelayLog>(
    `SELECT m.id, m.dept_role, m.author_name, m.author_role, m.body,
            to_char(m.created_at AT TIME ZONE 'UTC', ${ISO}) AS created_at
       FROM order_messages m
      WHERE m.order_id = $1
        AND ${visibleSql(viewer.role, param)}
        AND m.kind = 'delay'
      ORDER BY m.created_at ASC`,
    params
  );

  return { so_no, sl_no, targets, logs: result.rows };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * The two sides a message is stored as.
 *
 * Central's messages keep the original shape — the department in `dept_role`,
 * no recipient — so their conversations read exactly as they always have. A
 * department writes its own role as the author side, and names the department
 * it is asking; addressing Central means no recipient, which is the same shape
 * again.
 */
export function sidesFor(
  role: string,
  peer: string
): { deptRole: string; toRole: string | null } | null {
  role = laneOf(role);
  if (!canUsePeer(role, peer) || !isPeer(peer)) return null;
  // Central's own team: Central on both sides.
  if (isCentral(role)) return peer === CENTRAL_PEER ? { deptRole: CENTRAL_PEER, toRole: CENTRAL_PEER } : { deptRole: peer, toRole: null };
  return { deptRole: role, toRole: peer === CENTRAL_PEER ? null : peer };
}

/** A guest chat's message, stored as its two sides would store it (Central: no recipient). */
export function guestSides(peer: string): { deptRole: string; toRole: string | null } | null {
  const pair = parseGuestPeer(peer);
  if (!pair || !isGuestPeer(peer)) return null;
  const [a, b] = pair;
  if (a === CENTRAL_PEER && b === CENTRAL_PEER) return { deptRole: CENTRAL_PEER, toRole: CENTRAL_PEER };
  if (b === CENTRAL_PEER) return { deptRole: a, toRole: null };
  if (a === CENTRAL_PEER) return { deptRole: b, toRole: null };
  return { deptRole: a, toRole: b };
}

/** Whether the user was tagged into this chat (a guest chat's key) on this SO. */
export async function isChatGuest(userId: string, orderId: string, peer: string): Promise<boolean> {
  const pair = parseGuestPeer(peer);
  if (!pair) return false;
  const r = await query(
    `SELECT 1 FROM order_chat_guests WHERE order_id = $1 AND lane_a = $2 AND lane_b = $3 AND user_id = $4`,
    [orderId, pair[0], pair[1], userId]
  );
  return (r.rowCount ?? 0) > 0;
}

/** Whether the user was tagged into any chat on this SO. */
export async function isGuestOnOrder(userId: string, orderId: string): Promise<boolean> {
  const r = await query(`SELECT 1 FROM order_chat_guests WHERE order_id = $1 AND user_id = $2 LIMIT 1`, [orderId, userId]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Tag people in a message: each tag is kept on it, and anyone tagged from
 * outside the chat's two sides becomes its guest (for good). Returns those
 * newly tagged, with the chat's sides, for their notifications.
 */
export async function addMentions(input: {
  messageId: string;
  orderId: string;
  deptRole: string;
  toRole: string | null;
  userIds: string[];
  addedBy: string;
}): Promise<{ id: string; full_name: string; guest: boolean }[]> {
  const ids = [...new Set(input.userIds)].filter((id) => /^[0-9a-f-]{36}$/i.test(id) && id !== input.addedBy).slice(0, 20);
  if (ids.length === 0) return [];
  const users = await query<{ id: string; full_name: string; role: string; identity_user_id: string | null }>(
    `SELECT id, full_name, role, identity_user_id::text AS identity_user_id FROM users WHERE id = ANY($1::uuid[]) AND status = 'approved'`,
    [ids]
  );
  // Nobody refused or withdrawn at Risansi Digital is tagged.
  const granted = await hubApproved();
  const sides = [input.deptRole, input.toRole ?? CENTRAL_PEER].sort();
  const out: { id: string; full_name: string; guest: boolean }[] = [];
  for (const u of users.rows.filter(inAtHub(granted))) {
    if (hasNoChat(u.role)) continue;
    const side = isCentral(u.role) ? CENTRAL_PEER : laneOf(u.role);
    const guest = !sides.includes(side);
    await query(`INSERT INTO order_message_mentions (message_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [input.messageId, u.id]);
    if (guest) {
      await query(
        `INSERT INTO order_chat_guests (order_id, lane_a, lane_b, user_id, added_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING`,
        [input.orderId, sides[0], sides[1], u.id, input.addedBy]
      );
    }
    out.push({ id: u.id, full_name: u.full_name, guest });
  }
  return out;
}

/** Everyone who can be tagged: approved users with a chat, by their side. */
/**
 * The Risansi Digital accounts with an Approved grant on this portal — null
 * when the hub does not answer (the portal's own status then stands). Refused
 * (Rejected), withdrawn (Revoked) or pending: not in it.
 */
export async function hubApproved(): Promise<Set<string> | null> {
  try {
    const g = await identityDb.query<{ user_id: string }>(
      `SELECT user_id::text AS user_id FROM identity.app_grants WHERE app_slug = 'so2dispatch' AND status = 'Approved'`
    );
    return new Set(g.rows.map((x) => x.user_id));
  } catch (error) {
    console.error("Could not read the hub grants:", error);
    return null;
  }
}

/** A portal account still in at the hub: not linked to it, or linked with an Approved grant. */
export const inAtHub = (granted: Set<string> | null) => (u: { identity_user_id: string | null }) =>
  !granted || !u.identity_user_id || granted.has(u.identity_user_id);

export async function listChatPeople(): Promise<{ id: string; name: string; side: string }[]> {
  const r = await query<{ id: string; full_name: string; role: string; identity_user_id: string | null }>(
    `SELECT id, full_name, role, identity_user_id::text AS identity_user_id FROM users WHERE status = 'approved' ORDER BY full_name`
  );
  // An account linked to Risansi Digital is in only while its grant there is
  // Approved: refused (Rejected), withdrawn (Revoked) or still pending, it is
  // not tagged. Should the hub not answer, the portal's own status stands.
  const granted = await hubApproved();
  return r.rows
    .filter((u) => !hasNoChat(u.role))
    .filter(inAtHub(granted))
    .map((u) => ({ id: u.id, name: u.full_name, side: isCentral(u.role) ? CENTRAL_PEER : laneOf(u.role) }));
}

export async function insertMessage(input: {
  orderId: string;
  deptRole: string;
  toRole: string | null;
  authorId: string;
  authorName: string;
  authorRole: string;
  body: string;
  // 'delay' flags the entry as a delay; the date it happened is its
  // created_at, so nothing else is stored.
  kind?: MessageKind;
}): Promise<OrderMessage> {
  const result = await query<OrderMessage>(
    `INSERT INTO order_messages
        (order_id, dept_role, to_role, author_id, author_name, author_role,
         body, kind)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, dept_role, to_role, author_id, author_name, author_role,
               kind, body,
               to_char(created_at AT TIME ZONE 'UTC', ${ISO}) AS created_at,
               NULL::text AS edited_at,
               true AS mine`,
    [
      input.orderId,
      input.deptRole,
      input.toRole,
      input.authorId,
      input.authorName,
      input.authorRole,
      input.body,
      input.kind ?? "note",
    ]
  );
  return result.rows[0];
}

/** What an edit or a delete touched: where it was, and what it said before. */
export type ChangedMessage = { order_id: string; dept_role: string; to_role: string | null; kind: string; body: string };

/** Change an entry's text — its author's own only. Null when it is not theirs (or gone). */
export async function editMessage(id: string, authorId: string, body: string): Promise<ChangedMessage | null> {
  const result = await query<ChangedMessage>(
    `UPDATE order_messages m SET body = $3, edited_at = now()
       FROM (SELECT id, body FROM order_messages WHERE id = $1) old
      WHERE m.id = old.id AND m.author_id = $2 AND m.amendment_id IS NULL
      RETURNING m.order_id, m.dept_role, m.to_role, m.kind, old.body`,
    [id, authorId, body]
  );
  return result.rows[0] ?? null;
}

/** Delete an entry — its author's own only. Null when it is not theirs (or gone). */
export async function deleteMessage(id: string, authorId: string): Promise<ChangedMessage | null> {
  const result = await query<ChangedMessage>(
    `DELETE FROM order_messages WHERE id = $1 AND author_id = $2 AND amendment_id IS NULL
      RETURNING order_id, dept_role, to_role, kind, body`,
    [id, authorId]
  );
  return result.rows[0] ?? null;
}

/**
 * Mark one conversation read up to now.
 *
 * Read state is keyed by conversation, not by lane: two departments talking to
 * each other and each talking to Central are separate threads, and reading one
 * must not clear another.
 */
export async function markConversationRead(
  userId: string,
  orderId: string,
  peer: string
): Promise<void> {
  if (!isPeer(peer)) return;
  await query(
    `INSERT INTO order_message_reads (user_id, order_id, dept_role, last_read_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id, order_id, dept_role)
     DO UPDATE SET last_read_at = now()`,
    [userId, orderId, peer]
  );
}
