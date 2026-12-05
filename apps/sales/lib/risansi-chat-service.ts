import 'server-only';

/**
 * The parts of the assistant's API that would otherwise be written out three
 * times: who is asking, and what happens when they ask something.
 *
 * Writing the access check once is not tidiness. There are four handlers and
 * one of them forgetting a step is the whole failure mode: a rep polls a run
 * after a sysadmin has turned the assistant off, or a withdrawn account keeps
 * asking because only the page checked.
 */

import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/risansi-auth';
import { chatbotEnabledRoles } from '@/lib/risansi-chatbot';
import {
  HufError, hufConfigured, signTicket, startRun,
} from '@/lib/risansi-huf';
import {
  START_BUDGET_PER_MINUTE, attachRun, failMessage, insertPendingAssistant,
  insertUserMessage, setHufConversationId, startsInLastMinute, touchConversation,
} from '@/lib/risansi-chat-db';

export interface ChatActor { id: number; email: string; role: string }

export const MAX_QUESTION_CHARS = 2000;

/**
 * The three checks, in order, on every chat route.
 *
 *   1. a session           -> 401
 *   2. active and approved -> 403   (getCurrentUser already answers a
 *                                    withdrawn account with a null email, so
 *                                    this falls out of the first test)
 *   3. the role is on the list in app_settings -> 403
 *
 * The nav link is hidden for anybody who fails step 3, and the hidden link is
 * cosmetic. This is the gate.
 */
export async function chatActor(): Promise<{ ok: true; actor: ChatActor } | { ok: false; res: NextResponse }> {
  const me = await getCurrentUser();
  if (!me.email || me.id == null) {
    return { ok: false, res: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) };
  }
  const allowed = await chatbotEnabledRoles();
  if (!allowed.includes(me.role)) {
    return { ok: false, res: NextResponse.json({ error: 'The assistant is not enabled for your role.' }, { status: 403 }) };
  }
  if (!hufConfigured()) {
    return { ok: false, res: NextResponse.json({ error: 'The assistant is not configured on this deployment.' }, { status: 503 }) };
  }
  return { ok: true, actor: { id: me.id, email: me.email, role: me.role } };
}

export function validateQuestion(raw: unknown): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Type a question first.' };
  const text = raw.trim();
  if (!text) return { ok: false, error: 'Type a question first.' };
  if (text.length > MAX_QUESTION_CHARS) {
    return { ok: false, error: `Questions are limited to ${MAX_QUESTION_CHARS} characters.` };
  }
  return { ok: true, text };
}

export interface AskResult {
  userMessageId:      number;
  assistantMessageId: number;
  ticket:             string;
}

/**
 * Put a question to the agent and hand back a ticket to poll.
 *
 * The order is deliberate. Both rows are written before HUF is called, so a
 * start that fails has a row to be recorded against, and a browser closed
 * mid-answer has a row to come back to. The run id is attached after, which
 * is also what the rate limiter counts - a question that never started never
 * spends from the budget.
 */
export async function askQuestion(
  actor: ChatActor,
  conversationId: number,
  hufConversationId: string | null,
  text: string,
): Promise<{ ok: true; result: AskResult } | { ok: false; status: number; error: string }> {
  // HUF counts starts per IP and the whole portal is one IP, so the budget is
  // shared by everybody. Checked before the rows are written: a question that
  // cannot be sent should not leave a failed answer in somebody's history.
  let recent = 0;
  try {
    recent = await startsInLastMinute();
  } catch (err) {
    // A limiter that cannot count must not be the thing that stops the
    // feature working. HUF enforces its own limit regardless, and that path
    // is handled below.
    console.error('[assistant] could not count recent starts', err);
  }
  if (recent >= START_BUDGET_PER_MINUTE) {
    return { ok: false, status: 429, error: 'The assistant is busy right now. Try again in a moment.' };
  }

  const userMessageId      = await insertUserMessage(conversationId, text);
  const assistantMessageId = await insertPendingAssistant(conversationId);

  try {
    const started = await startRun(text, hufConversationId);
    await attachRun(assistantMessageId, started.agent_run_id);
    if (!hufConversationId && started.conversation_id) {
      await setHufConversationId(conversationId, started.conversation_id);
    }
    await touchConversation(conversationId);
    return {
      ok: true,
      result: { userMessageId, assistantMessageId, ticket: signTicket(started.agent_run_id, actor.id) },
    };
  } catch (err) {
    const kind = err instanceof HufError ? err.kind : 'upstream';
    const message = kind === 'forbidden'
      // Both halves of a 403 - a wrong key and a service account that has lost
      // the agent - look the same from here, and no amount of retrying fixes
      // either. Say so plainly rather than inviting another attempt.
      ? 'The assistant is unavailable. This needs an administrator, not another try.'
      : kind === 'unconfigured'
        ? 'The assistant is not configured on this deployment.'
        : 'Could not reach the assistant. Try again in a moment.';
    await failMessage(assistantMessageId, message);
    await touchConversation(conversationId);
    return { ok: false, status: kind === 'upstream' ? 502 : 503, error: message };
  }
}
