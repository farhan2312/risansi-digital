"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  AtSign,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  MessageSquare,
  FilePen,
  Pencil,
  RotateCcw,
  Send,
  Trash2,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { amendmentTargets, canDecideAmendment, canSeeAmendmentReport } from "@/lib/amendments-shared";
import { isCentral, roleLabel, chatLabel, chatPeerName, chatSide, parseGuestPeer } from "@/lib/roles";
import type {
  ConversationSummary,
  OrderMessage,
} from "@/lib/order-messages";
import {
  amendmentEcsAction,
  decideAmendmentAction,
  deleteMessageAction,
  editMessageAction,
  listChatPeopleAction,
  listConversationsAction,
  openThreadAction,
  postAmendmentAction,
  postMessageAction,
} from "@/app/risansi/orders/thread-actions";
import { DelayLogsModal } from "./delay-logs-modal";

const MAX_MESSAGE_LENGTH = 2000;


function stamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // Always date + time — a thread spans weeks, so a bare clock is ambiguous.
  // The year is dropped for the current year to keep the line short.
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const date = d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${date} · ${time}`;
}

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`);

/** A message's text with the people it tags (@Name) picked out. */
function withTags(body: string, mentions: { name: string }[] | undefined, mine: boolean): ReactNode {
  const names = [...new Set((mentions ?? []).map((m) => m.name).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (names.length === 0) return body;
  const re = new RegExp(`(@(?:${names.map(escapeRe).join("|")}))`, "g");
  return body.split(re).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className={`rounded px-0.5 font-semibold ${mine ? "bg-primary-foreground/20" : "bg-violet-100 text-violet-800"}`}>
        {part}
      </span>
    ) : (
      part
    )
  );
}

type Person = { id: string; name: string; side: string };
/** The tag being typed: who it is (@) or which department first (#), from where in the text. */
type Picking = { kind: "@" | "#"; query: string; start: number; end: number };

/**
 * One SO's discussion, as a list of conversations. A department talks to every
 * other department and to Central Visibility; Central talks to each
 * department. Each conversation is strictly between its two sides.
 *
 * The open panel long-polls, so a reply lands without a reload.
 *
 * An entry is either a plain note or one flagged as a delay. A delay is the
 * same message, marked and dated by when it was logged, so the reason for a
 * hold-up stays on the order.
 */
export function OrderThread({
  orderId,
  role,
  soLabel,
  initialPeer,
  className = "",
  collapsible = false,
  defaultOpen = true,
  onSent,
}: {
  /** A message went out (Discussion refreshes its list). */
  onSent?: () => void;
  orderId: string;
  role: string;
  soLabel?: string;
  /** Open on this conversation (Discussion) rather than the one most worth reading. */
  initialPeer?: string;
  className?: string;
  // Adds the expand/collapse control to the header. The modal keeps it off
  // — there is nothing to collapse into there.
  collapsible?: boolean;
  defaultOpen?: boolean;
}) {
  const central = isCentral(role);
  // The viewer's own team (a Rep Manager shares the Reps' side).
  const ownPeer = chatSide(role);
  const peerName = (p: string) => chatPeerName(p, ownPeer);
  const [open, setOpen] = useState(collapsible ? defaultOpen : true);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  // The conversation on screen — who it is with. Everyone starts on the one
  // most worth reading, picked once the summaries arrive.
  const [peer, setPeer] = useState<string | null>(initialPeer ?? null);
  const [messages, setMessages] = useState<OrderMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // Newest message the poll has seen on this SO, and the conversation it is
  // watching — both refs so a delivery doesn't restart the loop.
  const sinceRef = useRef<string | null>(null);
  const peerRef = useRef<string | null>(null);

  // Composer — a note, the same message flagged as a delay, or an amendment
  // request (to Order Making and Planning, with the ECs it is for, if any).
  const [mode, setMode] = useState<"note" | "delay" | "amendment">("note");
  const [soEcs, setSoEcs] = useState<{ id: string; ec_no: string | null; model_no: string | null }[] | null>(null);
  const [amendEcs, setAmendEcs] = useState<string[]>([]);
  const ecsAsked = useRef(false);
  // Marking an amendment Done / Rejected: which one, to what, and the remark.
  const [deciding, setDeciding] = useState<{ id: string; status: "Done" | "Rejected" } | null>(null);
  const [decideRemark, setDecideRemark] = useState("");
  const [showLogs, setShowLogs] = useState(false);
  const [body, setBody] = useState("");
  // Other departments ticked on their buttons: the message goes to them as well.
  const [alsoTo, setAlsoTo] = useState<string[]>([]);
  // Editing or deleting an entry: which one, its new text, and the one asking "Delete?".
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Tagging: everyone who can be tagged (loaded once), those tagged in the
  // message being typed (by name), the tag being typed, and its department.
  const [people, setPeople] = useState<Person[] | null>(null);
  const [tagged, setTagged] = useState<Map<string, string>>(new Map());
  const [picking, setPicking] = useState<Picking | null>(null);
  const [pickDept, setPickDept] = useState<string | null>(null);
  const [pickIndex, setPickIndex] = useState(0);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  async function refreshConversations() {
    const res = await listConversationsAction(orderId);
    if (res.ok) setConversations(res.conversations);
  }

  // Open on the conversation worth reading first: one with unread, else the
  // most recently active, else the first in the list.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await listConversationsAction(orderId);
      if (cancelled) return;
      if (!res.ok) {
        setError(res.error);
        setLoading(false);
        return;
      }
      setConversations(res.conversations);
      const best =
        res.conversations.find((c) => c.unread > 0) ??
        [...res.conversations]
          .filter((c) => c.last_at)
          .sort((a, b) => (a.last_at! < b.last_at! ? 1 : -1))[0] ??
        res.conversations[0];
      setPeer((prev) => prev ?? best?.peer ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId, central]);

  // Switching conversation resets the poll cursor, or the new tab would look
  // up to date before anything has been fetched for it.
  useEffect(() => {
    peerRef.current = peer;
    sinceRef.current = null;
  }, [peer]);

  // Load the selected conversation — only once the panel is open.
  useEffect(() => {
    if (!peer || !open) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      const res = await openThreadAction(orderId, peer);
      if (cancelled) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.error);
        setMessages([]);
        return;
      }
      setError(null);
      setMessages(res.messages);
      // The conversation is read now — clear its badge without a round trip.
      setConversations((prev) =>
        prev.map((c) => (c.peer === peer ? { ...c, unread: 0 } : c))
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [orderId, peer, open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, mode]);

  /**
   * Long-poll while the panel is open: each request is held server-side until
   * something lands on this SO — in any conversation, not just the one on
   * screen, so another tab's badge lights up too — then we ask again.
   *
   * The cursor lives in a ref rather than state: putting it in the dependency
   * list would tear down and restart the loop on every delivery.
   */
  useEffect(() => {
    if (!open || !peer) return;
    const controller = new AbortController();
    let stopped = false;

    async function loop() {
      while (!stopped) {
        try {
          const params = new URLSearchParams({ order: orderId, peer: peer! });
          if (sinceRef.current) params.set("since", sinceRef.current);
          const res = await fetch(`/api/orders/discussion/poll?${params}`, {
            signal: controller.signal,
            cache: "no-store",
          });
          if (!res.ok) {
            await new Promise((r) => setTimeout(r, 5000));
            continue;
          }
          const data: {
            since: string | null;
            changed: boolean;
            messages: OrderMessage[] | null;
            conversations: ConversationSummary[] | null;
          } = await res.json();
          // Ignore a late answer for a conversation we have since left.
          if (stopped || peerRef.current !== peer) return;
          sinceRef.current = data.since;
          if (data.changed) {
            if (data.messages) setMessages(data.messages);
            if (data.conversations) setConversations(data.conversations);
          }
        } catch {
          if (stopped) return;
          // Network blip — back off before retrying so we don't spin.
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    }
    loop();

    return () => {
      stopped = true;
      controller.abort();
    };
  }, [orderId, peer, open]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!peer || body.trim() === "" || sending) return;
    setSending(true);
    if (composing === "amendment") {
      const res = await postAmendmentAction(orderId, peer, body, amendEcs);
      setSending(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setError(null);
      setBody("");
      setAmendEcs([]);
      setAlsoTo([]);
      setPicking(null);
      setPickDept(null);
      // It went to Order Making and Planning: shown in the first of them when the open chat is neither.
      if (res.peer !== peer) setPeer(res.peer);
      setMessages(res.messages);
      refreshConversations();
      onSent?.();
      return;
    }
    const mentions = [...tagged].filter(([name]) => body.includes(`@${name}`)).map(([, id]) => id);
    const res = await postMessageAction(orderId, peer, body, composing, others, mentions);
    setSending(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    setBody("");
    setMode("note");
    setAlsoTo([]);
    setTagged(new Map());
    setPicking(null);
    setPickDept(null);
    setMessages(res.messages);
    refreshConversations();
    onSent?.();
  }

  async function saveEdit(id: string) {
    if (!peer || busyId) return;
    setBusyId(id);
    const res = await editMessageAction(orderId, peer, id, editText);
    setBusyId(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    setEditingId(null);
    setMessages(res.messages);
    refreshConversations();
  }

  async function remove(id: string) {
    if (!peer || busyId) return;
    setBusyId(id);
    const res = await deleteMessageAction(orderId, peer, id);
    setBusyId(null);
    setConfirmId(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    setMessages(res.messages);
    refreshConversations();
  }

  async function decide(amendmentId: string, status: "Open" | "Done" | "Rejected", remark: string) {
    if (!peer || busyId) return;
    setBusyId(amendmentId);
    const res = await decideAmendmentAction(orderId, peer, amendmentId, status, remark);
    setBusyId(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    setDeciding(null);
    setDecideRemark("");
    setMessages(res.messages);
  }

  // Only your own entries may be edited or deleted. An amendment: edited
  // while it is Open, never deleted (the Amendments report keeps it).
  const canEditMsg = (m: OrderMessage) => m.mine && (m.kind !== "amendment" || m.amendment?.status === "Open");
  const canDeleteMsg = (m: OrderMessage) => m.mine && m.kind !== "amendment";

  /** An entry's text — or, while it is being edited, the box to change it. */
  function messageBody(m: OrderMessage, tone: "mine" | "plain" | "delay" | "amendment") {
    if (editingId !== m.id) {
      return (
        <p className={`whitespace-pre-wrap break-words text-sm ${tone === "delay" ? "text-amber-950 dark:text-amber-100" : tone === "amendment" ? "text-fuchsia-950 dark:text-fuchsia-100" : ""}`}>{withTags(m.body, m.mentions, tone === "mine")}</p>
      );
    }
    return (
      <div className="min-w-[16rem]">
        <textarea
          value={editText}
          onChange={(e) => setEditText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditingId(null);
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) saveEdit(m.id);
          }}
          rows={Math.min(6, Math.max(2, editText.split("\n").length))}
          maxLength={MAX_MESSAGE_LENGTH}
          autoFocus
          className="w-full resize-y rounded-lg border border-input-border bg-surface px-2.5 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
        />
        <div className="mt-1.5 flex justify-end gap-1.5">
          <button
            type="button"
            onClick={() => setEditingId(null)}
            className="h-7 rounded-md border border-input-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-background"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => saveEdit(m.id)}
            disabled={busyId === m.id || editText.trim() === ""}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {busyId === m.id && <Loader2 className="h-3 w-3 animate-spin" />}
            Save
          </button>
        </div>
      </div>
    );
  }

  /** Edit and Delete under an entry (Delete asks first), and "edited" once changed. */
  function messageTools(m: OrderMessage, tone: "mine" | "plain" | "delay" | "amendment") {
    if (editingId === m.id) return null;
    const link =
      tone === "mine"
        ? "text-primary-foreground/80 hover:text-primary-foreground"
        : tone === "delay"
          ? "text-amber-800 hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-100"
          : tone === "amendment"
            ? "text-fuchsia-800 hover:text-fuchsia-950 dark:text-fuchsia-300 dark:hover:text-fuchsia-100"
            : "text-muted-foreground hover:text-foreground";
    const edited = m.edited_at ? <span title={`Edited ${stamp(m.edited_at)}`}>· edited</span> : null;
    if (confirmId === m.id) {
      return (
        <span className="inline-flex items-center gap-1.5">
          {edited}
          <span className="font-semibold">Delete this?</span>
          <button type="button" onClick={() => remove(m.id)} disabled={busyId === m.id} className="font-semibold text-rose-600 hover:underline disabled:opacity-60">
            {busyId === m.id ? "Deleting…" : "Yes, delete"}
          </button>
          <button type="button" onClick={() => setConfirmId(null)} className={`hover:underline ${link}`}>
            No
          </button>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-2">
        {edited}
        {canEditMsg(m) && (
          <button
            type="button"
            onClick={() => {
              setEditingId(m.id);
              setEditText(m.body);
              setConfirmId(null);
            }}
            aria-label="Edit message"
            className={`inline-flex items-center gap-0.5 ${link}`}
          >
            <Pencil className="h-2.5 w-2.5" /> Edit
          </button>
        )}
        {canDeleteMsg(m) && (
          <button
            type="button"
            onClick={() => {
              setConfirmId(m.id);
              setEditingId(null);
            }}
            aria-label="Delete message"
            className={`inline-flex items-center gap-0.5 ${link}`}
          >
            <Trash2 className="h-2.5 w-2.5" /> Delete
          </button>
        )}
      </span>
    );
  }

  const peerLabel = peer ? peerName(peer) : "";
  // Those ticked besides the open chat.
  const others = alsoTo.filter((p) => p !== peer);
  // Every conversation can carry a delay — with Central or department to
  // department — beside a plain note.
  const guestPair = peer ? parseGuestPeer(peer) : null;
  const canLogDelay = !!peer && !guestPair;
  // The chat's two sides: who "@" offers first.
  const chatSides = guestPair ?? (peer ? [...new Set([ownPeer, peer])] : []);

  /** Load who can be tagged, once. */
  function loadPeople() {
    if (people) return;
    setPeople([]);
    listChatPeopleAction().then((r) => setPeople(r.ok ? r.people : []));
  }

  /** The tag being typed at the caret, if any: "@na…" or "#pur…". */
  function readPicking(text: string, caret: number) {
    const m = /(^|[\s(])([@#])([^@#\n]{0,30})$/.exec(text.slice(0, caret));
    if (!m) {
      setPicking(null);
      setPickDept(null);
      return;
    }
    loadPeople();
    setPicking({ kind: m[2] as "@" | "#", query: m[3], start: caret - m[3].length - 1, end: caret });
    setPickIndex(0);
  }

  const q = picking?.query.trim().toLowerCase() ?? "";
  const depts = [...new Set((people ?? []).map((p) => p.side))]
    .map((side) => ({ side, label: chatLabel(side) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const pickList: { key: string; label: string; sub?: string; pick: () => void }[] = !picking
    ? []
    : picking.kind === "#"
      ? depts
          .filter((d) => !q || d.label.toLowerCase().includes(q))
          .map((d) => ({ key: d.side, label: d.label, sub: "then pick who", pick: () => pickDepartment(d.side) }))
      : (people ?? [])
          .filter((p) => (pickDept ? p.side === pickDept : chatSides.includes(p.side)))
          .filter((p) => !q || p.name.toLowerCase().includes(q))
          .slice(0, 8)
          .map((p) => ({ key: p.id, label: p.name, sub: chatLabel(p.side), pick: () => pickPerson(p) }));

  /** Put the picked text in place of the tag being typed, the caret after it. */
  function replaceTag(text: string) {
    if (!picking) return;
    const next = body.slice(0, picking.start) + text + body.slice(picking.end);
    setBody(next);
    const caret = picking.start + text.length;
    requestAnimationFrame(() => {
      boxRef.current?.focus();
      boxRef.current?.setSelectionRange(caret, caret);
    });
    return caret;
  }
  function pickPerson(p: Person) {
    replaceTag(`@${p.name} `);
    setTagged((m) => new Map(m).set(p.name, p.id));
    setPicking(null);
    setPickDept(null);
  }
  function pickDepartment(side: string) {
    // "#Purchase" becomes "@", and "@" offers Purchase's people.
    const caret = replaceTag("@");
    setPickDept(side);
    if (caret !== undefined && picking) setPicking({ kind: "@", query: "", start: picking.start, end: caret });
    setPickIndex(0);
  }

  // A conversation that cannot carry a delay always sends a note, whatever the
  // toggle was last left on — derived, so switching tabs needs no reset and
  // there is no window where the two disagree.
  const composing = canLogDelay ? mode : "note";
  // An amendment goes to Order Making and Planning — never the sender's own side.
  const amendTo = amendmentTargets(role);
  const decider = canDecideAmendment(role);
  // Header summary, so a collapsed card still shows there is something here.
  const totalUnread = conversations.reduce((n, c) => n + c.unread, 0);
  const totalMessages = conversations.reduce((n, c) => n + c.total, 0);
  const Toggle = collapsible ? "button" : "div";

  const delayCount = messages.filter((m) => m.kind === "delay").length;
  const amendOpen = messages.filter((m) => m.kind === "amendment" && m.amendment?.status === "Open").length;
  const amendCount = messages.filter((m) => m.kind === "amendment").length;
  // Amendments show only on the Amendment tab; Note and Log a delay show the rest.
  const shown = messages.filter((m) => (composing === "amendment") === (m.kind === "amendment"));
  /** Switch the composer's tab; the amendment tab loads the SO's ECs once. */
  function pickMode(value: "note" | "delay" | "amendment") {
    setMode(value);
    if (value === "amendment" && !ecsAsked.current) {
      ecsAsked.current = true;
      amendmentEcsAction(orderId).then((r) => setSoEcs(r.ok ? r.ecs : []));
    }
  }

  return (
    <section
      className={`rounded-xl border border-card-border bg-surface shadow-sm ${className}`}
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-2 px-5 py-4 ${
          open ? "border-b border-card-border" : ""
        }`}
      >
        <Toggle
          className="flex items-center gap-2 text-left"
          {...(collapsible
            ? {
                type: "button" as const,
                onClick: () => setOpen((v) => !v),
                "aria-expanded": open,
              }
            : {})}
        >
          {collapsible &&
            (open ? (
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            ))}
          <MessageSquare className="h-4 w-4 text-primary" />
          <h2 className="font-display text-base font-semibold text-foreground">
            Discussion
          </h2>
          {totalUnread > 0 && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-bold text-white">
              {totalUnread}
            </span>
          )}
          {delayCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
              <AlertTriangle className="h-3 w-3" />
              {delayCount} delay
              {delayCount === 1 ? "" : "s"}
            </span>
          )}
          {amendCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-fuchsia-100 px-2 py-0.5 text-[11px] font-semibold text-fuchsia-800 dark:bg-fuchsia-500/15 dark:text-fuchsia-300">
              <FilePen className="h-3 w-3" />
              {amendCount} amendment{amendCount === 1 ? "" : "s"}
              {amendOpen > 0 ? ` · ${amendOpen} open` : ""}
            </span>
          )}
          {!open && totalUnread === 0 && totalMessages > 0 && (
            <span className="text-xs text-muted">{totalMessages}</span>
          )}
        </Toggle>

        <div className="flex flex-wrap items-center gap-3">
          <p className="hidden text-xs text-muted lg:block">
            {guestPair
              ? "You were tagged into this chat"
              : peer === ownPeer
              ? "Visible to your own team only"
              : peerLabel
              ? `Visible to you and ${peerLabel} only`
              : "Pick who to talk to."}
          </p>
          {canSeeAmendmentReport(role) && (
            <Link
              href={`/risansi/amendments?order=${orderId}`}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-fuchsia-300 bg-fuchsia-50 px-3 text-xs font-semibold text-fuchsia-900 transition-colors hover:bg-fuchsia-100 dark:border-fuchsia-500/40 dark:bg-fuchsia-500/10 dark:text-fuchsia-200 dark:hover:bg-fuchsia-500/20"
            >
              <FilePen className="h-3.5 w-3.5" />
              Amendments
            </Link>
          )}
          {central && (
            <button
              type="button"
              onClick={() => setShowLogs(true)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              View delay logs
            </button>
          )}
        </div>
      </div>

      {showLogs && (
        <DelayLogsModal
          orderId={orderId}
          soLabel={soLabel}
          onClose={() => setShowLogs(false)}
        />
      )}

      {/* Every conversation this user can hold on the SO. A department sees
          the other departments and Central; Central sees each department. A
          button's name opens the chat; its tick adds it to the next message.
          Hidden while writing an amendment: it always goes to Order Making
          and Planning, as the composer says. */}
      {open && conversations.length > 0 && composing !== "amendment" && (
        <div className="flex flex-wrap gap-1.5 border-b border-card-border px-4 py-2.5">
          {conversations.map((c) => {
            const active = c.peer === peer;
            const ticked = active || alsoTo.includes(c.peer);
            return (
              <span
                key={c.peer}
                className={`inline-flex shrink-0 items-center rounded-full pl-2.5 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : ticked
                      ? "border border-primary bg-primary/10 text-foreground"
                      : "border border-card-border bg-background text-muted hover:text-foreground"
                }`}
              >
                <input
                  type="checkbox"
                  checked={ticked}
                  // The open chat always gets the message.
                  disabled={active}
                  onChange={() => setAlsoTo((xs) => (xs.includes(c.peer) ? xs.filter((x) => x !== c.peer) : [...xs, c.peer]))}
                  aria-label={`Send the message to ${peerName(c.peer)} too`}
                  title={active ? "The open chat gets the message" : "Send the message here too"}
                  className="h-3.5 w-3.5 cursor-pointer accent-primary disabled:cursor-default"
                />
              <button
                type="button"
                onClick={() => setPeer(c.peer)}
                className="inline-flex items-center gap-1.5 rounded-full py-1.5 pl-1.5 pr-3"
              >
                {peerName(c.peer)}
                {c.unread > 0 ? (
                  <span
                    className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                      active
                        ? "bg-primary-foreground text-primary"
                        : "bg-rose-600 text-white"
                    }`}
                  >
                    {c.unread}
                  </span>
                ) : (
                  c.total > 0 && (
                    <span
                      className={`text-[10px] font-medium ${active ? "opacity-80" : "opacity-70"}`}
                    >
                      {c.total}
                    </span>
                  )
                )}
              </button>
              </span>
            );
          })}
        </div>
      )}

      {open && (
        <>
          <div className="max-h-96 min-h-[10rem] space-y-3 overflow-y-auto px-5 py-4">
            {/* The chat's amendments are on their own tab: a way there. */}
            {!loading && composing !== "amendment" && amendCount > 0 && (
              <button
                type="button"
                onClick={() => pickMode("amendment")}
                className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-200 bg-fuchsia-50 px-2.5 py-1 text-[11px] font-semibold text-fuchsia-800 hover:bg-fuchsia-100 dark:border-fuchsia-500/30 dark:bg-fuchsia-500/10 dark:text-fuchsia-300"
              >
                <FilePen className="h-3 w-3" />
                {amendCount} amendment{amendCount === 1 ? "" : "s"}
                {amendOpen > 0 ? ` · ${amendOpen} open` : ""} — on the Amendment tab
              </button>
            )}
            {loading ? (
              <div className="flex items-center gap-2 text-sm text-muted">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading…
              </div>
            ) : shown.length === 0 ? (
              <p className="text-sm text-muted">
                {composing === "amendment" ? (
                  <>No amendments{peerLabel ? ` with ${peerLabel}` : ""} yet.</>
                ) : (
                  <>
                    No messages yet
                    {peerLabel ? ` with ${peerLabel}` : ""}. Post an
                    update, or log a delay so the reason stays on this order.
                  </>
                )}
              </p>
            ) : (
              shown.map((m) => {
                // --- Amendment: asked of Order Making and Planning, with its ECs and status.
                if (m.kind === "amendment") {
                  const a = m.amendment;
                  const st = a?.status ?? "Open";
                  const busy = !!a && busyId === a.id;
                  return (
                    <div key={m.id} className="rounded-xl border-2 border-fuchsia-300 bg-fuchsia-50 px-4 py-3 dark:border-fuchsia-500/40 dark:bg-fuchsia-500/10">
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-fuchsia-600 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
                          <FilePen className="h-3 w-3" />
                          Amendment
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            st === "Done" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" : st === "Rejected" ? "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300" : "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                          }`}
                        >
                          {st}
                        </span>
                        {a?.ec_nos.map((ec) => (
                          <span key={ec} className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-medium text-fuchsia-900 ring-1 ring-inset ring-fuchsia-200 dark:bg-fuchsia-500/15 dark:text-fuchsia-100 dark:ring-fuchsia-500/30">
                            {ec}
                          </span>
                        ))}
                        <span className="text-[11px] font-semibold text-fuchsia-900 dark:text-fuchsia-200">{stamp(m.created_at)}</span>
                      </div>
                      {messageBody(m, "amendment")}
                      {a && st !== "Open" && (
                        <p className="mt-1.5 text-xs text-fuchsia-950 dark:text-fuchsia-100">
                          <span className="font-semibold">{st}</span>
                          {a.status_by_name ? ` by ${a.status_by_name}` : ""}
                          {a.status_at ? ` · ${stamp(a.status_at)}` : ""}
                          {a.status_remark ? ` — ${a.status_remark}` : ""}
                        </p>
                      )}
                      {a && decider && deciding?.id === a.id && (
                        <div className="mt-2 space-y-1.5">
                          <textarea
                            value={decideRemark}
                            onChange={(e) => setDecideRemark(e.target.value)}
                            rows={2}
                            maxLength={1000}
                            autoFocus
                            placeholder={deciding.status === "Rejected" ? "Why is it rejected? (required)" : "Remark (optional)"}
                            className="w-full rounded-lg border border-fuchsia-300 bg-white px-2.5 py-1.5 text-sm text-foreground focus:border-fuchsia-500 dark:border-fuchsia-500/40 dark:bg-surface focus:outline-none"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button type="button" onClick={() => setDeciding(null)} className="h-7 rounded-md border border-input-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-background">
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => decide(a.id, deciding.status, decideRemark)}
                              disabled={busy || (deciding.status === "Rejected" && !decideRemark.trim())}
                              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-semibold text-white disabled:opacity-60 ${
                                deciding.status === "Done" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700"
                              }`}
                            >
                              {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                              Mark {deciding.status}
                            </button>
                          </div>
                        </div>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-fuchsia-800 dark:text-fuchsia-300">
                        <span>
                          {m.author_name} · {roleLabel(m.author_role)}
                          {a?.sent_to.length ? ` → ${a.sent_to.map(chatLabel).join(", ")}` : ""}
                        </span>
                        <span className="inline-flex flex-wrap items-center gap-2">
                          {a && decider && deciding?.id !== a.id && (
                            st === "Open" ? (
                              <>
                                {/* Done straight away; only a Reject asks why. */}
                                <button
                                  type="button"
                                  onClick={() => decide(a.id, "Done", "")}
                                  disabled={busy}
                                  className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 hover:underline disabled:opacity-60"
                                >
                                  <CheckCircle2 className="h-3 w-3" /> Done
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeciding({ id: a.id, status: "Rejected" });
                                    setDecideRemark("");
                                  }}
                                  className="inline-flex items-center gap-0.5 font-semibold text-rose-700 hover:underline"
                                >
                                  <XCircle className="h-3 w-3" /> Reject
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => decide(a.id, "Open", "")}
                                disabled={busy}
                                className="inline-flex items-center gap-0.5 font-semibold text-fuchsia-800 hover:underline disabled:opacity-60 dark:text-fuchsia-300"
                              >
                                <RotateCcw className="h-3 w-3" /> Reopen
                              </button>
                            )
                          )}
                          {messageTools(m, "amendment")}
                        </span>
                      </div>
                    </div>
                  );
                }
                // --- delay: the same message, flagged and dated.
                if (m.kind === "delay") {
                  return (
                    <div
                      key={m.id}
                      className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-500/40 dark:bg-amber-500/10"
                    >
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-600 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
                          <AlertTriangle className="h-3 w-3" />
                          Delay
                        </span>
                        <span className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                          {stamp(m.created_at)}
                        </span>
                      </div>
                      {messageBody(m, "delay")}
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-amber-800 dark:text-amber-300">
                        <span>
                          {m.author_name} · {roleLabel(m.author_role)}
                          {central && m.to_role
                            ? ` → ${chatLabel(m.to_role)}`
                            : ""}
                        </span>
                        {messageTools(m, "delay")}
                      </div>
                    </div>
                  );
                }
                // --- plain note: chat bubble.
                return (
                  <div
                    key={m.id}
                    className={`flex ${m.mine ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${
                        m.mine
                          ? "bg-primary text-primary-foreground"
                          : "border border-card-border bg-background text-foreground"
                      }`}
                    >
                      {!m.mine && (
                        <div className="mb-0.5 text-[11px] font-semibold text-primary">
                          {m.author_name}
                          <span className="ml-1 font-normal text-muted-foreground">
                            {roleLabel(m.author_role)}
                          </span>
                        </div>
                      )}
                      {/* Inside a conversation the recipient is a given; it
                          is only worth saying in Central's view, where a
                          department's tab also carries its conversations with
                          other departments. */}
                      {central && m.to_role && (
                        <div
                          className={`mb-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                            m.mine
                              ? "bg-primary-foreground/20 text-primary-foreground"
                              : "bg-primary/10 text-primary"
                          }`}
                        >
                          <ArrowRight className="h-2.5 w-2.5" />
                          {chatLabel(m.dept_role)} → {chatLabel(m.to_role)}
                        </div>
                      )}
                      {messageBody(m, m.mine ? "mine" : "plain")}
                      <div
                        className={`mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] ${
                          m.mine
                            ? "text-primary-foreground/70"
                            : "text-muted-foreground"
                        }`}
                      >
                        <span>{stamp(m.created_at)}</span>
                        {messageTools(m, m.mine ? "mine" : "plain")}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>

          {error && (
            <p role="alert" className="px-5 pb-2 text-xs text-danger">
              {error}
            </p>
          )}

          <form
            onSubmit={send}
            className="space-y-2.5 border-t border-card-border px-5 py-4"
          >
            {/* Every conversation offers the delay flag. Not
                rendered rather than hidden by a class: `hidden` and
                `inline-flex` both set display, and which one wins depends on
                the order Tailwind emits them, not on the order written here. */}
            {canLogDelay && (
              <div className="inline-flex rounded-lg border border-card-border p-0.5">
                {(["note", "delay", ...(amendTo.length ? (["amendment"] as const) : [])] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => pickMode(value)}
                    className={`h-7 rounded-md px-3 text-xs font-semibold transition-colors ${
                      mode === value
                        ? value === "delay"
                          ? "bg-amber-600 text-white"
                          : value === "amendment"
                            ? "bg-fuchsia-600 text-white"
                            : "bg-primary text-primary-foreground"
                        : "text-muted hover:text-foreground"
                    }`}
                  >
                    {value === "note" ? "Note" : value === "delay" ? "Log a delay" : "Amendment"}
                  </button>
                ))}
              </div>
            )}


            {/* An amendment: who it goes to, and the ECs it is for (optional). */}
            {composing === "amendment" && (
              <div className="space-y-1.5 rounded-lg border border-fuchsia-200 bg-fuchsia-50/60 px-3 py-2 dark:border-fuchsia-500/30 dark:bg-fuchsia-500/10">
                <p className="text-xs text-fuchsia-900 dark:text-fuchsia-200">
                  Goes to <span className="font-semibold">{amendTo.map(chatLabel).join(" and ")}</span>, in your chat with each. Pick the ECs it is for (optional):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {soEcs === null ? (
                    <span className="text-[11px] text-muted">Loading the ECs…</span>
                  ) : soEcs.length === 0 ? (
                    <span className="text-[11px] text-muted">No ECs on this SO yet: it is for the SO.</span>
                  ) : (
                    soEcs.map((ec) => {
                      const on = amendEcs.includes(ec.id);
                      return (
                        <button
                          key={ec.id}
                          type="button"
                          onClick={() => setAmendEcs((xs) => (on ? xs.filter((x) => x !== ec.id) : [...xs, ec.id]))}
                          title={ec.model_no ?? undefined}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ring-inset transition-colors ${
                            on ? "bg-fuchsia-600 text-white ring-fuchsia-600" : "bg-white text-fuchsia-900 ring-fuchsia-200 hover:bg-fuchsia-100 dark:bg-fuchsia-500/10 dark:text-fuchsia-100 dark:ring-fuchsia-500/30 dark:hover:bg-fuchsia-500/20"
                          }`}
                        >
                          {ec.ec_no || "EC"}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* The same message to the departments ticked above: each its own private chat. */}
            {composing !== "amendment" && others.length > 0 && (
              <p className="text-xs text-muted">
                Sending to {[peerLabel, ...others.map(peerName)].join(", ")}. Each gets it in their own private chat with you.
              </p>
            )}

            <div className="relative flex items-end gap-2">
              {/* Tagging: "@" the people in this chat, "#" a department first, then its people. */}
              {picking && (
                <div className="absolute bottom-full left-0 z-30 mb-1.5 w-72 overflow-hidden rounded-xl border border-card-border bg-surface shadow-xl">
                  <div className="flex items-center gap-1.5 border-b border-card-border px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    <AtSign className="h-3 w-3" />
                    {picking.kind === "#"
                      ? "Pick a department"
                      : pickDept
                        ? `${chatLabel(pickDept)} · pick who`
                        : "People in this chat · # for another department"}
                  </div>
                  {people === null || (people.length === 0 && pickList.length === 0) ? (
                    <p className="px-3 py-2 text-xs text-muted">Loading…</p>
                  ) : pickList.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-muted">No one matches.</p>
                  ) : (
                    <ul className="max-h-60 overflow-y-auto py-1">
                      {pickList.map((o, i) => (
                        <li key={o.key}>
                          <button
                            type="button"
                            // Keep the box's focus (and caret) while picking.
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={o.pick}
                            onMouseEnter={() => setPickIndex(i)}
                            className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm ${
                              i === pickIndex ? "bg-primary/10 text-foreground" : "text-foreground hover:bg-background"
                            }`}
                          >
                            <span className="truncate font-medium">{o.label}</span>
                            {o.sub && <span className="shrink-0 text-[11px] text-muted">{o.sub}</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <textarea
                ref={boxRef}
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  readPicking(e.target.value, e.target.selectionStart ?? e.target.value.length);
                }}
                onClick={(e) => readPicking(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)}
                onBlur={() => setPicking(null)}
                onKeyDown={(e) => {
                  // The picker open: arrows move, Enter or Tab picks, Esc closes it.
                  if (picking && pickList.length > 0) {
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      setPickIndex((i) => (i + (e.key === "ArrowDown" ? 1 : pickList.length - 1)) % pickList.length);
                      return;
                    }
                    if (e.key === "Enter" || e.key === "Tab") {
                      e.preventDefault();
                      pickList[Math.min(pickIndex, pickList.length - 1)].pick();
                      return;
                    }
                  }
                  if (picking && e.key === "Escape") {
                    e.preventDefault();
                    setPicking(null);
                    setPickDept(null);
                    return;
                  }
                  // Enter sends, Shift+Enter makes a new line.
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(e);
                  }
                }}
                rows={2}
                maxLength={MAX_MESSAGE_LENGTH}
                disabled={!peer || sending}
                placeholder={
                  composing === "amendment"
                    ? "What is to be amended, and why?"
                    : composing === "delay"
                    ? "What exactly is holding it up?"
                    : others.length > 0
                      ? `Message ${others.length + 1} departments…`
                      : peerLabel
                      ? `Message ${peerLabel}… (@ to tag)`
                      : "Add an update…"
                }
                className="min-h-[2.75rem] flex-1 resize-y rounded-[10px] border border-input-border bg-surface px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!peer || sending || body.trim() === ""}
                className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-[10px] px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  composing === "delay"
                    ? "bg-amber-600 text-white hover:bg-amber-700"
                    : composing === "amendment"
                      ? "bg-fuchsia-600 text-white hover:bg-fuchsia-700"
                      : "bg-primary text-primary-foreground hover:bg-primary-hover"
                }`}
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : composing === "delay" ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : composing === "amendment" ? (
                  <FilePen className="h-4 w-4" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                {composing === "delay" ? "Log delay" : composing === "amendment" ? "Ask amendment" : "Send"}
                {composing !== "amendment" && others.length > 0 && ` to ${others.length + 1}`}
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
