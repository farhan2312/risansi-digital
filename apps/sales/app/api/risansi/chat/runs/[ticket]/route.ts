import { NextResponse } from 'next/server';
import { chatActor } from '@/lib/risansi-chat-service';
import { HufError, runStatus, stripArtifacts, verifyTicket } from '@/lib/risansi-huf';
import {
  completeMessage, failMessage, messageForRun, touchConversation,
} from '@/lib/risansi-chat-db';

export const runtime = 'nodejs';

/**
 * Has the answer landed yet?
 *
 * Polled every 1.5s by the page while a question is in flight. Answers one of
 * three states: running, done with the markdown, or failed with a sentence.
 *
 * The ticket is the run id plus an HMAC over (run id, portal user id), so a
 * run id edited in devtools verifies against nobody and a ticket lifted from
 * another user's tab verifies against them, not the holder. A bad ticket gets
 * 400 rather than 403 on purpose: 403 would confirm that a run by that id
 * exists.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ ticket: string }> }) {
  const gate = await chatActor();
  if (!gate.ok) return gate.res;

  const { ticket } = await params;
  const runId = verifyTicket(decodeURIComponent(ticket ?? ''), gate.actor.id);
  if (!runId) return NextResponse.json({ error: 'Unknown ticket.' }, { status: 400 });

  // Signed for this user AND recorded against a conversation of theirs. The
  // signature alone would be enough; this is the second lock on the same door,
  // and it costs one indexed read.
  const message = await messageForRun(gate.actor.id, runId).catch(() => null);
  if (!message) return NextResponse.json({ error: 'Unknown ticket.' }, { status: 400 });

  // Already settled. Two tabs poll the same run and the second one arrives
  // after the first has written the answer; it should read the stored text
  // rather than ask HUF again and write it a second time.
  if (message.status === 'complete') {
    return NextResponse.json({
      state: 'done', messageId: message.id, answer: message.content,
      answeredAt: message.answeredAt, hufRunId: runId,
    });
  }
  if (message.status === 'failed') {
    return NextResponse.json({
      state: 'failed', messageId: message.id,
      error: message.error ?? 'The assistant stopped before it answered.',
      answeredAt: message.answeredAt, hufRunId: runId,
    });
  }

  let status;
  try {
    status = await runStatus(runId);
  } catch (err) {
    const kind = err instanceof HufError ? err.kind : 'upstream';
    // Do NOT mark the message failed here. The run may well be fine and this
    // one poll unlucky; the page keeps polling and gives up on its own clock.
    return NextResponse.json(
      { error: kind === 'forbidden' ? 'The assistant is unavailable.' : 'Could not reach the assistant.' },
      { status: kind === 'upstream' ? 502 : 503 },
    );
  }

  if (status.status === 'Queued' || status.status === 'Started') {
    return NextResponse.json({ state: 'running', messageId: message.id });
  }

  if (status.status === 'Success') {
    // Stripped on the way in, not on the way out, so a later change to the
    // renderer cannot resurrect a block this decided not to keep.
    const answer = stripArtifacts(status.response) || 'The assistant returned an empty answer.';
    const answeredAt = await completeMessage(message.id, answer);
    await touchConversation(message.conversationId);
    return NextResponse.json({
      state: 'done', messageId: message.id, answer, answeredAt, hufRunId: runId,
    });
  }

  // Failed or Cancelled. status.error is HUF's own message, written for a
  // person, and safe to show.
  const error = status.error?.trim() || 'The assistant stopped before it answered.';
  const answeredAt = await failMessage(message.id, error);
  await touchConversation(message.conversationId);
  return NextResponse.json({
    state: 'failed', messageId: message.id, error, answeredAt, hufRunId: runId,
  });
}
