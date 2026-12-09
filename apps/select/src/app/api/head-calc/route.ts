import { and, eq } from "drizzle-orm";

import { error, json } from "@/lib/api";
import { db } from "@/lib/db";
import { describeTag, logAudit } from "@/lib/audit";
import { APPROVAL_STEP_LABELS, approvalStepsForChange } from "@/lib/approval";
import { resetApprovals } from "@/lib/approval-server";
import { enquiryTags, generalInfoInput } from "@/lib/db/schema";
import { workDenied } from "@/lib/enquiry-access";
import {
  headCalcResults,
  normalizeHeadCalc,
  pickDischarge,
  pickSuction,
  type StoredHeadCalc,
} from "@/lib/head-calc-store";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// What the pop-up gets back: the tag's saved calculation and every result column.
const RETURNED = {
  headCalc: generalInfoInput.headCalc,
  dischargeTotalHead: generalInfoInput.dischargeTotalHead,
  dischargeStaticHead: generalInfoInput.dischargeStaticHead,
  dischargeFrictionLoss: generalInfoInput.dischargeFrictionLoss,
  dischargeSavedAt: generalInfoInput.dischargeSavedAt,
  suctionNpsha: generalInfoInput.suctionNpsha,
  suctionNpshr: generalInfoInput.suctionNpshr,
  suctionTotalLoss: generalInfoInput.suctionTotalLoss,
  suctionMargin: generalInfoInput.suctionMargin,
  suctionSavedAt: generalInfoInput.suctionSavedAt,
};

/**
 * Saves ONE tab of a tag's Head Calculator pop-up (General Information step):
 * body { tagId, side: "suction" | "discharge", input }. Only that tab's inputs
 * (into head_calc) and its results (their own columns, recalculated here from
 * the inputs) are written; the other tab's stored values are left as they are.
 */
export async function PUT(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }
  const side = body.side === "suction" || body.side === "discharge" ? body.side : null;
  const tagId = typeof body.tagId === "string" && UUID.test(body.tagId) ? body.tagId : null;
  if (!side || !tagId) return error("'tagId' and 'side' (suction | discharge) are required", 400);

  const [tag] = await db
    .select({ id: enquiryTags.id, projectId: enquiryTags.projectId })
    .from(enquiryTags)
    .where(eq(enquiryTags.id, tagId))
    .limit(1);
  const noWork = tag ? await workDenied(req, { projectId: tag.projectId }, "technical") : null;
  if (noWork) return noWork;
  if (!tag) return error("Tag not found", 404);

  const [prev] = await db
    .select({ headCalc: generalInfoInput.headCalc })
    .from(generalInfoInput)
    .where(eq(generalInfoInput.tagId, tag.id))
    .limit(1);
  const stored: StoredHeadCalc = normalizeHeadCalc(prev?.headCalc) ?? { suction: null, discharge: null };

  const now = new Date();
  let values: Record<string, unknown>;
  let summary: string;
  let changed: boolean;
  if (side === "suction") {
    const input = pickSuction(body.input);
    const r = headCalcResults("suction", input);
    changed = JSON.stringify(stored.suction) !== JSON.stringify(input);
    values = { headCalc: { ...stored, suction: input }, ...r, suctionSavedAt: now };
    summary = `Head calculator - Suction (NPSH) saved: NPSHA ${r.suctionNpsha}, NPSHR ${r.suctionNpshr}, margin ${r.suctionMargin} MWC`;
  } else {
    const input = pickDischarge(body.input);
    const r = headCalcResults("discharge", input);
    changed = JSON.stringify(stored.discharge) !== JSON.stringify(input);
    values = { headCalc: { ...stored, discharge: input }, ...r, dischargeSavedAt: now };
    summary = `Head calculator - Discharge saved: total head ${r.dischargeTotalHead} MWC (static ${r.dischargeStaticHead}, friction ${r.dischargeFrictionLoss})`;
  }

  const [row] = await db
    .insert(generalInfoInput)
    .values({ projectId: tag.projectId, tagId: tag.id, ...values })
    .onConflictDoUpdate({ target: generalInfoInput.tagId, set: { ...values, updatedAt: now } })
    .returning(RETURNED);

  // Same as a General Information save: work on a still-Pending tag starts it.
  await db
    .update(enquiryTags)
    .set({ status: "In Progress", updatedAt: now })
    .where(and(eq(enquiryTags.id, tag.id), eq(enquiryTags.status, "Pending")));

  const where = await describeTag(tag.id);
  await logAudit(req, {
    action: "wizard.save",
    entity: "general-info",
    entityId: tag.id,
    detail: where ? `${where} — ${summary}` : summary,
  });

  // As before, when the calculator's inputs change: a sent / decided General
  // Information approval goes back to Pending.
  if (changed) {
    const reset = await resetApprovals(tag.id, approvalStepsForChange("general-info", ["headCalc"]));
    if (reset.length > 0) {
      const what = `Approval reset to Pending after a change: ${reset.map((s) => APPROVAL_STEP_LABELS[s] ?? `step ${s}`).join(", ")}`;
      await logAudit(req, {
        action: "approval.reset",
        entity: "step_approval",
        entityId: tag.id,
        detail: where ? `${where} — ${what}` : what,
      });
    }
  }

  return json(row);
}
