// Shortage planning (temporary module): orders + BOM master + stock -> shortage.
// The demo's engine (D:\Risansi-Shortage-Demo.html), unchanged in what it
// decides. No screen code and no server imports: the page runs it in the
// browser, the upload runs parseBom / parseStock on the server.
//
//   FIFO     the EC that came first (EC date) is first in line for stock
//   alloc    quantities the planner fixed for an EC; the rest follows FIFO
//   link     an existing BOM the planner chose for a model that has none;
//   edited   a copy of an existing BOM the planner changed for such a model
//            the model's own BOM always wins

/** Rows a page of BOM master, Part master and the like holds; the server reads one page at a time. */
export const SHORTAGE_PAGE = 50;
/** Letters a search needs before it is sent. */
export const SEARCH_MIN = 2;

export const key = (s: unknown) => String(s ?? "").toUpperCase().replace(/\s+/g, "");
export const loose = (s: unknown) => key(s).replace(/[^A-Z0-9]/g, "");
const num = (v: unknown) => (typeof v === "number" ? v : v == null || v === "" ? NaN : Number(String(v).replace(/,/g, "")));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export type Cell = string | number | boolean | Date | null;
export type SheetRows = Cell[][];

// ── Reading the ERP files ──────────────────────────────────────────

function findHeader(rows: SheetRows, need: string[][]): { row: number; ix: number[] } | null {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const h = (rows[i] || []).map((c) => loose(c));
    const ix = need.map((names) => h.findIndex((c) => names.includes(c)));
    if (ix.every((v) => v >= 0)) return { row: i, ix };
  }
  return null;
}

/** A model's BOM: its code as typed, and per part key how many per pump. */
export type Bom = { code: string; lines: Record<string, number> };
export type ParsedBom = { boms: Record<string, Bom>; parts: Record<string, [string, string]>; lines: number; bad: number[]; twins: string[] };

/** The BOM master: PRODUCT_CODE, PART CODE, NO_OFF, DESCRIPTION. */
export function parseBom(rows: SheetRows): ParsedBom | null {
  const h = findHeader(rows, [["PRODUCTCODE"], ["PARTCODE"], ["NOOFF"], ["DESCRIPTION"]]);
  if (!h) return null;
  const [cP, cC, cQ, cD] = h.ix;
  const boms: Record<string, Bom> = {}, parts: Record<string, [string, string]> = {}, bad: number[] = [], twins: string[] = [];
  let lines = 0;
  for (let i = h.row + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || (r[cP] == null && r[cC] == null)) continue;
    const code = String(r[cP] ?? "").trim(), k = key(code), pk = key(r[cC]), q = num(r[cQ]);
    if (!k || !pk || !(q > 0)) { bad.push(i + 1); continue; }
    const b = boms[k] || (boms[k] = { code, lines: {} });
    if (b.code !== code) { if (!twins.includes(code)) twins.push(code); continue; } // same model typed twice: keep the first
    b.lines[pk] = (b.lines[pk] || 0) + q;
    lines++;
    if (!parts[pk]) parts[pk] = [String(r[cC]).trim(), String(r[cD] ?? "").trim()];
  }
  return { boms, parts, lines, bad, twins };
}

/** A stock item: in store (Semi Finished) and per process. */
export type StockItem = { code: string; desc: string; uom: string; fin: number; wip: Record<string, number> };
export type ParsedStock = { items: Record<string, StockItem>; rows: number; repeats: number; bad: { row: number; code: string }[]; asOn: Cell };

/** The current stock: Item Code, Item Description, Process, UOM, Current Stock. */
export function parseStock(rows: SheetRows): ParsedStock | null {
  const h = findHeader(rows, [["ITEMCODE"], ["ITEMDESCRIPTION"], ["PROCESS"], ["UOM"], ["CURRENTSTOCK"]]);
  if (!h) return null;
  const [cC, cD, cP, cU, cQ] = h.ix;
  const items: Record<string, StockItem> = {}, seen: Record<string, 1> = {}, bad: { row: number; code: string }[] = [];
  let repeats = 0, n = 0, asOn: Cell = null;
  for (let i = 0; i < h.row; i++) {
    const r = rows[i] || [], j = r.findIndex((c) => /STOCK AS ON/i.test(String(c ?? "")));
    if (j >= 0) asOn = r.slice(j + 1).find((c) => c != null) ?? null;
  }
  for (let i = h.row + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r[cC] == null || String(r[cC]).trim() === "") continue;
    const q = num(r[cQ]), k = key(r[cC]), proc = String(r[cP] ?? "").trim().toUpperCase();
    if (isNaN(q)) { bad.push({ row: i + 1, code: String(r[cC]) }); continue; }
    const sig = [String(r[cC]).trim(), proc, q].join("|");
    if (seen[sig]) { repeats++; continue; } // the ERP print repeats some rows; its own group totals count them once
    seen[sig] = 1;
    n++;
    const it = items[k] || (items[k] = { code: String(r[cC]).trim(), desc: String(r[cD] ?? "").trim(), uom: String(r[cU] ?? "").trim(), fin: 0, wip: {} });
    if (/SEMIFINISHED/.test(proc)) it.fin = r3(it.fin + q);
    else it.wip[proc] = r3((it.wip[proc] || 0) + q);
  }
  return { items, rows: n, repeats, bad, asOn };
}

// ── The plan ───────────────────────────────────────────────────────

/** An EC as SO2Dispatch has it (lib/shortage/orders.ts). */
export type OrderEc = {
  id: string;
  ec_no: string;
  ec_date: string | null;
  item_type: string;
  model_no: string | null;
  internal_model: string | null;
  quantity: number;
  /** Pumps already assembled: they need no stock. */
  ready_qty: number;
  /** A Spare Planning marked Fully ready: nothing left to give it. */
  spare_ready: boolean;
  drawing_standard: string | null;
  part_items: { item_code: string; description: string; req_qty: number }[];
};
export type Order = { id: string; so_no: string; client_name: string | null; bill_mode: string | null; ld: string | null; due: string | null; ecs: OrderEc[] };

export type Plan = ReturnType<typeof compute>;
export type PlanEc = Plan["ecs"][number];
export type PlanItem = Plan["items"][number];
export type PlanLine = PlanEc["lines"][number];

type Line = {
  e: Ec;
  p: Item;
  per: number | null;
  need: number;
  fifo: number;
  fixed: boolean;
  asked: number;
  got: number;
  avail: number;
  max: number;
  short: number;
  status: string;
};
type Item = {
  k: string;
  code: string;
  desc: string;
  store: number;
  wip: number;
  wipBy: string[];
  need: number;
  got: number;
  uses: Line[];
  left: number;
  short: number;
  fixed: boolean;
  shortEcs: number;
  firstDue: string | null;
  status: string;
};
type Ec = {
  id: string;
  ec: string;
  so: string;
  orderId: string;
  client: string | null;
  bill: string | null;
  ld: boolean;
  due: string | null;
  ecDate: string | null;
  spare: boolean;
  model: string | null;
  internal: string | null;
  qty: number;
  ready: number;
  todo: number;
  cat: string;
  parts: OrderEc["part_items"];
  spareReady: boolean;
  lines: Line[];
  status: "done" | "nobom" | "ok" | "short";
  short: number;
  bomCode?: string;
  linked?: boolean;
  /** Uses a copy of bomCode the planner changed. */
  edited?: boolean;
};
type Group = { k: string; internal: string | null; ecs: Ec[]; pumps: number; due: string | null; lost: string | null };
type Linked = { k: string; internal: string | null; to: string; edited: boolean; ecs: Ec[]; pumps: number };
/** A BOM copied from `from` and changed by the planner, per part key how many per pump. */
export type EditedBom = { from: string; lines: Record<string, number> };

export type PlanInput = {
  orders: Order[];
  boms: Record<string, Bom>;
  parts: Record<string, [string, string]>;
  stock: Record<string, StockItem>;
  alloc: Record<string, Record<string, number>>;
  link: Record<string, string>;
  edited?: Record<string, EditedBom>;
};

export function compute({ orders, boms, parts, stock, alloc, link, edited = {} }: PlanInput) {
  const ecs: Ec[] = [];
  for (const o of orders) {
    for (const e of o.ecs) {
      const qty = Number(e.quantity) || 0, spare = e.item_type === "Spare";
      const ready = spare ? 0 : Math.min(qty, Math.max(0, Number(e.ready_qty) || 0));
      ecs.push({
        id: e.id, ec: e.ec_no, so: o.so_no, orderId: o.id, client: o.client_name, bill: o.bill_mode, ld: o.ld === "Yes", due: o.due,
        ecDate: e.ec_date, spare, model: e.model_no, internal: e.internal_model, qty, ready, todo: qty - ready,
        cat: spare ? "Spare" : e.drawing_standard || "", parts: e.part_items || [], spareReady: spare && e.spare_ready,
        lines: [], status: "ok", short: 0,
      });
    }
  }
  // FIFO: the EC that came first is first in line for stock.
  ecs.sort((a, b) => (a.ecDate || "9999").localeCompare(b.ecDate || "9999") || String(a.ec).localeCompare(String(b.ec), undefined, { numeric: true }));

  const items: Record<string, Item> = {}, noBom: Record<string, Group> = {}, linked: Record<string, Linked> = {};
  const item = (k: string, code: string, desc: string): Item => {
    if (items[k]) return items[k];
    const it = stock[k], wip = it ? r3(Object.values(it.wip).reduce((s, v) => s + v, 0)) : 0, store = it ? it.fin : 0;
    return (items[k] = {
      k, code, desc: desc || (it && it.desc) || "", store, wip, wipBy: it ? Object.keys(it.wip).map((x) => x.toLowerCase()) : [],
      need: 0, got: 0, uses: [], left: 0, short: 0, fixed: false, shortEcs: 0, firstDue: null, status: "",
    });
  };

  for (const e of ecs) {
    if (e.bill === "Only Billing") { e.status = "done"; continue; }
    if (e.spare ? e.spareReady : e.todo <= 0) { e.status = "done"; continue; }
    let src: [string, string, string, number | null, number][];
    if (e.spare) {
      src = e.parts.filter((p) => p.item_code && Number(p.req_qty) > 0).map((p) => [key(p.item_code), p.item_code, p.description, null, Number(p.req_qty)]);
    } else {
      const mk = key(e.internal), own = boms[mk], ed = own ? undefined : edited[mk];
      const b = own || (ed ? { code: ed.from, lines: ed.lines } : link[mk] ? boms[key(link[mk])] : undefined);
      if (!b) {
        e.status = "nobom";
        const g = noBom[mk] || (noBom[mk] = { k: mk, internal: e.internal, ecs: [], pumps: 0, due: e.due, lost: link[mk] || null });
        g.ecs.push(e);
        g.pumps += e.todo;
        continue;
      }
      e.bomCode = b.code;
      if (!own) {
        e.linked = true;
        e.edited = !!ed;
        const g = linked[mk] || (linked[mk] = { k: mk, internal: e.internal, to: b.code, edited: !!ed, ecs: [], pumps: 0 });
        g.ecs.push(e);
        g.pumps += e.todo;
      }
      src = Object.entries(b.lines).map(([k, q]) => [k, parts[k]?.[0] ?? k, parts[k]?.[1] ?? "", q, q * e.todo]);
    }
    const merged = Object.values(
      src.reduce<Record<string, [string, string, string, number | null, number]>>((m, x) => {
        if (m[x[0]]) m[x[0]][4] += x[4];
        else m[x[0]] = [...x];
        return m;
      }, {})
    ).sort((a, b) => a[1].localeCompare(b[1]));
    for (const [k, code, desc, per, need] of merged) {
      const p = item(k, code, desc);
      const line: Line = { e, p, per, need, fifo: 0, fixed: false, asked: 0, got: 0, avail: 0, max: 0, short: 0, status: "" };
      e.lines.push(line);
      p.uses.push(line);
    }
    if (!e.lines.length) e.status = "nobom";
  }
  const list = Object.values(items);
  for (const p of list) {
    const set = alloc[p.k] || {};
    let pool = p.store;
    for (const u of p.uses) { u.fifo = r3(Math.min(pool, u.need)); pool = r3(pool - u.fifo); }
    pool = p.store;
    for (const u of p.uses) {
      if (set[u.e.id] != null) { u.fixed = true; u.asked = set[u.e.id]; u.got = r3(Math.min(u.asked, u.need, pool)); pool = r3(pool - u.got); }
    }
    const held = r3(p.store - pool);
    for (const u of p.uses) {
      if (u.fixed) u.avail = r3(pool + u.got);
      else { u.avail = pool; u.got = r3(Math.min(pool, u.need)); pool = r3(pool - u.got); }
      u.max = Math.min(u.need, r3(p.store - held + (u.fixed ? u.got : 0)));
      u.short = r3(u.need - u.got);
      p.need = r3(p.need + u.need);
      p.got = r3(p.got + u.got);
    }
    p.left = pool;
    p.short = r3(p.need - p.got);
    p.fixed = p.uses.some((u) => u.fixed);
    for (const u of p.uses) {
      u.status = u.short <= 0 ? "Covered" : u.got > 0 ? "Part covered" : p.store <= 0 ? "Not in store" : p.left > 0 ? "Not allocated" : "Given to other EC";
    }
    const s = p.uses.filter((u) => u.short > 0);
    p.shortEcs = s.length;
    p.firstDue = s.map((u) => u.e.due).filter((d): d is string => !!d).sort()[0] || null;
    p.status = p.short <= 0 ? "Covered" : p.got > 0 ? "Part covered" : p.store <= 0 ? "Not in store" : "Not allocated";
  }
  for (const e of ecs) {
    if (e.lines.length) { e.short = e.lines.filter((l) => l.short > 0).length; e.status = e.short ? "short" : "ok"; }
  }
  const live = ecs.filter((e) => e.status !== "done"), plan = live.filter((e) => e.status !== "nobom"), lines = plan.flatMap((e) => e.lines);
  return {
    ecs, live, plan, lines, items: list, noBom: Object.values(noBom), linked: Object.values(linked),
    n: {
      live: live.length, pumps: live.reduce((s, e) => s + (e.spare ? 0 : e.todo), 0), plan: plan.length, nobom: live.length - plan.length,
      short: plan.filter((e) => e.status === "short").length, lines: lines.length, covered: lines.filter((l) => l.short <= 0).length,
      shortLines: lines.filter((l) => l.short > 0).length, fixed: lines.filter((l) => l.fixed).length, items: list.length,
      shortItems: list.filter((p) => p.short > 0).length,
    },
  };
}

/** Closest codes by shared letter pairs: only a help for finding a BOM, the planner decides. */
function pairs(t: string): [Map<string, number>, number] {
  const m = new Map<string, number>(), x = t.toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (let i = 0; i < x.length - 1; i++) { const p = x.slice(i, i + 2); m.set(p, (m.get(p) || 0) + 1); }
  return [m, Math.max(1, x.length - 1)];
}
export function closest(code: string, codes: string[], n: number): string[] {
  const [a, la] = pairs(code);
  return codes
    .map((c): [number, string] => {
      const [b, lb] = pairs(c);
      let hit = 0;
      for (const [p, k] of a) hit += Math.min(k, b.get(p) || 0);
      return [(2 * hit) / (la + lb), c];
    })
    .sort((x, y) => y[0] - x[0] || x[1].localeCompare(y[1]))
    .slice(0, n)
    .map((x) => x[1]);
}
