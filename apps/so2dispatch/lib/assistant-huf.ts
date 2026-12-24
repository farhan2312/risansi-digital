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
// Two kinds of HUF key work. A Huf API Key (Create key on HUF: one value, limited
// to chosen agents and permissions) goes in HUF_API_KEY alone and calls the
// public API, /huf/api/v1. A Frappe user's key pair fills HUF_API_SECRET too and
// calls /api/method, as the sales portal does.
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
  return Boolean(e.url && e.key && e.agent && e.ticket);
}

/** Which required variables are missing (names only, for the admin's page). HUF_API_SECRET is optional. */
export function hufMissing(): string[] {
  const e = env();
  return [
    ["HUF_URL", e.url],
    ["HUF_API_KEY", e.key],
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

/** Polling answers in a fraction of a second: anything near this is HUF unreachable. */
const POLL_TIMEOUT_MS = 20_000;
/**
 * Starting is as quick, unless the agent has Run immediately on in HUF: it then
 * answers only once the whole run is over. Within the routes' maxDuration.
 */
const START_TIMEOUT_MS = 140_000;

/** One Huf API Key and no secret: the public API. */
const usesPublicApi = () => !env().secret;

/**
 * Call HUF: `path` under /huf/api/v1 (Huf API Key) or a whitelisted method
 * under /api/method (Frappe key pair). The public API wraps its return in
 * `data`, Frappe in `message`. No body means GET. On failure HUF's own body
 * goes to the server log only.
 */
async function huf<T>(path: string, body?: Record<string, unknown>, timeoutMs = POLL_TIMEOUT_MS): Promise<T> {
  if (!hufConfigured()) throw new HufError("unconfigured", "The HUF settings are not set");
  const e = env();
  const v1 = usesPublicApi();
  // X-Huf-Api-Key, not Authorization: Frappe rejects an Authorization header that is not its own.
  const auth: Record<string, string> = v1 ? { "X-Huf-Api-Key": e.key } : { Authorization: `token ${e.key}:${e.secret}` };
  let res: Response;
  try {
    res = await fetch(`${e.url}/${v1 ? "huf/api/v1" : "api/method"}/${path}`, {
      method: body ? "POST" : "GET",
      headers: { ...auth, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    console.error(`[assistant] ${path} did not complete`, err);
    throw new HufError("upstream", "could not reach the agent");
  }
  const text = await res.text();
  if (!res.ok) {
    console.error(`[assistant] ${path} -> ${res.status}`, text.slice(0, 2000));
    // 403: a wrong key, or the key lost the agent. 404 on the public API: no agent by that name. Retrying fixes neither.
    const settings = res.status === 401 || res.status === 403 || (v1 && res.status === 404);
    throw new HufError(settings ? "forbidden" : "upstream", `HUF answered ${res.status}`);
  }
  try {
    const parsed = JSON.parse(text);
    return (v1 ? parsed.data : parsed.message) as T;
  } catch {
    console.error(`[assistant] ${path} returned something that is not JSON`, text.slice(0, 2000));
    throw new HufError("upstream", "the agent answered with something unreadable");
  }
}

export type HufStart = { agent_run_id: string; conversation_id: string | null };

/**
 * Queue a question. HUF returns at once with a run id (see START_TIMEOUT_MS);
 * the answer lands 15–60 seconds later (hence the ticket and the polling).
 * `hufConversationId` continues a thread, so a follow-up has the earlier turns.
 */
export async function startRun(prompt: string, hufConversationId: string | null): Promise<HufStart> {
  if (usesPublicApi()) {
    const r = await huf<{ response_id: string | null; conversation_id: string | null }>("responses", {
      agent_id: env().agent,
      input: prompt,
      ...(hufConversationId ? { conversation_id: hufConversationId } : {}),
    }, START_TIMEOUT_MS);
    if (!r?.response_id) throw new HufError("upstream", "the agent started no run");
    return { agent_run_id: r.response_id, conversation_id: r.conversation_id };
  }
  const started = await huf<HufStart>("huf.ai.chat_api.run_agent_sync_chat", {
    agent_name: env().agent,
    prompt,
    ...(hufConversationId ? { conversation_id: hufConversationId } : { create_new: true }),
  }, START_TIMEOUT_MS);
  if (!started?.agent_run_id) throw new HufError("upstream", "the agent started no run");
  return started;
}

export type HufStatus = {
  status: "Queued" | "Started" | "Success" | "Failed" | "Cancelled";
  response?: string | null;
  error?: string | null;
};

/** The public API's run states, in HUF's own words. */
const V1_STATUS: Record<string, HufStatus["status"]> = {
  queued: "Queued",
  running: "Started",
  completed: "Success",
  failed: "Failed",
  cancelled: "Cancelled",
};

export async function runStatus(agentRunId: string): Promise<HufStatus> {
  if (usesPublicApi()) {
    // The public API gives no reason for a failed run: the reason is in HUF's Agent Run.
    const r = await huf<{ status: string; output: string | null }>(`runs/${encodeURIComponent(agentRunId)}`);
    return { status: V1_STATUS[r?.status] ?? "Failed", response: r?.output };
  }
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
