import { NextResponse } from 'next/server';
import { askQuestion, chatActor, validateQuestion } from '@/lib/risansi-chat-service';
import { createConversation, forClient, listConversations, titleFrom } from '@/lib/risansi-chat-db';

export const runtime = 'nodejs';

/**
 * The assistant's conversations.
 *
 *   GET   list mine, newest first
 *   POST  start one and ask the first question
 *
 * Under /api/risansi rather than /api/chat so proxy.ts covers it: its matcher
 * names that prefix, and scripts/proxy-coverage-check.mjs fails the build for
 * a route outside it. A withdrawn account is stopped there before any of this
 * runs, and again by chatActor below.
 */

export async function GET() {
  const gate = await chatActor();
  if (!gate.ok) return gate.res;

  try {
    const mine = await listConversations(gate.actor.id);
    return NextResponse.json({ conversations: mine.map(forClient) });
  } catch (err) {
    console.error('[assistant] could not list conversations', err);
    return NextResponse.json({ error: 'Could not load your conversations.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const gate = await chatActor();
  if (!gate.ok) return gate.res;

  let body: unknown;
  try { body = await req.json(); } catch { body = null; }
  const question = validateQuestion((body as { message?: unknown } | null)?.message);
  if (!question.ok) return NextResponse.json({ error: question.error }, { status: 400 });

  let conversationId: number;
  try {
    conversationId = await createConversation(gate.actor.id, titleFrom(question.text));
  } catch (err) {
    console.error('[assistant] could not create a conversation', err);
    return NextResponse.json({ error: 'Could not start a conversation.' }, { status: 500 });
  }

  const asked = await askQuestion(gate.actor, conversationId, null, question.text);
  if (!asked.ok) {
    // The conversation and both rows exist, and the answer is already marked
    // failed. Hand the id back anyway so the page can open it and show what
    // happened rather than losing the question the person typed.
    return NextResponse.json({ conversationId, error: asked.error }, { status: asked.status });
  }
  return NextResponse.json({ conversationId, ...asked.result });
}
