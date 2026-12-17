"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  AlarmClock,
  ArrowUp,
  Bot,
  Building2,
  Check,
  ClipboardList,
  Copy,
  Info,
  Menu,
  MessageSquare,
  RotateCcw,
  Search,
  SquarePen,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { PageHeading } from "@/components/risansi/page-heading";
import { AssistantAnswer } from "@/components/risansi/assistant-answer";

/**
 * The AI Assistant (Central Admin), filling the page under the top bar:
 * conversations on the left, the thread on the right, the composer at the
 * bottom. On a phone the list is a drawer.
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

const STARTERS: { icon: ReactNode; title: string; prompt: string }[] = [
  { icon: <Building2 />, title: "Department load", prompt: "How many SOs are open in each department right now?" },
  { icon: <AlarmClock />, title: "Overdue dispatch", prompt: "Which SOs are overdue for dispatch, and by how many days?" },
  { icon: <Truck />, title: "This month's dispatch", prompt: "How many pumps and spares were dispatched this month, and of what value?" },
  { icon: <ClipboardList />, title: "Planning backlog", prompt: "Which pump SOs are still waiting for a readiness date from Planning?" },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function AiAssistantPage({ initialConversations }: { initialConversations: AssistantConversationItem[] }) {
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
  const [filter, setFilter] = useState("");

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

  // The composer grows with what is typed, up to about eight lines.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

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
    if (!question || busy) return;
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
  const term = filter.trim().toLowerCase();
  const shown = term ? conversations.filter((c) => (c.title ?? "").toLowerCase().includes(term)) : conversations;
  const empty = !loadingThread && messages.length === 0;

  const list = (
    <>
      <div className="space-y-2 p-3">
        <button
          type="button"
          onClick={newChat}
          className="flex h-9 w-full items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <SquarePen className="h-4 w-4" aria-hidden />
          New chat
        </button>
        {conversations.length > 0 && (
          <label className="relative block">
            <span className="sr-only">Search conversations</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search conversations"
              className="h-8 w-full rounded-lg border border-input-border bg-surface pl-8 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </label>
        )}
      </div>
      <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {conversations.length === 0 ? (
          <div className="px-3 py-10 text-center">
            <MessageSquare className="mx-auto h-5 w-5 text-muted-foreground" aria-hidden />
            <p className="mt-2 text-xs font-medium text-foreground">No conversations yet</p>
            <p className="mt-0.5 text-[11px] leading-4 text-muted">Your questions are saved here.</p>
          </div>
        ) : shown.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted">No conversation matches.</p>
        ) : (
          groupByAge(shown).map(([label, rows]) => (
            <div key={label} className="mb-2">
              <p className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</p>
              {rows.map((c) => {
                const on = c.id === activeId;
                return (
                  <div
                    key={c.id}
                    className={`group relative flex items-center rounded-lg transition-colors ${on ? "bg-primary/10" : "hover:bg-background"}`}
                  >
                    {on && <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-primary" aria-hidden />}
                    <button type="button" onClick={() => void openConversation(c.id)} title={c.title ?? "Untitled"} className="min-w-0 flex-1 px-2.5 py-2 text-left">
                      <span className={`block truncate text-[13px] ${on ? "font-semibold text-primary" : "text-foreground"}`}>{c.title ?? "Untitled"}</span>
                      <span className="mt-0.5 block text-[10.5px] text-muted" suppressHydrationWarning>
                        {shortAge(c.updatedAt)}
                        {c.questionCount ? ` · ${c.questionCount} question${c.questionCount === 1 ? "" : "s"}` : ""}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeConversation(c.id)}
                      title="Remove from the list"
                      aria-label="Remove conversation"
                      className="mr-1.5 rounded-md p-1.5 text-muted opacity-0 transition hover:bg-surface hover:text-rose-600 focus:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </nav>
    </>
  );

  const composer = (
    <div className="w-full">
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
        className="flex items-end gap-2 rounded-2xl border border-input-border bg-surface p-2 shadow-sm transition focus-within:border-primary/50 focus-within:shadow-md focus-within:ring-4 focus-within:ring-primary/10"
      >
        <label htmlFor="assistant-message" className="sr-only">
          Message the AI assistant
        </label>
        <textarea
          id="assistant-message"
          ref={boxRef}
          value={input}
          disabled={busy}
          rows={1}
          onChange={(e) => setInput(e.target.value.slice(0, MAX_CHARS))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
          placeholder={busy ? "Waiting for the answer…" : "Ask about SOs, departments, overdue work, dispatch…"}
          className="max-h-[200px] min-h-[40px] flex-1 resize-none border-0 bg-transparent px-2.5 py-2 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground focus:ring-0 disabled:cursor-not-allowed"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          aria-label="Send"
          className="mb-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:bg-input-border disabled:text-muted"
        >
          <ArrowUp className="h-4 w-4" aria-hidden />
        </button>
      </form>
      <p className="mt-2 flex flex-wrap justify-between gap-x-3 text-[10.5px] text-muted">
        <span>Answers read the live database and can differ between runs. Check a figure before acting on it.</span>
        <span className={input.length >= MAX_CHARS ? "text-rose-600" : ""}>
          {input.length > MAX_CHARS * 0.75 ? `${input.length} / ${MAX_CHARS} · ` : ""}Enter to send · Shift+Enter for a new line
        </span>
      </p>
    </div>
  );

  return (
    // Fills the page under the top bar (3.5rem); below lg, above the bottom nav too.
    <div className="flex h-[calc(100dvh-8rem-env(safe-area-inset-bottom))] min-h-[420px] overflow-hidden bg-surface lg:h-[calc(100dvh-3.5rem)]">
      <PageHeading icon={<Bot />} title="AI Assistant" description="Ask questions about your SO-to-Dispatch work. It reads the live portal database." />

      <aside className="hidden w-72 shrink-0 flex-col border-r border-card-border bg-card md:flex">{list}</aside>

      {drawer && (
        <div className="fixed inset-0 z-50 md:hidden" onClick={() => setDrawer(false)}>
          <div className="absolute inset-0 bg-black/40" aria-hidden />
          <div className="absolute inset-y-0 left-0 flex w-80 max-w-[85vw] flex-col bg-card shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex h-12 items-center justify-between border-b border-card-border px-4">
              <p className="text-sm font-semibold text-foreground">Conversations</p>
              <button type="button" onClick={() => setDrawer(false)} aria-label="Close" className="rounded-md p-1 text-muted hover:bg-background hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>
            {list}
          </div>
        </div>
      )}

      <section className="flex min-w-0 flex-1 flex-col">
        {/* The open conversation's title; on a phone, the list and New chat. */}
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-card-border px-3 sm:px-5">
          <button
            type="button"
            onClick={() => setDrawer(true)}
            aria-label="Conversations"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-background hover:text-foreground md:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground">{activeId ? (active?.title ?? "Conversation") : "New conversation"}</p>
          </div>
          {activeId && asked > 0 && (
            <span className="hidden shrink-0 text-[11px] text-muted sm:inline" suppressHydrationWarning>
              {asked} question{asked === 1 ? "" : "s"}
              {active?.createdAt ? ` · started ${fullStamp(active.createdAt)}` : ""}
            </span>
          )}
          <button
            type="button"
            onClick={newChat}
            aria-label="New chat"
            title="New chat"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-background hover:text-foreground md:hidden"
          >
            <SquarePen className="h-4 w-4" />
          </button>
        </header>

        {empty ? (
          // A new conversation: the greeting, the suggestions and the composer, centred.
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-8">
            <div className="m-auto w-full max-w-3xl">
              <div className="mb-8 text-center">
                <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary to-[#0d4a8f] text-white shadow-md">
                  <Bot className="h-6 w-6" strokeWidth={1.8} aria-hidden />
                </span>
                <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">What would you like to know?</h2>
                <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted">
                  Ask about sales orders, department progress, overdue work or dispatch. Answers are read from the portal&rsquo;s live data.
                </p>
              </div>
              {composer}
              <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
                {STARTERS.map((s) => (
                  <button
                    key={s.title}
                    type="button"
                    disabled={busy}
                    onClick={() => void send(s.prompt)}
                    className="group flex items-start gap-3 rounded-xl border border-card-border bg-surface p-3.5 text-left transition hover:border-primary/40 hover:bg-primary/[0.03] hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:h-4 [&_svg]:w-4">{s.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold text-foreground">{s.title}</span>
                      <span className="mt-0.5 block text-xs leading-5 text-muted">{s.prompt}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
              {loadingThread && <p className="py-10 text-center text-sm text-muted">Loading…</p>}
              {messages.map((m, i) => {
                const prev = messages[i - 1];
                const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
                const took = m.answeredAt ? spanOf(m.createdAt, m.answeredAt) : null;
                return (
                  <div key={m.id} className="mx-auto w-full max-w-3xl">
                    {newDay && (
                      <div className="my-4 flex items-center gap-3" suppressHydrationWarning>
                        <span className="h-px flex-1 bg-card-border" />
                        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">{dayLabel(m.createdAt)}</span>
                        <span className="h-px flex-1 bg-card-border" />
                      </div>
                    )}
                    {m.role === "user" ? (
                      <div className="mb-6 flex flex-col items-end">
                        <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-md bg-primary/10 px-4 py-2.5 text-sm leading-relaxed text-foreground">
                          {m.content}
                        </div>
                        <Meta>
                          <span title={fullStamp(m.createdAt)} suppressHydrationWarning>
                            {clockOf(m.createdAt)}
                          </span>
                        </Meta>
                      </div>
                    ) : (
                      <div className="mb-8 flex gap-3">
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary to-[#0d4a8f] text-white">
                          <Bot className="h-4 w-4" aria-hidden />
                        </span>
                        <div className="min-w-0 flex-1 pt-0.5">
                          {m.status === "pending" ? (
                            <>
                              <p className="flex items-center gap-2 text-sm text-muted">
                                <span className="flex gap-1" aria-hidden>
                                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.3s]" />
                                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.15s]" />
                                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary" />
                                </span>
                                {progressLine(elapsed)}
                                {elapsed > 0 ? ` · ${elapsed}s` : ""}
                              </p>
                            </>
                          ) : m.status === "failed" ? (
                            <>
                              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                                {m.error ?? "The assistant stopped before it answered."}
                              </p>
                              <Meta>
                                <span suppressHydrationWarning>{clockOf(m.createdAt)}</span>
                                <Dot />
                                <MetaButton onClick={() => askAgain(i)} disabled={busy}>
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
                                {took !== null && (
                                  <>
                                    <Dot />
                                    <span>{spanLabel(took)}</span>
                                  </>
                                )}
                                <Dot />
                                <MetaButton onClick={() => void copyAnswer(m)}>
                                  {copied === m.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                                  {copied === m.id ? "Copied" : "Copy"}
                                </MetaButton>
                                <MetaButton onClick={() => setDetails((d) => (d === m.id ? null : m.id))}>
                                  <Info className="h-3 w-3" />
                                  Details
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
                );
              })}
            </div>
            <div className="shrink-0 border-t border-card-border bg-surface px-4 pb-3 pt-3 sm:px-8">
              <div className="mx-auto max-w-3xl">{composer}</div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

const Meta = ({ children }: { children: ReactNode }) => <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted">{children}</div>;

const Dot = () => <span aria-hidden>·</span>;

const MetaButton = ({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition hover:bg-background hover:text-foreground disabled:opacity-50"
  >
    {children}
  </button>
);

// ── Time (hand-rolled, not Intl: the list is rendered on the server and again in the browser) ──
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
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.round(hr / 24);
  return d < 7 ? `${d}d ago` : `${Math.round(d / 7)}w ago`;
}

/** What to say while waiting: only the clock is known, so it claims nothing about the work. */
function progressLine(sec: number): string {
  if (sec < 20) return "Working on it";
  if (sec < 45) return "Still working — most answers land inside a minute";
  if (sec < 90) return "This one is taking longer than most";
  return "Still waiting — it gives up at two and a half minutes";
}

function groupByAge(rows: AssistantConversationItem[]): [string, AssistantConversationItem[]][] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  const buckets: Record<string, AssistantConversationItem[]> = { Today: [], Yesterday: [], "Previous 7 days": [], Older: [] };
  for (const c of rows) {
    const t = new Date(c.updatedAt).getTime();
    if (t >= today) buckets.Today.push(c);
    else if (t >= today - day) buckets.Yesterday.push(c);
    else if (t >= today - 7 * day) buckets["Previous 7 days"].push(c);
    else buckets.Older.push(c);
  }
  return Object.entries(buckets).filter(([, v]) => v.length > 0);
}
