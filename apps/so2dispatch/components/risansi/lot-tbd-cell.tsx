import { tbdDay, tbdLineLate, tbdLines, tbdToday } from "@/lib/lot-tbd";

/**
 * The To Be Dispatch Date column of every department: a lot a line (red once
 * past its date; a lot gone out greyed), one date when all share it, or the
 * SO's own when it has no lots.
 */
export function LotTbdCell({ lots, so }: { lots: unknown; so: unknown }) {
  const today = tbdToday();
  const lines = tbdLines(lots, so);
  if (lines.every((l) => !l.d)) return <span className="text-muted">—</span>;
  return (
    <span className="flex flex-col gap-0.5 whitespace-nowrap">
      {lines.map((l, i) => (
        <span
          key={l.label ?? i}
          className={l.gone ? "text-muted line-through" : tbdLineLate(l, today) ? "font-medium text-rose-700 dark:text-rose-300" : ""}
          title={l.gone ? "Dispatched" : undefined}
        >
          {l.label && <span className="mr-1 text-[11px] font-semibold text-muted">{l.label}</span>}
          {tbdDay(l.d) || "—"}
        </span>
      ))}
    </span>
  );
}
