"use client";

import { useEffect, useRef, useState } from "react";
import type { PlanItem, PlanLine } from "@/lib/shortage/engine";
import { n0 } from "@/components/shortage/fmt";

// Shortage planning (temporary module): the shortage list. Only the rows on
// screen are drawn, so a large plan stays fast. Columns marked fz stay in
// view when scrolling sideways; rep columns repeat for every row of an EC.

export type ColKind = "" | "n" | "s" | "a" | "ec" | "item" | "st" | "pick" | "mdl";
export type Col<T> = { h: string; w: number; get: (x: T) => string | number; kind: ColKind; flags?: string };

export const isNum = (t: ColKind) => t === "n" || t === "s" || t === "a";
export const isPick = (t: ColKind) => t === "st" || t === "pick";
export const BLANK = "(blank)";

type Row = PlanLine | PlanItem;
const isLine = (x: Row): x is PlanLine => "e" in x;
const itemOf = (x: Row): PlanItem => (isLine(x) ? x.p : x);

export const tone = (x: Row) => (x.short <= 0 ? "cov" : x.got > 0 || itemOf(x).store > 0 ? "part" : "none");
const PILL: Record<string, string> = { cov: "good", part: "warn", none: "crit" };
export const Pill = ({ x }: { x: Row }) => <span className={`chip ${PILL[tone(x)]}`}>{x.status}</span>;

/** The allocated quantity: opens the allocation panel, as long as the store has any of the item. */
export function AllocButton({ x, canEdit, onPart }: { x: Row; canEdit: boolean; onPart: (k: string, focus?: string) => void }) {
  const p = itemOf(x);
  if (!(p.store > 0)) return <>{n0(x.got)}</>;
  return (
    <button
      type="button"
      className={`alloc${x.fixed ? " fixed" : ""}`}
      title={`${x.fixed ? "Edited" : "FIFO"}. ${canEdit ? "Click to change" : "Click to see"}`}
      aria-label={`Allocated ${n0(x.got)}, ${canEdit ? "change" : "see"}`}
      onClick={(ev) => {
        ev.stopPropagation();
        onPart(p.k, isLine(x) ? x.e.id : undefined);
      }}
    >
      {n0(x.got)}
    </button>
  );
}

const ROW = 36;

export function Grid<T extends Row>({
  mode,
  cols,
  base,
  rows,
  filt,
  resetKey,
  canEdit,
  onFilt,
  onEc,
  onPart,
}: {
  mode: "ec" | "item";
  cols: Col<T>[];
  base: T[];
  rows: T[];
  filt: Record<string, string>;
  resetKey: string;
  canEdit: boolean;
  onFilt: (h: string, v: string) => void;
  onEc: (id: string) => void;
  onPart: (k: string, focus?: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(600);
  const [slid, setSlid] = useState(false);
  const frame = useRef(0);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight || 600));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // New filters or view: back to the top.
  useEffect(() => {
    if (box.current) box.current.scrollTop = 0;
  }, [resetKey]);

  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = box.current;
      if (!el) return;
      setTop(el.scrollTop);
      setSlid(el.scrollLeft > 0);
    });
  };

  const lefts: (number | null)[] = [];
  let at = 40;
  for (const c of cols) {
    if ((c.flags || "").includes("fz")) {
      lefts.push(at);
      at += c.w;
    } else lefts.push(null);
  }
  const width = cols.reduce((s, c) => s + c.w, 40);
  const from = Math.max(0, Math.floor(top / ROW) - 8);
  const to = Math.min(rows.length, from + Math.ceil(height / ROW) + 18);
  const thClass = (c: Col<T>, i: number) => `${isNum(c.kind) ? "r" : ""}${lefts[i] != null ? ` fz ${c.kind}` : ""}`;
  const thStyle = (i: number) => (lefts[i] != null ? { left: lefts[i]! } : undefined);
  const pad = (n: number) =>
    n > 0 ? (
      <tr aria-hidden="true">
        <td colSpan={cols.length + 1} style={{ height: n * ROW, padding: 0, border: 0 }} />
      </tr>
    ) : null;

  return (
    <div className={`grid ${mode}${slid ? " slid" : ""}`} ref={box} onScroll={onScroll} tabIndex={0} role="region" aria-label="Shortage list">
      <table style={{ minWidth: width }} aria-rowcount={base.length + 2}>
        <colgroup>
          <col style={{ width: 40 }} />
          {cols.map((c) => (c.flags === "grow" ? <col key={c.h} /> : <col key={c.h} style={{ width: c.w }} />))}
        </colgroup>
        <thead>
          <tr>
            <th className="fz" />
            {cols.map((c, i) => (
              <th key={c.h} className={thClass(c, i)} style={thStyle(i)}>
                {c.h}
              </th>
            ))}
          </tr>
          <tr className="filters">
            <th className="fz" />
            {cols.map((c, i) => (
              <th key={c.h} className={thClass(c, i)} style={thStyle(i)}>
                {isPick(c.kind) ? (
                  <select aria-label={`Filter ${c.h}`} className={filt[c.h] ? "on" : ""} value={filt[c.h] || ""} onChange={(ev) => onFilt(c.h, ev.target.value)}>
                    <option value="">All</option>
                    {[...new Set(base.map((x) => String(c.get(x) || BLANK)))].sort().map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    aria-label={`Filter ${c.h}`}
                    className={filt[c.h] ? "on" : ""}
                    value={filt[c.h] || ""}
                    title={isNum(c.kind) ? "Type a number, or >0" : "Type to filter"}
                    onChange={(ev) => onFilt(c.h, ev.target.value)}
                  />
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            <>
              {pad(from)}
              {rows.slice(from, to).map((x, j) => {
                const i = from + j;
                const prev = rows[i - 1];
                const e = isLine(x) ? x.e : null;
                const p = itemOf(x);
                const first = !e || !prev || !isLine(prev) || prev.e !== e;
                return (
                  <tr key={e ? `${e.id}|${p.k}` : p.k} className={`${tone(x)}${e && first ? " first" : ""}`} aria-rowindex={i + 3} onClick={() => onPart(p.k)}>
                    <td className="idx fz">{i + 1}</td>
                    {cols.map((c, ci) => {
                      const v = c.get(x);
                      const txt = isNum(c.kind) ? (v === "" ? "" : n0(v)) : String(v ?? "");
                      const fz = lefts[ci] != null;
                      const cls = `${isNum(c.kind) ? "r" : ""}${c.kind === "s" && Number(v) > 0 ? " short" : ""}${fz ? ` fz ${c.kind}` : ""}${(c.flags || "").includes("rep") && !first ? " again" : ""}`;
                      let body: React.ReactNode = txt;
                      if (c.kind === "ec" && e)
                        body = (
                          <button type="button" className="cell" onClick={(ev) => { ev.stopPropagation(); onEc(e.id); }}>
                            {txt}
                          </button>
                        );
                      else if (c.kind === "item")
                        body = (
                          <button type="button" className="cell" onClick={(ev) => { ev.stopPropagation(); onPart(p.k); }}>
                            {txt}
                          </button>
                        );
                      else if (c.kind === "st") body = <Pill x={x} />;
                      else if (c.kind === "a") body = <AllocButton x={x} canEdit={canEdit} onPart={onPart} />;
                      else if (c.kind === "mdl" && e?.linked)
                        body = (
                          <>
                            {txt}
                            <div className="uses" title={`Uses ${e.edited ? "an edited copy of" : "the BOM of"} ${e.bomCode}`}>BOM: {e.bomCode}{e.edited ? " (edited)" : ""}</div>
                          </>
                        );
                      else if (c.flags === "grow") body = <div className="two-line">{txt}</div>;
                      return (
                        <td key={c.h} className={cls} style={fz ? { left: lefts[ci]! } : undefined} title={txt}>
                          {body}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {pad(rows.length - to)}
            </>
          ) : (
            <tr>
              <td colSpan={cols.length + 1} className="empty">
                No rows match the filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
