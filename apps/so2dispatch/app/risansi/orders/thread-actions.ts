"use server";

import { getCurrentUser } from "@/lib/session";
import { query } from "@/lib/db";
import { getOrderRep, listOrderDeptStatuses } from "@/lib/orders";
import { orderStatusOf, acrossEcs } from "@/lib/order-row-view";
import { orderStatusSql, repMatches } from "@/lib/dept-view";
import { canSeeClientInChat, chatSide, hasNoChat, isRep, chatLabel, parseGuestPeer } from "@/lib/roles";
import { emitNotification, emitToUser } from "@/lib/notifications";
import { AMENDMENT_STATUSES, amendmentTargets, canDecideAmendment, type AmendmentStatus } from "@/lib/amendments-shared";
import { AmendmentError, amendmentOfMessage, createAmendment, decideAmendment, editAmendment, getAmendment } from "@/lib/amendments";
import { logAudit } from "@/lib/audit";
import { subjectForOrder } from "@/lib/audit-subject";

import {
  addMentions,
  guestSides,
  isChatGuest,
  isGuestOnOrder,
  listChatPeople,
  canLogDelay,
  canUsePeer,
  deleteMessage,
  editMessage,
  insertMessage,
  isMessageKind,
  listConversations,
  listDelayLogs,
  listDiscussionInbox,
  listAllChats,
  listMessages,
  markAllChatsRead,
  markConversationRead,
  searchSosForChat,
  sidesFor,
  MAX_MESSAGE_LENGTH,
  type ChatPage,
  type ConversationSummary,
  type DelayLogReport,
  type InboxEntry,
  type OrderMessage,
  type SoHit,
} from "@/lib/order-messages";
import { isAssignedTo } from "@/lib/so-assignment";

/**
 * A Rep talks only on their own SOs, a Rep Manager on their team's too: every
 * Rep and Rep Manager shares the one "rep" lane, so the SO itself must be
 * theirs. Anyone else is not limited here.
 */
async function repOwns(user: { id?: string; role: string; rep_names?: string[] }, orderId: string): Promise<boolean> {
  // An Order Making SO member: only the SOs assigned to them.
  if (user.role === "order_making_so") return !!user.id && (await isAssignedTo(orderId, user.id));
  if (!isRep(user.role)) return true;
  return repMatches(await getOrderRep(orderId), user.rep_names);
}

/** Whether the user may open and post in this chat on this SO: their side's, or one they were tagged into. */
async function mayOpen(user: { id: string; role: string; rep_names?: string[] }, orderId: string, peer: string): Promise<boolean> {
  if (parseGuestPeer(peer)) return isChatGuest(user.id, orderId, peer);
  return canUsePeer(user.role, peer) && (await repOwns(user, orderId));
}

/** Whether the user may see this SO's chats at all: theirs, or one they were tagged into. */
async function maySeeOrder(user: { id: string; role: string; rep_names?: string[] }, orderId: string): Promise<boolean> {
  return (await repOwns(user, orderId)) || (await isGuestOnOrder(user.id, orderId));
}

/** The sides a message in this chat is stored as, for this user (a guest chat: its own two). */
async function sidesIn(user: { id: string; role: string; rep_names?: string[] }, orderId: string, peer: string) {
  if (parseGuestPeer(peer)) return (await isChatGuest(user.id, orderId, peer)) ? guestSides(peer) : null;
  return sidesFor(user.role, peer);
}

export type ThreadResult =
  | { ok: true; messages: OrderMessage[] }
  | { ok: false; error: string };

export type ConversationsResult =
  | { ok: true; conversations: ConversationSummary[] }
  | { ok: false; error: string };

/**
 * Read one conversation on an SO and mark it read. The peer is authorized
 * against the caller's role, so a department can only ever open a conversation
 * it is part of, no matter what the browser asks for.
 */
export async function openThreadAction(
  orderId: string,
  peer: string
): Promise<ThreadResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!(await mayOpen(user, orderId, peer))) {
    return { ok: false, error: "You don't have access to that conversation." };
  }

  try {
    const messages = await listMessages(orderId, peer, user);
    await markConversationRead(user.id, orderId, peer);
    return { ok: true, messages };
  } catch (error) {
    console.error("openThreadAction failed:", error);
    return { ok: false, error: "Could not load the conversation." };
  }
}

/** Every conversation the caller may hold on one SO, with its unread count. */
export async function listConversationsAction(
  orderId: string
): Promise<ConversationsResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!(await maySeeOrder(user, orderId))) return { ok: false, error: "You don't have access to that conversation." };
  try {
    return { ok: true, conversations: await listConversations(orderId, user) };
  } catch (error) {
    console.error("listConversationsAction failed:", error);
    return { ok: false, error: "Could not load the conversation." };
  }
}

/**
 * Post into one conversation. The peer names the other side: a department for
 * Central, and for a department either another department or Central
 * Visibility. Which columns that lands in is sidesFor's business. `alsoTo` are
 * other conversations to post the same message in, each as private as ever.
 */
export async function postMessageAction(
  orderId: string,
  peer: string,
  body: string,
  kind = "note",
  alsoTo: string[] = [],
  /** The people tagged (@Name) in it: their user ids. */
  mentions: string[] = []
): Promise<ThreadResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };

  const sides = await sidesIn(user, orderId, peer);
  if (!sides) return { ok: false, error: "Pick who to send this to." };
  const guestChat = !!parseGuestPeer(peer);
  const others = [...new Set(Array.isArray(alsoTo) ? alsoTo : [])].filter((p) => p !== peer);
  // Every conversation checked before any is written to.
  const otherSides = await Promise.all(others.map((p) => sidesIn(user, orderId, p)));
  if (otherSides.some((x) => !x)) return { ok: false, error: "Pick who to send this to." };
  if (!guestChat && !(await repOwns(user, orderId))) return { ok: false, error: "You don't have access to that conversation." };

  const text = body.trim();
  if (text === "") return { ok: false, error: "Type a message first." };
  if (text.length > MAX_MESSAGE_LENGTH) {
    return {
      ok: false,
      error: `Messages are limited to ${MAX_MESSAGE_LENGTH} characters.`,
    };
  }

  try {
    const sent = await insertMessage({
      orderId,
      deptRole: sides.deptRole,
      toRole: sides.toRole,
      authorId: user.id,
      authorName: user.full_name,
      authorRole: user.role,
      body: text,
      // A public endpoint: the delay flag is checked here too. A guest posts notes.
      kind:
        !guestChat && isMessageKind(kind) && canLogDelay(user.role, peer) ? kind : "note",
    });
    await markConversationRead(user.id, orderId, peer);
    // Those tagged: kept on the message, a guest of the chat when outside it, and told.
    const tagged = await addMentions({
      messageId: sent.id,
      orderId,
      deptRole: sides.deptRole,
      toRole: sides.toRole,
      userIds: Array.isArray(mentions) ? mentions.filter((m) => typeof m === "string") : [],
      addedBy: user.id,
    });
    if (tagged.length) {
      const so = await query<{ so_no: string | null; sl_no: number }>(`SELECT so_no, sl_no::int AS sl_no FROM orders WHERE id = $1`, [orderId]);
      const soLabel = so.rows[0]?.so_no || `#${so.rows[0]?.sl_no ?? ""}`;
      const chat = `${chatLabel(sides.deptRole)} ↔ ${chatLabel(sides.toRole ?? "central_visibility")}`;
      const snippet = text.length > 140 ? `${text.slice(0, 140)}…` : text;
      for (const t of tagged) {
        await emitToUser({
          userId: t.id,
          type: "mention",
          orderId,
          message: `${user.full_name} tagged you in the ${chat} chat on ${soLabel}: "${snippet}"`,
        });
      }
    }
  } catch (error) {
    console.error("postMessageAction failed:", error);
    return { ok: false, error: "Could not send that message." };
  }

  // The others, one by one: one that fails does not undo those already sent.
  const failed: string[] = [];
  for (const [i, other] of others.entries()) {
    const s = otherSides[i]!;
    try {
      await insertMessage({
        orderId,
        deptRole: s.deptRole,
        toRole: s.toRole,
        authorId: user.id,
        authorName: user.full_name,
        authorRole: user.role,
        body: text,
        kind: !parseGuestPeer(other) && isMessageKind(kind) && canLogDelay(user.role, other) ? kind : "note",
      });
      await markConversationRead(user.id, orderId, other);
    } catch (error) {
      console.error("postMessageAction failed for", other, error);
      failed.push(chatLabel(other));
    }
  }
  if (failed.length) return { ok: false, error: `Sent, except to ${failed.join(", ")}.` };

  try {
    return { ok: true, messages: await listMessages(orderId, peer, user) };
  } catch (error) {
    console.error("postMessageAction failed:", error);
    return { ok: false, error: "Sent, but the conversation could not be reloaded." };
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where an entry sat, as the audit log says it: "Planning → Central Visibility". */
const laneOf = (m: { dept_role: string; to_role: string | null }) =>
  `${chatLabel(m.dept_role)} → ${chatLabel(m.to_role ?? "central_visibility")}`;

/**
 * Change one of your own entries (a note or a delay) in this conversation.
 * The old text goes to the audit log; the entry then says it was edited.
 */
export async function editMessageAction(orderId: string, peer: string, messageId: string, body: string): Promise<ThreadResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!UUID_RE.test(messageId)) return { ok: false, error: "That message is not here." };
  if (!(await mayOpen(user, orderId, peer))) return { ok: false, error: "You don't have access to that conversation." };
  const text = body.trim();
  if (text === "") return { ok: false, error: "A message can't be empty — delete it instead." };
  if (text.length > MAX_MESSAGE_LENGTH) return { ok: false, error: `Messages are limited to ${MAX_MESSAGE_LENGTH} characters.` };
  try {
    // An amendment: its text changes in the request and every copy, while it is Open.
    const amendmentId = await amendmentOfMessage(messageId);
    if (amendmentId) {
      const a = await getAmendment(amendmentId);
      if (!a || a.order_id !== orderId) return { ok: false, error: "That message is not here." };
      const done = await editAmendment(amendmentId, user.id, text);
      if (!done) return { ok: false, error: a.status === "Open" ? "Only its sender can edit an amendment." : `It is ${a.status}: it can no longer be edited.` };
      if (done.was !== text) {
        await logAudit({
          actor: { id: user.id, email: user.email, role: user.role },
          action: "message.edit",
          category: "activity",
          target: "Amendment",
          details: `Was: ${done.was.slice(0, 500)}\nNow: ${text.slice(0, 500)}`,
          subject: await subjectForOrder(orderId),
        });
      }
      return { ok: true, messages: await listMessages(orderId, peer, user) };
    }
    const was = await editMessage(messageId, user.id, text);
    if (!was || was.order_id !== orderId) return { ok: false, error: "Only its author can edit a message." };
    if (was.body !== text) {
      await logAudit({
        actor: { id: user.id, email: user.email, role: user.role },
        action: "message.edit",
        category: "activity",
        target: `${was.kind === "delay" ? "Delay" : "Note"} · ${laneOf(was)}`,
        details: `Was: ${was.body.slice(0, 500)}\nNow: ${text.slice(0, 500)}`,
        subject: await subjectForOrder(orderId),
      });
    }
    return { ok: true, messages: await listMessages(orderId, peer, user) };
  } catch (error) {
    console.error("editMessageAction failed:", error);
    return { ok: false, error: "Could not save that change." };
  }
}

/**
 * Delete one of your own entries (a note or a delay). A delay goes off the
 * delay log with it. Its text is kept in the audit log.
 */
export async function deleteMessageAction(orderId: string, peer: string, messageId: string): Promise<ThreadResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!UUID_RE.test(messageId)) return { ok: false, error: "That message is not here." };
  if (!(await mayOpen(user, orderId, peer))) return { ok: false, error: "You don't have access to that conversation." };
  try {
    if (await amendmentOfMessage(messageId)) return { ok: false, error: "An amendment is kept for the Amendments report: it cannot be deleted." };
    const gone = await deleteMessage(messageId, user.id);
    if (!gone || gone.order_id !== orderId) return { ok: false, error: "Only its author can delete a message." };
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "message.delete",
      category: "activity",
      target: `${gone.kind === "delay" ? "Delay" : "Note"} · ${laneOf(gone)}`,
      details: `Deleted: ${gone.body.slice(0, 1000)}`,
      subject: await subjectForOrder(gone.order_id),
    });
    return { ok: true, messages: await listMessages(orderId, peer, user) };
  } catch (error) {
    console.error("deleteMessageAction failed:", error);
    return { ok: false, error: "Could not delete that message." };
  }
}

export type InboxResult =
  | { ok: true; entries: InboxEntry[] }
  | { ok: false; error: string };

/** Unread discussion entries for the header icon. */
export async function discussionInboxAction(): Promise<InboxResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  try {
    const entries = await listDiscussionInbox(user);
    if (!isRep(user.role) && user.role !== "order_making_so") return { ok: true, entries };
    // A Rep: only the discussions on their own SOs.
    const owned = await Promise.all(entries.map((e) => (parseGuestPeer(e.peer) ? true : repOwns(user, e.order_id))));
    return { ok: true, entries: entries.filter((_, i) => owned[i]) };
  } catch (error) {
    console.error("discussionInboxAction failed:", error);
    return { ok: false, error: "Could not load discussions." };
  }
}

export type DelayLogsResult =
  | { ok: true; report: DelayLogReport }
  | { ok: false; error: string };

/** The delay log of one SO, for the modal and the PDF. */
export async function delayLogsAction(
  orderId: string
): Promise<DelayLogsResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!(await repOwns(user, orderId))) return { ok: false, error: "You don't have access to that SO." };
  try {
    return { ok: true, report: await listDelayLogs(orderId, user) };
  } catch (error) {
    console.error("delayLogsAction failed:", error);
    return { ok: false, error: "Could not load the delay log." };
  }
}

export type AllChatsResult =
  | ({ ok: true; role: string } & ChatPage)
  | { ok: false; error: string };

/**
 * One page of every SO conversation the user is in, latest first — the All
 * chats list. `peerHits`: the departments whose name the search matched.
 */
export async function allChatsAction(
  opts: { offset?: number; search?: string; peerHits?: string[]; unreadOnly?: boolean; waitingOnly?: boolean } = {}
): Promise<AllChatsResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  try {
    const page = await listAllChats(user, {
      offset: opts.offset,
      search: String(opts.search ?? "").slice(0, 100),
      peerHits: (opts.peerHits ?? []).filter((p) => typeof p === "string").slice(0, 30),
      unreadOnly: !!opts.unreadOnly,
      waitingOnly: !!opts.waitingOnly,
      ...chatScope(user),
    });
    return { ok: true, role: user.role, ...page };
  } catch (error) {
    console.error("allChatsAction failed:", error);
    return { ok: false, error: "Could not load the chats." };
  }
}

/** A Rep: their own SOs only; an Order Making SO member: the SOs assigned to them. */
function chatScope(user: { id: string; role: string; rep_names?: string[] }) {
  return {
    repNames: isRep(user.role) ? (user.rep_names ?? []) : undefined,
    assigneeId: user.role === "order_making_so" ? user.id : undefined,
  };
}

export type SoSearchResult = { ok: true; sos: SoHit[] } | { ok: false; error: string };

/** The SOs a search finds in Discussion, chat or not, to start one on. */
export async function searchSosForChatAction(term: string): Promise<SoSearchResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  try {
    return { ok: true, sos: await searchSosForChat(user, String(term ?? "").slice(0, 100), chatScope(user)) };
  } catch (error) {
    console.error("searchSosForChatAction failed:", error);
    return { ok: false, error: "Could not search the SOs." };
  }
}

/** Everything unread in Discussion, read now. Other people's unread stays theirs. */
export async function markAllChatsReadAction(): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  try {
    await markAllChatsRead(user, chatScope(user));
    return { ok: true };
  } catch (error) {
    console.error("markAllChatsReadAction failed:", error);
    return { ok: false, error: "Could not mark them as read." };
  }
}

/** Where a chat's SO stands: its order status and each department's word, no amounts. */
export type ChatSoDetails = {
  status: string;
  client_name: string | null;
  reps: string | null;
  secondary_reps: string | null;
  order_type: string | null;
  depts: { name: string; label: string; done: boolean }[];
};

export async function chatSoDetailsAction(orderId: string): Promise<{ ok: true; so: ChatSoDetails } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (hasNoChat(user.role) || !UUID_RE.test(orderId) || !(await maySeeOrder(user, orderId))) {
    return { ok: false, error: "You don't have access to that SO." };
  }
  try {
    const r = await query<{
      client_name: string | null;
      reps: string | null;
      secondary_reps: string | null;
      order_type: string | null;
      dispatch_status: string | null;
      clearance_status: string | null;
      om_status: string | null;
      accounts_hold_status: string | null;
    }>(
      `SELECT o.client_name, o.reps, o.secondary_reps, o.order_type, ${orderStatusSql("o")} AS dispatch_status,
              o.clearance_status, o.om_status, o.accounts_hold_status
         FROM orders o WHERE o.id = $1`,
      [orderId]
    );
    const row = r.rows[0];
    if (!row) return { ok: false, error: "SO not found." };
    const status = (await listOrderDeptStatuses([orderId])).get(orderId);
    const cells = [
      ["Drawing", acrossEcs(status, "drawing")],
      ["Purchase", acrossEcs(status, "purchase")],
      ["Quality", acrossEcs(status, "quality")],
      ["Planning", acrossEcs(status, "planning")],
      ["Assembly & Packing", acrossEcs(status, "assembly")],
      ["PI", status?.billing ?? null],
      ["Accounts", status?.accounts ?? null],
      ["Dispatch", status?.dispatch ?? null],
    ] as const;
    return {
      ok: true,
      so: {
        status: orderStatusOf(row),
        // Planning, Assembly & Packing, Purchase and Quality: no client name in the chat.
        client_name: canSeeClientInChat(user.role) ? row.client_name : null,
        reps: row.reps,
        secondary_reps: row.secondary_reps,
        order_type: row.order_type,
        depts: cells.flatMap(([name, c]) => (c && c.state !== "na" ? [{ name, label: c.label, done: c.state === "done" }] : [])),
      },
    };
  } catch (error) {
    console.error("chatSoDetailsAction failed:", error);
    return { ok: false, error: "Could not load the SO." };
  }
}

/** Everyone who can be tagged in a chat (@Name), with their side; the caller left out. */
export async function listChatPeopleAction(): Promise<{ ok: true; people: { id: string; name: string; side: string }[] } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (hasNoChat(user.role)) return { ok: false, error: "No chat." };
  try {
    return { ok: true, people: (await listChatPeople()).filter((p) => p.id !== user.id) };
  } catch (error) {
    console.error("listChatPeopleAction failed:", error);
    return { ok: false, error: "Could not load the people." };
  }
}

// ---------------------------------------------------------------------------
// Amendment requests (lib/amendments)
// ---------------------------------------------------------------------------

/** The SO's ECs, for the amendment's EC picker. */
export async function amendmentEcsAction(
  orderId: string
): Promise<{ ok: true; ecs: { id: string; ec_no: string | null; model_no: string | null }[] } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!UUID_RE.test(orderId) || !(await repOwns(user, orderId))) return { ok: false, error: "You don't have access to that SO." };
  const r = await query<{ id: string; ec_no: string | null; model_no: string | null }>(
    `SELECT id::text, ec_no, model_no FROM order_items WHERE order_id = $1 ORDER BY seq`,
    [orderId]
  );
  return { ok: true, ecs: r.rows };
}

export type AmendmentPostResult = { ok: true; messages: OrderMessage[]; peer: string } | { ok: false; error: string };

/**
 * Ask Order Making and Planning (never one's own side) to amend the SO or the
 * ECs picked (optional). One request, a copy in the sender's chat with each;
 * they hear of it. The chat shown after is the open one when it got a copy,
 * else the first that did.
 */
export async function postAmendmentAction(orderId: string, peer: string, body: string, itemIds: string[] = []): Promise<AmendmentPostResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (hasNoChat(user.role)) return { ok: false, error: "You don't have access to that conversation." };
  if (!UUID_RE.test(orderId) || !(await repOwns(user, orderId))) return { ok: false, error: "You don't have access to that SO." };
  const targets = amendmentTargets(user.role).filter((t) => canUsePeer(user.role, t));
  if (targets.length === 0) return { ok: false, error: "There is no one to send an amendment to." };
  const text = String(body ?? "").trim();
  if (text === "") return { ok: false, error: "Say what is to be amended." };
  if (text.length > MAX_MESSAGE_LENGTH) return { ok: false, error: `Messages are limited to ${MAX_MESSAGE_LENGTH} characters.` };
  const ids = [...new Set((Array.isArray(itemIds) ? itemIds : []).filter((x) => typeof x === "string" && UUID_RE.test(x)))];
  const side = chatSide(user.role);
  try {
    const { ecNos } = await createAmendment({
      orderId,
      itemIds: ids,
      body: text,
      user: { id: user.id, full_name: user.full_name, role: user.role },
      side,
      sentTo: targets,
      copies: targets.map((t) => sidesFor(user.role, t)!),
    });
    for (const t of targets) await markConversationRead(user.id, orderId, t);
    const so = (await query<{ so_no: string | null; sl_no: number }>(`SELECT so_no, sl_no::int AS sl_no FROM orders WHERE id = $1`, [orderId])).rows[0];
    const soLabel = so?.so_no || `#${so?.sl_no ?? ""}`;
    const ecs = ecNos.length ? ` (${ecNos.join(", ")})` : "";
    const snippet = text.length > 160 ? `${text.slice(0, 160)}…` : text;
    await Promise.all([
      emitNotification({
        roles: targets.flatMap((t) => (t === "order_making" ? ["order_making", "order_making_so"] : [t])),
        orderId,
        type: "amendment",
        message: `Amendment asked by ${user.full_name} (${chatLabel(side)}) on ${soLabel}${ecs}: "${snippet}"`,
      }),
      logAudit({
        actor: { id: user.id, email: user.email, role: user.role },
        action: "order.update",
        category: "activity",
        target: soLabel,
        details: `Amendment asked of ${targets.map(chatLabel).join(" and ")}${ecs}: ${text.slice(0, 500)}`,
        subject: await subjectForOrder(orderId),
      }),
    ]);
    const show = targets.includes(peer) ? peer : targets[0];
    return { ok: true, messages: await listMessages(orderId, show, user), peer: show };
  } catch (error) {
    if (error instanceof AmendmentError) return { ok: false, error: error.message };
    console.error("postAmendmentAction failed:", error);
    return { ok: false, error: "Could not send the amendment." };
  }
}

/** Order Making PO (or Admin) marks a request Done or Rejected — a rejection says why — or Open again. */
export async function decideAmendmentAction(
  orderId: string,
  peer: string,
  amendmentId: string,
  status: string,
  remark: string
): Promise<ThreadResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canDecideAmendment(user.role)) return { ok: false, error: "Only Order Making PO or Admin marks an amendment Done or Rejected." };
  if (!UUID_RE.test(amendmentId) || !(AMENDMENT_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "That amendment is not here." };
  if (!(await mayOpen(user, orderId, peer))) return { ok: false, error: "You don't have access to that conversation." };
  const note = String(remark ?? "").trim().slice(0, 1000);
  if (status === "Rejected" && !note) return { ok: false, error: "Say why it is rejected." };
  try {
    const a = await getAmendment(amendmentId);
    if (!a || a.order_id !== orderId) return { ok: false, error: "That amendment is not here." };
    const done = await decideAmendment(amendmentId, status as AmendmentStatus, status === "Open" ? "" : note, { id: user.id, full_name: user.full_name });
    if (!done) return { ok: false, error: "That amendment is not here." };
    const so = (await query<{ so_no: string | null; sl_no: number }>(`SELECT so_no, sl_no::int AS sl_no FROM orders WHERE id = $1`, [orderId])).rows[0];
    const soLabel = so?.so_no || `#${so?.sl_no ?? ""}`;
    const ecs = a.ec_nos.length ? ` (${a.ec_nos.join(", ")})` : "";
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: soLabel,
      details: `Amendment${ecs} by ${a.requested_by_name}: ${done.was} → ${status}${note && status !== "Open" ? ` — ${note}` : ""}`,
      subject: await subjectForOrder(orderId),
    });
    if (a.requested_by && a.requested_by !== user.id && status !== done.was) {
      await emitToUser({
        userId: a.requested_by,
        type: "amendment",
        orderId,
        message:
          status === "Open"
            ? `Your amendment request on ${soLabel}${ecs} is open again (${user.full_name}).`
            : `Your amendment request on ${soLabel}${ecs} was marked ${status} by ${user.full_name}${note ? `: "${note}"` : "."}`,
      });
    }
    return { ok: true, messages: await listMessages(orderId, peer, user) };
  } catch (error) {
    console.error("decideAmendmentAction failed:", error);
    return { ok: false, error: "Could not save that." };
  }
}
