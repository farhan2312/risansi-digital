import { NextResponse } from 'next/server';
import { askQuestion, chatActor, validateQuestion } from '@/lib/risansi-chat-service';
import {
  archiveConversation, forClient, getConversation, listMessages, pendingMessage,
} from '@/lib/risansi-chat-db';
import { signTicket } from '@/lib/risansi-huf';

export const runtime = 'nodejs';

/**
 * One conversation.
 *
 *   GET     its messages, and a fresh ticket if an answer is still running
 *   POST    ask the next question in it
 *   DELETE  take it off the list (soft, sets archived_at)
 *
 * Every read is scoped to the signed-in user inside the SQL. A conversation
 * belonging to somebody else answers exactly like one that does not exist.
 */

async function mine(userId: number, raw: string) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return null;
  return getConversation(userId, id);
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await chatActor();
  if (!gate.ok) return gate.res;
  const { id } = await params;

  try {
    const conversation = await mine(gate.actor.id, id);
    if (!conversation) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

    const messages = await listMessages(conversation.id);

    // A reload in the middle of an answer must pick the poll back up. The
    // pending row is real, so re-signing a ticket for its run is all it takes;
    // the alternative is dropping an answer the agent is still paying to
    // produce.
    const pending = await pendingMessage(conversation.id);
    const ticket = pending?.hufRunId ? signTicket(pending.hufRunId, gate.actor.id) : null;

    return NextResponse.json({
      // Without hufConversationId: the page never reads it, and the thread's
      // id on HUF's side is not the browser's business.
      conversation: forClient(conversation),
      messages,
      pending: pending ? { messageId: pending.id, ticket } : null,
    });
  } catch (err) {
    console.error('[assistant] could not load a conversation', err);
    return NextResponse.json({ error: 'Could not load that conversation.' }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await chatActor();
  if (!gate.ok) return gate.res;
  const { id } = await params;

  let body: unknown;
  try { body = await req.json(); } catch { body = null; }
  const question = validateQuestion((body as { message?: unknown } | null)?.message);
  if (!question.ok) return NextResponse.json({ error: question.error }, { status: 400 });

  const conversation = await mine(gate.actor.id, id).catch(() => null);
  if (!conversation) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  // Sending the HUF conversation id is what gives the agent the earlier turns,
  // and so what makes "and break that down by zone" mean anything.
  const asked = await askQuestion(
    gate.actor, conversation.id, conversation.hufConversationId, question.text);
  if (!asked.ok) return NextResponse.json({ error: asked.error }, { status: asked.status });
  return NextResponse.json({ conversationId: conversation.id, ...asked.result });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await chatActor();
  if (!gate.ok) return gate.res;
  const { id } = await params;

  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  try {
    const removed = await archiveConversation(gate.actor.id, n);
    if (!removed) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[assistant] could not archive a conversation', err);
    return NextResponse.json({ error: 'Could not remove that conversation.' }, { status: 500 });
  }
}
