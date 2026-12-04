"use client";

import { boiInHand } from "@/lib/dept-view";
import { BoiStatusTag, boiName } from "./boi-detail-modal";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

function shortDay(v: unknown): string {
  const s = String(v ?? "").slice(0, 10);
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" });
}

/**
 * An EC's bought-out items, one aligned line each: item, qty, where it
 * stands, and its day — received on, or (until in) the day Purchase expects
 * it, red once past. `onOpen` opens one in full (BoiDetailModal).
 */
export function BoiItemsCell({ items, onOpen }: { items: unknown; onOpen: (item: Row) => void }) {
  const list = Array.isArray(items) ? (items as Row[]) : [];
  if (list.length === 0) return <span className="text-xs text-muted">—</span>;
  const today = new Date().toLocaleDateString("en-CA");
  return (
    <span className="grid grid-cols-[6.5rem_2.25rem_6.75rem_5.75rem] gap-y-1">
      {list.map((b) => {
        const inHand = boiInHand(b);
        const date = str(inHand ? b.receipt_date : b.expected_receipt_date).slice(0, 10);
        const late = !inHand && !!date && date < today;
        return (
          <button
            key={str(b.id)}
            type="button"
            onClick={() => onOpen(b)}
            title={`Open ${boiName(b)}`}
            className="col-span-4 grid grid-cols-subgrid items-center rounded-md px-1 py-0.5 text-left text-xs hover:bg-primary/5"
          >
            <span className="truncate font-medium text-foreground">{boiName(b)}</span>
            <span className="tabular-nums text-muted">{str(b.boi_qty) ? `×${str(b.boi_qty)}` : ""}</span>
            <span>{<BoiStatusTag item={b} small />}</span>
            <span
              title={inHand ? "Received on" : "Vendor expected date"}
              className={`whitespace-nowrap tabular-nums ${
                inHand ? "text-emerald-700 dark:text-emerald-400" : late ? "font-semibold text-rose-600" : "text-muted"
              }`}
            >
              {date ? `${inHand ? "Rcvd" : "Exp"} ${shortDay(date)}` : ""}
            </span>
          </button>
        );
      })}
    </span>
  );
}
