"use client";

import { useEffect, useState } from "react";

import { getMotorPriceHistory, type MotorMasterRow, type MotorPriceHistoryRow } from "../../services/motorMasterService";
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
  "new-motor": "Motor added",
};

const change = pctChange;
const Pct = PricePct;

/** Final (solid) and LP (dashed) price per list, oldest to newest. */
const TrendChart = ({ rows }: { rows: MotorPriceHistoryRow[] }) => (
  <PriceTrendChart
    points={rows.map((r) => ({
      id: r.id,
      date: r.effectiveDate,
      values: [r.finalPrice === null ? null : Number(r.finalPrice), r.lpPrice === null ? null : Number(r.lpPrice)],
    }))}
  />
);

/** Motor Master → History: every price list this motor has had, and the trend. */
export default function MotorPriceHistoryModal({ row, onClose }: { row: MotorMasterRow; onClose: () => void }) {
  const [history, setHistory] = useState<MotorPriceHistoryRow[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getMotorPriceHistory(row.id)
      .then((h) => !cancelled && setHistory(h))
      .catch(() => !cancelled && setError("Couldn't load the price history."));
    return () => {
      cancelled = true;
    };
  }, [row.id]);

  const first = history?.[0];
  const last = history?.[history.length - 1];
  const overall = history && history.length > 1 ? change(last!.finalPrice, first!.finalPrice) : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            Price history · {row.brand ?? "—"} {row.motorKw === null ? "" : `${Number(row.motorKw)} kW`} {row.motorRpm ?? ""} RPM{" "}
            {row.motorType ?? ""} {row.frameSize ?? ""}
          </DialogTitle>
          <DialogDescription>Every price list this motor has had. The newest is the current price used for selection.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error && <Alert>{error}</Alert>}
          {!history && !error && (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          )}
          {history && history.length === 0 && <p className="text-[13px] text-muted-foreground">No price recorded for this motor yet.</p>}
          {history && history.length > 0 && (
            <>
              {history.length > 1 ? (
                <div className="rounded-lg border border-border p-3">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
                    <span>
                      <span className="mr-1 inline-block h-0.5 w-4 bg-primary align-middle" /> Final price
                      <span className="mr-1 ml-3 inline-block h-0 w-4 border-t border-dashed border-muted-foreground align-middle" /> LP price
                    </span>
                    <span>
                      Final price since {dotDate(first!.effectiveDate)}: <Pct v={overall} />
                    </span>
                  </div>
                  <TrendChart rows={history} />
                </div>
              ) : (
                <p className="text-[12.5px] text-muted-foreground">
                  Only one price list so far. The trend shows here after the next price update.
                </p>
              )}
              <div className="overflow-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr>
                      <th className={TH}>Effective date</th>
                      <th className={`${TH} text-right`}>LP price</th>
                      <th className={`${TH} text-right`}>Final price</th>
                      <th className={`${TH} text-right`}>Final change</th>
                      <th className={TH}>Entered by</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {[...history].reverse().map((h, i, arr) => (
                      <tr key={h.id} className={i === 0 ? "bg-muted/40" : undefined}>
                        <td className={`${TD} font-mono`}>
                          {dotDate(h.effectiveDate)}
                          {i === 0 && <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-sans font-medium text-primary">Current</span>}
                        </td>
                        <td className={NUM}>{money(h.lpPrice)}</td>
                        <td className={NUM}>{money(h.finalPrice)}</td>
                        <td className={`${TD} text-right`}>
                          <Pct v={change(h.finalPrice, arr[i + 1]?.finalPrice)} />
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
