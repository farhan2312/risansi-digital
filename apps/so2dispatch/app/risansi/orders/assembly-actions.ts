"use server";

import { revalidatePath } from "next/cache";
import { query, withTransaction } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { logAudit } from "@/lib/audit";
import { subjectForOrder } from "@/lib/audit-subject";
import { emitNotification } from "@/lib/notifications";
import { getOrderLabel, saveLotPacking, syncPumpPackedDate, unpackBlockedBySlip } from "@/lib/orders";
import { canEditSection } from "@/lib/roles";
import { PUMP_LIKE } from "@/lib/order-schema";
import {
  BASE_PLATE_STATUSES,
  LOT_PACKED,
  LOT_PACKING_PENDING,
  STAGE_WORDS,
  WOODEN_BOX_SOURCES,
  WOODEN_BOX_STATUSES,
  alignmentItemsOf,
  alignmentLotsOf,
  alignmentTatKept,
  alignmentTatMissing,
  lotToBeDispatch,
  alignmentNeeded,
  alignmentLotsSql,
  basePlateFromEcsSql,
  lotAssembly,
  lotStagesError,
  packingTatKept,
  packingTatMissing,
  pumpLotsFromEcs,
  soAlignmentFromLots,
  soStatuses,
  staleAssembly,
  type AsmEntry,
  type LotStages,
  woodenBoxFromPackingSql,
} from "@/lib/assembly";

export type AssemblyResult = { ok: true } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type EcLots = { id: string; ec_no: string | null; quantity: number | null; ready_lots: Record<string, unknown>[] };

async function soEcLots(orderId: string): Promise<EcLots[]> {
  const r = await query<EcLots>(
    `SELECT it.id, it.ec_no, it.quantity,
            COALESCE((SELECT jsonb_agg(to_jsonb(rl) || jsonb_build_object('asm', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', la.id, 'qty', la.qty,
                         'plan_date', la.plan_date, 'shift', la.shift, 'assembled_date', la.assembled_date) ORDER BY la.seq)
                       FROM order_lot_assembly la WHERE la.lot_row_id = rl.id), '[]'::jsonb)) ORDER BY rl.seq)
                        FROM order_ready_lots rl WHERE rl.item_id = it.id),
                     '[]'::jsonb) AS ready_lots
       FROM order_items it
      WHERE it.order_id = $1 AND it.item_type = ANY($2)
      ORDER BY it.seq`,
    [orderId, PUMP_LIKE]
  );
  return r.rows;
}

const statusesOf = (ecs: EcLots[]) =>
  soStatuses(
    ecs.map((e) => ({ id: e.id, quantity: Number(e.quantity ?? 0) || 0 })),
    pumpLotsFromEcs(ecs as unknown as Record<string, unknown>[])
  );

/**
 * Assembly & Packing on a pump SO's lots. Assembly, EC by EC: the entries
 * picking an EC of a lot and how many of it, on a day and shift, ticked
 * Assembled with the day — added, changed or removed as sent. Packing, lot
 * by lot once all of the lot is assembled: its day, shift, PDI and the day it
 * was packed, written to every EC's row of the lot.
 */
export async function saveLotStagesAction(orderId: string, lots: LotStages[], entries: AsmEntry[]): Promise<AssemblyResult> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditSection(user.role, "order_assembly_dispatch")) {
    return { ok: false, error: "Only Assembly & Packing can record assembly and packing." };
  }
  if (!UUID_RE.test(orderId)) return { ok: false, error: "SO not found." };
  const t = (v: unknown) => String(v ?? "").trim();
  const clean: LotStages[] = (Array.isArray(lots) ? lots : []).map((l) => ({
    n: Math.floor(Number(l.n)) || 0,
    asm_remarks: t(l.asm_remarks),
    packing_plan_date: t(l.packing_plan_date),
    packing_shift: t(l.packing_shift),
    pdi: t(l.pdi),
    // Whether it is aligned the server says (writeLotStages): always, but on a lot from before.
    final_alignment: "Yes",
    alignment_items: alignmentItemsOf(l.alignment_items).join(", "),
    alignment_plan_date: t(l.alignment_plan_date),
    alignment_date: t(l.alignment_date),
    // Actual Packing Pending is not packed, and a packed day is Packed.
    packed_date: t(l.pack_status) === LOT_PACKING_PENDING ? "" : t(l.packed_date),
    pack_status: t(l.pack_status) || (t(l.packed_date) ? LOT_PACKED : ""),
    pack_remarks: t(l.pack_remarks),
    packing_tat_reason: t(l.packing_tat_reason),
    packing_tat_remarks: t(l.packing_tat_remarks),
    alignment_tat_reason: t(l.alignment_tat_reason),
    alignment_tat_remarks: t(l.alignment_tat_remarks),
    recheck_ok: l.recheck_ok === true,
  }));
  const sent: AsmEntry[] = (Array.isArray(entries) ? entries : []).map((e) => ({
    id: UUID_RE.test(t(e.id)) ? t(e.id) : "",
    lot_row_id: t(e.lot_row_id),
    item_id: t(e.item_id),
    qty: Number(e.qty),
    plan_date: t(e.plan_date),
    shift: t(e.shift),
    assembled_date: t(e.assembled_date),
  }));
  return writeLotStages(user, orderId, clean, sent);
}

type Actor = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

/** saveLotStagesAction's work, the lots and entries as sent (cleaned). */
async function writeLotStages(user: Actor, orderId: string, clean: LotStages[], sent: AsmEntry[]): Promise<AssemblyResult> {
  try {
    const ecs = await soEcLots(orderId);
    const before = pumpLotsFromEcs(ecs as unknown as Record<string, unknown>[]);
    // Every pump lot is aligned: Yes, with what it covers and its days. A lot
    // from before (No, or packed with nothing said) keeps what it had until
    // its alignment is filled in — then it is Yes too.
    clean = clean.map((l) => {
      const b = before.find((x) => x.n === l.n);
      const filled = !!(l.alignment_items || l.alignment_plan_date || l.alignment_date);
      if (!b || alignmentNeeded(b) || filled) return { ...l, final_alignment: "Yes" };
      return { ...l, final_alignment: b.final_alignment };
    });
    const problem = lotStagesError(before, clean, sent);
    if (problem) return { ok: false, error: problem };
    // Packing's 24-hour TAT: a lot packed late (its day entered or changed) says why.
    const tatProblem = clean.map((l) => packingTatMissing(l, before.find((x) => x.n === l.n)?.packed_date ?? "")).find(Boolean);
    if (tatProblem) return { ok: false, error: tatProblem };
    clean = clean.map((l) => ({ ...l, ...packingTatKept(l) }));
    // Alignment's TAT: a lot aligned past its To Be Dispatch Date (its own, else the SO's) − 1 working day says why.
    const tbd =
      (await query<{ d: string | null }>(`SELECT to_char(final_dispatch_target_date, 'YYYY-MM-DD') AS d FROM orders WHERE id = $1`, [orderId])).rows[0]?.d ?? "";
    const alignProblem = clean
      .map((l) => {
        const b = before.find((x) => x.n === l.n);
        return l.final_alignment === "Yes" ? alignmentTatMissing(l, b?.alignment_date ?? "", lotToBeDispatch(b, tbd)) : null;
      })
      .find(Boolean);
    if (alignProblem) return { ok: false, error: alignProblem };
    clean = clean.map((l) => ({ ...l, ...alignmentTatKept(l, lotToBeDispatch(before.find((x) => x.n === l.n), tbd)) }));
    const blocked = await unpackBlockedBySlip(
      orderId,
      clean.filter((l) => !l.packed_date).flatMap((l) => ecs.flatMap((ec) => (ec.ready_lots[l.n - 1] ? [String(ec.ready_lots[l.n - 1].id)] : [])))
    );
    if (blocked) return { ok: false, error: blocked };
    const was = statusesOf(ecs);
    const actor = { id: user.id, role: user.role };
    const lotOf = (rowId: string) => before.find((l) => l.ecs.some((x) => x.row_id === rowId));
    const existing = new Map(before.flatMap((l) => l.entries).map((e) => [e.id, e]));
    if (sent.some((e) => e.id && !existing.has(e.id))) return { ok: false, error: "An assembly entry was changed elsewhere — reopen the lots." };

    // A plan's day or shift moved: kept in the plan history, as a lot's packing is.
    const history = (e: AsmEntry, prev: AsmEntry | null) =>
      query(
        `INSERT INTO order_packing_plan_history
           (item_id, lot_id, lot_no, plan_date, prev_plan_date, shift, prev_shift, changed_by, changed_by_role, stage)
         VALUES ($1, $2, $3, NULLIF($4, '')::date, NULLIF($5, '')::date, NULLIF($6, ''), NULLIF($7, ''), $8, $9, 'assembly')`,
        [e.item_id, e.lot_row_id, lotOf(e.lot_row_id)?.n ?? 0, e.plan_date, prev?.plan_date ?? "", e.shift, prev?.shift ?? "", user.id, user.role]
      );
    for (const e of sent) {
      const prev = e.id ? existing.get(e.id)! : null;
      if (prev) {
        await query(
          `UPDATE order_lot_assembly
              SET qty = $2, plan_date = NULLIF($3, '')::date, shift = NULLIF($4, ''),
                  assembled_date = NULLIF($5, '')::date, updated_at = now()
            WHERE id = $1`,
          [e.id, e.qty, e.plan_date, e.shift, e.assembled_date]
        );
        if (prev.plan_date !== e.plan_date || prev.shift !== e.shift) await history(e, prev);
      } else {
        await query(
          `INSERT INTO order_lot_assembly (lot_row_id, item_id, qty, plan_date, shift, assembled_date)
           VALUES ($1, $2, $3, NULLIF($4, '')::date, NULLIF($5, ''), NULLIF($6, '')::date)`,
          [e.lot_row_id, e.item_id, e.qty, e.plan_date, e.shift, e.assembled_date]
        );
        if (e.plan_date) await history(e, null);
      }
    }
    const kept = new Set(sent.map((e) => e.id).filter(Boolean));
    const gone = [...existing.keys()].filter((id) => !kept.has(id));
    if (gone.length) await query(`DELETE FROM order_lot_assembly WHERE id = ANY($1::uuid[])`, [gone]);

    // Each lot's summary on every EC's row of it: the next planned day and
    // shift, and its assembled day once all of it is.
    for (const l of before) {
      const asm = lotAssembly(l.ecs, sent.filter((e) => l.ecs.some((x) => x.row_id === e.lot_row_id)));
      const rows = l.ecs.map((x) => x.row_id).filter((id) => UUID_RE.test(id));
      if (rows.length === 0) continue;
      await query(
        `UPDATE order_ready_lots
            SET assembly_plan_date = NULLIF($2, '')::date, assembly_shift = NULLIF($3, ''), assembled_date = NULLIF($4, '')::date
          WHERE id = ANY($1::uuid[])`,
        [rows, asm.plan_date, asm.shift, asm.assembled_date]
      );
    }

    for (const ec of ecs) {
      const packing: { id: string; packed_date: string; packing_plan_date: string; packing_shift: string; pdi: string; recheck_ok?: boolean }[] = [];
      for (const l of clean) {
        const row = ec.ready_lots[l.n - 1];
        if (!row || !UUID_RE.test(String(row.id))) continue;
        packing.push({
          id: String(row.id),
          packed_date: l.packed_date,
          packing_plan_date: l.packing_plan_date,
          packing_shift: l.packing_shift,
          pdi: l.pdi,
          // Planning's change checked: the flag clears (as it does on a new packed day).
          recheck_ok: l.recheck_ok,
        });
        await query(
          `UPDATE order_ready_lots SET pump_packing_status = NULLIF($2, ''), packing_remarks = NULLIF($3, ''), assembly_remarks = NULLIF($4, ''), final_alignment = NULLIF($5, ''),
                  alignment_plan_date = NULLIF($6, '')::date, alignment_date = NULLIF($7, '')::date, alignment_items = NULLIF($8, ''),
                  packing_tat_reason = NULLIF($9, ''), packing_tat_remarks = NULLIF($10, ''),
                  alignment_tat_reason = NULLIF($11, ''), alignment_tat_remarks = NULLIF($12, '') WHERE id = $1`,
          [row.id, l.pack_status, l.pack_remarks, l.asm_remarks, l.final_alignment, l.alignment_plan_date, l.alignment_date, l.alignment_items,
            l.packing_tat_reason ?? "", l.packing_tat_remarks ?? "", l.alignment_tat_reason ?? "", l.alignment_tat_remarks ?? ""]
        );
      }
      // The packing columns go through the Spare's own path, so a moved
      // packing date joins the packing plan history as it does there.
      if (packing.length) await saveLotPacking(ec.id, packing, actor);
      // A pump EC is packed once all of it is, not when its lot is Fully ready.
      await syncPumpPackedDate(ec.id);
    }
    const now = statusesOf(await soEcLots(orderId));
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Assembly & packing",
      details: `Lots: ${now.assembly} · ${now.packing}`,
      subject: await subjectForOrder(orderId),
    });
    // Planning and Central hear when assembly or packing moves on; Dispatch too for packing.
    const so = (await getOrderLabel(orderId)) ?? orderId;
    // Quality hears each lot's alignment: the day it is planned (or moved),
    // and the day it is done — its QC documents are due 24 hours after.
    const ecNo = new Map(ecs.map((ec) => [String(ec.id), String(ec.ec_no ?? "").trim() || "EC"]));
    const fmt = (d: string) =>
      new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
    const aligned: string[] = [];
    for (const l of clean) {
      const b = before.find((x) => x.n === l.n);
      if (!b || l.final_alignment !== "Yes") continue;
      const what = `Lot ${l.n}${b.ecs.length ? ` (${b.ecs.map((x) => `${ecNo.get(x.id) ?? "EC"} × ${x.qty}`).join(", ")})` : ""}`;
      if (l.alignment_date && l.alignment_date !== b.alignment_date) {
        aligned.push(`${what} aligned on ${fmt(l.alignment_date)} — QC documents due within 24 h`);
      } else if (!l.alignment_date && l.alignment_plan_date && l.alignment_plan_date !== b.alignment_plan_date) {
        aligned.push(`${what} alignment ${b.alignment_plan_date ? "moved" : "planned"} for ${fmt(l.alignment_plan_date)}`);
      }
    }
    if (aligned.length) {
      await emitNotification({ roles: ["qc"], orderId, type: "dept_update", message: `${so}: ${aligned.join("; ")}` });
    }
    if (now.assembly !== was.assembly && now.assembly !== STAGE_WORDS.assembly.so[0]) {
      await emitNotification({ roles: ["planning", "central_visibility"], orderId, type: "dept_update", message: `${so}: ${now.assembly}` });
    }
    if (now.packing !== was.packing && now.packing !== STAGE_WORDS.packing.so[0]) {
      await emitNotification({
        roles: ["dispatch", "planning", "central_visibility"],
        orderId,
        type: "dept_update",
        message: `${so}: ${now.packing}`,
      });
    }
    revalidatePath("/risansi/departments/assembly");
    revalidatePath("/risansi/departments/packing");
    return { ok: true };
  } catch (error) {
    console.error("saveLotStages failed:", error);
    return { ok: false, error: "Could not save the lots." };
  }
}

const shortDay = (s: string) =>
  /^\d{4}-\d{2}-\d{2}/.test(s)
    ? new Date(`${s.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" })
    : "";

/**
 * Planning changed lots Assembly had recorded on (or some assembly no longer
 * fits them): the SO's assembly starts afresh. Every assembly entry goes, and
 * each lot's alignment done and packing with it (they stand on its assembly);
 * Planning's lots, what each lot's alignment covers and the plans stay. Refused while a lot is
 * on a packing slip.
 */
export async function startAssemblyFreshAction(orderId: string): Promise<AssemblyResult> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditSection(user.role, "order_assembly_dispatch")) {
    return { ok: false, error: "Only Assembly & Packing can record assembly and packing." };
  }
  if (!UUID_RE.test(orderId)) return { ok: false, error: "SO not found." };
  try {
    const ecs = await soEcLots(orderId);
    const before = pumpLotsFromEcs(ecs as unknown as Record<string, unknown>[]);
    const ecNo = new Map(ecs.map((e) => [e.id, e.ec_no ?? "EC"]));
    const old = before.flatMap((l) => l.entries.map((e) => ({ ...e, n: l.n })));
    const clean: LotStages[] = before.map((l) => ({
      n: l.n,
      asm_remarks: l.asm_remarks,
      packing_plan_date: l.packing_plan_date,
      packing_shift: l.packing_shift,
      pdi: l.pdi,
      final_alignment: l.final_alignment,
      alignment_items: l.alignment_items,
      alignment_plan_date: l.final_alignment === "Yes" ? l.alignment_plan_date : "",
      alignment_date: "",
      packed_date: "",
      pack_status: "",
      pack_remarks: "",
      recheck_ok: false,
    }));
    const res = await writeLotStages(user, orderId, clean, []);
    if (!res.ok) return res;
    // The rows no lot holds now (Planning took their quantity) keep no summary either.
    await query(
      `UPDATE order_ready_lots rl
          SET assembly_plan_date = NULL, assembly_shift = NULL, assembled_date = NULL, alignment_date = NULL,
              recheck_at = NULL, recheck_note = NULL
         FROM order_items it
        WHERE it.id = rl.item_id AND it.order_id = $1 AND it.item_type = ANY($2)`,
      [orderId, PUMP_LIKE]
    );
    const flag = await query<{ note: string | null }>(
      `UPDATE orders o SET lots_changed_at = NULL, lots_changed_by = NULL, lots_changed_note = NULL
         FROM (SELECT lots_changed_note FROM orders WHERE id = $1) was
        WHERE o.id = $1 RETURNING was.lots_changed_note AS note`,
      [orderId]
    );
    const cleared = old.length
      ? old
          .map((e) => `Lot ${e.n} ${ecNo.get(e.item_id) ?? "EC"} ×${e.qty}${e.assembled_date ? ` assembled ${shortDay(e.assembled_date)}` : e.plan_date ? ` planned ${shortDay(e.plan_date)}` : ""}`)
          .join("; ")
      : "none";
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Assembly & packing",
      details: `Assembly started afresh${flag.rows[0]?.note ? ` (Planning changed the lots — ${flag.rows[0].note.replace(/\n/g, " | ")})` : ""}. Cleared: ${cleared}`.slice(0, 2000),
      subject: await subjectForOrder(orderId),
    });
    revalidatePath("/risansi/departments/assembly");
    revalidatePath("/risansi/departments/packing");
    return { ok: true };
  } catch (error) {
    console.error("startAssemblyFresh failed:", error);
    return { ok: false, error: "Could not start the assembly afresh." };
  }
}

/** Planning's lot change looked at: the assembly recorded still fits, and is kept. */
export async function keepAssemblyAction(orderId: string): Promise<AssemblyResult> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditSection(user.role, "order_assembly_dispatch")) {
    return { ok: false, error: "Only Assembly & Packing can record assembly and packing." };
  }
  if (!UUID_RE.test(orderId)) return { ok: false, error: "SO not found." };
  try {
    const before = pumpLotsFromEcs((await soEcLots(orderId)) as unknown as Record<string, unknown>[]);
    if (staleAssembly(before).length) return { ok: false, error: "Some assembly recorded no longer fits the lots: start afresh." };
    const flag = await query<{ note: string | null }>(
      `UPDATE orders o SET lots_changed_at = NULL, lots_changed_by = NULL, lots_changed_note = NULL
         FROM (SELECT lots_changed_note FROM orders WHERE id = $1) was
        WHERE o.id = $1 RETURNING was.lots_changed_note AS note`,
      [orderId]
    );
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Assembly & packing",
      details: `Assembly kept as recorded after Planning changed the lots${flag.rows[0]?.note ? ` — ${flag.rows[0].note.replace(/\n/g, " | ")}` : ""}`.slice(0, 2000),
      subject: await subjectForOrder(orderId),
    });
    revalidatePath("/risansi/departments/assembly");
    return { ok: true };
  } catch (error) {
    console.error("keepAssembly failed:", error);
    return { ok: false, error: "Could not save that." };
  }
}

/** A pump SO's base plate: Yes or No, then a status, the day it reached it, and remarks. */
export type BasePlate = {
  required: string;
  status: string;
  /** YYYY-MM-DD: Manufactured's day (for Fabrication, worked out: its done day, else its planned day). */
  date: string;
  remarks: string;
  /** Fabrication's planned day and the day it was done, YYYY-MM-DD. */
  fab_plan?: string;
  fab_done?: string;
};

/** One way the SO's wooden boxes come (In house or Bought out), with its own quantities, status and receipt. */
export type WoodenBox = {
  source: string;
  required_qty: string;
  stock_qty: string;
  status: string;
  received_date: string;
  received_qty: string;
  remarks: string;
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Who may fill either form, whether the SO is there, and what its ECs and Packing Requirement say. */
async function alignmentGate(orderId: string): Promise<
  | { error: string }
  | { user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>; plate: string; box: string | null }
> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { error: "You are not signed in." };
  if (!canEditSection(user.role, "order_assembly_dispatch")) {
    return { error: "Only Assembly & Packing can set the alignment." };
  }
  if (!UUID_RE.test(orderId)) return { error: "Order not found." };
  const need = await query<{ plate: string; box: string | null }>(
    `SELECT ${basePlateFromEcsSql("o")} AS plate, ${woodenBoxFromPackingSql("o")} AS box FROM orders o WHERE o.id = $1`,
    [orderId]
  );
  if (!need.rows[0]) return { error: "Order not found." };
  return { user, plate: need.rows[0].plate, box: need.rows[0].box };
}

/** Assembly & Packing's word, kept only when it differs from what the SO says on its own. */
const overrideOf = (required: string | null, natural: string | null) => (required === natural ? null : required);

const text = (v: string) => (v ?? "").trim() || null;

type CleanPlate = { required: "Yes" | "No"; status: string; date: string; remarks: string | null; fabPlan: string; fabDone: string };

/**
 * A base plate as filled: Yes or No, and with Yes a status (Pending,
 * Fabrication, Manufactured) and remarks. Fabrication: its planned day, and
 * the day it was done once it is; Manufactured: its own day. The status's day
 * (date) is Manufactured's, or Fabrication's done day, else its planned day.
 */
function cleanBasePlate(p: BasePlate, who: string): CleanPlate | { error: string } {
  if (p?.required !== "Yes" && p?.required !== "No") return { error: `${who}: choose Yes or No for the base plate.` };
  const status = BASE_PLATE_STATUSES.includes(p.status) ? p.status : "Pending";
  const made = (p.date ?? "").trim();
  const fabPlan = (p.fab_plan ?? "").trim();
  const fabDone = (p.fab_done ?? "").trim();
  if (p.required === "Yes") {
    for (const [v, label] of [
      [made, "manufactured date"],
      [fabPlan, "fabrication planned date"],
      [fabDone, "fabrication done date"],
    ] as const) {
      if (v && !DAY_RE.test(v)) return { error: `${who}: enter a valid ${label}.` };
    }
    if (status === "Fabrication" && !fabPlan) return { error: `${who}: enter the fabrication planned date.` };
    if (status === "Manufactured" && !made) return { error: `${who}: enter the date the base plate was manufactured.` };
  }
  const keep = status !== "Pending";
  const date = status === "Manufactured" ? made : status === "Fabrication" ? fabDone || fabPlan : "";
  return { required: p.required, status, date, remarks: text(p.remarks), fabPlan: keep ? fabPlan : "", fabDone: keep ? fabDone : "" };
}

type CleanBox = {
  source: string;
  required_qty: number;
  stock_qty: number | null;
  status: string;
  received_date: string | null;
  received_qty: number | null;
  remarks: string | null;
};

/** The wooden boxes as filled with Yes: each way (in house, bought out) with how many, its status, and what came in. */
function cleanBoxes(sent: WoodenBox[], who: string): CleanBox[] | { error: string } {
  const qty = (v: string): number | null | false => {
    const t = String(v ?? "").trim();
    if (!t) return null;
    return /^\d+$/.test(t) ? Number(t) : false;
  };
  const boxes: CleanBox[] = [];
  for (const source of WOODEN_BOX_SOURCES) {
    const w = (Array.isArray(sent) ? sent : []).find((x) => x?.source === source);
    if (!w) continue;
    const required = qty(w.required_qty);
    const stock = qty(w.stock_qty);
    // In house with stock covering what is required: nothing to plan — there, as Received.
    const fromStock = source === "In house" && required !== false && required != null && stock !== false && (stock ?? 0) >= required;
    const status = fromStock ? "Received" : WOODEN_BOX_STATUSES.includes(w.status) ? w.status : "Pending";
    const received = status === "Received" && !fromStock;
    const date = received ? (w.received_date ?? "").trim() : "";
    const got = received ? qty(w.received_qty) : null;
    if (required === false || stock === false || got === false) return { error: `${who}, ${source}: quantities are whole numbers.` };
    if (required == null) return { error: `${who}, ${source}: enter the wooden boxes required.` };
    if (received && !DAY_RE.test(date)) return { error: `${who}, ${source}: enter the date the wooden boxes were received.` };
    if (received && !got) return { error: `${who}, ${source}: enter the wooden boxes received.` };
    boxes.push({ source, required_qty: required, stock_qty: stock, status, received_date: date || null, received_qty: got, remarks: text(w.remarks) });
  }
  if (boxes.length === 0) return { error: `${who}: choose whether the wooden boxes are in house, bought out, or both.` };
  return boxes;
}

/** One alignment lot as the form sends it: its ECs and how many, and the part being filled (base plate or wooden box). */
export type AlignmentLotInput = {
  /** Its id once saved; blank for a new lot. */
  id: string;
  ecs: { item_id: string; qty: string | number }[];
  base_plate?: BasePlate;
  wooden_box?: { required: string; boxes: WoodenBox[] };
};

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

/**
 * The SO's own base plate and wooden box, kept up to date from its lots (as
 * soAlignmentFromLots reads them), so every page reading the SO's stays right.
 * A new step of the SO's base plate joins its history.
 */
async function syncSoAlignment(db: Db, orderId: string, by: { id: string | null; name: string }): Promise<void> {
  const so = (
    await db.query(
      `SELECT ${basePlateFromEcsSql("o")} AS plate, ${woodenBoxFromPackingSql("o")} AS box, o.base_plate_status,
              to_char(o.base_plate_date, 'YYYY-MM-DD') AS base_plate_date, ${alignmentLotsSql("o")} AS lots
         FROM orders o WHERE o.id = $1`,
      [orderId]
    )
  ).rows[0];
  if (!so) return;
  const lots = alignmentLotsOf(so.lots);
  if (lots.length === 0) return;
  const ecs = (
    await db.query(`SELECT id, quantity FROM order_items WHERE order_id = $1 AND item_type = ANY($2)`, [orderId, PUMP_LIKE])
  ).rows.map((r) => ({ id: String(r.id), quantity: Number(r.quantity ?? 0) || 0 }));
  const natural = { plate: String(so.plate), box: (so.box as string | null) ?? null };
  const r = soAlignmentFromLots(lots, ecs, natural);
  const plateOverride = overrideOf(r.plate, natural.plate);
  const boxOverride = overrideOf(r.box, natural.box);
  if (r.plate === "Yes") {
    await db.query(
      `UPDATE orders SET base_plate_override = $2, base_plate_status = $3, base_plate_date = NULLIF($4, '')::date,
              base_plate_remarks = NULLIF($5, ''), wooden_box_override = $6, updated_at = now() WHERE id = $1`,
      [orderId, plateOverride, r.status, r.date, r.remarks, boxOverride]
    );
    if (String(so.base_plate_status ?? "") !== r.status || String(so.base_plate_date ?? "") !== r.date) {
      await db.query(
        `INSERT INTO order_base_plate_history (order_id, status, stage_date, remarks, prev_status, prev_date, changed_by, changed_by_name)
         VALUES ($1, $2, NULLIF($3, '')::date, NULLIF($4, ''), $5, NULLIF($6, '')::date, $7, $8)`,
        [orderId, r.status, r.date, r.remarks, so.base_plate_status ?? null, String(so.base_plate_date ?? ""), by.id, by.name]
      );
    }
  } else {
    await db.query(`UPDATE orders SET base_plate_override = $2, wooden_box_override = $3, updated_at = now() WHERE id = $1`, [
      orderId,
      plateOverride,
      boxOverride,
    ]);
  }
  // With No the SO's boxes are kept, as before, for a later Yes.
  if (r.box === "Yes") {
    await db.query(`DELETE FROM order_wooden_boxes WHERE order_id = $1 AND NOT (source = ANY($2::text[]))`, [orderId, r.boxes.map((b) => b.source)]);
    for (const b of r.boxes) {
      await db.query(
        `INSERT INTO order_wooden_boxes (order_id, source, required_qty, stock_qty, status, received_date, received_qty, remarks)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8)
         ON CONFLICT (order_id, source) DO UPDATE
           SET required_qty = EXCLUDED.required_qty, stock_qty = EXCLUDED.stock_qty, status = EXCLUDED.status,
               received_date = EXCLUDED.received_date, received_qty = EXCLUDED.received_qty,
               remarks = EXCLUDED.remarks, updated_at = now()`,
        [orderId, b.source, b.required_qty, b.stock_qty, b.status, b.received_date, b.received_qty, b.remarks]
      );
    }
  }
}

/**
 * Assembly & Packing's alignment lots on a pump SO: each lot's ECs and how
 * many of each, and the part being filled — its base plate, or its wooden
 * boxes — the other part left as it is (each is filled by its own person).
 * A new lot takes the other part from what its ECs and the SO say. Lots in
 * `deleted` go. An EC is never in lots for more than its quantity. The SO's
 * own base plate and wooden box follow the lots.
 */
export async function saveAlignmentLotsAction(orderId: string, lots: AlignmentLotInput[], deleted: string[]): Promise<AssemblyResult> {
  const gate = await alignmentGate(orderId);
  if ("error" in gate) return { ok: false, error: gate.error };
  const sentLots = Array.isArray(lots) ? lots : [];
  const gone = (Array.isArray(deleted) ? deleted : []).map(String).filter((id) => UUID_RE.test(id));
  const stale: AssemblyResult = { ok: false, error: "A lot was changed elsewhere — reopen the alignment." };
  try {
    const ecRows = (
      await query<{ id: string; ec_no: string | null; quantity: number | null; base_plate: string | null }>(
        `SELECT id, ec_no, quantity, base_plate FROM order_items WHERE order_id = $1 AND item_type = ANY($2) ORDER BY seq`,
        [orderId, PUMP_LIKE]
      )
    ).rows;
    const ecById = new Map(ecRows.map((e) => [e.id, e]));
    const existing = alignmentLotsOf(
      (await query<{ lots: unknown }>(`SELECT ${alignmentLotsSql("o")} AS lots FROM orders o WHERE o.id = $1`, [orderId])).rows[0]?.lots
    );
    const byId = new Map(existing.map((l) => [l.id, l]));
    if (gone.some((id) => !byId.has(id))) return stale;

    type Clean = {
      id: string;
      who: string;
      ecs: { item_id: string; qty: number }[];
      plate?: CleanPlate;
      box?: { required: "Yes" | "No"; boxes: CleanBox[] | null };
    };
    const clean: Clean[] = [];
    for (const [i, l] of sentLots.entries()) {
      const id = UUID_RE.test(String(l?.id ?? "")) ? String(l.id) : "";
      if (id && (!byId.has(id) || gone.includes(id))) return stale;
      const who = `Lot ${i + 1}`;
      const ecs: { item_id: string; qty: number }[] = [];
      // The whole SO (one lot, no ECs named): every pump of it, all of each.
      const whole = sentLots.length === 1 && Array.isArray(l?.ecs) && l.ecs.length === 0;
      const sentEcs = whole ? ecRows.map((e) => ({ item_id: e.id, qty: Number(e.quantity ?? 0) || 0 })) : Array.isArray(l?.ecs) ? l.ecs : [];
      for (const e of sentEcs) {
        const t = String(e?.qty ?? "").trim();
        if (!t || /^0+$/.test(t)) continue;
        if (!/^\d+$/.test(t)) return { ok: false, error: `${who}: EC quantities are whole numbers.` };
        if (!ecById.has(String(e.item_id))) return { ok: false, error: `${who}: an EC is not a pump of this SO.` };
        ecs.push({ item_id: String(e.item_id), qty: Number(t) });
      }
      if (ecs.length === 0) return { ok: false, error: `${who}: put at least one EC in the lot.` };
      const c: Clean = { id, who, ecs };
      if (l.base_plate) {
        const p = cleanBasePlate(l.base_plate, who);
        if ("error" in p) return { ok: false, error: p.error };
        c.plate = p;
      }
      if (l.wooden_box) {
        const req = l.wooden_box.required;
        if (req !== "Yes" && req !== "No") return { ok: false, error: `${who}: choose Yes or No for the wooden box.` };
        let boxes: CleanBox[] | null = null;
        if (req === "Yes") {
          const b = cleanBoxes(l.wooden_box.boxes, who);
          if ("error" in b) return { ok: false, error: b.error };
          boxes = b;
        }
        c.box = { required: req, boxes };
      }
      clean.push(c);
    }
    // No EC in lots for more than it has: the lots sent, and any saved lot not sent.
    const kept = existing.filter((l) => !gone.includes(l.id) && !clean.some((c) => c.id === l.id));
    for (const e of ecRows) {
      const total = [...clean, ...kept].reduce((t, l) => t + l.ecs.filter((x) => x.item_id === e.id).reduce((s, x) => s + x.qty, 0), 0);
      const has = Number(e.quantity ?? 0) || 0;
      if (total > has) return { ok: false, error: `EC ${e.ec_no || "—"}: ${total} in lots, more than its quantity ${has}.` };
    }

    const by = { id: UUID_RE.test(gate.user.id) ? gate.user.id : null, name: gate.user.full_name || gate.user.email };
    await withTransaction(async (client) => {
      if (gone.length) await client.query(`DELETE FROM order_alignment_lots WHERE order_id = $1 AND id = ANY($2::uuid[])`, [orderId, gone]);
      for (const c of clean) {
        const was = c.id ? byId.get(c.id)! : null;
        let id = c.id;
        if (!was) {
          // A new lot: the part not filled here from what its ECs and the SO say.
          const plate = c.ecs.some((e) => ecById.get(e.item_id)?.base_plate === "Yes") ? "Yes" : "No";
          const ins = await client.query(
            `INSERT INTO order_alignment_lots (order_id, ecs, base_plate, wooden_box) VALUES ($1, $2::jsonb, $3, $4) RETURNING id`,
            [orderId, JSON.stringify(c.ecs), plate, gate.box]
          );
          id = String(ins.rows[0].id);
        } else {
          await client.query(`UPDATE order_alignment_lots SET ecs = $2::jsonb, updated_at = now() WHERE id = $1`, [id, JSON.stringify(c.ecs)]);
        }
        if (c.plate) {
          // No keeps what was filled in, for a later Yes.
          if (c.plate.required === "No") {
            await client.query(`UPDATE order_alignment_lots SET base_plate = 'No', updated_at = now() WHERE id = $1`, [id]);
          } else {
            const p = c.plate;
            await client.query(
              `UPDATE order_alignment_lots SET base_plate = 'Yes', base_plate_status = $2, base_plate_date = NULLIF($3, '')::date,
                      base_plate_remarks = $4, fabrication_plan_date = NULLIF($5, '')::date, fabrication_done_date = NULLIF($6, '')::date,
                      updated_at = now() WHERE id = $1`,
              [id, p.status, p.date, p.remarks, p.fabPlan, p.fabDone]
            );
            // Each step kept with its own day: moving on to the next adds to the history.
            if (!was || was.base_plate_status !== p.status || was.base_plate_date !== p.date || (was.base_plate_remarks || null) !== p.remarks) {
              await client.query(
                `INSERT INTO order_lot_base_plate_history (lot_id, order_id, status, stage_date, remarks, prev_status, prev_date, changed_by, changed_by_name)
                 VALUES ($1, $2, $3, NULLIF($4, '')::date, $5, NULLIF($6, ''), NULLIF($7, '')::date, $8, $9)`,
                [id, orderId, p.status, p.date, p.remarks, was?.base_plate_status ?? "", was?.base_plate_date ?? "", by.id, by.name]
              );
            }
          }
        }
        if (c.box) {
          if (c.box.boxes) {
            await client.query(`UPDATE order_alignment_lots SET wooden_box = 'Yes', wooden_boxes = $2::jsonb, updated_at = now() WHERE id = $1`, [
              id,
              JSON.stringify(c.box.boxes),
            ]);
          } else {
            await client.query(`UPDATE order_alignment_lots SET wooden_box = 'No', updated_at = now() WHERE id = $1`, [id]);
          }
        }
      }
      await syncSoAlignment(client, orderId, by);
    });

    const ecName = (id: string) => `EC ${ecById.get(id)?.ec_no || "—"}`;
    const lines = clean.map((c) => {
      const parts = [`${c.who} (${c.ecs.map((e) => `${ecName(e.item_id)} ×${e.qty}`).join(", ")})`];
      if (c.plate) parts.push(c.plate.required === "No" ? "base plate No" : `base plate ${c.plate.status}${c.plate.date ? ` on ${c.plate.date}` : ""}`);
      if (c.box) parts.push(c.box.boxes ? `wooden box ${c.box.boxes.map((b) => `${b.source} ${b.status}`).join(", ")}` : "wooden box No");
      return parts.join(": ");
    });
    if (gone.length) lines.push(`${gone.length} lot${gone.length > 1 ? "s" : ""} removed`);
    await logAudit({
      actor: { id: gate.user.id, email: gate.user.email, role: gate.user.role },
      action: "order.update",
      category: "activity",
      target: (await getOrderLabel(orderId)) ?? orderId,
      details: `Alignment lots: ${lines.join(" · ")}`,
      subject: await subjectForOrder(orderId),
    });
  } catch (error) {
    console.error("saveAlignmentLotsAction failed:", error);
    return { ok: false, error: "Could not save the alignment lots." };
  }
  revalidatePath("/risansi/departments/assembly");
  revalidatePath("/risansi/departments/packing");
  return { ok: true };
}

export type BasePlateEvent = {
  status: string;
  stage_date: string | null;
  remarks: string | null;
  prev_status: string | null;
  prev_date: string | null;
  changed_by_name: string | null;
  changed_at: string;
};

/** The base plate's history on a pump SO, or on one of its alignment lots, newest first. */
export async function basePlateHistoryAction(orderId: string, lotId = ""): Promise<BasePlateEvent[]> {
  const user = await getCurrentUser();
  if (!user || !UUID_RE.test(orderId) || (lotId && !UUID_RE.test(lotId))) return [];
  const r = await query<BasePlateEvent>(
    `SELECT status, to_char(stage_date, 'YYYY-MM-DD') AS stage_date, remarks, prev_status,
            to_char(prev_date, 'YYYY-MM-DD') AS prev_date, changed_by_name, changed_at::text AS changed_at
       FROM ${lotId ? "order_lot_base_plate_history WHERE order_id = $1 AND lot_id = $2" : "order_base_plate_history WHERE order_id = $1"}
      ORDER BY changed_at DESC`,
    lotId ? [orderId, lotId] : [orderId]
  );
  return r.rows;
}
