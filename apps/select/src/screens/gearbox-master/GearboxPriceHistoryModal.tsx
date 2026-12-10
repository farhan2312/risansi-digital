"use client";

import { useEffect, useState } from "react";

import {
  getGearboxPriceHistory,
  type GearboxMasterRow,
  type GearboxPriceHistoryRow,
  type GearboxTableKey,
} from "../../services/gearboxMasterService";
import Spinner from "../../components/ui/Spinner";
import PriceTrendChart, { PricePct, dotDate, money, pctChange } from "../../components/ui/PriceTrendChart";
import { Button } from "@/components/shadcn/button";
import { Alert } from "@/components/shadcn/field";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/shadcn/dialog";

const TH = "border-b border-border bg-muted px-3 py-2 text-left text-[11px] font-medium tracking-wide whitespace-nowrap text-muted-foreground uppercase";
const TD = "px-3 py-2 align-middle";
const NUM = `${TD} font-mono tabular-nums text-foreground text-right`;

export const GEARBOX_LABELS: Record<GearboxTableKey, string> = { pbl: "PBL", ptl: "PTL", "top-gear": "Top Gear" };

const SOURCE: Record<string, string> = {
  initial: "Rate on record",
  "price-update": "Update prices",
  edit: "Edited",
  "new-gearbox": "Row added",
};

/** Gearbox Master → History: every rate this gearbox row has had, and the trend. */
export default function GearboxPriceHistoryModal({
  table,
  row,
  onClose,
}: {
  table: GearboxTableKey;
  row: GearboxMasterRow;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<GearboxPriceHistoryRow[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getGearboxPriceHistory(table, row.id)
      .then((h) => !cancelled && setHistory(h))
      .catch(() => !cancelled && setError("Couldn't load the rate history."));
    return () => {
      cancelled = true;
    };
  }, [table, row.id]);

  const first = history?.[0];
  const last = history?.[history.length - 1];
  const overall = history && history.length > 1 ? pctChange(last!.ratePerNos, first!.ratePerNos) : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>
            Rate history · {GEARBOX_LABELS[table]} {row.model} @ {Number(row.outputRpm)} RPM
            {row.powerRatingKw !== null ? ` · ${Number(row.powerRatingKw)} kW` : ""}
          </DialogTitle>
          <DialogDescription>Every rate this gearbox row has had. The newest is the current rate used for selection.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {error && <Alert>{error}</Alert>}
          {!history && !error && (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          )}
          {history && history.length === 0 && <p className="text-[13px] text-muted-foreground">No rate recorded for this row yet.</p>}
          {history && history.length > 0 && (
            <>
              {history.length > 1 ? (
                <div className="rounded-lg border border-border p-3">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
                    <span>
                      <span className="mr-1 inline-block h-0.5 w-4 bg-primary align-middle" /> Rate per Nos.
                    </span>
                    <span>
                      Since {dotDate(first!.effectiveDate, "the rate on record")}: <PricePct v={overall} />
                    </span>
                  </div>
                  <PriceTrendChart
                    points={history.map((h) => ({ id: h.id, date: h.effectiveDate, values: [h.ratePerNos === null ? null : Number(h.ratePerNos)] }))}
                  />
                </div>
              ) : (
                <p className="text-[12.5px] text-muted-foreground">
                  Only one rate so far. The trend shows here after the next price update.
                </p>
              )}
              <div className="overflow-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr>
                      <th className={TH}>Effective date</th>
                      <th className={`${TH} text-right`}>Rate per Nos.</th>
                      <th className={`${TH} text-right`}>Change</th>
                      <th className={TH}>Entered by</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {[...history].reverse().map((h, i, arr) => (
                      <tr key={h.id} className={i === 0 ? "bg-muted/40" : undefined}>
                        <td className={`${TD} font-mono`}>
                          {dotDate(h.effectiveDate, "On record")}
                          {i === 0 && (
                            <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-primary">Current</span>
                          )}
                        </td>
                        <td className={NUM}>{money(h.ratePerNos)}</td>
                        <td className={`${TD} text-right`}>
                          <PricePct v={pctChange(h.ratePerNos, arr[i + 1]?.ratePerNos)} />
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
