"use client";

import { useEffect, useRef, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";

import { DOC_ALIGNS, LAYOUT_RANGE, hasDocLayout, normalizeDocLayout, tagSets, type DocAlign, type DocLayout } from "../../lib/doc-layout";

// The Layout card on a document's Edit mode (user, 2026-12-22): sliders for the column
// widths, the header blocks' split, text size and row spacing, and buttons for the text
// alignment. For this document only; Reset brings back the automatic layout. A drag is
// saved once it settles, not at every step.

const linkBtn = "text-[11.5px] font-semibold whitespace-nowrap hover:underline disabled:cursor-not-allowed disabled:opacity-50 disabled:no-underline";
const ALIGN_ICON = { left: AlignLeft, center: AlignCenter, right: AlignRight } as const;
const ALIGN_WORD = { left: "Left", center: "Centre", right: "Right" } as const;

type Range = { min: number; max: number; step: number };

/** One slider row: the label, the slider, its value ("Auto" when unset) and Reset. */
function SliderRow({
  label,
  hint,
  value,
  auto,
  range,
  unit,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number | undefined;
  /** Where the slider sits while unset. */
  auto: number;
  range: Range;
  unit: string;
  onChange: (v: number | undefined) => void;
}) {
  return (
    <div className="grid grid-cols-1 items-center gap-x-3 gap-y-1 px-3 py-2 sm:grid-cols-[200px_1fr_110px]">
      <span className="text-[12.5px] font-semibold text-fg" title={hint}>
        {label}
      </span>
      <input
        type="range"
        min={range.min}
        max={range.max}
        step={range.step}
        value={value ?? auto}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer accent-[#06408c]"
        aria-label={label}
      />
      <span className="flex items-center justify-end gap-2">
        <span className={`text-[12px] tabular-nums ${value === undefined ? "text-fg-3" : "font-semibold text-fg"}`}>
          {value === undefined ? "Auto" : `${value}${unit}`}
        </span>
        <button type="button" className={`${linkBtn} text-fg-3 hover:text-accent`} disabled={value === undefined} onClick={() => onChange(undefined)}>
          Reset
        </button>
      </span>
    </div>
  );
}

/** Left / Centre / Right; the automatic one is marked while unset. */
function AlignButtons({ label, value, auto, onChange }: { label: string; value: DocAlign | undefined; auto: DocAlign; onChange: (a: DocAlign | undefined) => void }) {
  const on = value ?? auto;
  return (
    <span className="inline-flex items-center gap-0.5 rounded-md bg-muted p-0.5 ring-1 ring-border ring-inset" role="radiogroup" aria-label={`${label} alignment`}>
      {DOC_ALIGNS.map((a) => {
        const Icon = ALIGN_ICON[a];
        return (
          <button
            key={a}
            type="button"
            role="radio"
            aria-checked={on === a}
            title={`${ALIGN_WORD[a]}${a === auto ? " (automatic)" : ""}`}
            // Picking the automatic one again clears it, so it follows the default.
            onClick={() => onChange(a === auto ? undefined : a)}
            className={`inline-flex size-7 items-center justify-center rounded-[5px] transition-colors [&_svg]:size-3.5 ${
              on === a ? "bg-card text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.1)]" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon />
          </button>
        );
      })}
    </span>
  );
}

export default function DocLayoutEditor({
  layout,
  onChange,
  columns,
  labelAuto = LAYOUT_RANGE.labelPct.auto,
  tagCount,
}: {
  layout: DocLayout | undefined;
  onChange: (next: DocLayout | undefined) => void;
  /** The Spare quotation's own columns (its widths and alignment one by one); absent = a
   *  parameter column + one column per tag. `pct`: the automatic share. */
  columns?: { key: string; label: string; align: DocAlign; pct: number }[];
  /** The parameter column's automatic width (%). */
  labelAuto?: number;
  /** The tags the sheet prints, for Tags per set. */
  tagCount?: number;
}) {
  // A drag moves the draft at once and saves when it settles.
  const [draft, setDraft] = useState<DocLayout | undefined>(layout);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(false);
  const layoutKey = JSON.stringify(layout ?? {});
  useEffect(() => {
    if (!pending.current) setDraft(layout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);
  // Closed mid-drag: what was dragged is still saved.
  const flush = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (pending.current) flush.current?.();
    },
    [],
  );
  const commit = (next: DocLayout | undefined, now = false) => {
    const clean = normalizeDocLayout(next);
    setDraft(clean);
    pending.current = true;
    if (timer.current) clearTimeout(timer.current);
    const send = () => {
      pending.current = false;
      onChange(clean);
    };
    flush.current = send;
    if (now) send();
    else timer.current = setTimeout(send, 350);
  };
  const set = <K extends keyof DocLayout>(k: K, v: DocLayout[K] | undefined, now = false) => {
    const next = { ...(draft ?? {}) };
    if (v === undefined) delete next[k];
    else next[k] = v;
    commit(next, now);
  };
  const setCol = (key: string, part: "pct" | "align", v: number | DocAlign | undefined, now = false) => {
    const cols = { ...(draft?.cols ?? {}) };
    const c = { ...(cols[key] ?? {}) } as { pct?: number; align?: DocAlign };
    if (v === undefined) delete c[part];
    else (c as Record<string, unknown>)[part] = v;
    if (Object.keys(c).length) cols[key] = c;
    else delete cols[key];
    set("cols", Object.keys(cols).length ? cols : undefined, now);
  };
  const L = LAYOUT_RANGE;
  // The Spare columns' printed shares (they always add up to 100%).
  const sum = (columns ?? []).reduce((s, c) => s + (draft?.cols?.[c.key]?.pct ?? c.pct), 0) || 1;

  return (
    <section className="rounded-lg border border-line">
      <h4 className="flex items-center justify-between gap-2 bg-[#dcebfb] px-3 py-1.5 text-[12.5px] font-semibold text-[#0b3d7e]">
        <span className="flex-1 text-center">Layout</span>
        <button type="button" className={`${linkBtn} text-[#0b3d7e]`} disabled={!hasDocLayout(draft)} onClick={() => commit(undefined, true)}>
          Reset all
        </button>
      </h4>
      <div className="flex flex-col divide-y divide-line">
        {columns ? (
          <>
            <p className="px-3 py-1.5 text-[11.5px] text-fg-3">Each column&apos;s width, as a share of the page (they always add up to 100%), and its alignment.</p>
            {columns.map((c) => {
              const own = draft?.cols?.[c.key];
              const printed = Math.round(((own?.pct ?? c.pct) * 100) / sum);
              return (
                <div key={c.key} className="grid grid-cols-1 items-center gap-x-3 gap-y-1 px-3 py-2 sm:grid-cols-[200px_1fr_auto_110px]">
                  <span className="text-[12.5px] font-semibold text-fg">{c.label}</span>
                  <input
                    type="range"
                    min={L.colPct.min}
                    max={L.colPct.max}
                    step={L.colPct.step}
                    value={own?.pct ?? Math.round(c.pct)}
                    onChange={(e) => setCol(c.key, "pct", Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-[#06408c]"
                    aria-label={`${c.label} width`}
                  />
                  <AlignButtons label={c.label} value={own?.align} auto={c.align} onChange={(a) => setCol(c.key, "align", a, true)} />
                  <span className="flex items-center justify-end gap-2">
                    <span className={`text-[12px] tabular-nums ${own?.pct === undefined ? "text-fg-3" : "font-semibold text-fg"}`}>{printed}%</span>
                    <button
                      type="button"
                      className={`${linkBtn} text-fg-3 hover:text-accent`}
                      disabled={!own}
                      onClick={() => {
                        const cols = { ...(draft?.cols ?? {}) };
                        delete cols[c.key];
                        set("cols", Object.keys(cols).length ? cols : undefined, true);
                      }}
                    >
                      Reset
                    </button>
                  </span>
                </div>
              );
            })}
          </>
        ) : (
          <>
            {/* Tags per set (user, 2026-12-29): each set of tags on a page of its own. */}
            <div className="grid grid-cols-1 items-center gap-x-3 gap-y-1 px-3 py-2 sm:grid-cols-[200px_1fr_110px]">
              <span className="text-[12.5px] font-semibold text-fg" title="Each set of tags prints as its own table, on a page of its own, with the letterhead and header again.">
                Tags per set
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <select
                  className="h-8 rounded-md border border-line bg-paper px-2 text-[12.5px] text-fg outline-none focus:border-accent focus:ring-2 focus:ring-accent-soft"
                  value={draft?.tagsPerSet ?? ""}
                  onChange={(e) => set("tagsPerSet", e.target.value ? Number(e.target.value) : undefined, true)}
                  aria-label="Tags per set"
                >
                  <option value="">All tags</option>
                  {Array.from({ length: L.tagsPerSet.max - L.tagsPerSet.min + 1 }, (_, i) => L.tagsPerSet.min + i).map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
                {tagCount !== undefined && (
                  <span className="text-[11.5px] text-fg-3">
                    {(() => {
                      const sets = tagSets(tagCount, draft);
                      return sets.length > 1
                        ? `${tagCount} tags → ${sets.length} sets (${sets.map(([a, b]) => b - a).join(", ")})`
                        : `${tagCount} tag${tagCount === 1 ? "" : "s"} in one set`;
                    })()}
                  </span>
                )}
              </span>
              <span className="flex items-center justify-end">
                <button
                  type="button"
                  className={`${linkBtn} text-fg-3 hover:text-accent`}
                  disabled={draft?.tagsPerSet === undefined}
                  onClick={() => set("tagsPerSet", undefined, true)}
                >
                  Reset
                </button>
              </span>
            </div>
            <SliderRow
              label="Parameter column width"
              hint="The first column (the row names); the tag columns share the rest equally."
              value={draft?.labelPct}
              auto={labelAuto}
              range={L.labelPct}
              unit="%"
              onChange={(v) => set("labelPct", v)}
            />
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-2">
              <span className="flex items-center gap-2">
                <span className="text-[12.5px] font-semibold text-fg">Parameter column text</span>
                <AlignButtons label="Parameter column" value={draft?.labelAlign} auto="left" onChange={(a) => set("labelAlign", a, true)} />
              </span>
              <span className="flex items-center gap-2">
                <span className="text-[12.5px] font-semibold text-fg">Tag columns text</span>
                <AlignButtons label="Tag columns" value={draft?.valueAlign} auto="center" onChange={(a) => set("valueAlign", a, true)} />
              </span>
            </div>
          </>
        )}
        <SliderRow
          label="Header blocks split"
          hint="The left block's share (Client / Enquiry No.); the right one (Version / Quotation No.) has the rest."
          value={draft?.headerPct}
          auto={L.headerPct.auto}
          range={L.headerPct}
          unit="% left"
          onChange={(v) => set("headerPct", v)}
        />
        <SliderRow label="Text size" value={draft?.fontPt} auto={L.fontPt.auto} range={L.fontPt} unit=" pt" onChange={(v) => set("fontPt", v)} />
        <SliderRow label="Row spacing" hint="Space above and below each row's text." value={draft?.padPx} auto={L.padPx.auto} range={L.padPx} unit=" px" onChange={(v) => set("padPx", v)} />
      </div>
    </section>
  );
}
