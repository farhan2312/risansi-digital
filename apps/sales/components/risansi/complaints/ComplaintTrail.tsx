'use client';

import { useMemo, useState, useTransition, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { addComplaintNote, deleteComplaint } from '@/app/actions/risansi-complaints-v2';
import type { TrailEntry, TrailKind } from '@/lib/risansi-complaint-trail';

// The trail of events on a complaint.
//
// This replaced three separate lists: the notes box, the "Notes on moves"
// block above it, and page 4's internal-discussion textarea, which the next
// person to open the page overwrote. One list now, newest first, every entry
// carrying who wrote it and when.
//
// Two things get written here. A note is anything worth having on the record
// that is not a field — a call, a site update, what the customer said. An
// internal analysis is the engineering discussion that used to go in page 4's
// box; it is still written to that field, so the page shows the current
// thinking, and it is kept here as well so the thinking has a history.
//
// Times are formatted by hand rather than through toLocaleString. The server
// and the browser disagree about the machine's time zone, and a timestamp that
// renders one way on the server and another in the browser is a hydration
// mismatch on every complaint. IST is added to the epoch and the UTC parts are
// read, which gives the same string in both places.

const IST_MS = 5.5 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const istOf = (iso: string) => new Date(new Date(iso).getTime() + IST_MS);
const dayKey = (iso: string) => {
  const d = istOf(iso);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const dayLabel = (iso: string) => {
  const d = istOf(iso);
  return `${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const clockOf = (iso: string) => {
  const d = istOf(iso);
  const h = d.getUTCHours();
  const ap = h < 12 ? 'am' : 'pm';
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(d.getUTCMinutes())} ${ap}`;
};

const initialsOf = (name: string | null) => {
  if (!name) return '··';
  const bare = name.includes('@') ? name.split('@')[0].replace(/[._-]+/g, ' ') : name;
  const parts = bare.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '··';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};
/** An e-mail reads as a login; a name reads as a person. Prefer the person. */
const personOf = (name: string | null) => {
  if (!name) return 'Unknown';
  if (!name.includes('@')) return name;
  return name.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
};

const TONE: Record<TrailKind, { dot: string; label: string; tint: string }> = {
  note:     { dot: 'var(--accent)', label: 'Note',              tint: 'var(--accent-soft)' },
  analysis: { dot: 'var(--warn)',   label: 'Internal analysis', tint: 'var(--warn-soft)' },
  system:   { dot: 'var(--fg-4)',   label: 'Recorded by portal', tint: 'var(--bg-sunk)' },
  move:     { dot: 'var(--pos)',    label: 'Moved',             tint: 'var(--pos-soft)' },
  opened:   { dot: 'var(--accent)', label: 'Raised',            tint: 'var(--accent-soft)' },
};

type Lens = 'all' | 'said' | 'analysis' | 'moves';

const IN_LENS: Record<Lens, (k: TrailKind) => boolean> = {
  all:      () => true,
  said:     k => k === 'note',
  analysis: k => k === 'analysis',
  moves:    k => k === 'move' || k === 'opened',
};

export function ComplaintTrail({ complaintId, entries, isAdmin, canWrite, whyNot }: {
  complaintId: number;
  entries: TrailEntry[];
  isAdmin: boolean;
  /** Whether this person may add to the trail at all. */
  canWrite: boolean;
  /** Shown in place of the composer when they may not. */
  whyNot?: string;
}) {
  const router = useRouter();
  const [text, setText] = useState('');
  const [kind, setKind] = useState<'note' | 'analysis'>('note');
  const [lens, setLens] = useState<Lens>('all');
  const [err, setErr] = useState('');
  const [pending, start] = useTransition();

  const counts = useMemo(() => {
    const c = { all: entries.length, said: 0, analysis: 0, moves: 0 };
    for (const e of entries) {
      if (e.kind === 'note') c.said++;
      else if (e.kind === 'analysis') c.analysis++;
      else if (e.kind === 'move' || e.kind === 'opened') c.moves++;
    }
    return c;
  }, [entries]);

  const shown = useMemo(() => entries.filter(e => IN_LENS[lens](e.kind)), [entries, lens]);

  const send = () => {
    setErr('');
    start(async () => {
      const res = await addComplaintNote(complaintId, text, kind);
      if (!res.ok) { setErr(res.error); return; }
      setText(''); router.refresh();
    });
  };

  const remove = () => {
    if (!confirm(
      'Delete this complaint? Its stage history, updates, parts, photos and service visits go with it, '
      + 'and it leaves every count and export immediately.\n\n'
      + 'A full copy of the record is written to the audit log first, so a delete made in error can be '
      + 'read back and re-entered — but the portal will not put it back for you.',
    )) return;
    start(async () => {
      const res = await deleteComplaint(complaintId);
      if (!res.ok) { setErr(res.error); return; }
      router.push('/risansi/complaints');
    });
  };

  return (
    <div>
      {canWrite ? (
        <div>
          {/* Which of the two is being written, asked before the box rather
              than guessed from what was typed. A note goes on the record; an
              analysis also lands in page 4's field, so the page keeps showing
              the current thinking. */}
          <div style={{ display: 'flex', gap: 0, marginBottom: 8 }}>
            {(['note', 'analysis'] as const).map((k, i) => (
              <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
                title={k === 'note'
                  ? 'A call, a site update, anything worth having on the record.'
                  : 'The engineering discussion. Also saved into page 4’s Internal discussion field, so the page shows the latest.'}
                style={{
                  padding: '5px 11px', fontSize: 11.5, fontWeight: kind === k ? 700 : 500, fontFamily: 'inherit',
                  cursor: 'pointer', border: '1px solid var(--line-strong)',
                  borderRight: i === 0 ? 'none' : '1px solid var(--line-strong)',
                  borderRadius: i === 0 ? '6px 0 0 6px' : '0 6px 6px 0',
                  background: kind === k ? TONE[k].dot : 'var(--bg-paper)',
                  color: kind === k ? '#fff' : 'var(--fg-3)',
                }}>
                {k === 'note' ? 'Note' : 'Internal analysis'}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <textarea value={text} onChange={e => setText(e.target.value)} rows={2}
              placeholder={kind === 'note'
                ? 'Add a note — a call, a site update, anything worth having on the record.'
                : 'What was discussed, what it looks like, what to try next. Kept with your name and the time, and copied into page 4.'}
              style={{
                flex: 1, padding: '8px 10px', fontSize: 13, fontFamily: 'inherit', border: '1px solid var(--line-strong)',
                borderRadius: 6, background: 'var(--bg-sunk)', color: 'var(--fg)', resize: 'vertical', boxSizing: 'border-box',
              }}
              onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && text.trim()) send(); }} />
            <button type="button" onClick={send} disabled={pending || !text.trim()}
              style={{ ...BTN, opacity: text.trim() ? 1 : 0.5 }}>
              {pending ? '…' : kind === 'note' ? 'Add note' : 'Add analysis'}
            </button>
          </div>
        </div>
      ) : (
        <div style={{ fontSize: 11.5, color: 'var(--fg-3)', lineHeight: 1.5 }}>
          {whyNot ?? 'You can read this trail but not add to it.'}
        </div>
      )}
      {err && <div style={{ marginTop: 8, fontSize: 12, color: 'var(--neg)' }}>{err}</div>}

      {entries.length === 0 ? (
        <div style={{ marginTop: 12, fontSize: 12, color: 'var(--fg-3)' }}>
          Nothing on the trail yet. Everything added here, and every status move, lands on this list.
        </div>
      ) : (
        <>
          {/* Four lenses over the same list. "What was said" is the pile
              anybody reading a complaint cold wants first; Moves alone is
              what somebody auditing how long it took wants. */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '14px 0 2px' }}>
            {([['all', 'Everything', counts.all], ['said', 'Notes', counts.said],
               ['analysis', 'Analysis', counts.analysis], ['moves', 'Moves', counts.moves]] as [Lens, string, number][])
              .filter(([k, , n]) => k === 'all' || n > 0)
              .map(([k, label, n]) => (
                <button key={k} type="button" onClick={() => setLens(k)} aria-pressed={lens === k}
                  style={{
                    padding: '3px 9px', fontSize: 11, fontFamily: 'inherit', cursor: 'pointer', borderRadius: 999,
                    border: `1px solid ${lens === k ? 'var(--accent)' : 'var(--line-strong)'}`,
                    background: lens === k ? 'var(--accent-soft)' : 'transparent',
                    color: lens === k ? 'var(--accent)' : 'var(--fg-3)',
                    fontWeight: lens === k ? 700 : 500,
                  }}>
                  {label} <span style={{ fontFamily: 'var(--font-mono)', opacity: 0.75 }}>{n}</span>
                </button>
              ))}
          </div>

          <ol style={{ listStyle: 'none', margin: '10px 0 0', padding: 0 }}>
            {shown.map((e, i) => {
              const tone = TONE[e.kind];
              const newDay = i === 0 || dayKey(e.at) !== dayKey(shown[i - 1].at);
              const last = i === shown.length - 1;
              return (
                <li key={e.key}>
                  {newDay && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: i === 0 ? '0 0 8px' : '12px 0 8px' }}>
                      <span style={{
                        fontSize: 10, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase',
                        color: 'var(--fg-3)', background: 'var(--bg-sunk)', border: '1px solid var(--line)',
                        borderRadius: 999, padding: '2px 9px', whiteSpace: 'nowrap',
                      }} suppressHydrationWarning>{dayLabel(e.at)}</span>
                      <span style={{ flex: 1, height: 1, background: 'var(--line-2)' }} />
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 10 }}>
                    {/* The rail: a dot per event, a line joining them. This is
                        the part that makes it read as a trail rather than as a
                        list of paragraphs. */}
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0, width: 22 }}>
                      <span aria-hidden style={{
                        width: 9, height: 9, borderRadius: 999, background: tone.dot, marginTop: 5,
                        boxShadow: '0 0 0 3px var(--bg-paper)',
                      }} />
                      {!last && <span aria-hidden style={{ flex: 1, width: 1, background: 'var(--line-2)', minHeight: 14 }} />}
                    </div>
                    <div style={{ flex: 1, minWidth: 0, paddingBottom: last ? 0 : 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                        <span aria-hidden title={personOf(e.author)} style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                          width: 20, height: 20, borderRadius: 999, fontSize: 9, fontWeight: 700,
                          background: tone.tint, color: 'var(--fg-2)', border: '1px solid var(--line)', flexShrink: 0,
                        }}>{initialsOf(e.author)}</span>
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fg)' }}>{personOf(e.author)}</span>
                        <span style={{
                          fontSize: 9.5, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase',
                          color: 'var(--fg-3)', background: tone.tint, borderRadius: 4, padding: '1px 6px',
                        }}>
                          {e.kind === 'move' ? `${e.from} → ${e.to}` : e.kind === 'opened' ? 'Raised' : tone.label}
                        </span>
                        <span style={{ fontSize: 10.5, fontFamily: 'var(--font-mono)', color: 'var(--fg-3)', marginLeft: 'auto' }}
                          suppressHydrationWarning>{clockOf(e.at)}</span>
                      </div>
                      {e.body && (
                        <div style={{ fontSize: 12.5, lineHeight: 1.55, color: 'var(--fg-2)', whiteSpace: 'pre-wrap', marginTop: 3 }}>
                          {e.body}
                        </div>
                      )}
                      {!e.body && (e.kind === 'move' || e.kind === 'opened') && (
                        <div style={{ fontSize: 11.5, color: 'var(--fg-3)', marginTop: 3 }}>
                          {e.kind === 'opened' ? 'Complaint raised.' : 'No reason given.'}
                          {e.holder ? ` Now with ${e.holder}.` : ''}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}

      {isAdmin && (
        <div style={{ marginTop: 18, paddingTop: 10, borderTop: '1px dashed var(--line)', display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" onClick={remove} disabled={pending}
            style={{ ...BTN, background: 'transparent', color: 'var(--neg)', borderColor: 'transparent', fontSize: 11 }}>
            Delete this complaint
          </button>
        </div>
      )}
    </div>
  );
}

const BTN: CSSProperties = {
  padding: '8px 14px', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', borderRadius: 6, cursor: 'pointer',
  background: 'var(--accent-fill)', color: 'var(--on-accent)', border: '1px solid var(--accent-fill)', whiteSpace: 'nowrap',
};
