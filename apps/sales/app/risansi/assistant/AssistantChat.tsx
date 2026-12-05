'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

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
 */

export interface Conversation { id: number; title: string | null; updatedAt: string }
export interface Message {
  id: number; role: 'user' | 'assistant'; content: string;
  status: 'pending' | 'complete' | 'failed'; error: string | null;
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

  // Nothing started before this component mounted should still be writing to
  // it after it unmounts, and switching conversations must abandon the poll
  // belonging to the old one. One counter answers both.
  const aliveRef = useRef(true);
  const runRef   = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const boxRef   = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => () => { aliveRef.current = false; runRef.current += 1; }, []);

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
          settle({ status: 'failed', error: body.error ?? 'The assistant could not be reached.' });
          return;
        }

        const body = await res.json();
        if (body.state === 'running') continue;
        if (body.state === 'done') {
          settle({ status: 'complete', content: body.answer ?? '', error: null });
          return;
        }
        settle({ status: 'failed', error: body.error ?? 'The assistant stopped before it answered.' });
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
    const tmpUser = -Date.now();
    const tmpBot  = tmpUser - 1;
    setMessages(ms => [
      ...ms,
      { id: tmpUser, role: 'user', content: question, status: 'complete', error: null },
      { id: tmpBot,  role: 'assistant', content: '', status: 'pending', error: null },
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
        setMessages(ms => ms.map(m => (m.id === tmpBot ? { ...m, status: 'failed', error: why } : m)));
        setBusy(false);
        if (body.conversationId && !activeId) { setActiveId(body.conversationId); void refreshList(); }
        return;
      }
    } catch {
      setMessages(ms => ms.map(m => (
        m.id === tmpBot
          ? { ...m, status: 'failed', error: 'Could not reach the portal. Check your connection and ask again.' }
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

  // == Render =========================================================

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
                  title={c.title ?? 'Untitled'}
                  style={{
                    ...ROW_BTN,
                    color: c.id === activeId ? 'var(--fg)' : 'var(--fg-2)',
                    fontWeight: c.id === activeId ? 600 : 400,
                  }}
                >
                  {c.title ?? 'Untitled'}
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
              {activeId ? (conversations.find(c => c.id === activeId)?.title ?? 'Conversation') : 'Assistant'}
            </div>
            <div style={{ fontSize: 11, color: 'var(--fg-3)', marginTop: 1 }}>
              Reads the live database. Check anything you are about to act on.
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

          {messages.map(m => (
            <div key={m.id} style={{ maxWidth: 760, margin: '0 auto 18px', width: '100%' }}>
              {m.role === 'user' ? (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <div style={USER_BUBBLE}>{m.content}</div>
                </div>
              ) : m.status === 'pending' ? (
                <div style={{ ...MUTED, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="live-dot" style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--accent-fill)', display: 'inline-block' }} />
                  Working on it{elapsed > 0 ? `… ${elapsed}s` : '…'}
                </div>
              ) : m.status === 'failed' ? (
                <div style={FAILED}>{m.error ?? 'The assistant stopped before it answered.'}</div>
              ) : (
                <div className="asst-md" style={{ fontSize: 13.5, color: 'var(--fg)', lineHeight: 1.6 }}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                </div>
              )}
            </div>
          ))}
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
            <div style={{ fontSize: 10.5, color: 'var(--fg-3)', marginTop: 7, lineHeight: 1.45 }}>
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
  flex: 1, minWidth: 0, textAlign: 'left', padding: '7px 8px', border: 'none',
  background: 'transparent', fontSize: 12.5, fontFamily: 'inherit', cursor: 'pointer',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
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
const USER_BUBBLE: CSSProperties = {
  maxWidth: '82%', padding: '9px 13px', borderRadius: '12px 12px 3px 12px',
  background: 'var(--accent-fill)', color: 'var(--on-accent)',
  fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
};
const MUTED: CSSProperties = { fontSize: 12.5, color: 'var(--fg-3)' };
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
