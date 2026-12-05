import { statusStep } from '@/lib/risansi-complaint-flow';

// The trail of events on one complaint: everything that happened to it, in one
// list, in one order.
//
// There were three lists before this. Notes sat in a box at the bottom of
// every page. Status moves and the reasons given for them sat in a second
// block above it. And the internal discussion sat in a single textarea on page
// 4, which the next person to open the page overwrote — so "what did we decide
// in October" had no answer at all, only whatever the last editor happened to
// leave in the box.
//
// One chain answers the question all three were failing at: what happened on
// this complaint, in what order, written by whom. Pure — rows in, entries out
// — so the page and anything else that wants the trail cannot draw it
// differently.

export type TrailKind = 'note' | 'analysis' | 'system' | 'move' | 'opened';

/** One thing that happened. Newest first, as `buildTrail` returns them. */
export interface TrailEntry {
  /** Stable within one complaint's trail — the table it came from and its key. */
  key: string;
  kind: TrailKind;
  /** ISO. The trail sorts on this and nothing else. */
  at: string;
  /** What was written. Null on a move nobody gave a reason for. */
  body: string | null;
  /** Display name where we have one, the e-mail where we do not. */
  author: string | null;
  /** A move's two ends. Null on everything else. */
  from?: string | null;
  to?: string | null;
  /** Who is holding it after a move, for the move's own subtitle. */
  holder?: string | null;
}

export interface TrailNoteRow {
  id?: number;
  body: string;
  kind?: string | null;
  created_by: string | null;
  created_at: string;
  author?: string | null;
}

export interface TrailMoveRow {
  from_status: string | null;
  to_status: string;
  created_at: string;
  note: string | null;
  actor: string | null;
  holder_name?: string | null;
  holder_department?: string | null;
}

const KINDS: readonly TrailKind[] = ['note', 'analysis', 'system'];

const kindOf = (raw: string | null | undefined): TrailKind =>
  raw && (KINDS as readonly string[]).includes(raw) ? (raw as TrailKind) : 'note';

/**
 * Notes, analyses and status moves as one list, newest first.
 *
 * The very first move — the one with no from_status — is the complaint being
 * raised, and is marked `opened` so the trail can end on "raised" rather than
 * on "moved to Open", which reads like somebody did it twice.
 */
export function buildTrail(notes: TrailNoteRow[], moves: TrailMoveRow[]): TrailEntry[] {
  const entries: TrailEntry[] = [
    ...notes.map((n, i) => ({
      key: `u${n.id ?? i}`,
      kind: kindOf(n.kind),
      at: n.created_at,
      body: n.body,
      author: n.author || n.created_by || null,
    })),
    ...moves.map((m, i) => ({
      key: `l${i}-${m.created_at}`,
      kind: (m.from_status ? 'move' : 'opened') as TrailKind,
      at: m.created_at,
      body: m.note,
      author: m.actor,
      from: m.from_status,
      to: m.to_status,
      holder: m.holder_name ?? m.holder_department ?? null,
    })),
  ];
  // Newest first. Ties broken by how far along the status is, so a page save
  // that moves the complaint and the move it caused land in a readable order
  // rather than depending on which query came back first.
  entries.sort((a, b) =>
    b.at.localeCompare(a.at) || stepOf(b) - stepOf(a));
  return entries;
}

const stepOf = (e: TrailEntry) => (e.to ? statusStep(e.to) : -1);

/** How many of each kind, for the trail's own header. */
export function trailCounts(entries: TrailEntry[]): Record<TrailKind, number> {
  const out: Record<TrailKind, number> = { note: 0, analysis: 0, system: 0, move: 0, opened: 0 };
  for (const e of entries) out[e.kind]++;
  return out;
}
