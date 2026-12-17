import "server-only";
// The AI Assistant's transcripts, in schema `assistant` (db/schema.sql): kept
// out of public, so the agent's read-only role never reads what people asked.
// Every read takes the user id into its WHERE: there is no "get this
// conversation" that trusts the caller to have checked first.

import { query } from "@/lib/db";

export type AssistantConversation = {
  id: number;
  title: string | null;
  hufConversationId: string | null;
  createdAt: string;
  updatedAt: string;
  questionCount: number;
};

/** The conversation as the browser sees it: HUF's thread id is the server's alone. */
export type ClientConversation = Omit<AssistantConversation, "hufConversationId">;

export type AssistantMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  status: "pending" | "complete" | "failed";
  error: string | null;
  hufRunId: string | null;
  createdAt: string;
  /** When the answer landed (null on a question, and on an answer still running). */
  answeredAt: string | null;
};

const iso = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);

/** The opening question, trimmed to fit a sidebar row. */
export function titleFrom(question: string): string {
  const one = question.replace(/\s+/g, " ").trim();
  return one.length <= 60 ? one : `${one.slice(0, 57).trimEnd()}...`;
}

type ConversationRow = {
  id: string;
  title: string | null;
  huf_conversation_id: string | null;
  created_at: string;
  updated_at: string;
  question_count: number;
};

const CONVERSATION_COLS = `c.id, c.title, c.huf_conversation_id, c.created_at, c.updated_at,
  (SELECT count(*) FROM assistant.messages m WHERE m.conversation_id = c.id AND m.role = 'user')::int AS question_count`;

function toConversation(r: ConversationRow): AssistantConversation {
  return {
    id: Number(r.id),
    title: r.title,
    hufConversationId: r.huf_conversation_id,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    questionCount: Number(r.question_count ?? 0),
  };
}

/** Named field by field, so a new field has to be opted in before it reaches a browser. */
export function forClient(c: AssistantConversation): ClientConversation {
  return { id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, questionCount: c.questionCount };
}

export async function listConversations(userId: string): Promise<AssistantConversation[]> {
  const r = await query<ConversationRow>(
    `SELECT ${CONVERSATION_COLS} FROM assistant.conversations c
      WHERE c.user_id = $1 AND c.archived_at IS NULL
      ORDER BY c.updated_at DESC LIMIT 200`,
    [userId]
  );
  return r.rows.map(toConversation);
}

export async function createConversation(userId: string, title: string): Promise<number> {
  const r = await query<{ id: string }>(`INSERT INTO assistant.conversations (user_id, title) VALUES ($1, $2) RETURNING id`, [userId, title]);
  return Number(r.rows[0].id);
}

/** One conversation, or null if it is not this user's, does not exist, or was removed (all alike). */
export async function getConversation(userId: string, id: number): Promise<AssistantConversation | null> {
  const r = await query<ConversationRow>(
    `SELECT ${CONVERSATION_COLS} FROM assistant.conversations c
      WHERE c.id = $1 AND c.user_id = $2 AND c.archived_at IS NULL`,
    [id, userId]
  );
  return r.rows[0] ? toConversation(r.rows[0]) : null;
}

export async function archiveConversation(userId: string, id: number): Promise<boolean> {
  const r = await query(`UPDATE assistant.conversations SET archived_at = now() WHERE id = $1 AND user_id = $2 AND archived_at IS NULL`, [id, userId]);
  return (r.rowCount ?? 0) > 0;
}

/** HUF's thread id, set the first time an answer starts; never overwritten. */
export async function setHufConversationId(id: number, hufConversationId: string): Promise<void> {
  await query(`UPDATE assistant.conversations SET huf_conversation_id = $2 WHERE id = $1 AND huf_conversation_id IS NULL`, [id, hufConversationId]);
}

export async function touchConversation(id: number): Promise<void> {
  await query(`UPDATE assistant.conversations SET updated_at = now() WHERE id = $1`, [id]);
}

/** The conversation's messages (the caller has already checked it is the user's). */
export async function listMessages(conversationId: number): Promise<AssistantMessage[]> {
  const r = await query<{
    id: string;
    role: "user" | "assistant";
    content: string;
    status: "pending" | "complete" | "failed";
    error: string | null;
    huf_run_id: string | null;
    created_at: string;
    answered_at: string | null;
  }>(
    `SELECT id, role, content, status, error, huf_run_id, created_at, answered_at
       FROM assistant.messages WHERE conversation_id = $1 ORDER BY created_at, id`,
    [conversationId]
  );
  return r.rows.map((m) => ({
    id: Number(m.id),
    role: m.role,
    content: m.content,
    status: m.status,
    error: m.error,
    hufRunId: m.huf_run_id,
    createdAt: iso(m.created_at)!,
    answeredAt: iso(m.answered_at),
  }));
}

export async function insertUserMessage(conversationId: number, content: string): Promise<number> {
  const r = await query<{ id: string }>(
    `INSERT INTO assistant.messages (conversation_id, role, content, status) VALUES ($1, 'user', $2, 'complete') RETURNING id`,
    [conversationId, content]
  );
  return Number(r.rows[0].id);
}

/** The empty answer, written before HUF is called: a failed start, or a closed browser, has a row to come back to. */
export async function insertPendingAnswer(conversationId: number): Promise<number> {
  const r = await query<{ id: string }>(
    `INSERT INTO assistant.messages (conversation_id, role, content, status) VALUES ($1, 'assistant', '', 'pending') RETURNING id`,
    [conversationId]
  );
  return Number(r.rows[0].id);
}

export async function attachRun(messageId: number, hufRunId: string): Promise<void> {
  await query(`UPDATE assistant.messages SET huf_run_id = $2 WHERE id = $1`, [messageId, hufRunId]);
}

/** Store an answer. Idempotent: two tabs polling one run both see Success; the second writes nothing (null). */
export async function completeMessage(messageId: number, content: string): Promise<string | null> {
  const r = await query<{ answered_at: string }>(
    `UPDATE assistant.messages SET content = $2, status = 'complete', error = NULL, answered_at = now()
      WHERE id = $1 AND status = 'pending' RETURNING answered_at`,
    [messageId, content]
  );
  return iso(r.rows[0]?.answered_at);
}

export async function failMessage(messageId: number, error: string): Promise<string | null> {
  const r = await query<{ answered_at: string }>(
    `UPDATE assistant.messages SET status = 'failed', error = $2, answered_at = now()
      WHERE id = $1 AND status = 'pending' RETURNING answered_at`,
    [messageId, error]
  );
  return iso(r.rows[0]?.answered_at);
}

/** The unfinished answer in a conversation: a reload mid-answer picks its poll back up. */
export async function pendingMessage(conversationId: number): Promise<{ id: number; hufRunId: string | null } | null> {
  const r = await query<{ id: string; huf_run_id: string | null }>(
    `SELECT id, huf_run_id FROM assistant.messages
      WHERE conversation_id = $1 AND status = 'pending' ORDER BY created_at DESC, id DESC LIMIT 1`,
    [conversationId]
  );
  return r.rows[0] ? { id: Number(r.rows[0].id), hufRunId: r.rows[0].huf_run_id } : null;
}

/** The message a ticket's run belongs to — scoped to the user as well as the run. */
export async function messageForRun(
  userId: string,
  hufRunId: string
): Promise<{ id: number; conversationId: number; status: string; content: string; error: string | null; answeredAt: string | null } | null> {
  const r = await query<{ id: string; conversation_id: string; status: string; content: string; error: string | null; answered_at: string | null }>(
    `SELECT m.id, m.conversation_id, m.status, m.content, m.error, m.answered_at
       FROM assistant.messages m JOIN assistant.conversations c ON c.id = m.conversation_id
      WHERE m.huf_run_id = $1 AND c.user_id = $2
      ORDER BY m.id DESC LIMIT 1`,
    [hufRunId, userId]
  );
  const m = r.rows[0];
  return m
    ? { id: Number(m.id), conversationId: Number(m.conversation_id), status: m.status, content: m.content, error: m.error, answeredAt: iso(m.answered_at) }
    : null;
}

/** HUF allows 20 starts a minute per agent per IP: counted from rows (serverless instances share no memory). */
export const START_BUDGET_PER_MINUTE = 18;

export async function startsInLastMinute(): Promise<number> {
  const r = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM assistant.messages WHERE huf_run_id IS NOT NULL AND created_at > now() - interval '1 minute'`
  );
  return Number(r.rows[0]?.n ?? 0);
}
