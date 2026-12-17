import { NextResponse } from "next/server";
import { assistantActor } from "@/lib/assistant-service";
import { HufError, runStatus, stripArtifacts, verifyTicket } from "@/lib/assistant-huf";
import { completeMessage, failMessage, messageForRun, touchConversation } from "@/lib/assistant-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Has the answer landed? Polled every 1.5s while a question is in flight:
 * running, done (with the markdown) or failed (with a sentence). A bad ticket
 * is 400, not 403 — a 403 would confirm a run by that id exists.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ ticket: string }> }) {
  const gate = await assistantActor();
  if (!gate.ok) return gate.res;
  const { ticket } = await params;
  const runId = verifyTicket(decodeURIComponent(ticket ?? ""), gate.actor.id);
  if (!runId) return NextResponse.json({ error: "Unknown ticket." }, { status: 400 });

  // Signed for this user and recorded in a conversation of theirs.
  const message = await messageForRun(gate.actor.id, runId).catch(() => null);
  if (!message) return NextResponse.json({ error: "Unknown ticket." }, { status: 400 });

  // Already settled (a second tab polling the same run): the stored text.
  if (message.status === "complete") {
    return NextResponse.json({ state: "done", messageId: message.id, answer: message.content, answeredAt: message.answeredAt, hufRunId: runId });
  }
  if (message.status === "failed") {
    return NextResponse.json({
      state: "failed",
      messageId: message.id,
      error: message.error ?? "The assistant stopped before it answered.",
      answeredAt: message.answeredAt,
      hufRunId: runId,
    });
  }

  let status;
  try {
    status = await runStatus(runId);
  } catch (err) {
    // Not marked failed: one unlucky poll; the page keeps polling and gives up on its own clock.
    const kind = err instanceof HufError ? err.kind : "upstream";
    return NextResponse.json(
      { error: kind === "forbidden" ? "The assistant is unavailable." : "Could not reach the assistant." },
      { status: kind === "upstream" ? 502 : 503 }
    );
  }

  if (status.status === "Queued" || status.status === "Started") return NextResponse.json({ state: "running", messageId: message.id });

  if (status.status === "Success") {
    const answer = stripArtifacts(status.response) || "The assistant returned an empty answer.";
    const answeredAt = await completeMessage(message.id, answer);
    await touchConversation(message.conversationId);
    return NextResponse.json({ state: "done", messageId: message.id, answer, answeredAt, hufRunId: runId });
  }

  // Failed or Cancelled: HUF's own message, written for a person.
  const error = status.error?.trim() || "The assistant stopped before it answered.";
  const answeredAt = await failMessage(message.id, error);
  await touchConversation(message.conversationId);
  return NextResponse.json({ state: "failed", messageId: message.id, error, answeredAt, hufRunId: runId });
}
