import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { error, isUniqueViolation, json, projectToDict } from "@/lib/api";
import { AuthError, requireEnquiryManager, tryDecodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { projects, quotation, users } from "@/lib/db/schema";
import { findAssignee } from "@/lib/enquiry-access";
import type { ClearanceNow } from "@/lib/clearance";
import { KPI_FILTER_KEYS, filtersFromParams, sortFromParam, type EnquiryKpis, type EnquirySortKey } from "@/lib/enquiry-filters";
import { commercialStatusShownSql, enquiryFilterSql, enquiryStatusColumns, enquiryStatusFields, enquiryStatusShownSql } from "@/lib/enquiry-filters-server";
import { repScope } from "@/lib/rep-scope";
import { tatDaysSql, tatDueDateSql, tatDueSql } from "@/lib/tat-server";
import { orderSubtypeLabel, orderTypeLabel } from "@/lib/roles";
import { PROJECT_REMARKS_REQUIRED, clientDetailsFrom, enquiryCategoryFrom, orderSubtypeFrom, orderTypeFrom } from "@/lib/enquiry-fields";

const assignee = alias(users, "assignee");

/** What each column sort orders by: names without case, blanks treated as none. */
const SORT_BY: Record<EnquirySortKey, SQL> = {
  client: sql`lower(nullif(trim(${projects.name}), ''))`,
  rep: sql`lower(nullif(trim(${projects.clientPrimaryRep}), ''))`,
  date: sql`${projects.enquiryDate}`,
  assignee: sql`lower(nullif(trim(${assignee.name}), ''))`,
};

export const dynamic = "force-dynamic";

// Pagination is opt-in: a request with no `page` param returns the plain,
// unpaginated array it always did. The Dashboard rolls its stat cards up
// across every enquiry and the Copy-tag picker has to offer all of them, so
// both still want the whole list; only the Enquiries table pages.
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export async function GET(req: Request) {
  // Left-join users so the list can show a real "Created By" name - created_by
  // on the project row is just a user id, not a display name.
  //
  // The two statuses are worked out in SQL (lib/enquiry-filters-server.ts) so the
  // Dashboard, Projects list and Reports list all agree without an extra client
  // round-trip. projects.status is left in place but no longer read by the app.

  // Filters live here rather than in the browser: with pagination the client
  // only holds one page, so filtering there would search 20 rows instead of
  // the whole table. Case-insensitive substring on the same two columns the
  // Enquiries filter bar has always used. `%` and `_` are escaped so a code
  // containing them is matched literally rather than as a wildcard.
  const params = new URL(req.url).searchParams;
  const like = (value: string) =>
    `%${value.trim().replace(/([\\%_])/g, "\\$1")}%`;

  const conditions: SQL[] = [];
  const caller = await tryDecodeToken(req);
  const clientName = params.get("clientName");
  if (clientName && clientName.trim()) {
    conditions.push(sql`${projects.name} ILIKE ${like(clientName)}`);
  }
  const enquiryCode = params.get("enquiryCode");
  if (enquiryCode && enquiryCode.trim()) {
    conditions.push(sql`${projects.projectCode} ILIKE ${like(enquiryCode)}`);
  }
  // Date window: ISO instants (the client converts picked calendar days to
  // its own time zone). Unparseable values are ignored. dateField picks the
  // date: "enquiry" (default - the date the enquiry was received, a calendar
  // day, compared as the instant's IST day), "assigned" or "created".
  const instant = (v: string | null) => {
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  };
  const windowFrom = instant(params.get("from"));
  const windowTo = instant(params.get("to"));
  const dateField = params.get("dateField");
  if (dateField === "assigned" || dateField === "created") {
    const col = dateField === "assigned" ? projects.assignedAt : projects.createdAt;
    if (windowFrom) conditions.push(sql`${col} >= ${windowFrom}`);
    if (windowTo) conditions.push(sql`${col} <= ${windowTo}`);
  } else {
    const istDay = (d: Date) => sql`(${d.toISOString()}::timestamptz at time zone 'Asia/Kolkata')::date`;
    // "tat": the TAT due day (user, 2026-12-11; lib/tat-server.ts) - those with no TAT drop out.
    const day = dateField === "tat" ? tatDueDateSql : sql`${projects.enquiryDate}`;
    if (windowFrom) conditions.push(sql`${day} >= ${istDay(windowFrom)}`);
    if (windowTo) conditions.push(sql`${day} <= ${istDay(windowTo)}`);
  }
  // Client / reps / zone / market / industry / status (shared with the Dashboard) - added
  // below, once the KPI cards have taken the rest.
  const filters = filtersFromParams(params);
  // A Rep / Rep Manager sees only their own enquiries (`rep` = one of a
  // manager's reps, or themselves).
  const repCond = caller ? await repScope(caller, params.get("rep")) : null;
  if (repCond) conditions.push(repCond);
  // "Assigned to me" toggle (the default for a worker - everyone sees every
  // enquiry, lib/roles.ts).
  if (params.get("mine") === "1") {
    conditions.push(caller ? eq(projects.assignedTo, caller.sub) : sql`false`);
  }
  // The KPI cards count with every filter but the ones they set themselves.
  const kpiFilters = { ...filters };
  for (const k of KPI_FILTER_KEYS) delete kpiFilters[k];
  const kpiWhere = and(...conditions, ...enquiryFilterSql(kpiFilters));
  conditions.push(...enquiryFilterSql(filters));
  const where = conditions.length ? and(...conditions) : undefined;

  const pageRaw = params.get("page");
  const paginated = pageRaw !== null;
  const page = Math.max(1, Math.trunc(Number(pageRaw)) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(Number(params.get("pageSize"))) || DEFAULT_PAGE_SIZE),
  );

  const base = db
    .select({
      project: projects,
      ...enquiryStatusColumns,
      // TAT (lib/tat.ts): the due day, and 2 or 3 working days.
      tatDue: tatDueSql,
      tatDays: tatDaysSql,
      createdByName: users.name,
      assignedToName: assignee.name,
      // Commercial opens only once the Quotation step has generated one.
      quotationCount: sql<number>`(SELECT count(*)::int FROM ${quotation} q WHERE q.project_id = ${projects.id})`,
      // The newest row of the clearance history.
      clearance: sql<ClearanceNow | null>`(
        SELECT jsonb_build_object('status', c.status, 'group', c.reason_group, 'reason', c.reason, 'remarks', c.remarks, 'at', c.created_at)
        FROM enquiry_clearance c WHERE c.project_id = projects.id ORDER BY c.created_at DESC LIMIT 1
      )`,
      // For the Enquiry Report's RIL Rep. when the client has no rep.
      quotationTsm: sql<{ initials: string; zone: string | null } | null>`(
        SELECT jsonb_build_object('initials', q.tsm_initials, 'zone', q.tsm_zone)
        FROM ${quotation} q WHERE q.project_id = ${projects.id} AND q.tsm_initials IS NOT NULL ORDER BY q.created_at LIMIT 1
      )`,
    })
    .from(projects)
    .leftJoin(users, eq(projects.createdBy, users.id))
    .leftJoin(assignee, eq(projects.assignedTo, assignee.id))
    .where(where)
    // The columns picked on the list, in that order (blanks last either way), then newest first.
    .orderBy(...sortFromParam(params.get("sort")).map((s) => sql`${SORT_BY[s.key]} ${sql.raw(s.dir)} nulls last`), desc(projects.createdAt));

  const rows = paginated
    ? await base.limit(pageSize).offset((page - 1) * pageSize)
    : await base;

  const items = rows.map((r) => ({
    ...projectToDict(r.project, r.createdByName, r.assignedToName),
    // Overwrites status with the Technical status, so everything reading the
    // list's status gets it.
    ...enquiryStatusFields(r.project, r),
    quotation_count: r.quotationCount,
    clearance: r.clearance,
    quotation_tsm: r.quotationTsm,
    tat_due: r.tatDue,
    tat_days: r.tatDue ? Number(r.tatDays) : null,
  }));

  if (!paginated) return json(items);

  const [[{ total }], kpiRows] = await Promise.all([
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(projects)
      .where(where),
    // The Enquiries page KPI cards: each enquiry once, by type and both statuses.
    db.execute<{ spare: boolean; technical: string; commercial: string; n: number; op: number }>(sql`
      SELECT spare, technical, commercial, count(*)::int AS n, count(*) FILTER (WHERE op)::int AS op
      FROM (
        SELECT coalesce(projects.order_type = 'spare', false) AS spare,
               ${enquiryStatusShownSql} AS technical,
               ${commercialStatusShownSql} AS commercial,
               projects.released_to_operation_at IS NOT NULL AS op
        FROM ${projects} WHERE ${kpiWhere}
      ) per
      GROUP BY spare, technical, commercial
    `),
  ]);
  const kpis: EnquiryKpis = { pumps: 0, spares: 0, technical: {}, commercial: {}, spare: {}, sentToOperation: { pump: 0, spare: 0 } };
  const add = (m: Record<string, number>, k: string | null, n: number) => {
    if (k) m[k] = (m[k] ?? 0) + n;
  };
  for (const r of kpiRows.rows) {
    if (r.spare) {
      kpis.spares += r.n;
      kpis.sentToOperation.spare += r.op;
      // A spare's one status (what the Spare status filter matches).
      add(kpis.spare, r.commercial, r.n);
    } else {
      kpis.pumps += r.n;
      kpis.sentToOperation.pump += r.op;
      add(kpis.technical, r.technical, r.n);
      add(kpis.commercial, r.commercial, r.n);
    }
  }

  return json({
    items,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    kpis,
  });
}

export async function POST(req: Request) {
  // Only the User-Master (and system admins) create enquiries.
  let claims;
  try {
    claims = await requireEnquiryManager(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }

  const name = body.name;
  if (!name) {
    return error("'name' is required", 400);
  }

  // Enquiry no. (stored as project_code — column kept for compatibility) is
  // now user-supplied and required on create, replacing the earlier auto-
  // generated PRJ-NNN scheme. Uniqueness stays enforced by the DB constraint;
  // a duplicate falls through to the catch below and returns 409.
  const projectCode = String(body.project_code ?? body.projectCode ?? "").trim();
  if (!projectCode) {
    return error("'project_code' (Enquiry no.) is required", 400);
  }

  // Enquiry date: a calendar day (YYYY-MM-DD). Required on create.
  const enquiryDate = String(body.enquiryDate ?? body.enquiry_date ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(enquiryDate) || Number.isNaN(Date.parse(`${enquiryDate}T00:00:00Z`))) {
    return error("'enquiryDate' is required (YYYY-MM-DD)", 400);
  }

  // Derived from the verified session cookie, not client input — a client
  // could otherwise attribute a project to any arbitrary user id.
  const createdBy = claims.sub;

  const orderType = orderTypeFrom(body.orderType);
  if (!orderType) return error("'orderType' must be pump or spare", 400);
  const orderSubtype = orderSubtypeFrom(orderType, body.orderSubtype);
  if (!orderSubtype) return error(`Pick a ${orderTypeLabel(orderType).toLowerCase()} type`, 400);
  const enquiryCategory = enquiryCategoryFrom(body.enquiryCategory);
  if (!enquiryCategory) return error("'enquiryCategory' must be regular or project", 400);
  const remarks = typeof body.remarks === "string" ? body.remarks.trim().slice(0, 2000) : "";
  if (enquiryCategory === "project" && !remarks) return error(PROJECT_REMARKS_REQUIRED, 400);

  // Assigned to a worker or the master; the creator when none is picked.
  const assignedToId = String(body.assignedTo ?? "").trim() || createdBy;
  const assignedTo = await findAssignee(createdBy, assignedToId);
  if (!assignedTo) return error("Pick a worker (or yourself) to assign the enquiry to", 400);

  let project: typeof projects.$inferSelect;
  try {
    [project] = await db
      .insert(projects)
      .values({
        projectCode,
        name: String(name),
        customerName: (body.customer as string) ?? null,
        industry: (body.industry as string) ?? null,
        enquiryDate,
        remarks: remarks || null,
        enquiryCategory,
        clientCode: (body.clientCode as string) ?? "Pending",
        // New projects start "Pending" — flips to "In Progress" once General
        // Information is saved, "Completed" once the final report is generated.
        status: (body.status as string) ?? "Pending",
        createdBy,
        orderType,
        orderSubtype,
        assignedTo: assignedTo.id,
        assignedBy: createdBy,
        assignedAt: new Date(),
        // Their bell tells them, unless the creator kept it.
        assigneeUnread: assignedTo.id !== createdBy,
        ...clientDetailsFrom(body),
      })
      .returning();
  } catch (e) {
    // unique_violation on (project_code, order_type, version_no): an enquiry no. once per
    // order type - one pump and one spare may share it. A friendly 409, not a 500.
    if (isUniqueViolation(e)) {
      return error(`A ${orderType === "spare" ? "spare" : "pump"} enquiry with no. "${projectCode}" already exists`, 409);
    }
    throw e;
  }

  // No tag is created with the enquiry (user, 2026-11-19): tags are added by hand
  // ("Add tag" on the Enquiries list). Until then the enquiry has none and shows
  // as Pending. A spare order has no tags: it is quoted part by part on its
  // Commercial page.

  const [creator] = await db.select({ name: users.name }).from(users).where(eq(users.id, createdBy)).limit(1);
  const createdByName = creator?.name ?? null;
  const assignedName = assignedTo.name || assignedTo.email;

  await logAudit(req, {
    action: "enquiry.create",
    entity: "projects",
    entityId: project.id,
    detail: `Created enquiry ${project.projectCode} (${orderTypeLabel(orderType)} - ${orderSubtypeLabel(orderSubtype)}, ${enquiryCategory === "project" ? "Project" : "Regular"}), assigned to ${assignedName}`,
  });

  return json(projectToDict(project, createdByName, assignedTo.name), 201);
}
