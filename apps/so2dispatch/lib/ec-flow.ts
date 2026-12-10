import "server-only";
// The dashboards' flow EC by EC: where each EC stands, from its own planning,
// assembly and packing. What the SO as a whole is at — cancelled, held, or
// with Dispatch — every EC of it is at too: Dispatch works on the SO.

import { query } from "@/lib/db";
import { ASSEMBLY_STATE_SQL } from "@/lib/orders";
import type { Bucket } from "@/lib/spare-dashboard";

/** The SO's stages its ECs all share: closed, held, or at Dispatch. */
const SO_WIDE = ["Cancelled / Diverted", "On hold", "Dispatch hold", "Fully dispatch", "LOT dispatch", "LOT dispatch - Pending", "Pending"];

type EcFacts = {
  order_id: string;
  qty: number;
  plan: string | null;
  asm: string | null;
  ready: number;
  has_lots: boolean;
  assembled: number;
  packed: number;
};

/** A Spare EC's own stage: its planning status, then its packing. */
function spareEcStage(e: EcFacts): string {
  if (e.asm === "Fully packed") return "Fully packed";
  const plan = (e.plan ?? "").trim();
  if (plan === "Fully ready") return "Fully ready, not packed";
  if (plan === "Partial ready") return "Partial ready";
  if (plan === "Hold") return "Planning hold";
  if (plan === "In plan") return "In plan";
  return "Date awaited";
}

/** A pump EC's own stage: how much of it is packed, assembled, ready — against its quantity. */
function pumpEcStage(e: EcFacts): string {
  const q = e.qty;
  if (q > 0 && e.packed >= q) return "Fully packed";
  if (e.packed > 0) return "Partially packed";
  if (q > 0 && e.assembled >= q) return "Assembled, not packed";
  if (e.assembled > 0) return "Partial assembled";
  if (q > 0 && e.ready >= q) return "Fully ready, not assembled";
  if (e.ready > 0) return "Partial ready";
  // Nothing ready and the SO on Planning's Hold.
  if ((e.plan ?? "").trim() === "Hold") return "Planning hold";
  if (e.has_lots || (e.plan ?? "").trim() === "In plan") return "In plan";
  return "Date awaited";
}

/**
 * The flow's stages counted in ECs (and their quantity as the value): each
 * EC of the SOs given — a Pump SO's pump ECs — at its own stage, or at its
 * SO's when the SO is closed, held or at Dispatch.
 */
export async function ecFlowStages(sos: { id: string; stage: string }[], kind: "spare" | "pump", stages: readonly string[]): Promise<Bucket[]> {
  const out = new Map<string, { count: number; value: number }>(stages.map((s) => [s, { count: 0, value: 0 }]));
  if (sos.length) {
    const soStage = new Map(sos.map((s) => [s.id, s.stage]));
    const r = await query<EcFacts>(
      `SELECT it.order_id::text AS order_id, COALESCE(it.quantity, 0)::int AS qty,
              COALESCE(NULLIF(pl.actual_spare_status, ''), NULLIF(pl.actual_pump_status, ''), NULLIF(pl.planning_status, '')) AS plan,
              ${ASSEMBLY_STATE_SQL("it")} AS asm,
              (SELECT COALESCE(sum(rl.qty), 0)::int FROM order_ready_lots rl
                WHERE rl.item_id = it.id AND COALESCE(rl.status, '') NOT IN ('In plan', 'Hold')) AS ready,
              EXISTS (SELECT 1 FROM order_ready_lots rl WHERE rl.item_id = it.id) AS has_lots,
              (SELECT COALESCE(sum(la.qty), 0)::int FROM order_lot_assembly la
                WHERE la.item_id = it.id AND la.assembled_date IS NOT NULL) AS assembled,
              (SELECT COALESCE(sum(rl.qty), 0)::int FROM order_ready_lots rl
                WHERE rl.item_id = it.id AND rl.packed_date IS NOT NULL) AS packed
         FROM order_items it
         LEFT JOIN order_planning pl ON pl.item_id = it.id
        WHERE it.order_id = ANY($1::uuid[])
          ${kind === "pump" ? "AND it.item_type IN ('Pump', 'ROLB')" : ""}`,
      [sos.map((s) => s.id)]
    );
    for (const e of r.rows) {
      const so = soStage.get(e.order_id) ?? "";
      const stage = SO_WIDE.includes(so) ? so : kind === "pump" ? pumpEcStage(e) : spareEcStage(e);
      const b = out.get(stage) ?? { count: 0, value: 0 };
      b.count++;
      b.value += Number(e.qty) || 0;
      out.set(stage, b);
    }
  }
  return [...out.entries()].map(([label, b]) => ({ label, count: b.count, value: b.value }));
}
