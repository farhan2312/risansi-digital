import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import { error, json } from "@/lib/api";
import type { ClientQuoteHistory } from "@/lib/client-quotes";
import { db } from "@/lib/db";
import { clientPriceRef, clientSpareRef, generalInfoInput, projects, quotation } from "@/lib/db/schema";
import { loadQuotation } from "@/lib/quotation-server";

export const dynamic = "force-dynamic";

// GET /api/client-quotes?clientCode=… (or ?clientName=… for a client without
// a code) — the client's price history: every portal quotation (with all its
// versions and their frozen prices; the live internal version at the current
// saved prices) and the SharePoint price reference files. Read-only.

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const code = (params.get("clientCode") ?? "").trim();
  const name = (params.get("clientName") ?? "").trim();
  if (!code && !name) return error("Give 'clientCode' or 'clientName'", 400);

  const rows = await db
    .select({
      projectId: quotation.projectId,
      driveGroup: quotation.driveGroup,
      clientName: quotation.clientName,
      projectCode: projects.projectCode,
      enquiryName: projects.name,
    })
    .from(quotation)
    .innerJoin(projects, eq(projects.id, quotation.projectId))
    // The latest version's quotation carries the history of the older ones.
    .where(and(eq(projects.isLatest, true), code ? eq(quotation.clientCode, code) : and(isNull(quotation.clientCode), sql`upper(${quotation.clientName}) = upper(${name})`)))
    .orderBy(desc(quotation.createdAt));

  const quotations = [];
  for (const r of rows) {
    const info = await loadQuotation(r.projectId, r.driveGroup);
    if (info) quotations.push({ projectId: r.projectId, projectCode: r.projectCode, enquiryName: r.enquiryName, info });
  }

  const files = code
    ? await db
        .select({ id: clientPriceRef.id, fileName: clientPriceRef.fileName, url: clientPriceRef.url, fileDate: clientPriceRef.fileDate })
        .from(clientPriceRef)
        .where(eq(clientPriceRef.clientCode, code))
        .orderBy(sql`${clientPriceRef.fileDate} desc nulls last`, asc(clientPriceRef.fileName))
    : [];
  const spareFiles = code
    ? await db
        .select({ id: clientSpareRef.id, fileName: clientSpareRef.fileName, url: clientSpareRef.url, fileDate: clientSpareRef.fileDate })
        .from(clientSpareRef)
        .where(eq(clientSpareRef.clientCode, code))
        .orderBy(sql`${clientSpareRef.fileDate} desc nulls last`, asc(clientSpareRef.fileName))
    : [];
  let clientName = rows[0]?.clientName ?? name;
  if (!clientName && code) {
    const [f] = await db.select({ n: clientPriceRef.clientName }).from(clientPriceRef).where(eq(clientPriceRef.clientCode, code)).limit(1);
    const [s] = f ? [] : await db.select({ n: clientSpareRef.clientName }).from(clientSpareRef).where(eq(clientSpareRef.clientCode, code)).limit(1);
    clientName = f?.n ?? s?.n ?? code;
  }

  // The pump tags' capacity and head, for the pump Export Excel (user, 2026-12-22).
  const tagIds = [
    ...new Set(quotations.flatMap((q) => q.info.versions.flatMap((v) => (v.snapshot.spare ? [] : v.snapshot.tags.map((t) => t.tagId))))),
  ].filter((t): t is string => typeof t === "string" && /^[0-9a-f-]{36}$/i.test(t));
  const tagDuty: NonNullable<ClientQuoteHistory["tagDuty"]> = {};
  if (tagIds.length) {
    const duty = await db
      .select({ tagId: generalInfoInput.tagId, capacity: generalInfoInput.capacity, capacityUnit: generalInfoInput.capacityUnit, head: generalInfoInput.head, headUnit: generalInfoInput.headUnit })
      .from(generalInfoInput)
      .where(inArray(generalInfoInput.tagId, tagIds));
    const withUnit = (v: string | null, u: string | null) => (v?.trim() ? [v.trim(), u?.trim()].filter(Boolean).join(" ") : null);
    for (const d of duty) tagDuty[d.tagId] = { capacity: withUnit(d.capacity, d.capacityUnit), head: withUnit(d.head, d.headUnit) };
  }

  const data: ClientQuoteHistory = { client: { code: code || null, name: clientName || code }, quotations, files, spareFiles, tagDuty };
  return json(data);
}
