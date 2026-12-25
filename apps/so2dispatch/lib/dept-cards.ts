// The department pages' summary cards (Drawing, Purchase, Quality and
// Assembly & Packing's Pump view), shared with the Orders page's department
// board so both count exactly the same. Plain module.

import { alignmentTatCards, deptKpiCards, packedUndispatchedSql, packingTatCards, slipNoPictureCard, totalHoldCard } from "@/lib/orders";
import { DEPT_VIEWS, orderOpenSql, spareEcSql } from "@/lib/dept-view";
import { HOLD_BY, HOLD_BY_LABEL, holdBySql } from "@/lib/dept-status";
import { toneFor, type KpiCardDef } from "@/lib/kpis";
import { CURVE_STATUSES, drawingFilterSql, ecStatusCountSql, GAD_STATUSES, NOT_REQUIRED, PART_STATUSES, SO_STATES } from "@/lib/drawing-filter";
import { BOI_STATUSES, PURCHASE_STATES, boiCountSql, ecCountSql, purchaseFilterSql } from "@/lib/purchase-filter";
import { QC_EC_STATUSES, QC_PUMP_STATUSES, QC_SO_STATES, qcEcCountSql, qcFilterSql, qcOverdueEcCountSql, qcPumpQtySql, qcTatLotCountSql } from "@/lib/qc-filter";
import { QC_AWAITING, QC_PARTIAL, QC_SUBMITTED } from "@/lib/qc-docs";
import { SO_ASSEMBLY_STATUSES, SO_PACKING_STATUSES, assembledSplit, soStageStatusSql } from "@/lib/assembly";

/** Central Visibility holds the SO (alias o): its cards say how many, the hold a badge. */
const CV_HELD = "COALESCE(o.clearance_status, '') = 'Hold'";
const none = { so: [] as string[], ec: [] as string[], item: [] as string[], boi: [] as string[], vendor: [] as string[] };

/** Its open SOs on each kind of hold: Central Visibility's, Accounts' and Dispatch's. */
const holdCards = (clear: Record<string, string | null>, group: string): KpiCardDef[] =>
  HOLD_BY.map((by) => ({
    key: `hold:${by}`,
    label: HOLD_BY_LABEL[by],
    group,
    sql: `${holdBySql(by)} AND ${orderOpenSql("o")}`,
    params: { ...clear, hold: by },
    tone: "danger",
  }));

export function drawingCards(): KpiCardDef[] {
  const clear = { drg_so: null, drg_gad: null, drg_pc: null, drg_part: null, drg_ver: null, overdue: null, hold: null } as Record<string, string | null>;
  const none = { so: [] as string[], gad: [] as string[], curve: [] as string[], part: [] as string[] };
  const overdue = deptKpiCards("drawing").find((c) => c.key === "overdue");
  return [
    { key: "all", label: "All SOs", group: "SO", sql: null, params: { ...clear }, tone: "neutral" },
    // Every EC of those SOs Drawing works on (not a Spare's): a figure, not a filter.
    {
      key: "ecs",
      label: "All ECs",
      group: "SO",
      sql: null,
      params: {},
      tone: "neutral",
      measure: `(SELECT count(*) FROM order_items s WHERE s.order_id = o.id AND NOT (${spareEcSql("s", "o")}))`,
    },
    ...SO_STATES.map((st) => ({
      key: `so:${st}`,
      label: `SO ${st}`,
      group: "SO",
      sql: drawingFilterSql({ ...none, so: [st] }),
      params: { ...clear, drg_so: st },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HELD,
      tone: st === "Closed" ? ("done" as const) : ("pending" as const),
    })),
    ...(overdue ? [{ ...overdue, group: "SO", params: { ...clear, overdue: "1" } }] : []),
    // Its open SOs on each kind of hold: CV's, Accounts' and Dispatch's.
    ...holdCards(clear, "SO"),
    ...GAD_STATUSES.map((st) => ({
      key: `gad:${st}`,
      label: `GAD & Base Plate ${st}`,
      group: "GAD & Base Plate",
      sql: drawingFilterSql({ ...none, gad: [st] }),
      params: { ...clear, drg_gad: st },
      // Beside the SOs: how many of their ECs stand there.
      also: { label: "ECs", measure: ecStatusCountSql("gad", st) },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HELD,
      tone: toneFor(st),
    })),
    ...CURVE_STATUSES.filter((st) => st !== NOT_REQUIRED).map((st) => ({
      key: `pc:${st}`,
      label: `Curve ${st}`,
      group: "Performance Curve",
      sql: drawingFilterSql({ ...none, curve: [st] }),
      params: { ...clear, drg_pc: st },
      also: { label: "ECs", measure: ecStatusCountSql("curve", st) },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HELD,
      tone: toneFor(st),
    })),
    ...PART_STATUSES.filter((st) => st !== NOT_REQUIRED).map((st) => ({
      key: `part:${st}`,
      label: `Part ${st}`,
      group: "Part Drawing",
      sql: drawingFilterSql({ ...none, part: [st] }),
      params: { ...clear, drg_part: st },
      also: { label: "ECs", measure: ecStatusCountSql("part", st) },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HELD,
      tone: toneFor(st),
    })),
  ];
}

export function purchaseCards(purchaseFilter: { vendor: string[]; item: string[] } = { vendor: [], item: [] }): KpiCardDef[] {
  const clear = { pur_so: null, pur_ec: null, pur_boi: null, overdue: null, hold: null, dstatus: null } as Record<string, string | null>;
  const overdue = deptKpiCards("purchase", [], DEPT_VIEWS.purchase.hasTarget).find((c) => c.key === "overdue");
  const tone = (st: string) => (st === "Closed" ? ("done" as const) : st === "Open" ? ("pending" as const) : ("neutral" as const));
  return [
    { key: "all", label: "All SOs", group: "SO", sql: null, params: { ...clear }, tone: "neutral" },
    ...PURCHASE_STATES.map((st) => ({
      key: `so:${st}`,
      label: `SO ${st}`,
      group: "SO",
      sql: purchaseFilterSql({ ...none, so: [st] }),
      params: { ...clear, pur_so: st },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HELD,
      tone: tone(st),
    })),
    ...(overdue ? [{ ...overdue, group: "SO", params: { ...clear, overdue: "1" } }] : []),
    // Its open SOs on each kind of hold: Central Visibility's, Accounts' and Dispatch's.
    ...holdCards(clear, "SO"),
    { key: "ecs", label: "ECs", group: "EC", sql: null, params: {}, tone: "neutral", measure: ecCountSql("o") },
    ...PURCHASE_STATES.map((st) => ({
      key: `ec:${st}`,
      label: `EC ${st}`,
      group: "EC",
      sql: null,
      params: { ...clear, pur_ec: st },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HELD,
      tone: tone(st),
      measure: ecCountSql("o", st),
    })),
    {
      key: "boi",
      label: "BOI items",
      group: "BOI",
      sql: null,
      params: {},
      tone: "neutral",
      measure: boiCountSql("o", null, purchaseFilter.vendor, purchaseFilter.item),
      // Their BOI qty added up, under the count.
      also: { label: "Qty", measure: boiCountSql("o", null, purchaseFilter.vendor, purchaseFilter.item, true), under: true },
    },
    ...BOI_STATUSES.map((st) => ({
      key: `boi:${st}`,
      label: st,
      group: "BOI",
      sql: null,
      params: { ...clear, pur_boi: st },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HELD,
      tone: toneFor(st),
      measure: boiCountSql("o", st, purchaseFilter.vendor, purchaseFilter.item),
      also: { label: "Qty", measure: boiCountSql("o", st, purchaseFilter.vendor, purchaseFilter.item, true), under: true },
    })),
  ];
}

/** What each Quality status means, under its card. */
const QC_STATUS_NOTE: Record<string, string> = {
  [QC_AWAITING]: "Not aligned yet",
  Pending: "Aligned, no docs in",
  [QC_PARTIAL]: "Some docs in",
  [QC_SUBMITTED]: "All docs in",
};

/**
 * Quality's cards: its SOs Open and Closed and on each hold; then its ECs by
 * status — Awaiting alignment, Pending, Partially submitted, Fully submitted
 * — each a count of ECs that filters to them; then its pumps, lot by lot, the
 * same way. Overdue is no status: a card of its own counts the Pending and
 * Partially submitted past the 24 hours.
 */
export function qcCards(): KpiCardDef[] {
  const clear = { qc_so: null, qc_ec: null, qc_due: null, qc_pump: null, qc_late: null, qc_tat: null, overdue: null, hold: null, dstatus: null } as Record<string, string | null>;
  // "Partially submitted" reads part-way, not done.
  const ecTone = (st: string) => (st === QC_PARTIAL ? ("part" as const) : toneFor(st));
  return [
    { key: "all", label: "All SOs", group: "SO", sql: null, params: { ...clear }, tone: "neutral" },
    ...QC_SO_STATES.map((st) => ({
      key: `so:${st}`,
      label: `SO ${st}`,
      group: "SO",
      sql: qcFilterSql({ so: [st], ec: [], asm: [] }),
      params: { ...clear, qc_so: st },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HELD,
      tone: st === "Closed" ? ("done" as const) : ("pending" as const),
    })),
    // Its SOs on each hold, so a held one can wait its turn.
    ...holdCards(clear, "SO"),
    { key: "ecs", label: "ECs", group: "EC status", sql: null, params: {}, tone: "neutral", measure: qcEcCountSql("o"), note: "All ECs" },
    ...QC_EC_STATUSES.map((st) => ({
      key: `ec:${st}`,
      label: st,
      group: "EC status",
      sql: null,
      params: { ...clear, qc_ec: st },
      // How many of them Central Visibility holds (a badge: they count here).
      held: CV_HELD,
      tone: ecTone(st),
      measure: qcEcCountSql("o", st),
      note: QC_STATUS_NOTE[st],
    })),
    // Pending or Partially submitted past the 24 hours: a flag, not a status.
    {
      key: "ec:late",
      label: "Overdue",
      group: "EC status",
      sql: null,
      params: { ...clear, qc_late: "1" },
      held: CV_HELD,
      tone: "danger",
      measure: qcOverdueEcCountSql("o"),
      note: "Pending / partial, past 24 h",
    },
    // The same, pump by pump: a pump EC's lots as they stand.
    { key: "pumps", label: "Pumps", group: "Pump status", sql: null, params: {}, tone: "neutral", measure: qcPumpQtySql("o"), note: "All pumps" },
    ...QC_PUMP_STATUSES.map((st) => ({
      key: `pump:${st}`,
      label: st,
      group: "Pump status",
      sql: null,
      params: { ...clear, qc_pump: st },
      held: CV_HELD,
      tone: ecTone(st),
      measure: qcPumpQtySql("o", st),
      note: QC_STATUS_NOTE[st],
    })),
    {
      key: "pump:late",
      label: "Overdue",
      group: "Pump status",
      sql: null,
      params: { ...clear, qc_late: "pumps" },
      held: CV_HELD,
      tone: "danger",
      measure: qcPumpQtySql("o", "late"),
      note: "Pending / partial, past 24 h",
    },
    // Its 24-hour TAT, lot by lot: aligned to documents in. Past 24h, not in, are the Overdue lots.
    {
      key: "qtat:running",
      label: "Aligned, within 24h",
      group: "Quality TAT (24h)",
      sql: null,
      params: { ...clear, qc_tat: "running" },
      held: CV_HELD,
      tone: "pending",
      measure: qcTatLotCountSql("running"),
      note: "Lots, documents not in",
    },
    {
      key: "qtat:pending_late",
      label: "Aligned, past 24h",
      group: "Quality TAT (24h)",
      sql: null,
      params: { ...clear, qc_tat: "pending_late" },
      held: CV_HELD,
      tone: "danger",
      measure: qcTatLotCountSql("pending_late"),
      note: "Lots, documents not in",
    },
    {
      key: "qtat:sent_late",
      label: "Submitted after 24h",
      group: "Quality TAT (24h)",
      sql: null,
      params: { ...clear, qc_tat: "sent_late" },
      held: CV_HELD,
      tone: "part",
      measure: qcTatLotCountSql("sent_late"),
      note: "Lots, documents in late",
    },
  ];
}

/** `stage`: the Assembly page's cards (assembly statuses) or the Packing page's (packing); both when not given. */
export function assemblyPumpCards(stage?: "assembly" | "packing"): KpiCardDef[] {
  const clear = { asm: null, pkg: null, dstatus: null, overdue: null, hold: null, pkd: null, ...(stage === "packing" ? { ptat: null } : {}), ...(stage === "assembly" ? { atat: null } : { nopic: null }) } as Record<string, string | null>;
  const pumpQty =
    "(SELECT COALESCE(sum(s.quantity), 0) FROM order_items s WHERE s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB'))";
  const cards: KpiCardDef[] = [
    { key: "all", label: "All SOs", sql: null, params: { ...clear }, tone: "neutral" },
    // How many pump ECs those SOs hold: a figure, not a filter.
    {
      key: "ecs",
      label: "ECs",
      sql: null,
      params: {},
      tone: "neutral",
      measure: "(SELECT count(*) FROM order_items s WHERE s.order_id = o.id AND s.item_type IN ('Pump', 'ROLB'))",
    },
    ...(stage === "packing" ? [] : SO_ASSEMBLY_STATUSES).map((st) => ({
      key: `a:${st}`,
      label: st,
      sql: `${soStageStatusSql("assembly", "o")} = '${st}'`,
      params: { ...clear, asm: st },
      tone: toneFor(st),
      // How many of them Central Visibility holds (a badge: they count here).
      held: "COALESCE(o.clearance_status, '') = 'Hold'",
      // Partial assembled: its pumps assembled, and still to assemble.
      ...(st === SO_ASSEMBLY_STATUSES[1] ? { split: assembledSplit("o") } : {}),
    })),
    // Assembly: of the Fully assembled, those with nothing packed yet.
    ...(stage === "packing"
      ? []
      : [{
          key: "a:full_unpacked",
          label: "Fully assembled, not packed",
          sql: `${soStageStatusSql("assembly", "o")} = 'Fully assembled' AND ${soStageStatusSql("packing", "o")} = 'Packing pending'`,
          params: { ...clear, asm: "Fully assembled", pkg: "Packing pending" },
          tone: "part" as const,
          held: "COALESCE(o.clearance_status, '') = 'Hold'",
        }]),
    ...(stage === "assembly" ? [] : SO_PACKING_STATUSES).map((st) => ({
      key: `p:${st}`,
      label: st,
      sql: `${soStageStatusSql("packing", "o")} = '${st}'`,
      params: { ...clear, pkg: st },
      tone: toneFor(st),
      held: "COALESCE(o.clearance_status, '') = 'Hold'",
    })),
    // Packing: of the Fully packed, those not Fully dispatch yet.
    ...(stage === "assembly"
      ? []
      : [{
          key: "pkd",
          label: "Fully packed, not dispatched",
          sql: `${soStageStatusSql("packing", "o")} = 'Fully packed' AND ${packedUndispatchedSql()}`,
          params: { ...clear, pkd: "1" },
          tone: "part" as const,
          held: "COALESCE(o.clearance_status, '') = 'Hold'",
        }]),
    // Packing: SOs with a packing slip (from 24 Dec) without its picture.
    ...(stage === "assembly" ? [] : [slipNoPictureCard(clear)]),
    // Its SOs on any hold.
    ...totalHoldCard("assembly", clear),
    // Packing: its 24-hour TAT, aligned to packed.
    ...(stage === "packing" ? packingTatCards(clear) : []),
    // Assembly: Alignment's TAT, by the To Be Dispatch Date − 1 working day.
    ...(stage === "assembly" ? alignmentTatCards(clear) : []),
  ];
  // Each SO card also counts the pumps on its SOs — as Planning's.
  return cards.map((c) => (c.measure ? c : { ...c, also: { label: "pumps", measure: pumpQty } }));
}
