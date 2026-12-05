import 'server-only';

/**
 * The portal's half of the conversation with HUF.
 *
 * HUF is a Frappe application on another machine (huf.cosmoslabs.tech) that
 * runs the "Sales Portal AI" agent. The agent reads this same database through
 * its own read-only role and consults the data dictionary before it writes a
 * query. None of that is ours to administer; this file only calls it.
 *
 * Three rules, and none of them is a preference:
 *
 *   The browser never talks to HUF. Only this server holds the API key, which
 *   is also why there is no CORS anywhere - every request the browser makes is
 *   same-origin.
 *
 *   The browser never chooses the agent. `agent_name` comes from the
 *   environment. Read it off the request body and anybody with devtools open
 *   can address any agent on that HUF instance.
 *
 *   A run id is never what authorises a poll. The browser polls with a
 *   ticket: the run id plus an HMAC over (run id, portal user id). Without
 *   that, changing a character in devtools reads somebody else's answer.
 *   Signing needs no storage, which matters on serverless where two requests
 *   share no memory.
 *
 *   This is a stronger rule than hiding the id, and it is why the id itself
 *   can be shown. The assistant page prints the run reference for a person's
 *   own answers under Details, because when an answer is wrong that string is
 *   the only handle anybody has on what the agent did. Holding it buys
 *   nothing: a ticket for it still has to be signed, and a ticket signed for
 *   somebody else verifies against them, not against the holder.
 *
 * None of the five variables may ever be prefixed NEXT_PUBLIC_. That prefix
 * ships the value to the browser.
 */

import crypto from 'node:crypto';

const HUF_URL        = process.env.HUF_URL ?? '';
const HUF_API_KEY    = process.env.HUF_API_KEY ?? '';
const HUF_API_SECRET = process.env.HUF_API_SECRET ?? '';
const HUF_AGENT      = process.env.HUF_AGENT ?? 'Sales Portal AI';
const TICKET_SECRET  = process.env.HUF_TICKET_SECRET ?? '';

/**
 * Is the assistant wired up on this deployment?
 *
 * Checked before anything else so a missing variable reads as "not configured
 * yet" on the page rather than as a 500 from a fetch to the empty string.
 */
export function hufConfigured(): boolean {
  return Boolean(HUF_URL && HUF_API_KEY && HUF_API_SECRET && TICKET_SECRET);
}

/** Why a call failed, in the only three shapes a caller needs to tell apart. */
export type HufFailure = 'unconfigured' | 'forbidden' | 'upstream';

export class HufError extends Error {
  constructor(public readonly kind: HufFailure, message: string) {
    super(message);
    this.name = 'HufError';
  }
}

/**
 * Call a whitelisted HUF method. Frappe wraps every return in `message`;
 * unwrap it once here and nothing downstream has to know.
 *
 * On failure the body goes to the server log and a two-word reason comes back.
 * HUF answers an error with a full Python traceback, which is useful in a log
 * and has no business reaching a browser.
 */
async function huf<T>(method: string, body: Record<string, unknown>): Promise<T> {
  if (!hufConfigured()) {
    throw new HufError('unconfigured', 'HUF_URL, the key pair or HUF_TICKET_SECRET is not set');
  }

  const base = HUF_URL.replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetch(`${base}/api/method/${method}`, {
      method:  'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization:  `token ${HUF_API_KEY}:${HUF_API_SECRET}`,
      },
      body:  JSON.stringify(body),
      cache: 'no-store',
      // Starting a run returns in about a tenth of a second and polling is
      // just as quick, so anything near this is HUF being unreachable rather
      // than HUF being slow. Without it the fetch hangs until the platform
      // kills the whole function.
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    console.error(`[huf] ${method} did not complete`, err);
    throw new HufError('upstream', 'could not reach the agent');
  }

  const text = await res.text();
  if (!res.ok) {
    console.error(`[huf] ${method} -> ${res.status}`, text.slice(0, 2000));
    // 403 is the key being wrong OR the service account having lost access to
    // the agent. HUF answers both the same way on purpose, and no amount of
    // retrying by a user fixes either.
    throw new HufError(res.status === 403 ? 'forbidden' : 'upstream', `HUF answered ${res.status}`);
  }

  try {
    return JSON.parse(text).message as T;
  } catch {
    console.error(`[huf] ${method} returned something that is not JSON`, text.slice(0, 2000));
    throw new HufError('upstream', 'the agent answered with something unreadable');
  }
}

export interface HufStart {
  agent_run_id:    string;
  conversation_id: string | null;
}

/**
 * Queue a question. Despite the name, run_agent_sync_chat does not block: it
 * returns in roughly a tenth of a second with a run id, and the answer lands
 * fifteen to sixty seconds later. Hence the ticket and the polling - a request
 * held open for a minute is cut by Vercel, by most reverse proxies and by most
 * load balancers long before the answer exists.
 *
 * `hufConversationId` continues an existing thread, which is what gives the
 * agent the earlier turns and makes a follow-up question work.
 */
export async function startRun(prompt: string, hufConversationId: string | null): Promise<HufStart> {
  const started = await huf<HufStart>('huf.ai.chat_api.run_agent_sync_chat', {
    agent_name: HUF_AGENT,
    prompt,
    ...(hufConversationId ? { conversation_id: hufConversationId } : { create_new: true }),
  });
  if (!started?.agent_run_id) {
    throw new HufError('upstream', 'the agent started no run');
  }
  return started;
}

export interface HufStatus {
  status:    'Queued' | 'Started' | 'Success' | 'Failed' | 'Cancelled';
  response?: string | null;
  error?:    string | null;
}

export async function runStatus(agentRunId: string): Promise<HufStatus> {
  return huf<HufStatus>('huf.ai.agent.integration.get_agent_run_status', {
    agent_run_id: agentRunId,
  });
}

// == Tickets ==========================================================

/** A run id bound to one portal user, so it is useless to anybody else. */
export function signTicket(runId: string, userId: number): string {
  const mac = crypto
    .createHmac('sha256', TICKET_SECRET)
    .update(`${runId}:${userId}`)
    .digest('base64url');
  return `${runId}.${mac}`;
}

/** The run id this ticket carries, or null if it was not signed for this user. */
export function verifyTicket(ticket: string, userId: number): string | null {
  if (!TICKET_SECRET) return null;
  const dot = ticket.lastIndexOf('.');
  if (dot < 1) return null;
  const expected = signTicket(ticket.slice(0, dot), userId);
  const a = Buffer.from(ticket);
  const b = Buffer.from(expected);
  // Length first: timingSafeEqual throws on a mismatch. The length is not
  // secret, so comparing it in the open costs nothing.
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return ticket.slice(0, dot);
}

// == Artifacts ========================================================

/**
 * Drop the agent's artifact blocks out of an answer.
 *
 * HUF's own chat UI understands `<artifact type="chart" language="jsx">` and
 * renders it. Ours does not and must not: that block is JSX written by a
 * language model, and evaluating it in the portal hands the model a script
 * tag. It is not hypothetical - asking which customers run competitor screw
 * pumps produces one.
 *
 * Called on the way IN, before the text is stored, so a later change to the
 * renderer cannot resurrect something this already decided not to keep.
 */
export function stripArtifacts(answer: string | null | undefined): string {
  if (!answer) return '';
  return answer
    .replace(/<artifact\b[^>]*>[\s\S]*?<\/artifact>/gi, '')
    .replace(/<artifact\b[^>]*>[\s\S]*$/i, '')   // an unclosed one, if truncated
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
