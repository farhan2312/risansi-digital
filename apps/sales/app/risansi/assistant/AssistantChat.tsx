'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

import { AssistantAnswer } from './AssistantAnswer';

/**
 * The assistant, as a page.
 *
 * Conversations on the left, the thread on the right, composer pinned to the
 * bottom. On a phone the rail becomes a drawer.
 *
 * Nothing here talks to HUF. It talks to /api/risansi/chat/**, which holds the
 * key, chooses the agent and signs the tickets. A question is a POST that
 * returns in about a third of a second with a ticket, then a poll every 1.5s
 * until the answer lands, which takes fifteen to sixty seconds.
 *
 * == Why every message carries a timestamp =============================
 *
 * This assistant reads the live database, so an answer is only true as at the
 * moment it was asked. "724 open opportunities" with no time on it is a fact
 * with no shelf life printed on the tin: somebody scrolls back a week later,
 * reads the number and quotes it. The clock under each message, the day
 * dividers between them and the note under Details are what stop that.
 *
 * The run reference under Details is the other half. When an answer is wrong,
 * that string is what ties it to one run on HUF's side, which is the only way
 * anybody can go and look at what the agent actually did.
 */

export interface Conversation {
  id: number; title: string | null; createdAt?: string; updatedAt: string;
  questionCount?: number;
}
export interface Message {
  id: number; role: 'user' | 'assistant'; content: string;
  status: 'pending' | 'complete' | 'failed'; error: string | null;
  createdAt: string;
  /** When the answer landed. Sent by the server where it has one, and set by
   *  the poll as it settles either way, so the thread shows how long an answer
   *  took even before the stamp is stored. */
  answeredAt?: string | null;
  /** The HUF run behind this answer. Useless on its own - polling needs a
   *  ticket signed for the person holding it - and the only handle support
   *  has on what the agent actually did. */
  hufRunId?: string | null;
}

const POLL_MS    = 1500;
const GIVE_UP_MS = 150_000;
const MAX_CHARS  = 2000;

// The agent's own starter prompts, so the empty state offers what it is
// actually good at rather than what a chat UI usually guesses.
const STARTERS = [
  'What is our open pipeline worth, and how does it split by stage?',
  'Which clients still owe us money?',
  'Which sugar mills has the team visited recently, and what came of it?',
];

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export function AssistantChat({ initialConversations }: { initialConversations: Conversation[] }) {
  const [conversations, setConversations] = useState<Conversation[]>(initialConversations);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [details, setDetails] = useState<number | null>(null);

  // Nothing started before this component mounted should still be writing to
  // it after it unmounts, and switching conversations must abandon the poll
  // belonging to the old one. One counter answers both.
  const aliveRef = useRef(true);
  const runRef   = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const boxRef   = useRef<HTMLTextAreaElement | null>(null);
  // Ids for the two rows drawn before the server has answered with real ones.
  // Negative and counted, not -Date.now(): server ids are positive so these
  // can never collide with one, and a counter cannot repeat itself the way
  // two calls inside the same millisecond can.
  const tmpRef   = useRef(0);

  // Set on the way in as well as cleared on the way out, which is not
  // belt-and-braces: Strict Mode mounts, runs the cleanup, and mounts again in
  // development, and a ref survives that simulated remount. Clearing it in the
  // cleanup alone left it false for the rest of the dev session, and every
  // guard above then read "this component is gone" — the thread sat on
  // Loading, the conversation list stayed empty, and pollFor returned before
  // its first request, so an answer that had already landed was never
  // collected. Production never double-invokes, which is why this survived.
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; runRef.current += 1; };
  }, []);

  const scrollDown = useCallback(() => {
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, []);

  useEffect(scrollDown, [messages, scrollDown]);

  // == Polling ========================================================

  const pollFor = useCallback(async (ticket: string, messageId: number) => {
    const token = ++runRef.current;
    const began = Date.now();
    setBusy(true);
    setElapsed(0);

    const tick = setInterval(() => {
      if (runRef.current === token) setElapsed(Math.round((Date.now() - began) / 1000));
    }, 1000);

    const settle = (patch: Partial<Message>) => {
      setMessages(ms => ms.map(m => (m.id === messageId ? { ...m, ...patch } : m)));
    };

    try {
      for (;;) {
        await sleep(POLL_MS);
        if (!aliveRef.current || runRef.current !== token) return;

        if (Date.now() - began > GIVE_UP_MS) {
          settle({
            status: 'failed',
            answeredAt: new Date().toISOString(),
            error: 'The assistant has not answered in two and a half minutes. Ask again, or try a narrower question.',
          });
          return;
        }

        let res: Response;
        try {
          res = await fetch(`/api/risansi/chat/runs/${encodeURIComponent(ticket)}`, { cache: 'no-store' });
        } catch {
          continue;   // one dropped poll is not a failed answer
        }
        if (!aliveRef.current || runRef.current !== token) return;

        if (res.status === 502 || res.status === 503) continue;
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          settle({
            status: 'failed', answeredAt: new Date().toISOString(),
            error: body.error ?? 'The assistant could not be reached.',
          });
          return;
        }

        const body = await res.json();
        if (body.state === 'running') continue;
        if (body.state === 'done') {
          settle({
            status: 'complete', content: body.answer ?? '', error: null,
            // The server's stamp where it has one, this clock where it does
            // not, so a duration shows either way.
            answeredAt: body.answeredAt ?? new Date().toISOString(),
            hufRunId:   body.hufRunId ?? undefined,
          });
          return;
        }
        settle({
          status: 'failed',
          answeredAt: body.answeredAt ?? new Date().toISOString(),
          error: body.error ?? 'The assistant stopped before it answered.',
        });
        return;
      }
    } finally {
      clearInterval(tick);
      if (runRef.current === token) { setBusy(false); setElapsed(0); }
    }
  }, []);

  // == Conversations ==================================================

  const refreshList = useCallback(async () => {
    try {
      const res = await fetch('/api/risansi/chat/conversations', { cache: 'no-store' });
      if (!res.ok) return;
      const body = await res.json();
      if (aliveRef.current) setConversations(body.conversations ?? []);
    } catch { /* the list is not worth an error message */ }
  }, []);

  const openConversation = useCallback(async (id: number) => {
    runRef.current += 1;              // abandon any poll on the thread we are leaving
    setBusy(false);
    setElapsed(0);
    setActiveId(id);
    setDrawer(false);
    setNotice(null);
    setDetails(null);
    setLoadingThread(true);
    try {
      const res = await fetch(`/api/risansi/chat/conversations/${id}`, { cache: 'no-store' });
      if (!res.ok) {
        setNotice('That conversation could not be opened.');
        setMessages([]);
        return;
      }
      const body = await res.json();
      if (!aliveRef.current) return;
      setMessages(body.messages ?? []);
      // An answer still in flight when the page was reloaded. The pending row
      // is real, so the server re-signs a ticket for it and the poll picks up
      // where it left off rather than the answer being lost.
      if (body.pending?.ticket) void pollFor(body.pending.ticket, body.pending.messageId);
    } catch {
      setNotice('That conversation could not be opened.');
    } finally {
      if (aliveRef.current) setLoadingThread(false);
    }
  }, [pollFor]);

  function newChat() {
    runRef.current += 1;
    setBusy(false);
    setElapsed(0);
    setActiveId(null);
    setMessages([]);
    setNotice(null);
    setDetails(null);
    setDrawer(false);
    boxRef.current?.focus();
  }

  async function removeConversation(id: number) {
    try {
      const res = await fetch(`/api/risansi/chat/conversations/${id}`, { method: 'DELETE' });
      if (!res.ok) return;
      setConversations(cs => cs.filter(c => c.id !== id));
      if (activeId === id) newChat();
    } catch { /* leave the row on screen; a refresh will settle it */ }
  }

  async function copyAnswer(m: Message) {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopied(m.id);
      setTimeout(() => setCopied(c => (c === m.id ? null : c)), 1600);
    } catch {
      setNotice('This browser would not let the page copy. Select the text instead.');
    }
  }

  // == Asking =========================================================

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    if (question.length > MAX_CHARS) {
      setNotice(`Questions are limited to ${MAX_CHARS} characters.`);
      return;
    }

    setNotice(null);
    setInput('');
    setBusy(true);

    // Shown immediately, with temporary ids. The server writes both rows
    // before it calls the agent, so these are replaced by real ones a moment
    // later rather than being a hopeful guess.
    const now     = new Date().toISOString();
    const tmpUser = -(tmpRef.current += 2);
    const tmpBot  = tmpUser - 1;
    setMessages(ms => [
      ...ms,
      { id: tmpUser, role: 'user', content: question, status: 'complete', error: null, createdAt: now },
      { id: tmpBot,  role: 'assistant', content: '', status: 'pending', error: null, createdAt: now },
    ]);

    const url  = activeId ? `/api/risansi/chat/conversations/${activeId}` : '/api/risansi/chat/conversations';
    let body: {
      conversationId?: number; assistantMessageId?: number; userMessageId?: number;
      ticket?: string; error?: string;
    };
    try {
      const res = await fetch(url, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ message: question }),
      });
      body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ticket) {
        const why = body.error ?? 'The assistant could not be reached.';
        setMessages(ms => ms.map(m => (
          m.id === tmpBot
            ? { ...m, status: 'failed', error: why, answeredAt: new Date().toISOString() }
            : m)));
        setBusy(false);
        if (body.conversationId && !activeId) { setActiveId(body.conversationId); void refreshList(); }
        return;
      }
    } catch {
      setMessages(ms => ms.map(m => (
        m.id === tmpBot
          ? {
              ...m, status: 'failed', answeredAt: new Date().toISOString(),
              error: 'Could not reach the portal. Check your connection and ask again.',
            }
          : m)));
      setBusy(false);
      return;
    }

    const botId = body.assistantMessageId ?? tmpBot;
    setMessages(ms => ms.map(m => (
      m.id === tmpUser ? { ...m, id: body.userMessageId ?? m.id }
      : m.id === tmpBot ? { ...m, id: botId }
      : m)));
    if (!activeId && body.conversationId) setActiveId(body.conversationId);
    void refreshList();
    void pollFor(body.ticket, botId);
  }

  /** Re-send the question an answer failed on, rather than making somebody
   *  retype it. The old pair stays in the thread: what was asked and what went
   *  wrong is the record. */
  function askAgain(index: number) {
    for (let i = index; i >= 0; i--) {
      if (messages[i].role === 'user') { void send(messages[i].content); return; }
    }
  }

  // == Render =========================================================

  const active   = activeId ? conversations.find(c => c.id === activeId) : undefined;
  const asked    = messages.filter(m => m.role === 'user').length;
  const answered = messages.filter(m => m.role === 'assistant' && m.status === 'complete').length;

  const rail = (
    <>
      <button type="button" onClick={newChat} style={NEW_BTN}>+ New chat</button>
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 8px 12px' }}>
        {conversations.length === 0 && (
          <div style={{ fontSize: 11.5, color: 'var(--fg-3)', padding: '10px 8px', lineHeight: 1.5 }}>
            Nothing yet. Ask a question and it will be saved here.
          </div>
        )}
        {groupByAge(conversations).map(([label, rows]) => (
          <div key={label} style={{ marginTop: 10 }}>
            <div style={GROUP_LABEL}>{label}</div>
            {rows.map(c => (
              <div
                key={c.id}
                style={{
                  display: 'flex', alignItems: 'center', gap: 4, borderRadius: 6,
                  background: c.id === activeId ? 'var(--bg-sunk)' : 'transparent',
                }}
              >
                <button
                  type="button" onClick={() => void openConversation(c.id)}
                  title={`${c.title ?? 'Untitled'}\nLast message ${fullStamp(c.updatedAt)}`}
                  style={{
                    ...ROW_BTN,
                    color: c.id === activeId ? 'var(--fg)' : 'var(--fg-2)',
                    fontWeight: c.id === activeId ? 600 : 400,
                  }}
                >
                  <span style={ROW_TITLE}>{c.title ?? 'Untitled'}</span>
                  <span style={ROW_META} suppressHydrationWarning>
                    {shortAge(c.updatedAt)}
                    {c.questionCount ? ` · ${c.questionCount}Q` : ''}
                  </span>
                </button>
                <button
                  type="button" onClick={() => void removeConversation(c.id)}
                  title="Remove from this list" aria-label="Remove conversation"
                  style={DEL_BTN}
                >
                  &times;
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  );

  return (
    <div style={{ display: 'flex', height: '100%', minHeight: 0, background: 'var(--bg)' }}>
      <aside className="asst-rail" style={RAIL}>{rail}</aside>

      {drawer && (
        <div className="asst-drawer" style={DRAWER_WRAP} onClick={() => setDrawer(false)}>
          <div style={DRAWER} onClick={e => e.stopPropagation()}>{rail}</div>
        </div>
      )}

      <section style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
        <header style={HEADER}>
          <button type="button" className="r-mobile-only" onClick={() => setDrawer(true)} style={HIST_BTN}>
            History
          </button>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--fg)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {activeId ? (active?.title ?? 'Conversation') : 'Assistant'}
            </div>
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 1 }} suppressHydrationWarning>
              {activeId && asked > 0 ? (
                <>
                  {asked} {asked === 1 ? 'question' : 'questions'}
                  {answered < asked && <>, {answered} answered</>}
                  {active?.createdAt && <> &middot; started {fullStamp(active.createdAt)}</>}
                  {' '}&middot; reads the live database
                </>
              ) : (
                <>Reads the live database. Check anything you are about to act on.</>
              )}
            </div>
          </div>
          <button type="button" className="r-mobile-only" onClick={newChat} style={HIST_BTN}>New</button>
        </header>

        <div ref={scrollRef} style={THREAD}>
          {loadingThread && <div style={MUTED}>Loading&hellip;</div>}

          {!loadingThread && messages.length === 0 && (
            <div style={{ maxWidth: 680, margin: '0 auto', padding: '36px 4px' }}>
              <div style={{ fontSize: 19, fontWeight: 500, color: 'var(--fg)', letterSpacing: '-0.01em' }}>
                Ask about the business
              </div>
              <div style={{ fontSize: 13, color: 'var(--fg-3)', marginTop: 6, lineHeight: 1.55 }}>
                It reads this portal&rsquo;s database to answer &mdash; clients, opportunities,
                visits, complaints, revenue and outstanding balances &mdash; and shows the
                figures it counted and what it left out.
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 20 }}>
                {STARTERS.map(s => (
                  <button key={s} type="button" onClick={() => void send(s)} style={STARTER}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => {
            const prev   = messages[i - 1];
            const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
            const took   = m.answeredAt ? spanOf(m.createdAt, m.answeredAt) : null;

            return (
              <div key={m.id}>
                {newDay && (
                  <div style={DAY_WRAP}>
                    <span style={DAY_PILL} suppressHydrationWarning>{dayLabel(m.createdAt)}</span>
                  </div>
                )}

                <div style={{ maxWidth: 760, margin: '0 auto 18px', width: '100%' }}>
                  {m.role === 'user' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                      <div style={USER_BUBBLE}>{m.content}</div>
                      <div style={{ ...META, marginRight: 2 }} title={fullStamp(m.createdAt)} suppressHydrationWarning>
                        {clockOf(m.createdAt)}
                      </div>
                    </div>
                  ) : m.status === 'pending' ? (
                    <div>
                      <div style={{ ...MUTED, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="live-dot" style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--accent-fill)', display: 'inline-block' }} />
                        {progressLine(elapsed)}{elapsed > 0 ? ` … ${elapsed}s` : '…'}
                      </div>
                      <div style={META} suppressHydrationWarning>asked {clockOf(m.createdAt)}</div>
                    </div>
                  ) : m.status === 'failed' ? (
                    <div>
                      <div style={FAILED}>{m.error ?? 'The assistant stopped before it answered.'}</div>
                      <div style={META}>
                        <span suppressHydrationWarning>asked {clockOf(m.createdAt)}</span>
                        {took !== null && <> &middot; gave up after {spanLabel(took)}</>}
                        {' '}&middot;{' '}
                        <button type="button" onClick={() => askAgain(i)} disabled={busy} style={META_BTN}>
                          Ask again
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <AssistantAnswer markdown={m.content} />
                      <div style={META}>
                        <span title={fullStamp(m.answeredAt ?? m.createdAt)} suppressHydrationWarning>
                          {clockOf(m.answeredAt ?? m.createdAt)}
                        </span>
                        {took !== null && <> &middot; {spanLabel(took)}</>}
                        {' '}&middot;{' '}
                        <button type="button" onClick={() => void copyAnswer(m)} style={META_BTN}>
                          {copied === m.id ? 'Copied' : 'Copy'}
                        </button>
                        {' '}&middot;{' '}
                        <button
                          type="button"
                          onClick={() => setDetails(d => (d === m.id ? null : m.id))}
                          style={META_BTN}
                        >
                          {details === m.id ? 'Hide details' : 'Details'}
                        </button>
                      </div>
                      {details === m.id && (
                        <div style={DETAILS}>
                          <div suppressHydrationWarning>
                            Asked {fullStamp(m.createdAt)}
                            {m.answeredAt && <> &middot; answered {fullStamp(m.answeredAt)}</>}
                          </div>
                          <div style={{ marginTop: 3 }}>
                            Every figure above is as at the moment it was asked, not now.
                          </div>
                          {m.hufRunId && (
                            <div style={{ marginTop: 5 }}>
                              Run reference{' '}
                              <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--fg-2)' }}>
                                {m.hufRunId}
                              </span>
                              {' '}&mdash; quote it if this answer needs looking into.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <footer style={COMPOSER}>
          <div style={{ maxWidth: 760, margin: '0 auto', width: '100%' }}>
            {notice && (
              <div style={{ fontSize: 12, color: 'var(--neg)', marginBottom: 8 }}>{notice}</div>
            )}
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
              <textarea
                ref={boxRef}
                value={input}
                onChange={e => setInput(e.target.value.slice(0, MAX_CHARS))}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(input); }
                }}
                placeholder={busy ? 'Waiting for an answer…' : 'Ask about clients, deals, visits, complaints…'}
                rows={1}
                disabled={busy}
                style={TEXTAREA}
              />
              <button
                type="button" onClick={() => void send(input)} disabled={busy || !input.trim()}
                style={{
                  ...SEND,
                  background: busy || !input.trim() ? 'var(--bg-sunk)' : 'var(--accent-fill)',
                  color: busy || !input.trim() ? 'var(--fg-3)' : 'var(--on-accent)',
                  cursor: busy || !input.trim() ? 'default' : 'pointer',
                }}
              >
                Send
              </button>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 6 }}>
              <div style={{ fontSize: 10.5, color: 'var(--fg-3)' }}>
                Enter to send, Shift+Enter for a new line.
              </div>
              {input.length > MAX_CHARS * 0.75 && (
                <div style={{
                  fontSize: 10.5, flexShrink: 0,
                  color: input.length >= MAX_CHARS ? 'var(--neg)' : 'var(--fg-3)',
                }}>
                  {input.length} / {MAX_CHARS}
                </div>
              )}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--fg-3)', marginTop: 5, lineHeight: 1.45 }}>
              Answers are written by a model that queries the database each time, so the same
              question twice can differ. Treat a figure here like one from a spreadsheet
              somebody built in ten minutes: read the caveats, and check it before you act on it.
            </div>
          </div>
        </footer>
      </section>
    </div>
  );
}

// == Time =============================================================
//
// Hand-rolled rather than Intl, because these strings are rendered on the
// server for the conversation rail and again in the browser. Intl resolves a
// locale and a timezone from its environment, and the two environments are not
// the same environment - which is a hydration mismatch, and on a date boundary
// a visibly wrong one. The rail's own stamps additionally carry
// suppressHydrationWarning, because "4m ago" is a different string by the time
// the browser runs however it is formatted.

const MONTHS   = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');

function clockOf(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fullStamp(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(iso: string): string {
  const d     = new Date(iso);
  const now   = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const mine  = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (mine === start) return 'Today';
  if (mine === start - 86_400_000) return 'Yesterday';
  const head = `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? head : `${head} ${d.getFullYear()}`;
}

/** Seconds between two stamps, floored at zero. One of the two can come from
 *  the server and the other from this machine, the two clocks disagree by a
 *  second or so, and a negative duration on screen is worse than none. */
function spanOf(from: string, to: string): number {
  return Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000));
}

function spanLabel(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m}m ${s}s` : `${m}m`;
}

function shortAge(iso: string): string {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1)  return 'now';
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h`;
  const d = Math.round(hr / 24);
  if (d < 7) return `${d}d`;
  return `${Math.round(d / 7)}w`;
}

/**
 * What to say while waiting.
 *
 * Only the clock is known here. The poll answers running or done and says
 * nothing about what the agent is doing, so these lines report how long it has
 * been and what is normal, and claim nothing about the work. A progress
 * message that invents steps is one nobody believes the second time.
 */
function progressLine(sec: number): string {
  if (sec < 20) return 'Working on it';
  if (sec < 45) return 'Still working. Most answers land inside a minute';
  if (sec < 90) return 'This one is taking longer than most';
  return 'Still waiting. It gives up at two and a half minutes';
}

// == Grouping =========================================================

function groupByAge(rows: Conversation[]): [string, Conversation[]][] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  const buckets: Record<string, Conversation[]> = { Today: [], Yesterday: [], 'This week': [], Older: [] };
  for (const c of rows) {
    const t = new Date(c.updatedAt).getTime();
    if (t >= startOfToday) buckets.Today.push(c);
    else if (t >= startOfToday - day) buckets.Yesterday.push(c);
    else if (t >= startOfToday - 7 * day) buckets['This week'].push(c);
    else buckets.Older.push(c);
  }
  return (Object.entries(buckets) as [string, Conversation[]][]).filter(([, v]) => v.length > 0);
}

// == Styles ===========================================================

const RAIL: CSSProperties = {
  width: 232, flexShrink: 0, display: 'flex', flexDirection: 'column',
  borderRight: '1px solid var(--line)', background: 'var(--bg-paper)', minHeight: 0,
};
const DRAWER_WRAP: CSSProperties = {
  position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(10,22,40,0.45)',
};
const DRAWER: CSSProperties = {
  position: 'absolute', top: 0, bottom: 0, left: 0, width: 268,
  display: 'flex', flexDirection: 'column', background: 'var(--bg-paper)',
  borderRight: '1px solid var(--line)',
};
const NEW_BTN: CSSProperties = {
  margin: '12px 12px 6px', padding: '8px 12px', borderRadius: 6,
  border: '1px solid var(--line-strong)', background: 'var(--bg-paper)',
  color: 'var(--fg)', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit',
  cursor: 'pointer', textAlign: 'left',
};
const GROUP_LABEL: CSSProperties = {
  fontSize: 10, fontWeight: 600, letterSpacing: '0.07em', textTransform: 'uppercase',
  color: 'var(--fg-3)', padding: '4px 8px 5px',
};
const ROW_BTN: CSSProperties = {
  flex: 1, minWidth: 0, textAlign: 'left', padding: '6px 8px', border: 'none',
  background: 'transparent', fontSize: 12.5, fontFamily: 'inherit', cursor: 'pointer',
};
const ROW_TITLE: CSSProperties = {
  display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
};
const ROW_META: CSSProperties = {
  display: 'block', fontSize: 10, color: 'var(--fg-3)', fontWeight: 400, marginTop: 1,
};
const DEL_BTN: CSSProperties = {
  border: 'none', background: 'transparent', color: 'var(--fg-3)',
  fontSize: 15, lineHeight: 1, padding: '4px 8px', cursor: 'pointer', fontFamily: 'inherit',
};
const HEADER: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, padding: '11px 18px',
  borderBottom: '1px solid var(--line)', background: 'var(--bg-paper)', flexShrink: 0,
};
const HIST_BTN: CSSProperties = {
  padding: '6px 11px', borderRadius: 6, border: '1px solid var(--line-strong)',
  background: 'transparent', color: 'var(--fg-2)', fontSize: 12,
  fontFamily: 'inherit', cursor: 'pointer', flexShrink: 0,
};
const THREAD: CSSProperties = {
  flex: 1, overflowY: 'auto', padding: '20px 18px 8px', minHeight: 0,
};
const DAY_WRAP: CSSProperties = {
  display: 'flex', justifyContent: 'center', margin: '2px 0 16px',
};
const DAY_PILL: CSSProperties = {
  fontSize: 10, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase',
  color: 'var(--fg-3)', background: 'var(--bg-sunk)', border: '1px solid var(--line)',
  borderRadius: 999, padding: '3px 11px',
};
const USER_BUBBLE: CSSProperties = {
  maxWidth: '82%', padding: '9px 13px', borderRadius: '12px 12px 3px 12px',
  background: 'var(--accent-fill)', color: 'var(--on-accent)',
  fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
};
const MUTED: CSSProperties = { fontSize: 12.5, color: 'var(--fg-3)' };
const META: CSSProperties = {
  fontSize: 10.5, color: 'var(--fg-3)', marginTop: 5, lineHeight: 1.5,
};
const META_BTN: CSSProperties = {
  border: 'none', background: 'transparent', padding: 0, font: 'inherit',
  color: 'var(--fg-3)', textDecoration: 'underline', textUnderlineOffset: 2,
  cursor: 'pointer',
};
const DETAILS: CSSProperties = {
  marginTop: 7, padding: '8px 11px', borderRadius: 6,
  border: '1px solid var(--line)', background: 'var(--bg-sunk)',
  fontSize: 10.5, color: 'var(--fg-3)', lineHeight: 1.55,
};
const FAILED: CSSProperties = {
  padding: '10px 13px', borderLeft: '3px solid var(--neg)', borderRadius: 5,
  background: 'var(--neg-soft)', fontSize: 12.5, lineHeight: 1.55, color: 'var(--fg-2)',
};
const STARTER: CSSProperties = {
  textAlign: 'left', padding: '11px 14px', borderRadius: 8,
  border: '1px solid var(--line)', background: 'var(--bg-paper)',
  color: 'var(--fg-2)', fontSize: 13, lineHeight: 1.45,
  fontFamily: 'inherit', cursor: 'pointer',
};
const COMPOSER: CSSProperties = {
  borderTop: '1px solid var(--line)', background: 'var(--bg-paper)',
  padding: '12px 18px 14px', flexShrink: 0,
};
const TEXTAREA: CSSProperties = {
  flex: 1, minHeight: 40, maxHeight: 160, resize: 'vertical',
  padding: '10px 12px', borderRadius: 8, border: '1px solid var(--line-strong)',
  background: 'var(--bg)', color: 'var(--fg)', fontSize: 13.5,
  fontFamily: 'inherit', lineHeight: 1.5,
};
const SEND: CSSProperties = {
  padding: '10px 20px', borderRadius: 8, border: 'none',
  fontSize: 13, fontWeight: 600, fontFamily: 'inherit', flexShrink: 0,
};
