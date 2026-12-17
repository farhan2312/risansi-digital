import "server-only";
// The portal's half of the AI Assistant: the calls to HUF (a Frappe app on
// another machine) that runs the agent. The agent reads this database through
// its own read-only role; none of that is ours to administer. Ported from
// apps/sales (lib/risansi-huf.ts).
//
//  - The browser never talks to HUF: only this server holds the key.
//  - The browser never chooses the agent: HUF_AGENT comes from the environment.
//  - A run id never authorises a poll: the browser polls with a ticket, the
//    run id plus an HMAC over (run id, user id), so another user's run id is
//    useless. Signing needs no storage (serverless).
//
// None of the variables may be prefixed NEXT_PUBLIC_ (that ships it to the browser).

import crypto from "node:crypto";

const env = () => ({
  url: (process.env.HUF_URL ?? "").replace(/\/+$/, ""),
  key: process.env.HUF_API_KEY ?? "",
  secret: process.env.HUF_API_SECRET ?? "",
  agent: process.env.HUF_AGENT ?? "",
  ticket: process.env.HUF_TICKET_SECRET ?? "",
});

/** Is the assistant wired up here? Checked first, so a missing variable reads as "not set up" rather than a 500. */
export function hufConfigured(): boolean {
  const e = env();
  return Boolean(e.url && e.key && e.secret && e.agent && e.ticket);
}

/** Which of the five variables are missing (names only, for the admin's page). */
export function hufMissing(): string[] {
  const e = env();
  return [
    ["HUF_URL", e.url],
    ["HUF_API_KEY", e.key],
    ["HUF_API_SECRET", e.secret],
    ["HUF_AGENT", e.agent],
    ["HUF_TICKET_SECRET", e.ticket],
  ]
    .filter(([, v]) => !v)
    .map(([k]) => k);
}

export type HufFailure = "unconfigured" | "forbidden" | "upstream";

export class HufError extends Error {
  constructor(
    public readonly kind: HufFailure,
    message: string
  ) {
    super(message);
    this.name = "HufError";
  }
}

/**
 * Call a whitelisted HUF method; Frappe wraps every return in `message`. On
 * failure HUF's body (a Python traceback) goes to the server log only.
 */
async function huf<T>(method: string, body: Record<string, unknown>): Promise<T> {
  if (!hufConfigured()) throw new HufError("unconfigured", "The HUF settings are not set");
  const e = env();
  let res: Response;
  try {
    res = await fetch(`${e.url}/api/method/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `token ${e.key}:${e.secret}` },
      body: JSON.stringify(body),
      cache: "no-store",
      // Starting and polling answer in a fraction of a second: anything near this is HUF unreachable.
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    console.error(`[assistant] ${method} did not complete`, err);
    throw new HufError("upstream", "could not reach the agent");
  }
  const text = await res.text();
  if (!res.ok) {
    console.error(`[assistant] ${method} -> ${res.status}`, text.slice(0, 2000));
    // 403: a wrong key, or the service account lost the agent. Retrying fixes neither.
    throw new HufError(res.status === 401 || res.status === 403 ? "forbidden" : "upstream", `HUF answered ${res.status}`);
  }
  try {
    return JSON.parse(text).message as T;
  } catch {
    console.error(`[assistant] ${method} returned something that is not JSON`, text.slice(0, 2000));
    throw new HufError("upstream", "the agent answered with something unreadable");
  }
}

export type HufStart = { agent_run_id: string; conversation_id: string | null };

/**
 * Queue a question. run_agent_sync_chat returns at once with a run id; the
 * answer lands 15–60 seconds later (hence the ticket and the polling).
 * `hufConversationId` continues a thread, so a follow-up has the earlier turns.
 */
export async function startRun(prompt: string, hufConversationId: string | null): Promise<HufStart> {
  const started = await huf<HufStart>("huf.ai.chat_api.run_agent_sync_chat", {
    agent_name: env().agent,
    prompt,
    ...(hufConversationId ? { conversation_id: hufConversationId } : { create_new: true }),
  });
  if (!started?.agent_run_id) throw new HufError("upstream", "the agent started no run");
  return started;
}

export type HufStatus = {
  status: "Queued" | "Started" | "Success" | "Failed" | "Cancelled";
  response?: string | null;
  error?: string | null;
};

export async function runStatus(agentRunId: string): Promise<HufStatus> {
  return huf<HufStatus>("huf.ai.agent.integration.get_agent_run_status", { agent_run_id: agentRunId });
}

/** A run id bound to one portal user, useless to anybody else. */
export function signTicket(runId: string, userId: string): string {
  const mac = crypto.createHmac("sha256", env().ticket).update(`${runId}:${userId}`).digest("base64url");
  return `${runId}.${mac}`;
}

/** The run id this ticket carries, or null if it was not signed for this user. */
export function verifyTicket(ticket: string, userId: string): string | null {
  if (!env().ticket) return null;
  const dot = ticket.lastIndexOf(".");
  if (dot < 1) return null;
  const expected = signTicket(ticket.slice(0, dot), userId);
  const a = Buffer.from(ticket);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return ticket.slice(0, dot);
}

/**
 * Drop the agent's <artifact> blocks (model-written JSX for HUF's own UI):
 * never evaluated here. Done before the answer is stored.
 */
export function stripArtifacts(answer: string | null | undefined): string {
  if (!answer) return "";
  return answer
    .replace(/<artifact\b[^>]*>[\s\S]*?<\/artifact>/gi, "")
    .replace(/<artifact\b[^>]*>[\s\S]*$/i, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
