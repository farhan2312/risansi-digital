"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Boxes,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CloudUpload,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  FileX,
  Hammer,
  Layers,
  ListChecks,
  Pause,
  Pencil,
  Play,
  Plus,
  Replace,
  RotateCcw,
  Save,
  Search,
  Trash2,
  TriangleAlert,
  Undo2,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import logo from "@/assets/logo.png";
import { SEARCH_MIN, SHORTAGE_PAGE, compute, key, type PlanEc, type PlanInput, type PlanItem, type PlanLine } from "@/lib/shortage/engine";
import type { Paged, PartRow, ShortageData, Upload } from "@/lib/shortage/data";
import {
  bomPageAction,
  bomPartsAction,
  cancelUploadAction,
  closestBomsAction,
  finishUploadAction,
  partPageAction,
  partUsesAction,
  removeBomLinkAction,
  replaceAllAllocationsAction,
  saveEditedBomAction,
  searchPartsAction,
  setBomLinkAction,
  setItemAllocationsAction,
  shortageXlsxAction,
  startUploadAction,
  uploadChunkAction,
} from "@/app/shortage/actions";
import { day, n0, plural, when } from "@/components/shortage/fmt";
import { AllocButton, BLANK, Grid, Pill, isNum, isPick, tone, type Col } from "@/components/shortage/grid";

// Shortage planning (temporary module): the demo's four screens, with the
// orders read live from SO2Dispatch and the files, allocations and selected
// BOMs kept in the module's own tables. The plan itself is worked out here,
// in the browser, by lib/shortage/engine.

type Tab = "shortage" | "run" | "missing" | "boms" | "parts" | "upload";
const TABS: Tab[] = ["shortage", "run", "missing", "boms", "parts", "upload"];
const TITLES: Record<Tab, string> = {
  shortage: "Shortage list",
  run: "How the plan runs",
  missing: "BOM missing",
  boms: "BOM master",
  parts: "Part master",
  upload: "BOM and stock upload",
};
const DESCS: Record<Tab, string> = {
  shortage: "What each open EC still needs once store stock is given out, oldest EC first",
  run: "The plan worked through one EC at a time, in FIFO order",
  missing: "Models on open ECs that have no BOM in the master yet",
  boms: "Every BOM in the uploaded master, its parts, and the open ECs that use it",
  parts: "Every part in the uploaded BOM master, the BOMs it is in, and what the open ECs need of it",
  upload: "The BOM master and current stock from ERP, and the orders read from SO2Dispatch",
};
const ICONS: Record<Tab, LucideIcon> = { shortage: ListChecks, run: Workflow, missing: FileX, boms: Layers, parts: Boxes, upload: CloudUpload };
const ic = (I: LucideIcon, sm?: boolean) => <I className={`i${sm ? " sm" : ""}`} aria-hidden />;
type Msg = { c: "" | "ok" | "bad" | "warn"; t: ReactNode };
type AllocMap = Record<string, number>;
type Drawer =
  | { t: "ec"; id: string }
  | { t: "part"; id: string; focus?: string }
  | { t: "bom"; id: string; q: string; pick: string | null }
  | { t: "edit"; id: string }
  /** A BOM of the master, from BOM master or Part master. */
  | { t: "bomv"; code: string }
  /** A part of the master, from Part master or a BOM. */
  | { t: "pm"; k: string; code: string; desc: string; store: number | null };
/** A part of a BOM being edited: qty as typed; was: the original part it replaces. */
type ERow = { k: string; code: string; desc: string; qty: string; store: number; was?: string };
/** The BOM a copy was made from, by part key: code, description, per pump, in store. */
type Orig = Record<string, [string, string, number, number]>;
type Editor = { from: string; rows: ERow[]; orig: Orig | null; loading: boolean; replacing: string | null; q: string; err: string | null; saving: boolean };
type Hit = [string, string, string, number];
/** Search text to send: 2 letters or more, a moment after typing stops (none, at once, below 2). */
function useSearch(q: string, ms = 300): string {
  const want = q.trim().length >= SEARCH_MIN ? q.trim() : "";
  const [sent, setSent] = useState(want);
  useEffect(() => {
    const t = setTimeout(() => setSent(want), want ? ms : 0);
    return () => clearTimeout(t);
  }, [want, ms]);
  return sent;
}

/**
 * A page read from the server for a request (req: its key; null: none
 * wanted). The last page read stays while the next comes; fresh tells them apart.
 */
function usePaged<T>(req: string | null, load: () => Promise<Paged<T> | null>) {
  const [got, setGot] = useState<{ req: string; res: Paged<T> | null } | null>(null);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEffect(() => {
    if (!req) return;
    let live = true;
    loadRef.current().then(
      (res) => live && setGot({ req, res }),
      () => live && setGot({ req, res: null })
    );
    return () => {
      live = false;
    };
  }, [req]);
  return { res: got?.res, fresh: !!req && got?.req === req };
}

const typeMore = (q: string) => (q.trim() && q.trim().length < SEARCH_MIN ? `Type ${SEARCH_MIN} letters or more to search` : "");

/** Previous and next page, under a list read a page at a time. */
function Pager({ page, total, onPage, busy }: { page: number; total: number; onPage: (p: number) => void; busy?: boolean }) {
  const pages = Math.max(1, Math.ceil(total / SHORTAGE_PAGE));
  if (pages <= 1 && page <= 1) return null;
  return (
    <div className="pager">
      <span className="muted">
        {n0(Math.min(total, (page - 1) * SHORTAGE_PAGE + 1))}–{n0(Math.min(total, page * SHORTAGE_PAGE))} of {n0(total)}
        {busy ? " · reading…" : ""}
      </span>
      <button type="button" className="btn sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {ic(ChevronLeft, true)}Previous
      </button>
      <span className="num">
        Page {n0(page)} of {n0(pages)}
      </span>
      <button type="button" className="btn sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next{ic(ChevronRight, true)}
      </button>
    </div>
  );
}
type BomView = { code: string; lines: [string, string, number, number][] } | "loading" | "none" | null;
type Snapshot = { plan: number; shortItems: number; noBom: string[]; fixedGot: Record<string, number> };
type UploadNote = { kind: "bom" | "stock"; id: string; fileName: string; own: number; gone: number; before: Snapshot };
type Pending = { kind: "bom" | "stock"; id: string; fileName: string; warn: string };

const CHUNK = 3 * 1024 * 1024;

function subscribeHash(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}
const readHash = () => window.location.hash.slice(1);

const COLS: { ec: Col<PlanLine>[]; item: Col<PlanItem>[] } = {
  ec: [
    { h: "EC", w: 150, get: (l) => l.e.ec, kind: "ec", flags: "fz rep" },
    { h: "Pump Model", w: 146, get: (l) => l.e.internal || (l.e.spare ? "Spare parts" : ""), kind: "mdl", flags: "rep" },
    { h: "Pumps", w: 50, get: (l) => (l.e.spare ? "" : l.e.todo), kind: "n", flags: "rep" },
    { h: "Item", w: 126, get: (l) => l.p.code, kind: "item", flags: "fz" },
    { h: "Item Description", w: 128, get: (l) => l.p.desc, kind: "", flags: "grow" },
    { h: "Required", w: 62, get: (l) => l.need, kind: "n" },
    { h: "In Store", w: 50, get: (l) => l.p.store || "", kind: "n" },
    { h: "Allocated", w: 72, get: (l) => l.got, kind: "a" },
    { h: "Shortage", w: 64, get: (l) => l.short, kind: "s" },
    { h: "Stock Status", w: 126, get: (l) => l.status, kind: "st" },
    { h: "Sales Order", w: 98, get: (l) => l.e.so, kind: "", flags: "rep" },
    { h: "Order Category", w: 86, get: (l) => l.e.cat, kind: "pick", flags: "rep" },
    { h: "To Be Dispatched Date", w: 108, get: (l) => day(l.e.due), kind: "", flags: "rep" },
  ],
  item: [
    { h: "Item", w: 170, get: (p) => p.code, kind: "item", flags: "fz" },
    { h: "Item Description", w: 230, get: (p) => p.desc, kind: "", flags: "grow" },
    { h: "Required", w: 90, get: (p) => p.need, kind: "n" },
    { h: "In Store", w: 90, get: (p) => p.store || "", kind: "n" },
    { h: "Allocated", w: 90, get: (p) => p.got, kind: "a" },
    { h: "Shortage", w: 90, get: (p) => p.short, kind: "s" },
    { h: "Stock Status", w: 134, get: (p) => p.status, kind: "st" },
    { h: "ECs Short", w: 90, get: (p) => p.shortEcs || "", kind: "n" },
    { h: "First To Be Dispatched Date", w: 150, get: (p) => (p.firstDue ? day(p.firstDue) : ""), kind: "" },
  ],
};
type ShowKey = "all" | "short" | "cov" | "fixed";
const SHOW: Record<ShowKey, [string, (x: PlanLine | PlanItem) => boolean]> = {
  all: ["All", () => true],
  short: ["Short", (x) => x.short > 0],
  cov: ["Covered", (x) => x.short <= 0],
  fixed: ["Edited", (x) => x.fixed],
};

function filterRows<T extends PlanLine | PlanItem>(base: T[], cols: Col<T>[], f: Record<string, string>, show: ShowKey): T[] {
  const tests = cols
    .map((c) => {
      const q = (f[c.h] || "").trim();
      if (!q) return null;
      if (isPick(c.kind)) return (x: T) => String(c.get(x) || BLANK) === q;
      const m = isNum(c.kind) ? /^(>=|<=|>|<|=)?\s*(\d+(?:\.\d+)?)$/.exec(q) : null;
      if (m) {
        const v = +m[2];
        return (x: T) => {
          const a = Number(c.get(x)) || 0;
          return m[1] === ">" ? a > v : m[1] === "<" ? a < v : m[1] === ">=" ? a >= v : m[1] === "<=" ? a <= v : a === v;
        };
      }
      const lq = q.toLowerCase();
      return (x: T) => String(c.get(x) ?? "").toLowerCase().includes(lq);
    })
    .filter((t): t is (x: T) => boolean => !!t);
  return base.filter(SHOW[show][1]).filter((x) => tests.every((t) => t(x)));
}

function Chip({ e }: { e: PlanEc }) {
  if (e.status === "ok") return <span className="chip good">Covered</span>;
  if (e.status === "short") return <span className="chip crit">{e.short} of {e.lines.length} items short</span>;
  if (e.status === "nobom") return <span className="chip serious">Waiting for BOM</span>;
  return <span className="chip">Already ready</span>;
}

function Table({ heads, children, empty = "Nothing here." }: { heads: string[]; children: ReactNode[]; empty?: string }) {
  if (!children.length) return <div className="empty">{ic(Search)}{empty}</div>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {heads.map((h, i) => (
              <th key={i} className={h.startsWith(">") ? "r" : undefined}>
                {h.replace(/^>/, "")}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const ShortCell = ({ v }: { v: number }) => <td className={`r num ${v > 0 ? "short" : ""}`}>{n0(v)}</td>;

async function downloadXlsx(name: string, heads: string[], rows: (string | number | null)[][], widths: number[]): Promise<string | null> {
  const r = await shortageXlsxAction({ name, heads, rows, widths });
  if (!r.ok) return r.error;
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = r.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return null;
}

export function ShortageApp({ data, canEdit, userName }: { data: ShortageData; canEdit: boolean; userName: string }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());
  const hash = useSyncExternalStore(subscribeHash, readHash, () => "");
  const tab: Tab = (TABS as string[]).includes(hash) ? (hash as Tab) : "shortage";

  // Allocations change here at once and are saved behind; fresh data from the server replaces them.
  const [alloc, setAlloc] = useState(data.alloc);
  const [seen, setSeen] = useState(data.loadedAt);
  if (seen !== data.loadedAt) {
    setSeen(data.loadedAt);
    setAlloc(data.alloc);
  }
  const inputs = (a: PlanInput["alloc"]): PlanInput => ({ orders: data.orders, boms: data.boms, parts: data.parts, stock: data.stock, alloc: a, link: data.link, edited: data.edited });
  const R = useMemo(
    () => compute({ orders: data.orders, boms: data.boms, parts: data.parts, stock: data.stock, alloc, link: data.link, edited: data.edited }),
    [data, alloc]
  );

  const [mode, setMode] = useState<"ec" | "item">("ec");
  const [show, setShow] = useState<ShowKey>("all");
  const [filt, setFilt] = useState<{ ec: Record<string, string>; item: Record<string, string> }>({ ec: {}, item: {} });
  const [run, setRun] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [msg, setMsgs] = useState<{ bom?: Msg | null; stock?: Msg | null; missing?: Msg | null; page?: Msg | null }>({});
  const setMsg = (k: "bom" | "stock" | "missing" | "page", m: Msg | null) => setMsgs((x) => ({ ...x, [k]: m }));
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [amsg, setAmsg] = useState<{ moves: string[]; more: number; old: AllocMap | undefined; item: string } | { error: string } | null>(null);
  const [bomView, setBomView] = useState<BomView>(null);
  const [undoAll, setUndoAll] = useState<Record<string, AllocMap> | null>(null);
  const [linkNote, setLinkNote] = useState<{ mk: string; internal: string; to: string; edited?: boolean } | null>(null);
  const [ed, setEd] = useState<Editor | null>(null);
  const [hits, setHits] = useState<{ q: string; list: Hit[] } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [note, setNote] = useState<UploadNote | null>(null);
  const [busy, setBusy] = useState<"bom" | "stock" | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // BOM master, Part master, a part's BOMs and the BOM picker: read from the
  // server a page at a time; a search goes from 2 letters, once typing stops.
  const [bq, setBq] = useState("");
  const [bomsUsed, setBomsUsed] = useState(false);
  const [bomsPg, setBomsPg] = useState(1);
  const [pq, setPq] = useState("");
  const [partsUsed, setPartsUsed] = useState(false);
  const [partsPg, setPartsPg] = useState(1);
  const [usesPg, setUsesPg] = useState(1);
  const [pickPg, setPickPg] = useState(1);
  const [partsXls, setPartsXls] = useState(false);
  const bomId = data.current.bom?.id ?? "";
  // The open ECs (still to build) on each BOM, by its key.
  const byBom = useMemo(() => {
    const m = new Map<string, PlanEc[]>();
    for (const e of R.ecs) if (e.bomCode) m.set(key(e.bomCode), [...(m.get(key(e.bomCode)) ?? []), e]);
    return m;
  }, [R]);
  const itemByKey = useMemo(() => new Map(R.items.map((p) => [p.k, p])), [R]);
  const bomKeys = useMemo(() => [...byBom.keys()].sort(), [byBom]);
  const partKeys = useMemo(() => [...itemByKey.keys()].sort(), [itemByKey]);
  const bomsQ = useSearch(bq);
  const boms = usePaged<[string, number]>(
    tab === "boms" && bomId ? JSON.stringify(["boms", bomId, bomsQ, bomsUsed && bomKeys.join("|"), bomsPg]) : null,
    () => bomPageAction({ q: bomsQ, only: bomsUsed ? bomKeys : null, page: bomsPg })
  );
  const partsQ = useSearch(pq);
  const parts = usePaged<PartRow>(
    tab === "parts" && bomId ? JSON.stringify(["parts", bomId, partsQ, partsUsed && partKeys.join("|"), partsPg]) : null,
    () => partPageAction({ q: partsQ, only: partsUsed ? partKeys : null, page: partsPg })
  );
  const pmCode = drawer?.t === "pm" ? drawer.code : "";
  const uses = usePaged<[string, number]>(pmCode && bomId ? JSON.stringify(["uses", bomId, pmCode, usesPg]) : null, () => partUsesAction(pmCode, usesPg));
  const picking = drawer?.t === "bom" && !drawer.pick ? drawer : null;
  const pickQ = useSearch(picking?.q ?? "");
  const pickModel = picking ? ([...R.noBom, ...R.linked].find((x) => x.k === picking.id)?.internal ?? "") : "";
  const picks = usePaged<[string, number]>(
    picking && bomId && pickQ ? JSON.stringify(["pick", bomId, pickQ, pickPg]) : null,
    () => bomPageAction({ q: pickQ, only: null, page: pickPg })
  );
  const near = usePaged<[string, number]>(picking && bomId && !pickQ ? JSON.stringify(["near", bomId, pickModel]) : null, async () => {
    const r = await closestBomsAction(pickModel);
    return r ? { rows: r, total: r.length } : null;
  });
  const queueRef = useRef<HTMLOListElement>(null);

  const plan = R.plan;
  const runAt = Math.min(run, Math.max(0, plan.length - 1));
  const atEnd = runAt >= plan.length - 1;
  const playingNow = playing && tab === "run" && !atEnd;

  useEffect(() => {
    if (!playingNow) return;
    const t = setInterval(() => setRun((r) => r + 1), 900);
    return () => clearInterval(t);
  }, [playingNow]);
  useEffect(() => {
    const ol = queueRef.current;
    const c = ol?.querySelector<HTMLElement>("[aria-current]");
    if (ol && c) ol.scrollTop = c.offsetTop - ol.clientHeight / 2;
  }, [runAt, tab]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setDrawer(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer]);

  // Part search for the BOM editor, a moment after typing stops.
  const edQ = (ed?.q ?? "").trim().length >= SEARCH_MIN ? (ed?.q ?? "").trim() : "";
  useEffect(() => {
    if (!edQ) return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await searchPartsAction(edQ).catch(() => null);
      if (live) setHits({ q: edQ, list: r ?? [] });
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [edQ]);

  const openDrawer = (d: Drawer) => {
    setAmsg(null);
    setBomView(null);
    setUsesPg(1);
    setPickPg(1);
    setDrawer(d);
  };
  const onEc = (id: string) => openDrawer({ t: "ec", id });
  const onPart = (id: string, focus?: string) => openDrawer({ t: "part", id, focus });
  async function viewBom(code: string) {
    openDrawer({ t: "bomv", code });
    setBomView("loading");
    const r = await bomPartsAction(code).catch(() => null);
    setBomView(r ?? "none");
  }
  const viewPart = (k: string, code: string, desc: string, store: number | null) => openDrawer({ t: "pm", k, code, desc, store });

  // ── Allocation ───────────────────────────────────────────────────
  const saveFailed = (error: string, back: Record<string, AllocMap>) => {
    setAlloc(back);
    setAmsg({ error: `Not saved: ${error}` });
    setMsg("page", { c: "bad", t: `An allocation was not saved: ${error}` });
  };
  function reAlloc(itemKey: string, fn: (old: AllocMap) => AllocMap | null) {
    const p = R.items.find((x) => x.k === itemKey);
    if (!p) return;
    const was = Object.fromEntries(p.uses.map((u) => [u.e.id, u.got]));
    const old = alloc[itemKey];
    const next = { ...alloc };
    const m = fn({ ...old });
    if (m && Object.keys(m).length) next[itemKey] = m;
    else delete next[itemKey];
    let R2 = compute(inputs(next));
    if (next[itemKey] && R2.items.find((x) => x.k === itemKey)!.uses.every((u) => u.got === u.fifo)) {
      delete next[itemKey];
      R2 = compute(inputs(next));
    }
    const back = alloc;
    setAlloc(next);
    setUndoAll(null);
    const p2 = R2.items.find((x) => x.k === itemKey)!;
    const moved = p2.uses.filter((u) => u.got !== was[u.e.id]);
    setAmsg(moved.length ? { moves: moved.slice(0, 5).map((u) => `${u.e.ec}: ${n0(was[u.e.id])} → ${n0(u.got)}`), more: Math.max(0, moved.length - 5), old, item: itemKey } : null);
    setItemAllocationsAction(itemKey, next[itemKey] ?? null).then(
      (r) => !r.ok && saveFailed(r.error, back),
      () => saveFailed("the connection dropped", back)
    );
  }
  function typed(p: PlanItem, u: PlanLine, input: HTMLInputElement) {
    const raw = input.value.trim(), v = Number(raw);
    const others = p.uses.filter((x) => x.fixed && x !== u).reduce((s, x) => s + x.got, 0);
    const err =
      raw !== "" && !(v >= 0)
        ? "Type a number, 0 or more."
        : v > u.need
          ? `${u.e.ec} needs only ${n0(u.need)}.`
          : v > u.max
            ? `Only ${n0(u.max)} can be given to ${u.e.ec}. ${n0(p.store)} in store${others ? `, ${n0(others)} already fixed for other ECs` : ""}.`
            : "";
    if (err) {
      input.setAttribute("aria-invalid", "true");
      setAmsg({ error: err });
      return;
    }
    input.removeAttribute("aria-invalid");
    if (raw === "" ? !u.fixed : v === u.got) {
      input.value = String(u.got);
      setAmsg(null);
      return;
    }
    reAlloc(p.k, (a) => {
      if (raw === "") delete a[u.e.id];
      else a[u.e.id] = v;
      return a;
    });
  }
  function allToFifo() {
    const back = alloc;
    setUndoAll(alloc);
    setAlloc({});
    if (show === "fixed") setShow("all");
    replaceAllAllocationsAction({}).then((r) => !r.ok && saveFailed(r.error, back), () => saveFailed("the connection dropped", back));
  }
  function undoAllToFifo() {
    if (!undoAll) return;
    const back = alloc;
    setAlloc(undoAll);
    setUndoAll(null);
    replaceAllAllocationsAction(undoAll).then((r) => !r.ok && saveFailed(r.error, back), () => saveFailed("the connection dropped", back));
  }

  // ── Selecting a BOM for a model ──────────────────────────────────
  async function pickBom(code: string) {
    if (!drawer || drawer.t !== "bom") return;
    setDrawer({ ...drawer, pick: code });
    setBomView("loading");
    const r = await bomPartsAction(code);
    setBomView(r ?? "none");
  }
  async function applyBom(g: { k: string; internal: string | null }, code: string) {
    const r = await setBomLinkAction(g.internal || "", code);
    if (!r.ok) {
      setMsg("missing", { c: "bad", t: r.error });
      setDrawer(null);
      return;
    }
    setDrawer(null);
    setMsg("missing", null);
    setLinkNote({ mk: g.k, internal: g.internal || "", to: code });
    refresh();
    window.scrollTo(0, 0);
  }
  async function unlink(l: { k: string; internal: string | null; to: string; edited?: boolean }) {
    setLinkNote(null);
    const r = await removeBomLinkAction(l.k);
    setMsg("missing", r.ok ? { c: "", t: `${l.internal} no longer uses ${l.edited ? "the edited copy of" : "the BOM of"} ${l.to}. It is back in the list below.` } : { c: "bad", t: r.error });
    if (r.ok) refresh();
  }

  // ── A copy of an existing BOM, changed for the model ─────────────
  const origOf = (b: { lines: [string, string, number, number][] }): Orig => Object.fromEntries(b.lines.map(([c, d, q, s]) => [key(c), [c, d, q, s]]));
  async function openEditor(g: { k: string }, from: string, start: ERow[] | null, orig: Orig | null) {
    setHits(null);
    openDrawer({ t: "edit", id: g.k });
    setEd({ from, rows: start ?? [], orig, loading: !orig, replacing: null, q: "", err: null, saving: false });
    if (orig) return;
    // No longer in the BOM master: the copy is shown without what changed.
    const b = await bomPartsAction(from).catch(() => null);
    const o = b ? origOf(b) : null;
    setEd((x) => x && { ...x, orig: o, loading: false, rows: start ?? Object.entries(o ?? {}).map(([k, [code, desc, q, store]]) => ({ k, code, desc, qty: String(q), store })) });
  }
  const savedRows = (mk: string): ERow[] =>
    Object.entries(data.edited[mk]?.lines ?? {})
      .map(([k, q]) => ({ k, code: data.parts[k]?.[0] ?? k, desc: data.parts[k]?.[1] ?? "", qty: String(q), store: data.stock[k]?.fin ?? 0 }))
      .sort((a, b) => a.code.localeCompare(b.code));
  function takePart(h: Hit) {
    setEd((x) => {
      if (!x) return x;
      if (x.rows.some((r) => r.k === h[0])) return { ...x, err: `${h[1]} is already in this BOM.` };
      const row: ERow = { k: h[0], code: h[1], desc: h[2], qty: "1", store: h[3] };
      const rows = x.replacing
        ? x.rows.map((r) => (r.k === x.replacing ? { ...row, qty: r.qty, was: r.was ?? (x.orig?.[r.k] ? r.k : undefined) } : r))
        : [...x.rows, row];
      return { ...x, rows, replacing: null, q: "", err: null };
    });
    setHits(null);
  }
  async function saveEdited(g: { k: string; internal: string | null }) {
    if (!ed) return;
    const bad = ed.rows.find((r) => !(Number(r.qty) > 0));
    if (!ed.rows.length || bad) return setEd({ ...ed, err: bad ? `Check the quantity of ${bad.code}: a number above 0.` : "The BOM needs at least one part." });
    setEd({ ...ed, saving: true, err: null });
    const r = await saveEditedBomAction(g.internal || "", ed.from, ed.rows.map((x) => ({ code: x.code, qty: Number(x.qty) }))).catch(() => ({ ok: false as const, error: "The connection dropped. Try again." }));
    if (!r.ok) return setEd((x) => x && { ...x, saving: false, err: r.error });
    setDrawer(null);
    setEd(null);
    setMsg("missing", null);
    setLinkNote({ mk: g.k, internal: g.internal || "", to: ed.from, edited: true });
    refresh();
    window.scrollTo(0, 0);
  }
  async function editedXlsx(model: string, rows: { code: string; desc: string; qty: number }[]) {
    const err = await downloadXlsx("Edited_BOM", ["PRODUCT_CODE", "PART CODE", "NO_OFF", "DESCRIPTION"], rows.map((r) => [model, r.code, r.qty, r.desc]), [30, 24, 10, 50]);
    if (err) setMsg("missing", { c: "bad", t: err });
  }

  // ── BOM and stock upload ─────────────────────────────────────────────────
  const snapshot = (): Snapshot => ({
    plan: R.n.plan,
    shortItems: R.n.shortItems,
    noBom: R.ecs.filter((e) => e.status === "nobom").map((e) => e.id),
    fixedGot: Object.fromEntries(R.lines.filter((l) => l.fixed).map((l) => [`${l.e.id}|${l.p.k}`, l.got])),
  });
  async function finish(kind: "bom" | "stock", id: string, fileName: string, force: boolean) {
    setMsg(kind, { c: "", t: `Reading ${fileName}… (the BOM master takes a few seconds)` });
    const before = snapshot();
    const r = await finishUploadAction(id, force).catch(() => ({ ok: false as const, error: "The connection dropped. Choose the file again." }));
    setBusy(null);
    if (r.ok) {
      setPending(null);
      setMsg(kind, null);
      setNote({ kind, id: r.id, fileName, own: r.own, gone: r.gone, before });
      refresh();
    } else if ("warn" in r) {
      setMsg(kind, null);
      setPending({ kind, id: r.id, fileName, warn: r.warn });
    } else setMsg(kind, { c: "bad", t: r.error });
  }
  async function takeFile(kind: "bom" | "stock", file: File | undefined) {
    if (!file || busy) return;
    if (pending) await cancelUploadAction(pending.id);
    setPending(null);
    setNote(null);
    setBusy(kind);
    const chunks = Math.max(1, Math.ceil(file.size / CHUNK));
    setMsg(kind, { c: "", t: `Sending ${file.name}…` });
    const s = await startUploadAction({ kind, fileName: file.name, size: file.size, chunks }).catch(() => ({ ok: false as const, error: "The connection dropped. Try again." }));
    if (!s.ok) {
      setBusy(null);
      return setMsg(kind, { c: "bad", t: s.error });
    }
    for (let n = 0; n < chunks; n++) {
      if (chunks > 1) setMsg(kind, { c: "", t: `Sending ${file.name}… part ${n + 1} of ${chunks}` });
      const fd = new FormData();
      fd.set("chunk", file.slice(n * CHUNK, (n + 1) * CHUNK));
      const r = await uploadChunkAction(s.id, n, fd).catch(() => ({ ok: false as const, error: "The connection dropped. Choose the file again." }));
      if (!r.ok) {
        setBusy(null);
        await cancelUploadAction(s.id).catch(() => null);
        return setMsg(kind, { c: "bad", t: r.error });
      }
    }
    await finish(kind, s.id, file.name, false);
  }

  // The message once the new file is in the plan.
  const noteText = (() => {
    if (!note) return null;
    if (data.current[note.kind]?.id !== note.id || refreshing) return { c: "" as const, t: `${note.fileName} loaded. Updating the plan…` };
    const b = note.before, a = R.n;
    const had = new Set(b.noBom);
    const found = R.ecs.filter((e) => had.has(e.id) && e.status !== "nobom").length;
    const cut = R.lines.filter((l) => l.fixed && l.got < (b.fixedGot[`${l.e.id}|${l.p.k}`] ?? Infinity)).length;
    return {
      c: "ok" as const,
      t: (
        <>
          {note.fileName} loaded.{" "}
          {note.kind === "bom" && found ? `${plural(found, "EC")} now ${found === 1 ? "has its" : "have their"} BOM. ` : ""}
          {note.own ? `${plural(note.own, "model")} now ${note.own === 1 ? "uses its" : "use their"} own BOM instead of the selected one. ` : ""}
          {note.gone ? (
            <>
              {plural(note.gone, "selected BOM is", "selected BOMs are")} not in this file. See <a href="#missing">BOM missing</a>.{" "}
            </>
          ) : null}
          ECs planned: {b.plan} before, {a.plan} now. Items short: {b.shortItems} before, {a.shortItems} now.
          {cut ? ` ${plural(cut, "edited allocation")} had to be reduced to fit.` : ""}
        </>
      ),
    };
  })();

  const linkText = (() => {
    if (!linkNote) return null;
    const uses = `${linkNote.internal} now uses ${linkNote.edited ? "an edited copy of" : "the BOM of"} ${linkNote.to}.`;
    if (refreshing || (data.link[linkNote.mk] == null && data.edited[linkNote.mk] == null)) return { c: "" as const, t: `${uses} Updating the plan…` };
    const e = R.plan.filter((x) => key(x.internal) === linkNote.mk), n = e.reduce((s, x) => s + x.short, 0);
    return {
      c: "ok" as const,
      t: (
        <>
          {uses} {plural(e.length, "EC is", "ECs are")} in the shortage list, {plural(n, "item")} short.{" "}
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setMode("ec");
              setShow("all");
              setFilt((f) => ({ ...f, ec: { "Pump Model": linkNote.internal } }));
              setLinkNote(null);
              window.location.hash = "#shortage";
            }}
          >
            Show in shortage list
          </button>
        </>
      ),
    };
  })();

  // ── Screens ──────────────────────────────────────────────────────
  const missing = R.noBom
    .map((g) => ({ ...g, first: g.ecs.map((e) => e.due).filter((d): d is string => !!d).sort()[0] || null }))
    .sort((a, b) => (a.first || "9999").localeCompare(b.first || "9999"));
  const ecLink = (e: PlanEc) => (
    <button key={e.id} type="button" className="link" onClick={() => onEc(e.id)}>
      {e.ec}
    </button>
  );
  const joinLinks = (ecs: PlanEc[]) => ecs.map((e, i) => <span key={e.id}>{i > 0 && <br />}{ecLink(e)}</span>);
  const msgBox = (m: Msg | null | undefined, gap?: boolean) => (m ? <div className={`msg ${m.c}${gap ? " gap" : ""}`} role="status">{m.t}</div> : null);

  function viewMissing() {
    const ecs = missing.reduce((s, x) => s + x.ecs.length, 0);
    const shownMsg = linkText ?? msg.missing;
    return (
      <>
        <div className="intro">
          <div className={`badge-ic ${missing.length ? "crit" : "good"}`}>{ic(missing.length ? FileX : CircleCheck)}</div>
          <div>
        <p className="lead">
          {missing.length ? `${plural(missing.length, "model has", "models have")} no BOM. Create ${missing.length === 1 ? "it" : "them"} in ERP.` : "Every EC has a BOM."}
        </p>
        <p className="sub">
          {missing.length ? (
            <>
              {plural(ecs, "EC is", "ECs are")} waiting and not in the shortage list yet. Create the BOM in ERP and upload the new BOM master in <a href="#upload">BOM and stock upload</a>
              {canEdit ? ", or select an existing BOM that can be used for the model. Its ECs then join the shortage list." : "."}
            </>
          ) : (
            "Nothing to create in ERP."
          )}
        </p>
          </div>
        </div>
        {msgBox(shownMsg, true)}
        {R.linked.length > 0 && (
          <section className="panel">
            <div className="ph">
              <h2>{ic(Layers)}Using a selected or edited BOM</h2>
              <span className="meta">When the model&apos;s own BOM is uploaded, it is used instead</span>
            </div>
            <Table heads={["Internal model", "BOM used", "ECs", ">Pumps", ""]}>
              {R.linked.map((x) => (
                <tr key={x.k}>
                  <td className="code">{x.internal}</td>
                  <td>
                    <span className="code">{x.to}</span>
                    {x.edited && (
                      <>
                        {" "}
                        <span className="chip warn">Edited copy</span>
                      </>
                    )}
                  </td>
                  <td>{joinLinks(x.ecs)}</td>
                  <td className="r num">{n0(x.pumps)}</td>
                  <td className="nw r">
                    {x.edited && (
                      <>
                        <button type="button" className="btn sm" title="BOM file for ERP" onClick={() => editedXlsx(x.internal || "", savedRows(x.k).map((r) => ({ code: r.code, desc: r.desc, qty: Number(r.qty) })))}>
                          {ic(Download, true)}Excel
                        </button>{" "}
                      </>
                    )}
                    {canEdit && (
                      <>
                        {x.edited && (
                          <>
                            <button type="button" className="btn sm" onClick={() => { setMsg("missing", null); setLinkNote(null); openEditor(x, x.to, savedRows(x.k), null); }}>
                              {ic(Pencil, true)}Edit
                            </button>{" "}
                          </>
                        )}
                        <button type="button" className="btn sm" onClick={() => openDrawer({ t: "bom", id: x.k, q: "", pick: null })}>
                          {ic(Search, true)}Change
                        </button>{" "}
                        <button type="button" className="btn sm" onClick={() => unlink(x)}>
                          {ic(X, true)}Remove
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </section>
        )}
        {missing.length > 0 && (
          <>
            <section className="panel">
              <div className="ph">
                <h2>{ic(FileX)}Models without a BOM</h2>
                <span className="meta">Soonest to be dispatched first</span>
              <button
                type="button"
                className="btn go"
                onClick={async () => {
                  const err = await downloadXlsx(
                    "BOM_missing",
                    ["Internal Model", "ECs Waiting", "Pumps", "To Be Dispatched Date", "Message"],
                    missing.map((x) => [x.internal || BLANK, x.ecs.map((e) => e.ec).join(", "), x.pumps, day(x.first), "BOM not found. Create it in ERP"]),
                    [34, 44, 8, 24, 34]
                  );
                  if (err) setMsg("missing", { c: "bad", t: err });
                }}
              >
                {ic(Download)}Download Excel
              </button>
              </div>
              <Table heads={["Internal model", "ECs waiting", ">Pumps", "To be dispatched date", "Message", ""]}>
                {missing.map((x) => (
                  <tr key={x.k || "blank"}>
                    <td className="code">{x.internal || BLANK}</td>
                    <td>{joinLinks(x.ecs)}</td>
                    <td className="r num">{n0(x.pumps)}</td>
                    <td className="nw num">{day(x.first)}</td>
                    <td>
                      <span className="chip serious">BOM not found. Create it in ERP</span>
                      {x.lost && <div className="small short">Selected BOM {x.lost} is not in the new BOM master</div>}
                    </td>
                    <td className="nw r">
                      {canEdit && x.k && data.current.bom && (
                        <button type="button" className="btn sm" onClick={() => { setMsg("missing", null); setLinkNote(null); openDrawer({ t: "bom", id: x.k, q: "", pick: null }); }}>
                          {ic(Search, true)}Select BOM
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
            </section>
          </>
        )}
      </>
    );
  }

  // ── BOM master and Part master ───────────────────────────────────
  const noMaster = (I: LucideIcon) => (
    <section className="panel">
      <div className="empty">
        {ic(I)}No BOM master yet.{canEdit ? " Upload it in BOM and stock upload." : ""}
      </div>
    </section>
  );
  const masterMeta = data.current.bom ? `${data.current.bom.file_name}, as on ${day(data.current.bom.as_on)}` : "";

  function viewBoms() {
    if (!data.current.bom) return noMaster(Layers);
    const r = boms.res;
    return (
      <>
        <div className="bar">
          <input
            type="search"
            placeholder="Search BOM code"
            aria-label="Search BOM code"
            autoComplete="off"
            value={bq}
            onChange={(ev) => {
              setBq(ev.target.value);
              setBomsPg(1);
            }}
          />
          <div className="seg" role="group" aria-label="Show">
            <button type="button" aria-pressed={!bomsUsed} onClick={() => { setBomsUsed(false); setBomsPg(1); }}>
              All BOMs <span className="n">{n0(Number(data.current.bom.facts?.models ?? 0))}</span>
            </button>
            <button type="button" aria-pressed={bomsUsed} onClick={() => { setBomsUsed(true); setBomsPg(1); }}>
              On open ECs <span className="n">{n0(byBom.size)}</span>
            </button>
          </div>
          <span className="muted push">{masterMeta}</span>
        </div>
        <section className={`panel${boms.fresh ? "" : " stale"}`}>
          <div className="ph">
            <h2>
              {ic(Layers)}
              {r ? plural(r.total, "BOM") : "BOMs"}
            </h2>
            <span className="meta">{typeMore(bq)}</span>
          </div>
          {r === undefined ? (
            <p className="busy body">Reading the BOM master…</p>
          ) : r === null ? (
            <div className="note bad">{ic(CircleAlert)}The BOMs could not be read. Try again.</div>
          ) : (
            <>
              <Table heads={["BOM (model)", ">Parts", ">Open ECs", ">Pumps to build", ""]} empty="No BOM has this code.">
                {r.rows.map(([c, n]) => {
                  const u = byBom.get(key(c)) ?? [];
                  return (
                    <tr key={c} className="click" onClick={() => viewBom(c)}>
                      <td className="code">{c}</td>
                      <td className="r num">{n0(n)}</td>
                      <td className="r num">{u.length ? n0(u.length) : ""}</td>
                      <td className="r num">{u.length ? n0(u.reduce((s, e) => s + e.todo, 0)) : ""}</td>
                      <td className="r">
                        <button type="button" className="btn sm" onClick={(ev) => { ev.stopPropagation(); viewBom(c); }}>
                          {ic(Eye, true)}View parts
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </Table>
              <Pager page={bomsPg} total={r.total} onPage={setBomsPg} busy={!boms.fresh} />
            </>
          )}
        </section>
      </>
    );
  }

  function viewParts() {
    if (!data.current.bom) return noMaster(Boxes);
    const r = parts.res;
    const stockIn = !!data.current.stock;
    return (
      <>
        <div className="bar">
          <input
            type="search"
            placeholder="Search part code or description"
            aria-label="Search part code or description"
            autoComplete="off"
            value={pq}
            onChange={(ev) => {
              setPq(ev.target.value);
              setPartsPg(1);
            }}
          />
          <div className="seg" role="group" aria-label="Show">
            <button type="button" aria-pressed={!partsUsed} onClick={() => { setPartsUsed(false); setPartsPg(1); }}>
              All parts <span className="n">{n0(Number(data.current.bom.facts?.parts ?? 0))}</span>
            </button>
            <button type="button" aria-pressed={partsUsed} onClick={() => { setPartsUsed(true); setPartsPg(1); }}>
              On open ECs <span className="n">{n0(itemByKey.size)}</span>
            </button>
          </div>
          <span className="muted push">{masterMeta}</span>
          <button
            type="button"
            className="btn"
            disabled={!r?.total || partsXls}
            onClick={async () => {
              setPartsXls(true);
              const all = await partPageAction({ q: partsQ, only: partsUsed ? partKeys : null, page: 1, all: true }).catch(() => null);
              const err = !all
                ? "The parts could not be read. Try again."
                : await downloadXlsx(
                    "Part_master",
                    ["Part code", "Description", "In BOMs", ...(stockIn ? ["In store"] : []), "Needed by open ECs", "Shortage"],
                    all.rows.map(([k, c, d, n, s]) => {
                      const p = itemByKey.get(k);
                      return [c, d, n, ...(stockIn ? [s] : []), p ? p.need : null, p ? p.short : null];
                    }),
                    [22, 44, 9, ...(stockIn ? [10] : []), 12, 10]
                  );
              setPartsXls(false);
              if (err) setMsg("page", { c: "bad", t: err });
            }}
          >
            {ic(Download)}
            {partsXls ? "Preparing…" : "Download Excel"}
          </button>
        </div>
        <section className={`panel${parts.fresh ? "" : " stale"}`}>
          <div className="ph">
            <h2>
              {ic(Boxes)}
              {r ? plural(r.total, "part") : "Parts"}
            </h2>
            <span className="meta">{typeMore(pq)}</span>
          </div>
          {r === undefined ? (
            <p className="busy body">Reading the parts of the BOM master…</p>
          ) : r === null ? (
            <div className="note bad">{ic(CircleAlert)}The parts could not be read. Try again.</div>
          ) : (
            <>
              <Table heads={["Part", ">In BOMs", ...(stockIn ? [">In store"] : []), ">Needed by open ECs", ">Shortage"]} empty="No part has this code or description.">
                {r.rows.map(([k, c, d, n, s]) => {
                  const p = itemByKey.get(k);
                  return (
                    <tr key={k} className="click" onClick={() => viewPart(k, c, d, s)}>
                      <td className="code">
                        {c}
                        <div className="small muted sans">{d}</div>
                      </td>
                      <td className="r num">{n0(n)}</td>
                      {stockIn && <td className="r num">{n0(s ?? 0)}</td>}
                      <td className="r num">{p ? n0(p.need) : ""}</td>
                      {p ? <ShortCell v={p.short} /> : <td />}
                    </tr>
                  );
                })}
              </Table>
              <Pager page={partsPg} total={r.total} onPage={setPartsPg} busy={!parts.fresh} />
            </>
          )}
        </section>
      </>
    );
  }

  function viewRun() {
    if (!plan.length) return <section className="panel"><div className="empty">{ic(Workflow)}No EC with a BOM to plan yet.</div></section>;
    const i = runAt, e = plan[i], done = plan.slice(0, i + 1).flatMap((x) => x.lines), cov = e.lines.length - e.short;
    const stop = () => setPlaying(false);
    return (
      <>
        <p className="lead">
          EC {i + 1} of {plan.length}: {e.spare ? "spare parts" : plural(e.todo, "pump")}, {e.short ? `${plural(e.short, "item")} short` : "fully covered"}
        </p>
        <p className="sub">Stock is given by FIFO: the oldest EC first, then the next one gets what is left.{canEdit ? " Click an Allocated number to change it." : ""}</p>
        <div className="bar">
          <button type="button" className="btn pri" disabled={atEnd} onClick={() => { stop(); setRun(Math.min(plan.length - 1, i + 1)); }}>
            Next EC{ic(ChevronRight)}
          </button>
          <button type="button" className="btn" disabled={!i} onClick={() => { stop(); setRun(Math.max(0, i - 1)); }}>
            {ic(ChevronLeft)}Previous
          </button>
          <button
            type="button"
            className="btn"
            disabled={atEnd && !playingNow}
            onClick={() => {
              if (playingNow) return stop();
              setRun(i + 1);
              setPlaying(true);
            }}
          >
            {playingNow ? <>{ic(Pause)}Pause</> : <>{ic(Play)}Run all</>}
          </button>
          <button type="button" className="btn" disabled={!i} onClick={() => { stop(); setRun(0); }}>
            {ic(RotateCcw)}Start again
          </button>
          <span className="muted push">
            So far: {n0(done.filter((l) => l.short <= 0).length)} lines covered, {n0(done.filter((l) => l.short > 0).length)} short
          </span>
        </div>
        <div className="runner">
          <section className="panel queue" aria-label="ECs in FIFO order">
            <div className="ph">
              <h2>{ic(ListChecks)}FIFO order, by EC date</h2>
            </div>
            <ol ref={queueRef}>
              {plan.map((x, j) => (
                <li key={x.id}>
                  <button type="button" aria-current={j === i ? "step" : undefined} className={j > i ? "wait" : ""} onClick={() => { stop(); setRun(j); }}>
                    <span className="num">{day(x.ecDate)}</span>
                    <span className="code">{x.ec}</span>
                    <span>{j > i ? <span className="muted small">Not planned yet</span> : <Chip e={x} />}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
          <div className="now">
            <div className="flow mini">
              <div className="step">
                <div className="t"><span className="n">1</span>Order</div>
                <div className="d">
                  <span className="code">{e.ec}</span>
                  <br />
                  EC date {day(e.ecDate)}
                </div>
              </div>
              <div className="step">
                <div className="t"><span className="n">2</span>{e.spare ? "Parts list" : e.edited ? "BOM edited" : e.linked ? "BOM selected" : "BOM found"}</div>
                <div className="d">
                  <span className="code">{e.bomCode || "From the order"}</span>
                  <br />
                  {plural(e.lines.length, "item")}
                </div>
              </div>
              <div className="step">
                <div className="t"><span className="n">3</span>Required</div>
                <div className="d">{e.spare ? "Quantity on the order" : `Per pump × ${plural(e.todo, "pump")}`}</div>
              </div>
              <div className="step">
                <div className="t"><span className="n">4</span>Allocate</div>
                <div className="d">
                  Take what is left in store
                  <br />
                  {plural(cov, "item")} covered
                </div>
              </div>
              <div className={`step ${e.short ? "bad" : ""}`}>
                <div className="t"><span className="n">5</span>Shortage</div>
                <div className="d">
                  Required − Allocated
                  <br />
                  {plural(e.short, "item")} short
                </div>
              </div>
            </div>
            <section className="panel">
              <Table heads={["Item", ...(e.spare ? [] : [">Per pump"]), ">Required", ">In store", ">Given to other ECs", ">Left", ">Allocated", ">Shortage", "Stock status"]}>
                {e.lines.map((l) => (
                  <tr key={l.p.k} className={`click ${tone(l)}`} onClick={() => onPart(l.p.k)}>
                    <td>
                      <button type="button" className="link" onClick={(ev) => { ev.stopPropagation(); onPart(l.p.k); }}>
                        {l.p.code}
                      </button>
                      <div className="small muted">{l.p.desc}</div>
                    </td>
                    {!e.spare && <td className="r num">{n0(l.per ?? 0)}</td>}
                    <td className="r num">{n0(l.need)}</td>
                    <td className="r num">{n0(l.p.store)}</td>
                    <td className="r num">{l.p.store - l.avail > 0 ? "−" + n0(l.p.store - l.avail) : "0"}</td>
                    <td className="r num">{n0(l.avail)}</td>
                    <td className="r num">
                      <AllocButton x={l} canEdit={canEdit} onPart={onPart} />
                    </td>
                    <ShortCell v={l.short} />
                    <td>
                      <Pill x={l} />
                    </td>
                  </tr>
                ))}
              </Table>
            </section>
          </div>
        </div>
      </>
    );
  }

  const gridBase = useMemo(() => (mode === "ec" ? R.lines : [...R.items].sort((a, b) => a.code.localeCompare(b.code))), [R, mode]);
  const gridRows = useMemo(
    () => (mode === "ec" ? filterRows(gridBase as PlanLine[], COLS.ec, filt.ec, show) : filterRows(gridBase as PlanItem[], COLS.item, filt.item, show)),
    [gridBase, mode, filt, show]
  );

  function viewShortage() {
    const f = filt[mode];
    const ecCount = mode === "ec" ? new Set((gridRows as PlanLine[]).map((x) => x.e.id)).size : 0;
    const onFilt = (h: string, v: string) => setFilt((x) => ({ ...x, [mode]: { ...x[mode], [h]: v } }));
    const resetKey = `${mode}|${show}|${JSON.stringify(f)}`;
    const tones = { cov: 0, part: 0, none: 0 };
    for (const l of R.lines) tones[tone(l)]++;
    const all = R.lines.length || 1;
    const nbEcs = R.noBom.reduce((s, g) => s + g.ecs.length, 0);
    return (
      <>
        <div className="kpis">
          <div className="kpi">
            <div className="label">
              <span className="ic">{ic(ListChecks)}</span>ECs planned
            </div>
            <div className="value">
              {n0(R.n.plan)}
              <small>of {n0(R.n.live)} open</small>
            </div>
            <div className="note2">{R.n.short ? `${plural(R.n.short, "EC")} short of items` : "Every planned EC is covered"}</div>
          </div>
          <div className="kpi">
            <div className="label">
              <span className="ic good">{ic(CircleCheck)}</span>Item lines covered
            </div>
            <div className="value">
              {Math.round((tones.cov / all) * 100)}%<small>{n0(tones.cov)} of {n0(R.lines.length)}</small>
            </div>
            <div className="segbar" role="img" aria-label={`${n0(tones.cov)} covered, ${n0(tones.part)} part covered, ${n0(tones.none)} not in store`}>
              {tones.cov > 0 && <span className="good" style={{ flex: tones.cov }} />}
              {tones.part > 0 && <span className="warn" style={{ flex: tones.part }} />}
              {tones.none > 0 && <span className="crit" style={{ flex: tones.none }} />}
            </div>
            <div className="legend">
              <span><i className="dot good" />Covered</span>
              <span><i className="dot warn" />Part</span>
              <span><i className="dot crit" />None in store</span>
            </div>
          </div>
          <div className="kpi">
            <div className="label">
              <span className="ic crit">{ic(TriangleAlert)}</span>Items short
            </div>
            <div className="value">
              {n0(R.n.shortItems)}
              <small>of {n0(R.n.items)} items</small>
            </div>
            <div className="note2">{n0(R.items.reduce((s, p) => s + Math.max(0, p.short), 0))} units to buy or make</div>
          </div>
          <div className="kpi">
            <div className="label">
              <span className="ic">{ic(Hammer)}</span>Pumps to build
            </div>
            <div className="value">{n0(R.n.pumps)}</div>
            <div className="note2">Still to build on open ECs</div>
          </div>
          <a className="kpi" href="#missing">
            <div className="label">
              <span className={`ic ${R.noBom.length ? "serious" : "good"}`}>{ic(FileX)}</span>BOM missing
            </div>
            <div className="value">
              {n0(R.noBom.length)}
              <small>{R.noBom.length === 1 ? "model" : "models"}</small>
            </div>
            <div className="note2">{nbEcs ? `${plural(nbEcs, "EC")} waiting, not planned` : "Every EC has a BOM"}</div>
          </a>
        </div>
        <div className="bar">
          <div className="seg" role="group" aria-label="View">
            <button type="button" aria-pressed={mode === "ec"} onClick={() => setMode("ec")}>
              {ic(Layers, true)}EC-wise
            </button>
            <button type="button" aria-pressed={mode === "item"} onClick={() => setMode("item")}>
              {ic(Boxes, true)}Item-wise total
            </button>
          </div>
          <div className="seg" role="group" aria-label="Show">
            {(Object.entries(SHOW) as [ShowKey, (typeof SHOW)[ShowKey]][])
              .filter(([k]) => k !== "fixed" || R.n.fixed || show === k)
              .map(([k, [t, fn]]) => (
                <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>
                  {t} <span className="n">{n0((gridBase as (PlanLine | PlanItem)[]).filter(fn).length)}</span>
                </button>
              ))}
          </div>
          <span className="muted push" role="status">
            {mode === "ec" ? `${plural(gridRows.length, "row")} in ${plural(ecCount, "EC")}` : plural(gridRows.length, "item")}
          </span>
          <button type="button" className="btn" onClick={() => { setFilt((x) => ({ ...x, [mode]: {} })); setShow("all"); }}>
            {ic(X)}Clear filters
          </button>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const err =
                mode === "ec"
                  ? await downloadXlsx(
                      "Shortage_list",
                      [...COLS.ec.map((c) => c.h), "Allocated By", "BOM Used"],
                      (gridRows as PlanLine[]).map((r) => [...COLS.ec.map((c) => c.get(r)), r.fixed ? "Edited" : "FIFO", r.e.bomCode || ""]),
                      [...COLS.ec.map((c) => (c.flags === "grow" ? 44 : Math.max(c.h.length + 2, Math.round(c.w / 6)))), 13, 28]
                    )
                  : await downloadXlsx(
                      "Shortage_item_total",
                      [...COLS.item.map((c) => c.h), "Allocated By"],
                      (gridRows as PlanItem[]).map((r) => [...COLS.item.map((c) => c.get(r)), r.fixed ? "Edited" : "FIFO"]),
                      [...COLS.item.map((c) => (c.flags === "grow" ? 44 : Math.max(c.h.length + 2, Math.round(c.w / 6)))), 13]
                    );
              if (err) setMsg("page", { c: "bad", t: err });
            }}
          >
            {ic(Download)}Download Excel
          </button>
        </div>
        <p className="hint">
          Stock is given by FIFO: the oldest EC gets it first.{canEdit ? " Click an Allocated number to change it." : ""}
          {R.n.fixed > 0 && (
            <>
              {" "}
              <b>{plural(R.n.fixed, "allocation")} edited.</b>{" "}
              {canEdit && (
                <button type="button" className="link plain" onClick={allToFifo}>
                  Put all back to FIFO
                </button>
              )}
            </>
          )}
          {undoAll && (
            <>
              {" "}
              <span role="status">All allocations are back to FIFO.</span>{" "}
              <button type="button" className="link plain" onClick={undoAllToFifo}>
                Undo
              </button>
            </>
          )}
        </p>
        {mode === "ec" ? (
          <Grid mode="ec" cols={COLS.ec} base={gridBase as PlanLine[]} rows={gridRows as PlanLine[]} filt={f} resetKey={resetKey} canEdit={canEdit} onFilt={onFilt} onEc={onEc} onPart={onPart} />
        ) : (
          <Grid mode="item" cols={COLS.item} base={gridBase as PlanItem[]} rows={gridRows as PlanItem[]} filt={f} resetKey={resetKey} canEdit={canEdit} onFilt={onFilt} onEc={onEc} onPart={onPart} />
        )}
      </>
    );
  }

  function uploadCard(kind: "bom" | "stock") {
    const u: Upload | null = data.current[kind];
    const facts = (u?.facts ?? {}) as Record<string, number | string[] | number[]>;
    const m = (note?.kind === kind ? noteText : null) ?? msg[kind];
    const p = pending?.kind === kind ? pending : null;
    return (
      <section className="panel">
        <div className="ph">
          <h2>{ic(kind === "bom" ? FileSpreadsheet : Boxes)}{kind === "bom" ? "BOM master" : "Current stock"}</h2>
          <span className="meta">Excel from ERP, every day</span>
          <span className={`chip go ${u ? "good" : "crit"}`}>{u ? "In use" : "Not uploaded"}</span>
        </div>
        <div className="body">
          <dl className="facts">
            <dt>File</dt>
            <dd>{u ? u.file_name : "Not uploaded yet"}</dd>
            <dt>{kind === "bom" ? "Date" : "Stock as on"}</dt>
            <dd>{day(u?.as_on)}</dd>
            <dt>Contains</dt>
            <dd>
              {u
                ? kind === "bom"
                  ? `${plural(Number(facts.models) || 0, "model")}, ${plural(Number(facts.lines) || 0, "part line")}`
                  : plural(Number(facts.items) || 0, "item")
                : "–"}
              {u && Number(facts.bad) > 0 ? <span className="muted"> ({plural(Number(facts.bad), "row")} skipped: no code or quantity)</span> : null}
            </dd>
            <dt>Uploaded</dt>
            <dd>{u ? `${when(u.ready_at)}${u.uploaded_by_name ? `, by ${u.uploaded_by_name}` : ""}` : "–"}</dd>
            {kind === "bom" && (
              <>
                <dt>ECs without a BOM</dt>
                <dd>
                  {n0(R.noBom.reduce((s, g) => s + g.ecs.length, 0))} (<a href="#missing">see which models</a>)
                </dd>
              </>
            )}
          </dl>
          {canEdit ? (
            <div
              className={`drop${over === kind ? " over" : ""}${busy ? " off" : ""}`}
              onDragOver={(ev) => { ev.preventDefault(); setOver(kind); }}
              onDragLeave={() => setOver(null)}
              onDrop={(ev) => {
                ev.preventDefault();
                setOver(null);
                takeFile(kind, ev.dataTransfer.files[0]);
              }}
            >
              <input
                type="file"
                id={`sh-f-${kind}`}
                accept=".xlsx,.xlsm"
                disabled={!!busy}
                onChange={(ev) => {
                  takeFile(kind, ev.target.files?.[0]);
                  ev.target.value = "";
                }}
              />
              <span className="up">{ic(CloudUpload)}</span>
              <label className="btn pri" htmlFor={`sh-f-${kind}`}>
                {kind === "bom" ? "Choose BOM file" : "Choose stock file"}
              </label>
              <span className="muted">or drop the .xlsx file here</span>
            </div>
          ) : (
            <p className="ro">Planning or Admin upload this file.</p>
          )}
          {p && (
            <div className="msg warn" role="status">
              {p.warn}
              <br />
              <button type="button" className="btn sm" onClick={() => { setBusy(kind); setPending(null); finish(kind, p.id, p.fileName, true); }}>
                Replace anyway
              </button>
              <button type="button" className="btn sm" onClick={() => { cancelUploadAction(p.id); setPending(null); setMsg(kind, { c: "", t: "Kept the current file." }); }}>
                Keep the current file
              </button>
            </div>
          )}
          {msgBox(m)}
        </div>
      </section>
    );
  }

  function viewUpload() {
    const ecs = data.orders.reduce((s, o) => s + o.ecs.length, 0);
    const spareNoParts = R.ecs.filter((e) => e.spare && e.status === "nobom").length;
    return (
      <div className="cards">
        {uploadCard("bom")}
        {uploadCard("stock")}
        <section className="panel" style={{ gridColumn: "1/-1" }}>
          <div className="ph">
            <h2>{ic(Database)}Orders from SO2Dispatch</h2>
            <span className="meta">Read live, every time this page opens</span>
          </div>
          <div className="body">
            <dl className="facts">
              <dt>Open now</dt>
              <dd>
                {plural(data.orders.length, "SO")}, {plural(ecs, "EC")}
              </dd>
              <dt>Read at</dt>
              <dd>{when(data.loadedAt)}</dd>
              {spareNoParts > 0 && (
                <>
                  <dt>Spares not planned</dt>
                  <dd>{plural(spareNoParts, "Spare EC")} not Fully ready, with no part codes on it yet</dd>
                </>
              )}
            </dl>
            <p className="muted">
              Open SOs: not Fully dispatched, Cancelled by client, Diverted or on Hold. Test SOs are left out. Pump ECs only: Spare ECs are left out. Pumps already
              assembled need no stock.
            </p>
          </div>
        </section>
        {data.history.length > 0 && (
          <section className="panel" style={{ gridColumn: "1/-1" }}>
            <div className="ph">
              <h2>{ic(FileSpreadsheet)}Files uploaded</h2>
              <span className="meta">The newest of each is the one in use</span>
            </div>
            <Table heads={["File", "Kind", "Date", ">Contains", "Uploaded", "By"]}>
              {data.history.map((h) => (
                <tr key={h.id}>
                  <td className="code">{h.file_name}</td>
                  <td>{h.kind === "bom" ? "BOM master" : "Stock"}</td>
                  <td className="nw num">{day(h.as_on)}</td>
                  <td className="r num">{h.kind === "bom" ? plural(Number(h.facts.models) || 0, "model") : plural(Number(h.facts.items) || 0, "item")}</td>
                  <td className="nw num">{when(h.ready_at)}</td>
                  <td>{h.uploaded_by_name || "–"}</td>
                </tr>
              ))}
            </Table>
          </section>
        )}
      </div>
    );
  }

  function editorBody(g: { k: string; internal: string | null; pumps: number }) {
    const x = ed!;
    const o = x.orig;
    const set = (k: string, qty: string) => setEd((y) => y && { ...y, rows: y.rows.map((r) => (r.k === k ? { ...r, qty } : r)), err: null });
    const drop = (k: string) => setEd((y) => y && { ...y, rows: y.rows.filter((r) => r.k !== k), replacing: y.replacing === k ? null : y.replacing });
    const replaced = new Set(x.rows.map((r) => r.was).filter(Boolean));
    const removed = o ? Object.entries(o).filter(([k]) => !replaced.has(k) && !x.rows.some((r) => r.k === k)) : [];
    const changes = x.rows.filter((r) => r.was || !o?.[r.k] || Number(r.qty) !== o[r.k][2]).length + removed.length;
    const tag = (r: ERow) =>
      !o ? null : r.was ? (
        <span className="chip warn">Replaces {o[r.was]?.[0] ?? r.was}</span>
      ) : !o[r.k] ? (
        <span className="chip warn">Added</span>
      ) : Number(r.qty) !== o[r.k][2] ? (
        <span className="chip warn">Was {n0(o[r.k][2])}</span>
      ) : null;
    const replacing = x.rows.find((r) => r.k === x.replacing) ?? null;
    const list = hits && hits.q === edQ ? hits.list : null;
    return (
      <>
        <p className="muted tight">
          Copied from <span className="code">{x.from}</span>. Change a quantity, replace or remove a part, or add one. Only codes in the BOM master or stock file can be
          used. When {g.internal}&apos;s own BOM is uploaded, it is used instead of this copy.
        </p>
        <div className="bar">
          <button type="button" className="btn pri" disabled={x.saving || x.loading} onClick={() => saveEdited(g)}>
            {ic(Save)}
            {x.saving ? "Saving…" : "Save edited BOM"}
          </button>
          <button type="button" className="btn" disabled={!x.rows.length} onClick={() => editedXlsx(g.internal || "", x.rows.map((r) => ({ code: r.code, desc: r.desc, qty: Number(r.qty) || 0 })))}>
            {ic(Download)}Download Excel
          </button>
          <button type="button" className="btn" onClick={() => { setDrawer(null); setEd(null); }}>
            Cancel
          </button>
          <span className="muted push">{o ? (changes ? `${plural(changes, "change")} from ${x.from}` : `Same as ${x.from}`) : x.loading ? "" : `${x.from} is no longer in the BOM master`}</span>
        </div>
        {x.err && (
          <div className="msg bad" role="status" style={{ margin: "0 0 12px" }}>
            {x.err}
          </div>
        )}
        {x.loading ? (
          <p className="busy">Reading the BOM of {x.from}…</p>
        ) : (
          <>
            <section className="panel">
              <div className="ph">
                <h2>{ic(Layers)}{plural(x.rows.length, "part")}</h2>
                <span className="meta">Per pump; required is for {plural(g.pumps, "pump")}</span>
              </div>
              <Table heads={["Item", ">In store", ">Per pump", ">Required", "Change", ""]} empty="No parts. Add one below.">
                {x.rows.map((r) => (
                  <tr key={r.k} className={x.replacing === r.k ? "here" : undefined}>
                    <td>
                      <span className="code">{r.code}</span>
                      <div className="small muted">{r.desc}</div>
                    </td>
                    <td className="r num">{n0(r.store)}</td>
                    <td className="r">
                      <input
                        className="qty"
                        inputMode="decimal"
                        autoComplete="off"
                        value={r.qty}
                        aria-label={`Per pump of ${r.code}`}
                        aria-invalid={Number(r.qty) > 0 ? undefined : true}
                        onChange={(ev) => set(r.k, ev.target.value)}
                      />
                    </td>
                    <td className="r num">{Number(r.qty) > 0 ? n0(Number(r.qty) * g.pumps) : "–"}</td>
                    <td>{tag(r)}</td>
                    <td className="nw r">
                      <button type="button" className="btn sm" onClick={() => { setHits(null); setEd((y) => y && { ...y, replacing: r.k, q: "", err: null }); }}>
                        {ic(Replace, true)}Replace
                      </button>{" "}
                      <button type="button" className="btn sm" aria-label={`Remove ${r.code}`} onClick={() => drop(r.k)}>
                        {ic(Trash2, true)}
                      </button>
                    </td>
                  </tr>
                ))}
              </Table>
            </section>
            <section className="panel">
              <div className="ph">
                <h2>
                  {ic(replacing ? Replace : Plus)}
                  {replacing ? <>Replace <span className="code">{replacing.code}</span> with</> : "Add a part"}
                </h2>
                <span className="meta">Codes in the BOM master or stock file</span>
                {replacing && (
                  <button type="button" className="btn sm go" onClick={() => setEd((y) => y && { ...y, replacing: null, q: "" })}>
                    Cancel replace
                  </button>
                )}
              </div>
              <div className="body">
                <input
                  key={x.replacing ?? "add"}
                  type="search"
                  className="find"
                  placeholder="Search part code or description"
                  aria-label="Search part code or description"
                  autoComplete="off"
                  autoFocus={!!replacing}
                  value={x.q}
                  onChange={(ev) => setEd((y) => y && { ...y, q: ev.target.value, err: null })}
                />
                {typeMore(x.q) && <p className="muted small">{typeMore(x.q)}</p>}
              </div>
              {edQ &&
                (!list ? (
                  <p className="busy body">Searching…</p>
                ) : (
                  <Table heads={["Item", ">In store", ""]} empty="No part has this code or description.">
                    {list.map((h) => {
                      const has = x.rows.some((r) => r.k === h[0]);
                      return (
                        <tr key={h[0]}>
                          <td>
                            <span className="code">{h[1]}</span>
                            <div className="small muted">{h[2]}</div>
                          </td>
                          <td className="r num">{n0(h[3])}</td>
                          <td className="r nw">
                            <button type="button" className="btn sm" disabled={has} onClick={() => takePart(h)}>
                              {has ? "In this BOM" : replacing ? <>{ic(Replace, true)}Use</> : <>{ic(Plus, true)}Add</>}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </Table>
                ))}
            </section>
            {removed.length > 0 && (
              <section className="panel">
                <div className="ph">
                  <h2>{ic(Trash2)}Removed from {x.from}</h2>
                </div>
                <Table heads={["Item", ">Per pump", ""]}>
                  {removed.map(([k, [code, desc, q, store]]) => (
                    <tr key={k}>
                      <td>
                        <span className="code">{code}</span>
                        <div className="small muted">{desc}</div>
                      </td>
                      <td className="r num">{n0(q)}</td>
                      <td className="r nw">
                        <button type="button" className="btn sm" onClick={() => setEd((y) => y && { ...y, rows: [...y.rows, { k, code, desc, qty: String(q), store }] })}>
                          {ic(Undo2, true)}Put back
                        </button>
                      </td>
                    </tr>
                  ))}
                </Table>
              </section>
            )}
          </>
        )}
      </>
    );
  }

  // ── The side panel ───────────────────────────────────────────────
  function panel(): { kind: string; title: string; sub: ReactNode; body: ReactNode } | null {
    const d = drawer;
    if (!d) return null;
    if (d.t === "edit") {
      const g = [...R.noBom, ...R.linked].find((x) => x.k === d.id);
      if (!g || !ed) return null;
      return { kind: "Edit BOM for", title: g.internal || BLANK, sub: <span className="muted">{plural(g.ecs.length, "EC")}, {plural(g.pumps, "pump")} to build</span>, body: editorBody(g) };
    }
    if (d.t === "bom") {
      const g = [...R.noBom, ...R.linked].find((x) => x.k === d.id);
      if (!g) return null;
      const sub = <span className="muted">{plural(g.ecs.length, "EC")}, {plural(g.pumps, "pump")} to build</span>;
      if (d.pick) {
        const b = bomView;
        if (b === "loading" || b === null) return { kind: "Select a BOM for", title: g.internal || BLANK, sub, body: <p className="busy">Reading the BOM of {d.pick}…</p> };
        if (b === "none") return { kind: "Select a BOM for", title: g.internal || BLANK, sub, body: <div className="note bad">{d.pick} is not in the BOM master any more.</div> };
        return {
          kind: "Select a BOM for",
          title: g.internal || BLANK,
          sub,
          body: (
            <>
              <h3 className="top">
                Use the BOM of <span className="code">{b.code}</span>?
              </h3>
              <p className="muted tight">
                Check that these {plural(b.lines.length, "part")} are right for {g.internal}. Use it as it is, or copy it and change some parts.
                {"edited" in g && g.edited ? " This replaces the edited copy in use now." : ""}
              </p>
              <div className="bar">
                <button type="button" className="btn pri" onClick={() => applyBom(g, b.code)}>
                  {ic(CircleCheck)}Use this BOM
                </button>
                <button type="button" className="btn" onClick={() => openEditor(g, b.code, b.lines.map(([code, desc, q, store]) => ({ k: key(code), code, desc, qty: String(q), store })), origOf(b))}>
                  {ic(Pencil)}Copy and edit
                </button>
                <button type="button" className="btn" onClick={() => { setDrawer({ ...d, pick: null }); setBomView(null); }}>
                  {ic(ArrowLeft)}Back to the list
                </button>
              </div>
              <section className="panel">
                <Table heads={["Item", ">Per pump", `>Required for ${plural(g.pumps, "pump")}`, ">In store"]}>
                  {b.lines.map(([code, desc, q, fin]) => (
                    <tr key={code}>
                      <td className="code">
                        {code}
                        <div className="small muted sans">{desc}</div>
                      </td>
                      <td className="r num">{n0(q)}</td>
                      <td className="r num">{n0(q * g.pumps)}</td>
                      <td className="r num">{n0(fin)}</td>
                    </tr>
                  ))}
                </Table>
              </section>
            </>
          ),
        };
      }
      const r = pickQ ? picks.res : near.fresh ? near.res : undefined;
      return {
        kind: "Select a BOM for",
        title: g.internal || BLANK,
        sub,
        body: (
          <>
            <h3 className="top">Select an existing BOM</h3>
            <p className="muted tight">Search by model code, or take one of the closest codes. You see its parts before you confirm.</p>
            <div className="bar">
              <input
                id="bomq"
                type="search"
                placeholder="Search BOM code"
                aria-label="Search BOM code"
                autoComplete="off"
                autoFocus
                value={d.q}
                onChange={(ev) => {
                  setDrawer({ ...d, q: ev.target.value });
                  setPickPg(1);
                }}
              />
            </div>
            <section className={`panel${(pickQ ? picks.fresh : near.fresh) ? "" : " stale"}`}>
              <div className="ph">
                <h2>{pickQ ? (r ? `${plural(r.total, "BOM")} found` : "Searching…") : "Closest codes"}</h2>
                <span className="meta">{typeMore(d.q)}</span>
              </div>
              {r === undefined ? (
                <p className="busy body">{pickQ ? "Searching…" : "Finding the closest codes…"}</p>
              ) : r === null ? (
                <div className="note bad">The BOMs could not be read. Try again.</div>
              ) : (
                <>
                  <Table heads={["BOM", ">Parts", ""]} empty="No BOM has this code.">
                    {r.rows.map(([c, n]) => (
                      <tr key={c} className="click" onClick={() => pickBom(c)}>
                        <td className="code">{c}</td>
                        <td className="r num">{n0(n)}</td>
                        <td className="r">
                          <button type="button" className="btn sm" onClick={(ev) => { ev.stopPropagation(); pickBom(c); }}>
                            {ic(Eye, true)}View parts
                          </button>
                        </td>
                      </tr>
                    ))}
                  </Table>
                  {pickQ && <Pager page={pickPg} total={r.total} onPage={setPickPg} busy={!picks.fresh} />}
                </>
              )}
            </section>
          </>
        ),
      };
    }
    if (d.t === "bomv") {
      const b = bomView && typeof bomView === "object" && key(bomView.code) === key(d.code) ? bomView : bomView === "none" ? "none" : "loading";
      const u = byBom.get(key(d.code)) ?? [];
      const pumps = u.reduce((s, e) => s + e.todo, 0);
      const sub = (
        <span className="muted">
          {b !== "loading" && b !== "none" ? `${plural(b.lines.length, "part")} · ` : ""}
          {u.length ? `${plural(u.length, "open EC")}, ${plural(pumps, "pump")} to build` : "On no open EC"}
        </span>
      );
      if (b === "loading") return { kind: "BOM", title: d.code, sub, body: <p className="busy">Reading the BOM of {d.code}…</p> };
      if (b === "none") return { kind: "BOM", title: d.code, sub, body: <div className="note bad">{d.code} is not in the BOM master any more.</div> };
      return {
        kind: "BOM",
        title: b.code,
        sub,
        body: (
          <>
            <div className="bar">
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const err = await downloadXlsx("BOM_parts", ["BOM", "Part code", "Description", "Per pump", "In store"], b.lines.map(([c, ds, q, fin]) => [b.code, c, ds, q, fin]), [24, 22, 44, 10, 10]);
                  if (err) setMsg("page", { c: "bad", t: err });
                }}
              >
                {ic(Download)}Download Excel
              </button>
            </div>
            <section className="panel">
              <Table heads={["Item", ">Per pump", ...(pumps ? [`>For ${plural(pumps, "pump")}`] : []), ">In store"]}>
                {b.lines.map(([c, ds, q, fin]) => (
                  <tr key={c} className="click" title="See the BOMs this part is in" onClick={() => viewPart(key(c), c, ds, data.current.stock ? fin : null)}>
                    <td className="code">
                      {c}
                      <div className="small muted sans">{ds}</div>
                    </td>
                    <td className="r num">{n0(q)}</td>
                    {pumps > 0 && <td className="r num">{n0(q * pumps)}</td>}
                    <td className="r num">{n0(fin)}</td>
                  </tr>
                ))}
              </Table>
            </section>
            {u.length > 0 && (
              <>
                <h3>Open ECs on this BOM</h3>
                <section className="panel">
                  <Table heads={["EC", "SO", ">Pumps to build", "To be dispatched date", ""]}>
                    {u.map((e) => (
                      <tr key={e.id} className="click" onClick={() => onEc(e.id)}>
                        <td className="code">{e.ec}</td>
                        <td className="nw">{e.so}</td>
                        <td className="r num">{n0(e.todo)}</td>
                        <td className="nw num">{day(e.due)}</td>
                        <td className="r">{e.linked ? <span className="chip warn">{e.edited ? "Edited copy" : "Selected"}</span> : null}</td>
                      </tr>
                    ))}
                  </Table>
                </section>
              </>
            )}
          </>
        ),
      };
    }
    if (d.t === "pm") {
      const p = itemByKey.get(d.k);
      const r = uses.fresh ? uses.res : undefined;
      return {
        kind: "Part",
        title: d.code,
        sub: <span className="muted">{d.desc}</span>,
        body: (
          <>
            <dl className="facts">
              {data.current.stock && (
                <>
                  <dt>In store</dt>
                  <dd className="num">{n0(p ? p.store : (d.store ?? 0))}</dd>
                </>
              )}
              <dt>In BOMs</dt>
              <dd className="num">{r ? n0(r.total) : "…"}</dd>
              <dt>Open ECs</dt>
              <dd>{p ? `${n0(p.need)} needed by ${plural(p.uses.length, "EC")}${p.short > 0 ? `, ${n0(p.short)} short` : ""}` : "Not needed by any open EC"}</dd>
            </dl>
            {p && (
              <div className="bar">
                <button type="button" className="btn" onClick={() => onPart(d.k)}>
                  {ic(ListChecks)}See its allocation to the ECs
                </button>
              </div>
            )}
            <h3>BOMs with this part</h3>
            {r === undefined ? (
              <p className="busy">Reading the BOMs…</p>
            ) : r === null ? (
              <div className="note bad">The BOMs could not be read. Try again.</div>
            ) : (
              <section className="panel">
                <Table heads={["BOM (model)", ">Per pump", ">Open ECs", ""]} empty="This part is in no BOM of the master.">
                  {r.rows.map(([c, q]) => {
                    const u = byBom.get(key(c)) ?? [];
                    return (
                      <tr key={c} className="click" onClick={() => viewBom(c)}>
                        <td className="code">{c}</td>
                        <td className="r num">{n0(q)}</td>
                        <td className="r num">{u.length ? n0(u.length) : ""}</td>
                        <td className="r">
                          <button type="button" className="btn sm" onClick={(ev) => { ev.stopPropagation(); viewBom(c); }}>
                            {ic(Eye, true)}View parts
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </Table>
                <Pager page={usesPg} total={r.total} onPage={setUsesPg} />
              </section>
            )}
          </>
        ),
      };
    }
    if (d.t === "ec") {
      const e = R.ecs.find((x) => x.id === d.id);
      if (!e) return null;
      return {
        kind: e.spare ? "Spare EC" : "Engineering confirmation",
        title: e.ec,
        sub: <Chip e={e} />,
        body: (
          <>
            <dl className="facts">
              <dt>Sales order</dt>
              <dd>
                {e.so}
                {e.client ? `, ${e.client}` : ""}
              </dd>
              <dt>EC date</dt>
              <dd>{day(e.ecDate)}</dd>
              <dt>To be dispatched date</dt>
              <dd>{day(e.due)}</dd>
              {!e.spare && (
                <>
                  <dt>Internal model</dt>
                  <dd className="code">{e.internal || "–"}</dd>
                  {e.linked && (
                    <>
                      <dt>BOM used</dt>
                      <dd>
                        <span className="code">{e.bomCode}</span> {e.edited ? "(edited copy, not its own)" : "(selected, not its own)"}
                      </dd>
                    </>
                  )}
                  <dt>Pumps</dt>
                  <dd>
                    {e.qty} ordered, {e.ready} ready, {e.todo} to build
                  </dd>
                </>
              )}
              {e.cat && (
                <>
                  <dt>Order category</dt>
                  <dd>{e.cat}</dd>
                </>
              )}
            </dl>
            {e.status === "nobom" && (
              <div className="note">{e.spare ? "This spare order has no parts on it yet." : "This model has no BOM yet. It joins the shortage list once its BOM is uploaded."}</div>
            )}
            {e.status === "done" && <div className="note ok">Nothing left to build, so no items are requested.</div>}
            {e.lines.length > 0 && (
              <section className="panel">
                <Table heads={["Item", ...(e.spare ? [] : [">Per pump"]), ">Required", ">In store", ">Allocated", ">Shortage", "Stock status"]}>
                  {e.lines.map((l) => (
                    <tr key={l.p.k} className={`click ${tone(l)}`} onClick={() => onPart(l.p.k)}>
                      <td>
                        <button type="button" className="link" onClick={(ev) => { ev.stopPropagation(); onPart(l.p.k); }}>
                          {l.p.code}
                        </button>
                        <div className="small muted">{l.p.desc}</div>
                      </td>
                      {!e.spare && <td className="r num">{n0(l.per ?? 0)}</td>}
                      <td className="r num">{n0(l.need)}</td>
                      <td className="r num">{n0(l.p.store)}</td>
                      <td className="r num">
                        <AllocButton x={l} canEdit={canEdit} onPart={(k) => onPart(k, e.id)} />
                      </td>
                      <ShortCell v={l.short} />
                      <td>
                        <Pill x={l} />
                      </td>
                    </tr>
                  ))}
                </Table>
              </section>
            )}
          </>
        ),
      };
    }
    const p = R.items.find((x) => x.k === d.id);
    if (!p) return null;
    const box = (t: string, v: number, c = "") => (
      <div className={c}>
        <dt>{t}</dt>
        <dd className="num">{n0(v)}</dd>
      </div>
    );
    const m = amsg;
    return {
      kind: "Item",
      title: p.code,
      sub: <span className="muted">{p.desc}</span>,
      body: (
        <>
          <dl className="totals">
            {box("In store", p.store)}
            {box("Required", p.need)}
            {box("Allocated", p.got)}
            {box("Left in store", p.left)}
            {box("Shortage", p.short, p.short > 0 ? "neg" : "")}
          </dl>
          {p.store > 0 ? (
            <>
              <h3>{canEdit ? "Allocate stock" : "How the stock is given"}</h3>
              <p className="muted tight">
                FIFO gives stock to the oldest EC first.{canEdit ? " Type a new quantity to change it. The other ECs adjust by FIFO." : ""}
              </p>
            </>
          ) : (
            <>
              <h3>ECs that need this item</h3>
              <p className="muted tight">Nothing is in store, so there is nothing to allocate.</p>
            </>
          )}
          {m && (
            <div className={`msg ${"error" in m ? "bad" : "ok"}`} id="amsg" role="status">
              {"error" in m ? (
                m.error
              ) : (
                <>
                  {m.moves.map((t, i) => (
                    <span key={i}>
                      {i > 0 && <br />}
                      {t}
                    </span>
                  ))}
                  {m.more > 0 && (
                    <>
                      <br />
                      and {m.more} more
                    </>
                  )}
                  <br />
                  <button type="button" className="btn sm" onClick={() => { const old = m.old; reAlloc(m.item, () => old ?? null); setAmsg(null); }}>
                    {ic(Undo2, true)}Undo
                  </button>
                </>
              )}
            </div>
          )}
          <section className="panel">
            <Table heads={["EC date", "EC", "To be dispatched date", ">Required", ">FIFO", ">Allocated", ">Shortage", ""]}>
              {p.uses.map((u) => (
                <tr key={u.e.id} className={`${tone(u)}${d.focus === u.e.id ? " here" : ""}`}>
                  <td className="nw num">{day(u.e.ecDate)}</td>
                  <td>
                    {ecLink(u.e)}
                    <div className="small muted code">
                      {u.e.internal || "Spare parts"}
                      {u.e.spare ? "" : " ×" + u.e.todo}
                    </div>
                    {u.fixed && u.asked > u.got && (
                      <div className="small short">
                        You set {n0(u.asked)}, only {n0(u.got)} is possible now
                      </div>
                    )}
                  </td>
                  <td className="nw num">{day(u.e.due)}</td>
                  <td className="r num">{n0(u.need)}</td>
                  <td className="r num muted">{n0(u.fifo)}</td>
                  <td className="r num">
                    {p.store > 0 && canEdit ? (
                      <input
                        key={`${u.e.id}:${u.got}:${u.fixed}`}
                        className={`qty${u.fixed ? " fixed" : ""}`}
                        inputMode="decimal"
                        autoComplete="off"
                        defaultValue={u.got}
                        autoFocus={d.focus === u.e.id}
                        onFocus={(ev) => ev.target.select()}
                        aria-label={`Allocate to ${u.e.ec}, at most ${n0(u.max)}`}
                        onBlur={(ev) => typed(p, u, ev.target)}
                        onKeyDown={(ev) => {
                          if (ev.key === "Enter") typed(p, u, ev.currentTarget);
                        }}
                      />
                    ) : (
                      n0(u.got)
                    )}
                  </td>
                  <ShortCell v={u.short} />
                  <td className="nw">
                    {u.fixed && canEdit && (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() =>
                          reAlloc(p.k, (a) => {
                            delete a[u.e.id];
                            return a;
                          })
                        }
                      >
                        {ic(RotateCcw, true)}Back to FIFO
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </section>
          {p.fixed && canEdit && (
            <button type="button" className="btn" onClick={() => reAlloc(p.k, () => null)}>
              {ic(RotateCcw)}Put all ECs of this item back to FIFO
            </button>
          )}
        </>
      ),
    };
  }

  const x = panel();
  const nav: [Tab, string, number?][] = [
    ["shortage", "Shortage list"],
    ["run", "How the plan runs"],
    ["missing", "BOM missing", R.noBom.length],
    ["boms", "BOM master", Number(data.current.bom?.facts?.models ?? 0)],
    ["parts", "Part master", Number(data.current.bom?.facts?.parts ?? 0)],
    ["upload", "BOM and stock upload"],
  ];
  // How old a file is, against when this page read the orders.
  const age = (d: string | null | undefined) => (d ? Math.floor((Date.parse(data.loadedAt) - Date.parse(d + "T00:00:00+05:30")) / 864e5) : null);
  const fresh = (t: string, u: Upload | null, warnAfter: number) => {
    const n = age(u?.as_on);
    const c = !u ? "crit" : n != null && n > warnAfter ? "warn" : "good";
    return (
      <a href="#upload" title={!u ? `No ${t} file yet` : n != null && n > warnAfter ? `${t} file is ${plural(n, "day")} old` : `${t} file is current`}>
        <i className={`dot ${c}`} />
        {t} <b>{u ? day(u.as_on) : "not uploaded"}</b>
      </a>
    );
  };
  const noFiles = !data.current.bom || !data.current.stock;
  const initials = userName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <div className="logo">
            <Image src={logo} alt="Risansi" width={132} height={94} style={{ width: 132, height: "auto" }} priority />
          </div>
          <div className="mod">Shortage planning</div>
        </div>
        <nav aria-label="Main">
          {nav.map(([k, t, c]) => (
            <a key={k} href={`#${k}`} aria-current={tab === k ? "page" : undefined} onClick={() => setDrawer(null)}>
              {ic(ICONS[k])}
              {t}
              {c ? <span className="cnt">{n0(c)}</span> : null}
            </a>
          ))}
        </nav>
        <div className="foot">
          <div className="me">
            <span className="avatar" aria-hidden>
              {initials}
            </span>
            <div>
              <div className="who">{userName}</div>
              <div className="role">{canEdit ? "Can upload and allocate" : "View only"}</div>
            </div>
          </div>
          <Link className="back" href="/risansi/dashboard">
            {ic(ArrowLeft)}Back to SO2Dispatch
          </Link>
          <p className="note-temp">A temporary page beside SO2Dispatch.</p>
        </div>
      </aside>
      <div className="col">
        <header className="top">
          <div className="ttl">
            <h1>{TITLES[tab]}</h1>
            <div className="desc">{DESCS[tab]}</div>
          </div>
          <div className="fresh">
            <a href="#upload" title="Read live from SO2Dispatch">
              <i className="dot good" />
              Orders <b>live</b>
            </a>
            {fresh("BOM", data.current.bom, 7)}
            {fresh("Stock", data.current.stock, 2)}
          </div>
        </header>
        <main className={tab}>
          {msg.page && (
            <div className={`msg ${msg.page.c} gap`} role="status">
              {ic(CircleAlert)}
              {msg.page.t}
              <button type="button" className="btn sm push" onClick={() => setMsg("page", null)}>
                {ic(X, true)}Close
              </button>
            </div>
          )}
          {noFiles && tab !== "upload" && (
            <div className="note">
              {ic(TriangleAlert)}
              {!data.current.bom && !data.current.stock ? "No BOM master or stock file yet." : !data.current.bom ? "No BOM master yet." : "No stock file yet."}{" "}
              {canEdit ? <a href="#upload">Upload them in BOM and stock upload.</a> : "Planning uploads them every day."}
            </div>
          )}
          {tab === "shortage"
            ? viewShortage()
            : tab === "run"
              ? viewRun()
              : tab === "missing"
                ? viewMissing()
                : tab === "boms"
                  ? viewBoms()
                  : tab === "parts"
                    ? viewParts()
                    : viewUpload()}
        </main>
      </div>
      {x && (
        <>
          <div className="scrim" onClick={() => setDrawer(null)} />
          <aside className="drawer" role="dialog" aria-modal="true" aria-label={x.title}>
            <div className="dh">
              <div>
                <div className="kind">{x.kind}</div>
                <h2 className="code">{x.title}</h2>
                {x.sub}
              </div>
              <button type="button" className="btn sm" onClick={() => setDrawer(null)} autoFocus={drawer?.t !== "bom" && !(drawer?.t === "part" && drawer.focus)}>
                {ic(X, true)}Close
              </button>
            </div>
            <div className="db">{x.body}</div>
          </aside>
        </>
      )}
    </div>
  );
}
