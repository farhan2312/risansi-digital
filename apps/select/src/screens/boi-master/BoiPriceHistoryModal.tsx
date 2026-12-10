"use client";

import { useEffect, useState } from "react";

import { BOI_PRICE_ITEMS, type BoiPriceField, type BoiPriceItem } from "../../lib/boi-prices";
import { getBoiPriceHistory, type BoiPriceHistoryRow } from "../../services/boiMasterService";
import Spinner from "../../components/ui/Spinner";
import PriceTrendChart, { PricePct, dotDate, money, pctChange } from "../../components/ui/PriceTrendChart";
import { Button } from "@/components/shadcn/button";
import { Alert } from "@/components/shadcn/field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";

const TH = "border-b border-border bg-muted px-3 py-2 text-left text-[11px] font-medium tracking-wide whitespace-nowrap text-muted-foreground uppercase";
const TD = "px-3 py-2 align-middle";
const NUM = `${TD} font-mono tabular-nums text-foreground text-right`;

const SOURCE: Record<string, string> = {
  initial: "Price list on record",
  "price-update": "Update prices",
  edit: "Edited",
  "new-row": "Row added",
};

/** A price field's value as shown: "66.5%" for a discount, ₹ amounts otherwise. */
export const boiFieldText = (f: BoiPriceField, v: string | number | null | undefined): string => {
  if (v === null || v === undefined || v === "") return "—";
  return f.kind === "pct" ? `${Number(v)}%` : money(v);
};

/** BOI Master → History: every price list this BOI row has had, and the trend. */
export default function BoiPriceHistoryModal({
  item,
  row,
  onClose,
}: {
  item: BoiPriceItem;
  row: Record<string, unknown> & { id: string };
  onClose: () => void;
}) {
  const def = BOI_PRICE_ITEMS[item];
  const [history, setHistory] = useState<BoiPriceHistoryRow[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getBoiPriceHistory(item, row.id)
      .then((h) => !cancelled && setHistory(h))
      .catch(() => !cancelled && setError("Couldn't load the price history."));
    return () => {
      cancelled = true;
    };
  }, [item, row.id]);

  const main = def.series[0];
  const first = history?.[0];
  const last = history?.[history.length - 1];
  const overall = history && history.length > 1 ? pctChange(main.value(last!.prices), main.value(first!.prices)) : null;
  // VFD: the net price is worked out, so it gets its own column.
  const derived = item === "vfd" ? main : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            Price history · {def.label(row)}
          </DialogTitle>
          <DialogDescription>
            Every price list this {def.title} row has had. The newest is the current price the Commercial Summary suggests.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error && <Alert>{error}</Alert>}
          {!history && !error && (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          )}
          {history && history.length === 0 && <p className="text-[13px] text-muted-foreground">No price recorded for this row yet.</p>}
          {history && history.length > 0 && (
            <>
              {history.length > 1 ? (
                <div className="rounded-lg border border-border p-3">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
                    <span className="flex flex-wrap gap-3">
                      {def.series.map((s, i) => (
                        <span key={s.label}>
                          <span
                            className={`mr-1 inline-block w-4 align-middle ${i === 0 ? "h-0.5 bg-primary" : "border-t-2 border-dashed border-muted-foreground"}`}
                          />{" "}
                          {s.label}
                        </span>
                      ))}
                    </span>
                    <span>
                      {main.label} since {dotDate(first!.effectiveDate, "the first list")}: <PricePct v={overall} />
                    </span>
                  </div>
                  <PriceTrendChart
                    points={history.map((h) => ({ id: h.id, date: h.effectiveDate, values: def.series.map((s) => s.value(h.prices)) }))}
                  />
                </div>
              ) : (
                <p className="text-[12.5px] text-muted-foreground">Only one price list so far. The trend shows here after the next price update.</p>
              )}
              <div className="overflow-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr>
                      <th className={TH}>Effective date</th>
                      {def.fields.map((f) => (
                        <th key={f.key} className={`${TH} text-right`}>
                          {f.label}
                        </th>
                      ))}
                      {derived && <th className={`${TH} text-right`}>{derived.label}</th>}
                      <th className={`${TH} text-right`}>Change</th>
                      <th className={TH}>Entered by</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {[...history].reverse().map((h, i, arr) => (
                      <tr key={h.id} className={i === 0 ? "bg-muted/40" : undefined}>
                        <td className={`${TD} font-mono`}>
                          {dotDate(h.effectiveDate, "Undated")}
                          {i === 0 && (
                            <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-primary">Current</span>
                          )}
                        </td>
                        {def.fields.map((f) => (
                          <td key={f.key} className={NUM}>
                            {boiFieldText(f, h.prices[f.key])}
                          </td>
                        ))}
                        {derived && <td className={`${NUM} font-semibold`}>{money(derived.value(h.prices))}</td>}
                        <td className={`${TD} text-right`}>
                          <PricePct v={arr[i + 1] ? pctChange(main.value(h.prices), main.value(arr[i + 1].prices)) : null} />
                        </td>
                        <td className={`${TD} text-muted-foreground`}>
                          {SOURCE[h.source ?? ""] ?? h.source ?? "—"}
                          {h.source !== "initial" && h.createdAt ? ` · ${dotDate(h.createdAt)}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
