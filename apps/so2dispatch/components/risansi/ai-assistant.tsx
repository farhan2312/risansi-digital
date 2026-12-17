"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Bot, Check, Copy, Info, Menu, MessageSquare, Plus, RotateCcw, Sparkles, X } from "lucide-react";
import { PageHeading } from "@/components/risansi/page-heading";
import { AssistantAnswer } from "@/components/risansi/assistant-answer";

/**
 * The AI Assistant (Central Admin): conversations on the left, the thread on
 * the right, the composer at the bottom. On a phone the list is a drawer.
 *
 * Nothing here talks to HUF: it talks to /api/assistant/**, which holds the
 * key, chooses the agent and signs the tickets. A question is a POST that
 * comes back at once with a ticket, then a poll every 1.5s until the answer
 * lands (15–60 seconds). Every message carries its time: an answer reads the
 * live database, so it is only true as at when it was asked.
 */

export type AssistantConversationItem = {
  id: number;
  title: string | null;
  createdAt?: string;
  updatedAt: string;
  questionCount?: number;
};

type Message = {
  id: number;
  role: "user" | "assistant";
  content: string;
  status: "pending" | "complete" | "failed";
  error: string | null;
  createdAt: string;
  answeredAt?: string | null;
  /** The HUF run behind an answer: the handle on what the agent did, when an answer needs looking into. */
  hufRunId?: string | null;
};

const POLL_MS = 1500;
const GIVE_UP_MS = 150_000;
const MAX_CHARS = 2000;

const STARTERS = [
  "How many SOs are open in each department right now?",
  "Which SOs are overdue for dispatch, and by how many days?",
  "How many pumps and spares were dispatched this month?",
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function AiAssistantPage({
  initialConversations,
  configured,
  missing,
}: {
  initialConversations: AssistantConversationItem[];
  /** The HUF settings are in place; without them the page shows what is missing and sends nothing. */
  configured: boolean;
  missing: string[];
}) {
  const [conversations, setConversations] = useState(initialConversations);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [details, setDetails] = useState<number | null>(null);

  // One counter abandons the poll of a thread left (or of an unmounted page).
  const aliveRef = useRef(true);
  const runRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  // Negative ids for the two rows drawn before the server answers with real ones.
  const tmpRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      runRef.current += 1;
    };
  }, []);

  useEffect(() => {
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, [messages]);

  // ── Polling ──
  const pollFor = useCallback(async (ticket: string, messageId: number) => {
    const token = ++runRef.current;
    const began = Date.now();
    setBusy(true);
    setElapsed(0);
    const tick = setInterval(() => {
      if (runRef.current === token) setElapsed(Math.round((Date.now() - began) / 1000));
    }, 1000);
    const settle = (patch: Partial<Message>) => setMessages((ms) => ms.map((m) => (m.id === messageId ? { ...m, ...patch } : m)));
    try {
      for (;;) {
        await sleep(POLL_MS);
        if (!aliveRef.current || runRef.current !== token) return;
        if (Date.now() - began > GIVE_UP_MS) {
          settle({
            status: "failed",
            answeredAt: new Date().toISOString(),
            error: "No answer in two and a half minutes. Ask again, or try a narrower question.",
          });
          return;
        }
        let res: Response;
        try {
          res = await fetch(`/api/assistant/runs/${encodeURIComponent(ticket)}`, { cache: "no-store" });
        } catch {
          continue; // one dropped poll is not a failed answer
        }
        if (!aliveRef.current || runRef.current !== token) return;
        if (res.status === 502 || res.status === 503) continue;
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          settle({ status: "failed", answeredAt: new Date().toISOString(), error: body.error ?? "The assistant could not be reached." });
          return;
        }
        if (body.state === "running") continue;
        if (body.state === "done") {
          settle({ status: "complete", content: body.answer ?? "", error: null, answeredAt: body.answeredAt ?? new Date().toISOString(), hufRunId: body.hufRunId });
          return;
        }
        settle({ status: "failed", answeredAt: body.answeredAt ?? new Date().toISOString(), error: body.error ?? "The assistant stopped before it answered." });
        return;
      }
    } finally {
      clearInterval(tick);
      if (runRef.current === token) {
        setBusy(false);
        setElapsed(0);
      }
    }
  }, []);

  // ── Conversations ──
  const refreshList = useCallback(async () => {
    try {
      const res = await fetch("/api/assistant/conversations", { cache: "no-store" });
      if (!res.ok) return;
      const body = await res.json();
      if (aliveRef.current) setConversations(body.conversations ?? []);
    } catch {
      /* the list is not worth an error message */
    }
  }, []);

  const openConversation = useCallback(
    async (id: number) => {
      runRef.current += 1;
      setBusy(false);
      setElapsed(0);
      setActiveId(id);
      setDrawer(false);
      setNotice(null);
      setDetails(null);
      setLoadingThread(true);
      try {
        const res = await fetch(`/api/assistant/conversations/${id}`, { cache: "no-store" });
        if (!res.ok) {
          setNotice("That conversation could not be opened.");
          setMessages([]);
          return;
        }
        const body = await res.json();
        if (!aliveRef.current) return;
        setMessages(body.messages ?? []);
        // An answer still running when the page was left: pick its poll back up.
        if (body.pending?.ticket) void pollFor(body.pending.ticket, body.pending.messageId);
      } catch {
        setNotice("That conversation could not be opened.");
      } finally {
        if (aliveRef.current) setLoadingThread(false);
      }
    },
    [pollFor]
  );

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
      const res = await fetch(`/api/assistant/conversations/${id}`, { method: "DELETE" });
      if (!res.ok) return;
      setConversations((cs) => cs.filter((c) => c.id !== id));
      if (activeId === id) newChat();
    } catch {
      /* left on screen; a refresh settles it */
    }
  }

  async function copyAnswer(m: Message) {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopied(m.id);
      setTimeout(() => setCopied((c) => (c === m.id ? null : c)), 1600);
    } catch {
      setNotice("This browser would not let the page copy. Select the text instead.");
    }
  }

  // ── Asking ──
  async function send(text: string) {
    const question = text.trim();
    if (!question || busy || !configured) return;
    if (question.length > MAX_CHARS) return setNotice(`Questions are limited to ${MAX_CHARS} characters.`);
    setNotice(null);
    setInput("");
    setBusy(true);

    // Shown at once with temporary ids; the server writes both rows before it calls the agent.
    const now = new Date().toISOString();
    const tmpUser = -(tmpRef.current += 2);
    const tmpBot = tmpUser - 1;
    setMessages((ms) => [
      ...ms,
      { id: tmpUser, role: "user", content: question, status: "complete", error: null, createdAt: now },
      { id: tmpBot, role: "assistant", content: "", status: "pending", error: null, createdAt: now },
    ]);
    const failBot = (error: string) =>
      setMessages((ms) => ms.map((m) => (m.id === tmpBot ? { ...m, status: "failed", error, answeredAt: new Date().toISOString() } : m)));

    let body: { conversationId?: number; assistantMessageId?: number; userMessageId?: number; ticket?: string; error?: string };
    try {
      const res = await fetch(activeId ? `/api/assistant/conversations/${activeId}` : "/api/assistant/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: question }),
      });
      body = await res.json().catch(() => ({}));
      if (!res.ok || !body.ticket) {
        failBot(body.error ?? "The assistant could not be reached.");
        setBusy(false);
        if (body.conversationId && !activeId) {
          setActiveId(body.conversationId);
          void refreshList();
        }
        return;
      }
    } catch {
      failBot("Could not reach the portal. Check your connection and ask again.");
      setBusy(false);
      return;
    }

    const botId = body.assistantMessageId ?? tmpBot;
    setMessages((ms) =>
      ms.map((m) => (m.id === tmpUser ? { ...m, id: body.userMessageId ?? m.id } : m.id === tmpBot ? { ...m, id: botId } : m))
    );
    if (!activeId && body.conversationId) setActiveId(body.conversationId);
    void refreshList();
    void pollFor(body.ticket, botId);
  }

  /** Re-send the question an answer failed on (the failed pair stays: it is the record). */
  function askAgain(index: number) {
    for (let i = index; i >= 0; i--) {
      if (messages[i].role === "user") return void send(messages[i].content);
    }
  }

  // ── Render ──
  const active = activeId ? conversations.find((c) => c.id === activeId) : undefined;
  const asked = messages.filter((m) => m.role === "user").length;
  const answered = messages.filter((m) => m.role === "assistant" && m.status === "complete").length;

  const list = (
    <>
      <div className="p-3">
        <button
          type="button"
          onClick={newChat}
          className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-input-border bg-surface text-sm font-medium text-foreground transition hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="h-4 w-4" aria-hidden />
          New chat
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {conversations.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <MessageSquare className="h-5 w-5 text-muted-foreground" aria-hidden />
            <p className="mt-3 text-sm font-medium text-foreground">No conversations yet</p>
            <p className="mt-1 text-xs leading-5 text-muted">Ask a question and it is saved here.</p>
          </div>
        ) : (
          groupByAge(conversations).map(([label, rows]) => (
            <div key={label} className="mt-2">
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</p>
              {rows.map((c) => (
                <div key={c.id} className={`group flex items-center gap-1 rounded-lg ${c.id === activeId ? "bg-primary/10" : "hover:bg-background"}`}>
                  <button
                    type="button"
                    onClick={() => void openConversation(c.id)}
                    title={c.title ?? "Untitled"}
                    className="min-w-0 flex-1 px-2 py-1.5 text-left"
                  >
                    <span className={`block truncate text-[13px] ${c.id === activeId ? "font-semibold text-foreground" : "text-foreground/80"}`}>
                      {c.title ?? "Untitled"}
                    </span>
                    <span className="block text-[10px] text-muted" suppressHydrationWarning>
                      {shortAge(c.updatedAt)}
                      {c.questionCount ? ` · ${c.questionCount} question${c.questionCount === 1 ? "" : "s"}` : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeConversation(c.id)}
                    title="Remove from this list"
                    aria-label="Remove conversation"
                    className="mr-1 rounded p-1 text-muted opacity-0 transition hover:bg-surface hover:text-rose-600 focus:opacity-100 group-hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
      {!configured && <NotConnected missing={missing} />}
    </>
  );

  return (
    <div className="px-4 py-4 sm:px-8 sm:py-5">
      <PageHeading icon={<Bot />} title="AI Assistant" description="Ask questions about your SO-to-Dispatch work. It reads the live portal database." />

      <section
        aria-label="AI assistant chat"
        className="mx-auto flex h-[calc(100dvh-11rem)] min-h-[380px] max-w-7xl overflow-hidden rounded-xl border border-card-border bg-surface shadow-sm lg:h-[calc(100dvh-6rem)]"
      >
        <aside className="hidden w-64 shrink-0 flex-col border-r border-card-border bg-card md:flex">
          <div className="flex items-center gap-2.5 border-b border-card-border p-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Sparkles className="h-4 w-4" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-semibold text-foreground">Assistant</p>
              <p className="text-xs text-muted">SO to Dispatch</p>
            </div>
          </div>
          {list}
        </aside>

        {drawer && (
          <div className="fixed inset-0 z-50 md:hidden" onClick={() => setDrawer(false)}>
            <div className="absolute inset-0 bg-black/40" aria-hidden />
            <div className="absolute inset-y-0 left-0 flex w-72 flex-col border-r border-card-border bg-card" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between border-b border-card-border p-4">
                <p className="text-sm font-semibold text-foreground">Conversations</p>
                <button type="button" onClick={() => setDrawer(false)} aria-label="Close" className="text-muted hover:text-foreground">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {list}
            </div>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-card-border px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setDrawer(true)}
                aria-label="Conversations"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-card-border text-muted hover:bg-background hover:text-foreground md:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary sm:flex">
                <Bot className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{activeId ? (active?.title ?? "Conversation") : "New conversation"}</p>
                <p className="truncate text-[11px] text-muted" suppressHydrationWarning>
                  {activeId && asked > 0
                    ? `${asked} question${asked === 1 ? "" : "s"}${answered < asked ? `, ${answered} answered` : ""}${active?.createdAt ? ` · started ${fullStamp(active.createdAt)}` : ""}`
                    : "Reads the live database: check anything before you act on it"}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span
                className={`hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium sm:inline-flex ${
                  configured ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200" : "bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${configured ? "bg-emerald-500" : "bg-amber-500"}`} />
                {configured ? "Connected" : "Not connected"}
              </span>
              <button
                type="button"
                onClick={newChat}
                aria-label="Start a new chat"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-card-border text-muted transition hover:bg-background hover:text-foreground md:hidden"
              >
                <Plus className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </header>

          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
            {loadingThread && <p className="text-center text-sm text-muted">Loading…</p>}

            {!loadingThread && messages.length === 0 && (
              <div className="flex h-full flex-col items-center justify-center">
                <div className="w-full max-w-2xl">
                  <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                    <Bot className="h-7 w-7" strokeWidth={1.7} aria-hidden />
                  </div>
                  <div className="text-center">
                    <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">How can I help with your work?</h2>
                    <p className="mx-auto mt-3 max-w-lg text-sm leading-6 text-muted">
                      Ask about sales orders, department progress, overdue work or dispatch. It reads the portal&rsquo;s database to answer and shows what it
                      counted.
                    </p>
                  </div>
                  <div className="mt-7 grid gap-2 sm:grid-cols-3">
                    {STARTERS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={!configured || busy}
                        onClick={() => void send(prompt)}
                        className="rounded-lg border border-card-border bg-surface px-3 py-3 text-left text-xs leading-5 text-foreground transition hover:border-primary/40 hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
              const took = m.answeredAt ? spanOf(m.createdAt, m.answeredAt) : null;
              return (
                <div key={m.id}>
                  {newDay && (
                    <div className="my-3 flex justify-center">
                      <span className="rounded-full border border-card-border bg-background px-3 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted" suppressHydrationWarning>
                        {dayLabel(m.createdAt)}
                      </span>
                    </div>
                  )}
                  <div className="mx-auto mb-5 w-full max-w-3xl">
                    {m.role === "user" ? (
                      <div className="flex flex-col items-end">
                        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm leading-relaxed text-primary-foreground">
                          {m.content}
                        </div>
                        <Meta>
                          <span title={fullStamp(m.createdAt)} suppressHydrationWarning>
                            {clockOf(m.createdAt)}
                          </span>
                        </Meta>
                      </div>
                    ) : (
                      <div className="flex gap-3">
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                          <Bot className="h-4 w-4" aria-hidden />
                        </span>
                        <div className="min-w-0 flex-1">
                          {m.status === "pending" ? (
                            <>
                              <p className="flex items-center gap-2 text-sm text-muted">
                                <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />
                                {progressLine(elapsed)}
                                {elapsed > 0 ? ` … ${elapsed}s` : "…"}
                              </p>
                              <Meta>
                                <span suppressHydrationWarning>asked {clockOf(m.createdAt)}</span>
                              </Meta>
                            </>
                          ) : m.status === "failed" ? (
                            <>
                              <p className="rounded-lg border-l-4 border-rose-500 bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:bg-rose-500/10 dark:text-rose-200">
                                {m.error ?? "The assistant stopped before it answered."}
                              </p>
                              <Meta>
                                <span suppressHydrationWarning>asked {clockOf(m.createdAt)}</span>
                                {took !== null && <> · gave up after {spanLabel(took)}</>}
                                {" · "}
                                <MetaButton onClick={() => askAgain(i)} disabled={busy || !configured}>
                                  <RotateCcw className="h-3 w-3" /> Ask again
                                </MetaButton>
                              </Meta>
                            </>
                          ) : (
                            <>
                              <AssistantAnswer markdown={m.content} />
                              <Meta>
                                <span title={fullStamp(m.answeredAt ?? m.createdAt)} suppressHydrationWarning>
                                  {clockOf(m.answeredAt ?? m.createdAt)}
                                </span>
                                {took !== null && <> · took {spanLabel(took)}</>}
                                {" · "}
                                <MetaButton onClick={() => void copyAnswer(m)}>
                                  {copied === m.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                                  {copied === m.id ? "Copied" : "Copy"}
                                </MetaButton>
                                {" · "}
                                <MetaButton onClick={() => setDetails((d) => (d === m.id ? null : m.id))}>
                                  <Info className="h-3 w-3" />
                                  {details === m.id ? "Hide details" : "Details"}
                                </MetaButton>
                              </Meta>
                              {details === m.id && (
                                <div className="mt-2 rounded-lg border border-card-border bg-background px-3 py-2 text-[11px] leading-5 text-muted">
                                  <p suppressHydrationWarning>
                                    Asked {fullStamp(m.createdAt)}
                                    {m.answeredAt && <> · answered {fullStamp(m.answeredAt)}</>}
                                  </p>
                                  <p>Every figure above is as at when it was asked, not now.</p>
                                  {m.hufRunId && (
                                    <p>
                                      Run reference <span className="font-mono text-foreground/80">{m.hufRunId}</span> — quote it if this answer needs looking into.
                                    </p>
                                  )}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="shrink-0 border-t border-card-border bg-surface px-3 pb-3 pt-3 sm:px-6 sm:pb-4">
            <div className="mx-auto max-w-3xl">
              {notice && (
                <p role="status" className="mb-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                  {notice}
                </p>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void send(input);
                }}
                className="rounded-xl border border-input-border bg-surface shadow-sm transition focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-ring/15"
              >
                <label htmlFor="assistant-message" className="sr-only">
                  Message the AI assistant
                </label>
                <textarea
                  id="assistant-message"
                  ref={boxRef}
                  value={input}
                  disabled={busy || !configured}
                  onChange={(e) => setInput(e.target.value.slice(0, MAX_CHARS))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send(input);
                    }
                  }}
                  placeholder={!configured ? "The assistant is not connected yet" : busy ? "Waiting for the answer…" : "Ask about SOs, departments, overdue work, dispatch…"}
                  rows={2}
                  className="max-h-36 min-h-14 w-full resize-y rounded-xl border-0 bg-transparent px-4 py-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:ring-0 disabled:cursor-not-allowed"
                />
                <div className="flex items-center justify-between gap-3 px-3 pb-2.5">
                  <p className="text-[11px] text-muted">
                    Enter to send · Shift+Enter for a new line
                    {input.length > MAX_CHARS * 0.75 && (
                      <span className={input.length >= MAX_CHARS ? "ml-2 text-rose-600" : "ml-2"}>
                        {input.length} / {MAX_CHARS}
                      </span>
                    )}
                  </p>
                  <button
                    type="submit"
                    disabled={busy || !configured || !input.trim()}
                    aria-label="Send message"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden />
                  </button>
                </div>
              </form>
              <p className="mt-2 text-center text-[10px] leading-4 text-muted">
                Answers are written by a model that queries the database each time, so the same question twice can differ. Read its caveats and check a
                figure before acting on it.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function NotConnected({ missing }: { missing: string[] }) {
  return (
    <div className="border-t border-card-border p-3">
      <div className="flex items-start gap-2.5 rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
        <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-amber-500" />
        <div>
          <p className="text-xs font-semibold">AI service not connected</p>
          <p className="mt-1 text-[11px] leading-4 opacity-80">Missing on this deployment: {missing.join(", ") || "the HUF settings"}.</p>
        </div>
      </div>
    </div>
  );
}

const Meta = ({ children }: { children: ReactNode }) => <p className="mt-1.5 flex flex-wrap items-center gap-x-1 text-[11px] text-muted">{children}</p>;

const MetaButton = ({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) => (
  <button type="button" onClick={onClick} disabled={disabled} className="inline-flex items-center gap-1 hover:text-foreground hover:underline disabled:opacity-50">
    {children}
  </button>
);

// ── Time (hand-rolled, not Intl: the rail is rendered on the server and again in the browser) ──
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");

function clockOf(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fullStamp(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const mine = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (mine === start) return "Today";
  if (mine === start - 86_400_000) return "Yesterday";
  const head = `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? head : `${head} ${d.getFullYear()}`;
}

/** Seconds between two stamps, floored at zero (server and browser clocks disagree a little). */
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
  if (min < 1) return "now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.round(hr / 24);
  return d < 7 ? `${d}d ago` : `${Math.round(d / 7)}w ago`;
}

/** What to say while waiting: only the clock is known, so it claims nothing about the work. */
function progressLine(sec: number): string {
  if (sec < 20) return "Working on it";
  if (sec < 45) return "Still working. Most answers land inside a minute";
  if (sec < 90) return "This one is taking longer than most";
  return "Still waiting. It gives up at two and a half minutes";
}

function groupByAge(rows: AssistantConversationItem[]): [string, AssistantConversationItem[]][] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  const buckets: Record<string, AssistantConversationItem[]> = { Today: [], Yesterday: [], "This week": [], Older: [] };
  for (const c of rows) {
    const t = new Date(c.updatedAt).getTime();
    if (t >= today) buckets.Today.push(c);
    else if (t >= today - day) buckets.Yesterday.push(c);
    else if (t >= today - 7 * day) buckets["This week"].push(c);
    else buckets.Older.push(c);
  }
  return Object.entries(buckets).filter(([, v]) => v.length > 0);
}
