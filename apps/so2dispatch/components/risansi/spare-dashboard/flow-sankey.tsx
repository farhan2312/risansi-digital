"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Table2, Workflow } from "lucide-react";
import type { Bucket } from "@/lib/spare-dashboard";
import type { MoneyLane } from "@/lib/dept-board";
import { money } from "./shared";

/**
 * One department on the way: the stages an SO sits at while it is there, and
 * what it hands on (the SOs at any later stage). The last one ends instead.
 */
export type FlowPhase = {
  title: string;
  href: string;
  stay: string[];
  /** What it hands on, as the next node reads ("Ready", "Assembled"…). */
  onward?: string;
  /** The last: where the flow ends ("Fully dispatch"). */
  end?: string;
};

export type FlowSpec = {
  /** Where an SO leaves before any department: cancelled, Only Billing, no EC yet, held. */
  exits: string[];
  phases: FlowPhase[];
};

/** The departments a Pump SO passes, in order: Planning, Assembly, Packing, Dispatch. */
export const PUMP_FLOW: FlowSpec = {
  exits: ["Cancelled / Diverted", "Only Billing", "No EC yet", "On hold"],
  phases: [
    { title: "Planning", href: "/risansi/departments/planning?type=pump", stay: ["Date awaited", "In plan", "Partial ready", "Planning hold"], onward: "Ready" },
    { title: "Assembly", href: "/risansi/departments/assembly", stay: ["Fully ready, not assembled", "Partial assembled"], onward: "Assembled" },
    { title: "Packing", href: "/risansi/departments/packing?type=pump", stay: ["Assembled, not packed", "Partially packed", "Fully packed"], onward: "At Dispatch" },
    { title: "Dispatch", href: "/risansi/departments/dispatch", stay: ["Pending", "Dispatch hold", "LOT dispatch", "LOT dispatch - Pending"], end: "Fully dispatch" },
  ],
};

/** A Spare SO's: Planning, Packing, Dispatch (no Drawing, Purchase, Quality or Assembly). */
export const SPARE_FLOW: FlowSpec = {
  exits: ["Cancelled / Diverted", "Only Billing", "No EC yet", "On hold"],
  phases: [
    { title: "Planning", href: "/risansi/departments/planning?type=spare", stay: ["Date awaited", "In plan", "Partial ready", "Planning hold"], onward: "Ready" },
    { title: "Packing", href: "/risansi/departments/packing?type=spare", stay: ["Fully ready, not packed", "Fully packed"], onward: "At Dispatch" },
    { title: "Dispatch", href: "/risansi/departments/dispatch", stay: ["Pending", "Dispatch hold", "LOT dispatch", "LOT dispatch - Pending"], end: "Fully dispatch" },
  ],
};

type Node = {
  id: string;
  label: string;
  col: number;
  count: number;
  value: number;
  /** Passes SOs on (the spine), or where they are now (a stage). */
  spine: boolean;
  color: string;
  href?: string;
  /** The department it is in, for the tooltip. */
  where: string;
};
type Link = { from: string; to: string; count: number };

/**
 * A stage as the flow names it. A packed EC stays with Packing until its SO's
 * packing slip takes it to Dispatch, so the flow says so.
 */
const FLOW_LABEL: Record<string, string> = { "Fully packed": "Packed, no slip yet" };

/** The flow as nodes and links: every SO in view, from all of them to where each is now. */
function buildFlow(stages: Bucket[], spec: FlowSpec, colors: Record<string, string>, allLabel = "All SOs") {
  const at = new Map(stages.map((s) => [s.label, s]));
  const n = (label: string) => at.get(label)?.count ?? 0;
  const v = (label: string) => at.get(label)?.value ?? 0;
  const sum = (labels: string[], f: (l: string) => number) => labels.reduce((a, l) => a + f(l), 0);
  const stageNode = (label: string, col: number, where: string, href?: string): Node => ({
    id: label,
    label: FLOW_LABEL[label] ?? label,
    col,
    count: n(label),
    value: v(label),
    spine: false,
    color: colors[label] ?? "var(--viz-gray)",
    href,
    where,
  });
  const all = stages.map((s) => s.label);
  const nodes: Node[] = [];
  const links: Link[] = [];
  nodes.push({ id: "all", label: allLabel, col: 0, count: sum(all, n), value: sum(all, v), spine: true, color: "", where: "In view" });
  // Before any department: the exits, and the rest set off.
  const afterExits = all.filter((l) => !spec.exits.includes(l));
  const start = { id: "start", label: "In the flow", col: 1, count: sum(afterExits, n), value: sum(afterExits, v), spine: true, color: "", where: "Started" };
  nodes.push(start);
  links.push({ from: "all", to: "start", count: start.count });
  for (const e of spec.exits) {
    nodes.push(stageNode(e, 1, "Out of the flow"));
    links.push({ from: "all", to: e, count: n(e) });
  }
  // Each department: its stages, and what it hands on.
  let prev = "start";
  spec.phases.forEach((p, i) => {
    const col = i + 2;
    const later = spec.phases.slice(i + 1).flatMap((q) => [...q.stay, ...(q.end ? [q.end] : [])]);
    if (p.onward) {
      const id = `on:${i}`;
      nodes.push({ id, label: p.onward, col, count: sum(later, n), value: sum(later, v), spine: true, color: "", href: spec.phases[i + 1]?.href, where: `Past ${p.title}` });
      links.push({ from: prev, to: id, count: sum(later, n) });
    }
    for (const s of [...p.stay, ...(p.end ? [p.end] : [])]) {
      nodes.push(stageNode(s, col, s === p.end ? "Done" : `At ${p.title}`, p.href));
      links.push({ from: prev, to: s, count: n(s) });
    }
    prev = `on:${i}`;
  });
  // Nothing at a stage: no node, no band.
  const shown = nodes.filter((x) => x.spine || x.count > 0);
  return { nodes: shown, links: links.filter((l) => l.count > 0 && shown.some((x) => x.id === l.to)) };
}

const W = 1120;
const NODE_W = 12;
const GAP = 8;
const MIN_SLOT = 22;
const HEAD = 28;

/**
 * How the SOs in view travel, as a Sankey: from all of them, through each
 * department in turn, to where each one is now. A band's width is its SOs;
 * at each department the SOs still there branch off and the rest go on.
 */
export function FlowSankey({
  stages: soStages,
  ecStages,
  spec,
  colors,
  kind,
}: {
  stages: Bucket[];
  /** The same flow in ECs (their quantity as the value): offered as a toggle. */
  ecStages?: Bucket[];
  spec: FlowSpec;
  colors: Record<string, string>;
  kind: "pump" | "spare";
}) {
  const router = useRouter();
  const [unit, setUnit] = useState<"so" | "ec">("so");
  const ec = unit === "ec" && !!ecStages;
  const stages = ec ? ecStages! : soStages;
  const word = ec ? "ECs" : "SOs";
  const qtyWord = kind === "pump" ? "pumps" : "qty";
  const { nodes, links } = useMemo(() => buildFlow(stages, spec, colors, ec ? "All ECs" : "All SOs"), [stages, spec, colors, ec]);
  const [hover, setHover] = useState<string | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; w: number } | null>(null);
  const [table, setTable] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const total = nodes.find((x) => x.id === "all")?.count ?? 0;

  const layout = useMemo(() => {
    const cols = Math.max(...nodes.map((x) => x.col)) + 1;
    const scale = total ? 320 / total : 0;
    const colX = (c: number) => 8 + (c * (W - 8 - NODE_W - 190)) / (cols - 1);
    const pos = new Map<string, { x: number; y: number; h: number }>();
    let height = 0;
    for (let c = 0; c < cols; c++) {
      let y = HEAD;
      for (const x of nodes.filter((k) => k.col === c)) {
        const h = Math.max(2, x.count * scale);
        pos.set(x.id, { x: colX(c), y, h });
        y += Math.max(h, x.spine ? h : MIN_SLOT) + GAP;
      }
      height = Math.max(height, y);
    }
    // The bands: each leaves its source in order, top down, and fills its target.
    const out = new Map<string, number>();
    const bands = links.map((l) => {
      const s = pos.get(l.from)!;
      const t = pos.get(l.to)!;
      const w = Math.max(1, l.count * scale);
      const sy = s.y + (out.get(l.from) ?? 0);
      out.set(l.from, (out.get(l.from) ?? 0) + w);
      const x0 = s.x + NODE_W;
      const x1 = t.x;
      const mx = (x0 + x1) / 2;
      const d = `M${x0},${sy} C${mx},${sy} ${mx},${t.y} ${x1},${t.y} L${x1},${t.y + w} C${mx},${t.y + w} ${mx},${sy + w} ${x0},${sy + w} Z`;
      return { ...l, d };
    });
    const heads = Array.from({ length: cols }, (_, c) => ({
      x: colX(c),
      title: c === 0 ? "All" : c === 1 ? "Started" : spec.phases[c - 2]?.title ?? "",
      href: c >= 2 ? spec.phases[c - 2]?.href : undefined,
    }));
    return { pos, bands, height: height + 4, heads };
  }, [nodes, links, total, spec]);

  const focus = hover ? nodes.find((x) => x.id === hover) : null;
  const colorOf = (x: Node) => (x.spine ? "var(--viz-seq-5)" : x.color);
  const pct = (c: number) => (total ? `${Math.round((c / total) * 100)}%` : "—");
  const onMove = (e: React.MouseEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (r) setTip({ x: e.clientX - r.left, y: e.clientY - r.top, w: r.width });
  };
  const enter = (id: string) => (e: React.MouseEvent) => {
    setHover(id);
    onMove(e);
  };
  const leave = () => {
    setHover(null);
    setTip(null);
  };

  const unitToggle = ecStages && (
    <div className="inline-flex rounded-lg border border-input-border p-0.5" role="group" aria-label="Count by">
      {(["so", "ec"] as const).map((u) => (
        <button
          key={u}
          type="button"
          onClick={() => {
            setUnit(u);
            leave();
          }}
          className={`h-6 rounded-md px-2.5 text-xs font-semibold ${unit === u ? "bg-primary text-primary-foreground" : "text-muted hover:text-foreground"}`}
        >
          {u === "so" ? "SOs" : "ECs"}
        </button>
      ))}
    </div>
  );

  if (!total)
    return (
      <div>
        {unitToggle && <div className="mb-2 flex justify-end">{unitToggle}</div>}
        <p className="py-8 text-center text-sm text-muted">No {word} in view.</p>
      </div>
    );

  return (
    <div>
      <div className="mb-2 flex justify-end gap-2">
        {unitToggle}
        <button
          type="button"
          onClick={() => setTable((t) => !t)}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-input-border px-2.5 text-xs font-semibold text-foreground hover:bg-background"
        >
          {table ? <Workflow className="h-3.5 w-3.5" /> : <Table2 className="h-3.5 w-3.5" />}
          {table ? "Show the flow" : "Show as a table"}
        </button>
      </div>

      {table ? (
        <FlowTable nodes={nodes} spec={spec} total={total} word={word} valueOf={(x) => (ec ? `${x.value} ${qtyWord}` : money(x.value))} valueHead={ec ? "Quantity" : "Order value"} />
      ) : (
        <div ref={box} className="relative overflow-x-auto" onMouseMove={hover ? onMove : undefined}>
          <svg
            viewBox={`0 0 ${W} ${layout.height}`}
            className="h-auto w-full min-w-[820px]"
            role="img"
            aria-label={`How ${total} ${kind} ${word} travel: ${nodes
              .filter((x) => !x.spine)
              .map((x) => `${x.label} ${x.count}`)
              .join(", ")}`}
          >
            {/* Each department's heading, over its column; opens its page. */}
            {layout.heads.map((h, i) => (
              <text
                key={i}
                x={h.x}
                y={14}
                fontSize={11}
                fontWeight={600}
                letterSpacing={0.6}
                className={h.href ? "cursor-pointer" : undefined}
                fill="var(--viz-text)"
                onClick={h.href ? () => router.push(h.href!) : undefined}
              >
                {h.title.toUpperCase()}
              </text>
            ))}
            {/* The bands, under the nodes: each the colour of where it goes. */}
            {layout.bands.map((b) => {
              const t = nodes.find((x) => x.id === b.to)!;
              const on = !hover || hover === b.to || hover === b.from;
              return (
                <path
                  key={`${b.from}>${b.to}`}
                  d={b.d}
                  fill={colorOf(t)}
                  fillOpacity={on ? (t.spine ? 0.22 : 0.45) : 0.08}
                  className="transition-[fill-opacity] duration-150"
                  onMouseEnter={enter(b.to)}
                  onMouseLeave={leave}
                />
              );
            })}
            {nodes.map((x) => {
              const p = layout.pos.get(x.id)!;
              return (
                <g
                  key={x.id}
                  className={x.href ? "cursor-pointer" : undefined}
                  onMouseEnter={enter(x.id)}
                  onMouseLeave={leave}
                  onClick={x.href ? () => router.push(x.href!) : undefined}
                >
                  {/* A wider hit area than the node. */}
                  <rect x={p.x - 4} y={p.y - 2} width={NODE_W + 8} height={Math.max(p.h, 14) + 4} fill="transparent" />
                  <rect x={p.x} y={p.y} width={NODE_W} height={p.h} rx={2} fill={colorOf(x)} stroke="var(--viz-surface)" strokeWidth={1} />
                  <text
                    x={p.x + NODE_W + 6}
                    y={p.y + Math.max(p.h, 12) / 2}
                    dominantBaseline="middle"
                    fontSize={11.5}
                    fontWeight={x.spine ? 600 : 400}
                    fill="var(--viz-ink)"
                    stroke="var(--viz-surface)"
                    strokeWidth={3}
                    paintOrder="stroke"
                    strokeLinejoin="round"
                  >
                    {x.label}
                    <tspan fill="var(--viz-text)" dx={5} className="tabular-nums">
                      {x.count}
                    </tspan>
                  </text>
                </g>
              );
            })}
          </svg>
          {focus && tip && (
            <div
              className="pointer-events-none absolute z-10 w-56 rounded-lg border border-card-border bg-surface px-3 py-2 text-xs shadow-lg"
              style={{ left: Math.min(tip.x + 14, tip.w - 236), top: tip.y + 14 }}
            >
              <p className="flex items-center gap-1.5 font-semibold text-foreground">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colorOf(focus) }} />
                {focus.label}
              </p>
              <p className="text-muted">{focus.where}</p>
              <p className="mt-1 text-foreground">
                <b className="tabular-nums">{focus.count}</b> {word} · {pct(focus.count)} of all
              </p>
              <p className="text-foreground">{ec ? `${focus.value} ${qtyWord}` : `${money(focus.value)} order value`}</p>
              {focus.href && <p className="mt-1 text-[11px] text-muted">Click to open the page</p>}
            </div>
          )}
        </div>
      )}
      <p className="mt-2 text-[11px] text-muted">
        {ec
          ? `Where each EC is now, from its own planning, assembly and packing; closed, held or at Dispatch, every EC of the SO is where the SO is. A band's width is its ECs. Hover for the ${qtyWord}, click a department to open it.`
          : "Where each SO is now. A band's width is its SOs; at each department the SOs still there branch off and the rest go on. Hover for the order value, click a department to open it."}
      </p>
    </div>
  );
}

/** The same figures as a table: each department, the SOs at each of its stages. */
function FlowTable({
  nodes,
  spec,
  total,
  word,
  valueOf,
  valueHead,
}: {
  nodes: Node[];
  spec: FlowSpec;
  total: number;
  word: string;
  valueOf: (x: Node) => string;
  valueHead: string;
}) {
  const rows: { group: string; nodes: Node[] }[] = [
    { group: "Out of the flow", nodes: nodes.filter((x) => spec.exits.includes(x.id)) },
    ...spec.phases.map((p) => ({ group: p.title, nodes: nodes.filter((x) => !x.spine && [...p.stay, ...(p.end ? [p.end] : [])].includes(x.id)) })),
  ];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-muted">
            <th className="py-1.5 pr-3 font-semibold">Where</th>
            <th className="px-3 py-1.5 font-semibold">Stage</th>
            <th className="px-3 py-1.5 text-right font-semibold">{word}</th>
            <th className="px-3 py-1.5 text-right font-semibold">Share</th>
            <th className="py-1.5 pl-3 text-right font-semibold">{valueHead}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Fragment key={r.group}>
              {r.nodes.map((x, i) => (
                <tr key={x.id} className={i === 0 ? "border-t border-card-border" : ""}>
                  <td className="py-1.5 pr-3 font-semibold text-foreground">{i === 0 ? r.group : ""}</td>
                  <td className="px-3 py-1.5 text-foreground">{x.label}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{x.count}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-muted">{total ? `${Math.round((x.count / total) * 100)}%` : "—"}</td>
                  <td className="py-1.5 pl-3 text-right tabular-nums">{valueOf(x)}</td>
                </tr>
              ))}
            </Fragment>
          ))}
          <tr className="border-t-2 border-card-border font-semibold">
            <td className="py-1.5 pr-3">All {word}</td>
            <td />
            <td className="px-3 py-1.5 text-right tabular-nums">{total}</td>
            <td />
            <td />
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/**
 * Pump: Drawing, Purchase and Quality work on an SO alongside each other
 * (and before Planning), not one after another — so not in the flow: each
 * with the SOs it has work on, and why the others are not its.
 */
export function ParallelLanes({
  depts,
  noEc = 0,
}: {
  depts: { key: string; label: string; href: string | null; done: number; progress: number; pending: number; hold: number; na: number }[];
  /** Open SOs with no EC yet: on no department's page, so in no lane. */
  noEc?: number;
}) {
  const WHY: Record<string, string> = {
    drawing: "every pump SO with an EC",
    purchase: "only SOs with BOI = Yes",
    quality: "only SOs with Quality Required = Yes",
  };
  const NOT_WHY: Record<string, string> = {
    drawing: "no drawing needed",
    purchase: "BOI = No, nothing bought out",
    quality: "Quality Required = No, no documents asked for",
  };
  const lanes = depts.filter((d) => d.key in WHY);
  if (!lanes.length) return null;
  return (
    <div className="mt-4 border-t border-card-border pt-3">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Alongside, before Planning — side by side, not in turn</p>
      {noEc > 0 && (
        <p className="mb-2 text-[11px] text-muted">
          {noEc} SO{noEc === 1 ? "" : "s"} with no EC yet: at no department, so in none of these.
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-3">
        {lanes.map((d) => {
          const work = d.done + d.progress + d.pending + d.hold;
          const open = work - d.done;
          return (
            <a key={d.key} href={d.href ?? undefined} className="rounded-lg border border-card-border bg-background/40 px-3 py-2 transition-colors hover:bg-background">
              <p className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">{d.label}</span>
                <span className="text-sm font-bold tabular-nums text-foreground">{work} SOs</span>
              </p>
              <p className="text-[11px] text-muted">Works on {WHY[d.key]}.</p>
              {d.na > 0 && (
                <p className="text-[11px] text-muted">
                  {d.na} not its: {NOT_WHY[d.key]}
                </p>
              )}
              <p className="mt-0.5 text-[11px] text-foreground">
                <span className="tabular-nums">{d.done}</span> done · <span className="tabular-nums">{open}</span> open
              </p>
            </a>
          );
        })}
      </div>
    </div>
  );
}

const TONE_DOT: Record<string, string> = {
  done: "var(--viz-aqua)",
  part: "var(--viz-blue)",
  pending: "var(--viz-yellow)",
  danger: "var(--viz-red)",
  neutral: "var(--viz-gray)",
};

/**
 * Proforma Invoice and Accounts: the money side, alongside the whole flow
 * rather than a step in it, each on only the SOs that need it — its SOs at
 * each of its statuses (with their order value), and why the rest are not
 * its, reason by reason.
 */
export function MoneyLanes({ lanes, total }: { lanes: MoneyLane[]; total: number }) {
  if (!lanes.length) return null;
  const notIts = lanes[0].notIts;
  const out = notIts.reduce((a, r) => a + r.count, 0);
  return (
    <div className="mt-4 border-t border-card-border pt-3">
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Alongside the whole flow — the money side</p>
      <p className="mb-2 text-[11px] text-muted">
        Proforma Invoice and Accounts do not take an SO in turn: they work on it beside the departments, from its payment terms to its payment, and only
        on the SOs that need them.
      </p>
      <div className="grid gap-2 lg:grid-cols-3">
        {lanes.map((l) => (
          <a key={l.key} href={l.href} className="rounded-lg border border-card-border bg-background/40 px-3 py-2 transition-colors hover:bg-background">
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">{l.label}</span>
              <span className="text-sm font-bold tabular-nums text-foreground">
                {l.work} SOs <span className="text-[11px] font-normal text-muted">of {total}</span>
              </span>
            </p>
            <p className="text-[11px] text-muted">
              {l.key === "billing"
                ? "Raises the Proforma Invoices the SO's payment terms ask for."
                : "Records each SO's payment, and holds it at Dispatch until the money is in."}{" "}
              {money(l.workValue)} order value.
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {l.statuses.map((s) => (
                <li key={s.label} className="flex items-center gap-2 text-[12px]">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: TONE_DOT[s.tone] ?? TONE_DOT.neutral }} />
                  <span className="min-w-0 flex-1 truncate text-foreground" title={s.label}>
                    {/* PI's N/A: every term paid after receipt, so no PI is due. */}
                    {l.key === "billing" && s.label === "N/A" ? "N/A — paid after receipt, no PI due" : s.label}
                  </span>
                  <span className="font-semibold tabular-nums text-foreground">{s.count}</span>
                  <span className="w-16 text-right text-[11px] tabular-nums text-muted">{money(s.value)}</span>
                </li>
              ))}
            </ul>
          </a>
        ))}
        {/* Why the other SOs are on neither page. */}
        <div className="rounded-lg border border-dashed border-card-border px-3 py-2">
          <p className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-semibold text-foreground">Why not every SO</span>
            <span className="text-sm font-bold tabular-nums text-foreground">{out} SOs</span>
          </p>
          <p className="text-[11px] text-muted">On neither page, for the first reason that applies:</p>
          <ul className="mt-1.5 space-y-0.5">
            {notIts.map((r) => (
              <li key={r.reason} className="flex items-start gap-2 text-[12px]">
                <span className="min-w-0 flex-1 text-foreground">{r.reason}</span>
                <span className="font-semibold tabular-nums text-foreground">{r.count}</span>
              </li>
            ))}
            {notIts.length === 0 && <li className="text-[12px] text-muted">None: every SO here is theirs.</li>}
          </ul>
        </div>
      </div>
    </div>
  );
}
