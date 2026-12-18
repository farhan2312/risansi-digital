// One version number for both sides (user, 2026-12-18; lib/enquiry-revision.ts). A
// Technical only version needs input on Technical only: its Commercial side completes by
// itself. A Commercial only version needs input on Commercial only: its Technical side
// completes by itself. So when the side being worked on is saved (Save Version), the
// other side's carried save is saved again from the current data - this version's
// number and date, the pump selection as it is now, the prices as they are (price
// warnings don't stop it: "auto complete anyway"). A side that had nothing saved before
// stays as it was. Server-only.
import { and, desc, eq, sql } from "drizzle-orm";

import { isUniqueViolation } from "./api";
import { db } from "./db";
import { projects, quotation, quotationVersion, techDocVersion } from "./db/schema";
import { SPARE_GROUP } from "./commercial";
import { buildSnapshot } from "./quotation-server";
import { sameSavedTechDocSheet, techDocSheet, type TechDocGroup } from "./tech-doc";
import { loadTechDocData } from "./tech-doc-server";

const kindOf = async (projectId: string) =>
  (await db.select({ kind: projects.versionKind, version: projects.commercialVersionNo }).from(projects).where(eq(projects.id, projectId)).limit(1))[0];

/** Technical only: after the Technical Data Sheet is saved, each Commercial Offer that came
 *  along with the version (its client save) is saved again as this version. Returns how
 *  many. */
export async function resaveCarriedOffers(projectId: string, createdBy: string | null): Promise<number> {
  const p = await kindOf(projectId);
  if (p?.kind !== "technical") return 0;
  const quotes = await db.select({ id: quotation.id, group: quotation.driveGroup }).from(quotation).where(eq(quotation.projectId, projectId));
  let n = 0;
  for (const q of quotes) {
    if (q.group === SPARE_GROUP) continue;
    const [saved] = await db
      .select({ id: quotationVersion.id })
      .from(quotationVersion)
      .where(and(eq(quotationVersion.quotationId, q.id), eq(quotationVersion.track, "client")))
      .orderBy(desc(quotationVersion.version))
      .limit(1);
    if (!saved) continue;
    const snapshot = await buildSnapshot(projectId, q.group);
    const now = new Date();
    await db
      .update(quotationVersion)
      .set({ version: p.version, snapshot, frozenAt: now, createdAt: now, createdBy })
      .where(eq(quotationVersion.id, saved.id));
    await db.update(quotation).set({ clientVersion: p.version, updatedAt: sql`now()` }).where(eq(quotation.id, q.id));
    n++;
  }
  return n;
}

/** Commercial only: after the quotation is saved, each Technical Data Sheet that came
 *  along with the version is saved again, with this version and date (the selection is
 *  kept as it was). Returns how many. */
export async function resaveCarriedTechDocs(projectId: string, createdBy: string | null): Promise<number> {
  const p = await kindOf(projectId);
  if (p?.kind !== "commercial") return 0;
  const data = await loadTechDocData(projectId);
  if (!data) return 0;
  const groups = await db.selectDistinct({ group: techDocVersion.driveGroup }).from(techDocVersion).where(eq(techDocVersion.projectId, projectId));
  let n = 0;
  for (const { group } of groups) {
    const sheet = techDocSheet(data, group as TechDocGroup);
    if (sheet.tags.length === 0) continue;
    const here = and(eq(techDocVersion.projectId, projectId), eq(techDocVersion.driveGroup, group));
    const [last] = await db.select({ snapshot: techDocVersion.snapshot }).from(techDocVersion).where(here).orderBy(desc(techDocVersion.version)).limit(1);
    if (last && sameSavedTechDocSheet(last.snapshot, sheet)) continue;
    const [{ next }] = await db.select({ next: sql<number>`coalesce(max(${techDocVersion.version}) + 1, 0)` }).from(techDocVersion).where(here);
    try {
      await db.insert(techDocVersion).values({
        projectId,
        driveGroup: group,
        version: Number(next),
        note: `Saved with the quotation (Commercial only V${p.version})`,
        snapshot: sheet as unknown as Record<string, unknown>,
        createdBy,
      });
      n++;
    } catch (err) {
      // Saved at the same moment by someone else: theirs stands.
      if (!isUniqueViolation(err)) throw err;
    }
  }
  return n;
}
