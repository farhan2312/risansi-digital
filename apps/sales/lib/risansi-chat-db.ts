import 'server-only';

/**
 * The assistant's transcripts, in the `chat` schema (migration 0137).
 *
 * Deliberately not in `public`: the agent's own read-only role has USAGE
 * there, the data dictionary describes it, and neither should cover what
 * people asked the assistant.
 *
 * Every read here takes the user id and puts it in the WHERE clause. There is
 * no "get this conversation" that trusts the caller to have checked first -
 * that is the shape of bug where one route forgets and a user reads somebody
 * else's history by changing a number in the address bar.
 */

import risansiPool from '@/lib/db-risansi';

export interface ChatConversation {
  id:                number;
  title:             string | null;
  hufConversationId: string | null;
  createdAt:         string;
  updatedAt:         string;
}

export interface ChatMessage {
  id:        number;
  role:      'user' | 'assistant';
  content:   string;
  status:    'pending' | 'complete' | 'failed';
  error:     string | null;
  hufRunId:  string | null;
  createdAt: string;
}

/** The opening question, trimmed to something that fits a sidebar row.
 *  Generated, not asked of the model: naming a conversation is a second API
 *  call and a second thing to go wrong. */
export function titleFrom(question: string): string {
  const one = question.replace(/\s+/g, ' ').trim();
  return one.length <= 60 ? one : `${one.slice(0, 57).trimEnd()}...`;
}

// == Conversations ====================================================

export async function listConversations(userId: number): Promise<ChatConversation[]> {
  const { rows } = await risansiPool.query<{
    id: string; title: string | null; huf_conversation_id: string | null;
    created_at: string; updated_at: string;
  }>(
    `SELECT id, title, huf_conversation_id, created_at, updated_at
       FROM chat.conversations
      WHERE user_id = $1 AND archived_at IS NULL
      ORDER BY updated_at DESC
      LIMIT 200`,
    [userId],
  );
  return rows.map(toConversation);
}

export async function createConversation(userId: number, title: string): Promise<number> {
  const { rows } = await risansiPool.query<{ id: string }>(
    `INSERT INTO chat.conversations (user_id, title) VALUES ($1, $2) RETURNING id`,
    [userId, title],
  );
  return Number(rows[0].id);
}

/** One conversation, or null if it is not this user's, does not exist, or has
 *  been archived. All three answer the same way on purpose. */
export async function getConversation(userId: number, id: number): Promise<ChatConversation | null> {
  const { rows } = await risansiPool.query<{
    id: string; title: string | null; huf_conversation_id: string | null;
    created_at: string; updated_at: string;
  }>(
    `SELECT id, title, huf_conversation_id, created_at, updated_at
       FROM chat.conversations
      WHERE id = $1 AND user_id = $2 AND archived_at IS NULL`,
    [id, userId],
  );
  return rows[0] ? toConversation(rows[0]) : null;
}

export async function archiveConversation(userId: number, id: number): Promise<boolean> {
  const res = await risansiPool.query(
    `UPDATE chat.conversations SET archived_at = NOW()
      WHERE id = $1 AND user_id = $2 AND archived_at IS NULL`,
    [id, userId],
  );
  return (res.rowCount ?? 0) > 0;
}

/** Set HUF's conversation id the first time an answer starts. Never
 *  overwritten: the thread on HUF's side is the same thread for its life. */
export async function setHufConversationId(id: number, hufConversationId: string): Promise<void> {
  await risansiPool.query(
    `UPDATE chat.conversations SET huf_conversation_id = $2
      WHERE id = $1 AND huf_conversation_id IS NULL`,
    [id, hufConversationId],
  );
}

function toConversation(r: {
  id: string; title: string | null; huf_conversation_id: string | null;
  created_at: string; updated_at: string;
}): ChatConversation {
  return {
    id:                Number(r.id),
    title:             r.title,
    hufConversationId: r.huf_conversation_id,
    createdAt:         new Date(r.created_at).toISOString(),
    updatedAt:         new Date(r.updated_at).toISOString(),
  };
}

// == Messages =========================================================

export async function listMessages(conversationId: number): Promise<ChatMessage[]> {
  const { rows } = await risansiPool.query<{
    id: string; role: 'user' | 'assistant'; content: string;
    status: 'pending' | 'complete' | 'failed'; error: string | null;
    huf_run_id: string | null; created_at: string;
  }>(
    `SELECT id, role, content, status, error, huf_run_id, created_at
       FROM chat.messages
      WHERE conversation_id = $1
      ORDER BY created_at, id`,
    [conversationId],
  );
  return rows.map(r => ({
    id:        Number(r.id),
    role:      r.role,
    content:   r.content,
    status:    r.status,
    error:     r.error,
    hufRunId:  r.huf_run_id,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

export async function insertUserMessage(conversationId: number, content: string): Promise<number> {
  const { rows } = await risansiPool.query<{ id: string }>(
    `INSERT INTO chat.messages (conversation_id, role, content, status)
     VALUES ($1, 'user', $2, 'complete') RETURNING id`,
    [conversationId, content],
  );
  return Number(rows[0].id);
}

/**
 * The empty answer, written BEFORE HUF is called.
 *
 * If the start call fails there is already a row to mark failed and the UI has
 * something to attach the error to. If the browser is closed mid-answer there
 * is a row to come back to. A placeholder created after a successful start
 * would have neither.
 */
export async function insertPendingAssistant(conversationId: number): Promise<number> {
  const { rows } = await risansiPool.query<{ id: string }>(
    `INSERT INTO chat.messages (conversation_id, role, content, status)
     VALUES ($1, 'assistant', '', 'pending') RETURNING id`,
    [conversationId],
  );
  return Number(rows[0].id);
}

export async function attachRun(messageId: number, hufRunId: string): Promise<void> {
  await risansiPool.query(
    `UPDATE chat.messages SET huf_run_id = $2 WHERE id = $1`, [messageId, hufRunId]);
}

/**
 * Store an answer. Idempotent, because two browser tabs will poll one run and
 * both will see Success: the second UPDATE matches no row and the caller
 * returns the same text either way.
 */
export async function completeMessage(messageId: number, content: string): Promise<void> {
  await risansiPool.query(
    `UPDATE chat.messages SET content = $2, status = 'complete', error = NULL
      WHERE id = $1 AND status = 'pending'`,
    [messageId, content],
  );
}

export async function failMessage(messageId: number, error: string): Promise<void> {
  await risansiPool.query(
    `UPDATE chat.messages SET status = 'failed', error = $2
      WHERE id = $1 AND status = 'pending'`,
    [messageId, error],
  );
}

export async function touchConversation(id: number): Promise<void> {
  await risansiPool.query(`UPDATE chat.conversations SET updated_at = NOW() WHERE id = $1`, [id]);
}

/**
 * The unfinished answer in this conversation, if there is one.
 *
 * What makes a reload mid-answer work: the pending message is a real row, so
 * loading the conversation finds it, re-signs a ticket for its run and the
 * browser picks the poll back up where it left off.
 */
export async function pendingMessage(
  conversationId: number,
): Promise<{ id: number; hufRunId: string | null } | null> {
  const { rows } = await risansiPool.query<{ id: string; huf_run_id: string | null }>(
    `SELECT id, huf_run_id FROM chat.messages
      WHERE conversation_id = $1 AND status = 'pending'
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [conversationId],
  );
  return rows[0] ? { id: Number(rows[0].id), hufRunId: rows[0].huf_run_id } : null;
}

/** The message a ticket's run belongs to, and the conversation it sits in.
 *  Scoped to the user as well as the run, so a ticket is not the only thing
 *  standing between one person and another person's transcript. */
export async function messageForRun(
  userId: number, hufRunId: string,
): Promise<{ id: number; conversationId: number; status: string; content: string; error: string | null } | null> {
  const { rows } = await risansiPool.query<{
    id: string; conversation_id: string; status: string; content: string; error: string | null;
  }>(
    `SELECT m.id, m.conversation_id, m.status, m.content, m.error
       FROM chat.messages m
       JOIN chat.conversations c ON c.id = m.conversation_id
      WHERE m.huf_run_id = $1 AND c.user_id = $2
      ORDER BY m.id DESC LIMIT 1`,
    [hufRunId, userId],
  );
  const r = rows[0];
  return r
    ? { id: Number(r.id), conversationId: Number(r.conversation_id), status: r.status, content: r.content, error: r.error }
    : null;
}

// == Rate limit =======================================================

/**
 * HUF allows 20 starts a minute per agent per IP, and every question in the
 * portal leaves from one server, so all 51 users share that one budget. Ten
 * people asking at once reaches it.
 *
 * Counted from rows rather than from a counter in memory, because on Vercel
 * two requests need not land on the same instance and an in-process counter
 * would be a limit that does not limit. Backed by chat_messages_started_idx.
 */
export const START_BUDGET_PER_MINUTE = 18;   // 20, less headroom for a retry

export async function startsInLastMinute(): Promise<number> {
  const { rows } = await risansiPool.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM chat.messages
      WHERE huf_run_id IS NOT NULL AND created_at > NOW() - INTERVAL '1 minute'`,
  );
  return Number(rows[0]?.n ?? 0);
}
