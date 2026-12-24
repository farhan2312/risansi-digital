import { NextResponse } from "next/server";
import { askQuestion, assistantActor, validateQuestion } from "@/lib/assistant-service";
import { createConversation, forClient, listConversations, titleFrom } from "@/lib/assistant-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Asking can wait for the whole answer (lib/assistant-huf START_TIMEOUT_MS). */
export const maxDuration = 150;

/** The AI Assistant's conversations: GET lists mine, newest first; POST starts one with its first question. */
export async function GET() {
  const gate = await assistantActor();
  if (!gate.ok) return gate.res;
  try {
    const mine = await listConversations(gate.actor.id);
    return NextResponse.json({ conversations: mine.map(forClient) });
  } catch (err) {
    console.error("[assistant] could not list conversations", err);
    return NextResponse.json({ error: "Could not load your conversations." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const gate = await assistantActor();
  if (!gate.ok) return gate.res;
  const body = (await req.json().catch(() => null)) as { message?: unknown } | null;
  const question = validateQuestion(body?.message);
  if (!question.ok) return NextResponse.json({ error: question.error }, { status: 400 });

  let conversationId: number;
  try {
    conversationId = await createConversation(gate.actor.id, titleFrom(question.text));
  } catch (err) {
    console.error("[assistant] could not create a conversation", err);
    return NextResponse.json({ error: "Could not start a conversation." }, { status: 500 });
  }
  const asked = await askQuestion(gate.actor, conversationId, null, question.text);
  // On failure the conversation and its failed answer exist: hand the id back so the page shows what happened.
  if (!asked.ok) return NextResponse.json({ conversationId, error: asked.error }, { status: asked.status });
  return NextResponse.json({ conversationId, ...asked.result });
}
