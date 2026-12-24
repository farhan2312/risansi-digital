import { NextResponse } from "next/server";
import { askQuestion, assistantActor, validateQuestion } from "@/lib/assistant-service";
import { archiveConversation, forClient, getConversation, listMessages, pendingMessage } from "@/lib/assistant-db";
import { signTicket } from "@/lib/assistant-huf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Asking can wait for the whole answer (lib/assistant-huf START_TIMEOUT_MS). */
export const maxDuration = 150;

/**
 * One conversation: GET its messages (and a fresh ticket if an answer is still
 * running), POST the next question, DELETE takes it off the list. Every read is
 * scoped to the signed-in user: another's answers exactly like one that does not exist.
 */
const idOf = (raw: string) => {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await assistantActor();
  if (!gate.ok) return gate.res;
  const id = idOf((await params).id);
  try {
    const conversation = id ? await getConversation(gate.actor.id, id) : null;
    if (!conversation) return NextResponse.json({ error: "Not found." }, { status: 404 });
    const messages = await listMessages(conversation.id);
    // A reload mid-answer picks the poll back up: re-sign a ticket for the pending run.
    const pending = await pendingMessage(conversation.id);
    const ticket = pending?.hufRunId ? signTicket(pending.hufRunId, gate.actor.id) : null;
    return NextResponse.json({
      conversation: forClient(conversation),
      messages,
      pending: pending ? { messageId: pending.id, ticket } : null,
    });
  } catch (err) {
    console.error("[assistant] could not load a conversation", err);
    return NextResponse.json({ error: "Could not load that conversation." }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await assistantActor();
  if (!gate.ok) return gate.res;
  const id = idOf((await params).id);
  const body = (await req.json().catch(() => null)) as { message?: unknown } | null;
  const question = validateQuestion(body?.message);
  if (!question.ok) return NextResponse.json({ error: question.error }, { status: 400 });
  const conversation = id ? await getConversation(gate.actor.id, id).catch(() => null) : null;
  if (!conversation) return NextResponse.json({ error: "Not found." }, { status: 404 });
  // HUF's thread id gives the agent the earlier turns: a follow-up means something.
  const asked = await askQuestion(gate.actor, conversation.id, conversation.hufConversationId, question.text);
  if (!asked.ok) return NextResponse.json({ error: asked.error }, { status: asked.status });
  return NextResponse.json({ conversationId: conversation.id, ...asked.result });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await assistantActor();
  if (!gate.ok) return gate.res;
  const id = idOf((await params).id);
  if (!id) return NextResponse.json({ error: "Not found." }, { status: 404 });
  try {
    const removed = await archiveConversation(gate.actor.id, id);
    return removed ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Not found." }, { status: 404 });
  } catch (err) {
    console.error("[assistant] could not remove a conversation", err);
    return NextResponse.json({ error: "Could not remove that conversation." }, { status: 500 });
  }
}
