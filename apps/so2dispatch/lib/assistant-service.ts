import "server-only";
// The AI Assistant's gate and what happens when somebody asks — written once
// for the four API handlers, so none of them can forget a step.

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { HufError, hufConfigured, signTicket, startRun } from "@/lib/assistant-huf";
import {
  START_BUDGET_PER_MINUTE,
  attachRun,
  failMessage,
  insertPendingAnswer,
  insertUserMessage,
  setHufConversationId,
  startsInLastMinute,
  touchConversation,
} from "@/lib/assistant-db";

export type AssistantActor = { id: string; role: string };

export const MAX_QUESTION_CHARS = 2000;

/** Who may use the assistant: Admin (it reads every SO, client and value in the portal). */
export const mayUseAssistant = (role: string | null | undefined) => role === "admin";

/** Signed in (401), Admin (403), the HUF settings in place (503) — on every handler. */
export async function assistantActor(): Promise<{ ok: true; actor: AssistantActor } | { ok: false; res: NextResponse }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, res: NextResponse.json({ error: "Not signed in." }, { status: 401 }) };
  if (!mayUseAssistant(user.role)) return { ok: false, res: NextResponse.json({ error: "The assistant is for Admin only." }, { status: 403 }) };
  if (!hufConfigured()) return { ok: false, res: NextResponse.json({ error: "The assistant is not set up on this deployment." }, { status: 503 }) };
  return { ok: true, actor: { id: user.id, role: user.role } };
}

export function validateQuestion(raw: unknown): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "Type a question first." };
  const text = raw.trim();
  if (text.length > MAX_QUESTION_CHARS) return { ok: false, error: `Questions are limited to ${MAX_QUESTION_CHARS} characters.` };
  return { ok: true, text };
}

export type AskResult = { userMessageId: number; assistantMessageId: number; ticket: string };

/**
 * Put a question to the agent and hand back a ticket to poll. Both rows are
 * written before HUF is called (a failed start has a row to be recorded
 * against); the run id is attached after, and that is what the limiter counts.
 */
export async function askQuestion(
  actor: AssistantActor,
  conversationId: number,
  hufConversationId: string | null,
  text: string
): Promise<{ ok: true; result: AskResult } | { ok: false; status: number; error: string }> {
  let recent = 0;
  try {
    recent = await startsInLastMinute();
  } catch (err) {
    // A limiter that cannot count must not stop the feature: HUF enforces its own.
    console.error("[assistant] could not count recent starts", err);
  }
  if (recent >= START_BUDGET_PER_MINUTE) return { ok: false, status: 429, error: "The assistant is busy right now. Try again in a moment." };

  const userMessageId = await insertUserMessage(conversationId, text);
  const assistantMessageId = await insertPendingAnswer(conversationId);
  try {
    const started = await startRun(text, hufConversationId);
    await attachRun(assistantMessageId, started.agent_run_id);
    if (!hufConversationId && started.conversation_id) await setHufConversationId(conversationId, started.conversation_id);
    await touchConversation(conversationId);
    return { ok: true, result: { userMessageId, assistantMessageId, ticket: signTicket(started.agent_run_id, actor.id) } };
  } catch (err) {
    const kind = err instanceof HufError ? err.kind : "upstream";
    const message =
      kind === "forbidden"
        ? "The assistant is unavailable: HUF refused the key or the agent name. This needs the settings checked, not another try."
        : kind === "unconfigured"
          ? "The assistant is not set up on this deployment."
          : "Could not reach the assistant. Try again in a moment.";
    await failMessage(assistantMessageId, message);
    await touchConversation(conversationId);
    return { ok: false, status: kind === "upstream" ? 502 : 503, error: message };
  }
}
