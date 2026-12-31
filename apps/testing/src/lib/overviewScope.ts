import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { pumpTestReports, testRequisitions, users } from "@/lib/db/schema";
import { reportCategoryMatches } from "@/lib/categoryGroups";
import { requisitionCategoryCondition } from "@/lib/categorySql";
import { reportCategoryOf } from "@/lib/reportCategory";
import { normalizeModelKey } from "@/lib/modelKey";
import { LEGACY_IMPORT_PREPARED_BY, parseDataSource } from "@/lib/dataSource";

/**
 * The Dashboard's filters (date window, Created by me, Portal / Legacy data, category, model, status)
 * turned into SQL. Shared by GET /api/overview and GET /api/overview/activity, so the list behind a
 * point on the activity chart always holds exactly the rows the chart counted.
 */
export async function overviewScope(searchParams: URLSearchParams, claims: { sub: string; role: string }) {
  const from = searchParams.get("from") || undefined;
  const to = searchParams.get("to") || undefined;
  // "Created by me" toggle: only the requisitions I raised, and the reports on them (or that I prepared).
  const mine = searchParams.get("mine") === "1";
  // Portal data / Legacy data / All data (lib/dataSource.ts). Legacy is only the imported old
  // reports, which never had a requisition -- so no requisition counts at all there.
  const dataSource = parseDataSource(searchParams.get("source"));

  const categoryParam = searchParams.get("category") || undefined;
  const modelParam = searchParams.get("model")?.trim() || undefined;
  const statusParam = searchParams.get("status") || undefined;
  const modelKeySql = (col: ReturnType<typeof sql>) => sql`upper(regexp_replace(${col}, '[^A-Za-z0-9]', '', 'g'))`;

  const reqDateCol = sql`coalesce(${testRequisitions.dateOfRequisition}, ${testRequisitions.createdAt}::date)`;
  const reportDateCol = sql`coalesce(${pumpTestReports.testDate}, ${pumpTestReports.createdAt}::date)`;
  const effTargetCol = sql`coalesce(${testRequisitions.targetDate}, ${reqDateCol} + 7)`;
  const dateRange = (col: ReturnType<typeof sql>, f?: string, t?: string) => {
    const parts: ReturnType<typeof sql>[] = [];
    if (f) parts.push(sql`${col} >= ${f}`);
    if (t) parts.push(sql`${col} <= ${t}`);
    return parts.length ? sql.join(parts, sql` and `) : sql`true`;
  };
  // Source teams only ever see the requisitions they raised (same rule as
  // GET /api/requisitions), so every requisition figure here is scoped the
  // same way -- otherwise a card's number wouldn't match the list it opens.
  const reqFilters: ReturnType<typeof sql>[] = [];
  if (claims.role === "source" || mine) reqFilters.push(sql`${testRequisitions.createdBy} = ${claims.sub}`);
  if (statusParam) reqFilters.push(sql`${testRequisitions.status} = ${statusParam}`);
  if (categoryParam) reqFilters.push(requisitionCategoryCondition(categoryParam));
  if (modelParam) reqFilters.push(sql`${modelKeySql(sql`${testRequisitions.model}`)} = ${normalizeModelKey(modelParam)}`);
  if (dataSource === "legacy") reqFilters.push(sql`false`);
  const ownOnly = reqFilters.length ? sql.join(reqFilters, sql` and `) : sql`true`;
  const reqDateCondition = sql`${dateRange(reqDateCol, from, to)} and ${ownOnly}`;
  // A report's category is derived (remarks / EC no. / linked requisition), not a column, so the matching
  // report ids are worked out here once and every report query is restricted to them.
  let categoryReportIds: string[] | null = null;
  if (categoryParam) {
    const candidates = await db
      .select({ id: pumpTestReports.id, remarks: pumpTestReports.remarks, ecNo: pumpTestReports.ecNo, requisitionCategory: testRequisitions.category })
      .from(pumpTestReports)
      .leftJoin(testRequisitions, sql`${testRequisitions.id} = ${pumpTestReports.requisitionId}`);
    categoryReportIds = candidates.filter((r) => reportCategoryMatches(reportCategoryOf(r), categoryParam)).map((r) => r.id);
  }
  const reportFilters: ReturnType<typeof sql>[] = [];
  if (mine) {
    reportFilters.push(
      sql`(${pumpTestReports.requisitionId} in (select ${testRequisitions.id} from ${testRequisitions} where ${testRequisitions.createdBy} = ${claims.sub}) or ${pumpTestReports.preparedBy} = (select ${users.name} from ${users} where ${users.id} = ${claims.sub}))`
    );
  }
  if (statusParam && statusParam !== "Closed") reportFilters.push(sql`false`);
  if (dataSource === "portal") reportFilters.push(sql`${pumpTestReports.preparedBy} is distinct from ${LEGACY_IMPORT_PREPARED_BY}`);
  if (dataSource === "legacy") reportFilters.push(sql`${pumpTestReports.preparedBy} = ${LEGACY_IMPORT_PREPARED_BY}`);
  if (modelParam) reportFilters.push(sql`${modelKeySql(sql`${pumpTestReports.model}`)} = ${normalizeModelKey(modelParam)}`);
  if (categoryReportIds) {
    reportFilters.push(categoryReportIds.length ? sql`${pumpTestReports.id} in (${sql.join(categoryReportIds.map((id) => sql`${id}`), sql`, `)})` : sql`false`);
  }
  const reportScope = reportFilters.length ? sql.join(reportFilters, sql` and `) : sql`true`;
  const reportDateCondition = sql`${dateRange(reportDateCol, from, to)} and ${reportScope}`;

  return { from, to, reqDateCol, reportDateCol, effTargetCol, dateRange, ownOnly, reportScope, reqDateCondition, reportDateCondition };
}

export type OverviewScope = Awaited<ReturnType<typeof overviewScope>>;
