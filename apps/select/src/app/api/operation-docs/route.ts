import { type SQL, and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { error, json } from "@/lib/api";
import { AuthError, decodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { driveGroupOf, erpQuotationNumber, groupsIn, withoutVersionSuffix } from "@/lib/commercial";
import { driveGearedInput, enquiryTags, motorDriveInput, projects, quotation, techDocVersion, users } from "@/lib/db/schema";
import { ORDER_SUBTYPES, canSeeOperationDocs, orderSubtypeLabel } from "@/lib/roles";
import {
  MIGRATED_BY,
  MIGRATED_NAME,
  OPERATION_DOCS_PAGE_SIZE,
  SAVED_DOC_KINDS,
  operationDocKinds,
  type OperationDoc,
  type OperationDocOptions,
  type OperationDocsList,
  type QuotationLine,
  type SideVersion,
  type SavedDocKind,
} from "@/lib/saved-docs";
import { dotDate } from "@/lib/tech-doc";
import { docLinksOrNull, type DocLinkKind, type DocLinks } from "@/lib/doc-links";

export const dynamic = "force-dynamic";

const reviewer = alias(users, "reviewer");
const sender = alias(users, "sender");
const mailer = alias(users, "mailer");
const assignee = alias(users, "assignee");

/** Per enquiry, its quotations' lines: the ERP quotation no. and the quotation date, one per
 *  drive group - from the ERP, not the documents (user, 2026-12-31; before, what the saved
 *  documents printed). No ERP serial: no line (no fallback to the portal's no.). Technical and
 *  Commercial are the same line. A "_V1" an older serial carries is left off: the version is
 *  in its own column.
 *  A pump: only the drive groups its tags use now, as the documents (user, 2026-12-31) - a
 *  quotation left from a drive the tags no longer use is not listed, and "/GB" etc. follows the
 *  serial only when more than one group remains. No tag on a drive: every quotation, as before. */
type QuoteLines = { commercial: string; technical: string };
async function savedQuotationLines(projectIds: string[], byTagDrives: boolean): Promise<Map<string, QuoteLines[]>> {
  const out = new Map<string, QuoteLines[]>();
  if (projectIds.length === 0) return out;
  const [allQuotes, tagRows] = await Promise.all([
    db.select().from(quotation).where(inArray(quotation.projectId, projectIds)).orderBy(asc(quotation.driveGroup)),
    byTagDrives
      ? db
          .select({ projectId: enquiryTags.projectId, driveSystem: motorDriveInput.driveSystem, gearedConfig: driveGearedInput.gearedConfigType })
          .from(enquiryTags)
          .leftJoin(motorDriveInput, eq(motorDriveInput.tagId, enquiryTags.id))
          .leftJoin(driveGearedInput, eq(driveGearedInput.tagId, enquiryTags.id))
          .where(inArray(enquiryTags.projectId, projectIds))
      : Promise.resolve([]),
  ]);
  // The drive groups each enquiry's tags use now.
  const used = new Map<string, string[]>();
  for (const id of projectIds) {
    const groups: string[] = groupsIn(tagRows.filter((r) => r.projectId === id).map((r) => driveGroupOf(r.driveSystem, r.gearedConfig)));
    used.set(id, groups);
  }
  const quotes = allQuotes.filter((q) => {
    const groups = used.get(q.projectId) ?? [];
    return groups.length === 0 || groups.includes(q.driveGroup);
  });
  for (const q of quotes) {
    const mixed = quotes.filter((x) => x.projectId === q.projectId).length > 1;
    const erp = erpQuotationNumber(q, mixed);
    if (!erp) continue;
    const line = withoutVersionSuffix(`${erp}, Dt. ${dotDate(q.quoteDate)}`);
    out.set(q.projectId, [...(out.get(q.projectId) ?? []), { commercial: line, technical: line }]);
  }
  return out;
}

/** The Quotation column (user, 2026-12-17): the lines of the documents sent - Technical
 *  only: the Technical line; Commercial only: the Commercial one; Techno-Commercial, or
 *  Technical and Commercial: both, labelled, or one unlabelled line when they are the same.
 *  Client's own format: only the documents with a SharePoint link were shared. */
function sentSides(sent: string[], links: DocLinks | null): { tech: boolean; comm: boolean } {
  const shared = links ? sent.filter((k) => links[k as DocLinkKind]?.length) : sent;
  return {
    tech: shared.includes("technical") || shared.includes("techno"),
    comm: shared.includes("commercial") || shared.includes("techno"),
  };
}

function quotationColumn(groups: QuoteLines[], sent: string[], links: DocLinks | null): QuotationLine[] {
  const { tech, comm } = sentSides(sent, links);
  return groups.flatMap((g): QuotationLine[] => {
    // One quotation for both sides (user, 2026-12-18): no side label, whichever documents went.
    if ((tech || comm) && g.technical === g.commercial) return [{ side: null, line: g.commercial }];
    if (tech && comm)
      return [
        { side: "Technical", line: g.technical },
        { side: "Commercial", line: g.commercial },
      ];
    if (tech) return [{ side: "Technical", line: g.technical }];
    if (comm) return [{ side: "Commercial", line: g.commercial }];
    return [];
  });
}

/** The Version column, by the same rule (user, 2026-12-17): the Technical version, the
 *  Commercial one, or both - one, unlabelled, when they are the same (always, from 2026-12-18).
 *  Nothing shared: the enquiry's. */
function versionColumn(v: { technical: number; commercial: number; enquiry: number }, sent: string[], links: DocLinks | null): SideVersion[] {
  const { tech, comm } = sentSides(sent, links);
  // One number for both sides (user, 2026-12-18): no side label, whichever documents went.
  if ((tech || comm) && v.technical === v.commercial) return [{ side: null, version: v.technical }];
  if (tech && comm)
    return [
      { side: "Technical", version: v.technical },
      { side: "Commercial", version: v.commercial },
    ];
  if (tech) return [{ side: "Technical", version: v.technical }];
  if (comm) return [{ side: "Commercial", version: v.commercial }];
  return [{ side: null, version: v.enquiry }];
}

// The names shown: the Sep / Oct 2026 backfill's "by" is "Migrated" (lib/saved-docs MIGRATED_BY).
const reviewerName = sql<string | null>`CASE WHEN ${projects.reviewedBy} = ${MIGRATED_BY}::uuid THEN ${MIGRATED_NAME} ELSE ${reviewer.name} END`;
const senderName = sql<string | null>`CASE WHEN ${projects.releasedToOperationBy} = ${MIGRATED_BY}::uuid THEN ${MIGRATED_NAME} ELSE ${sender.name} END`;
const mailerName = sql<string | null>`CASE WHEN ${projects.mailedBy} = ${MIGRATED_BY}::uuid THEN ${MIGRATED_NAME} ELSE ${mailer.name} END`;

/** What the search box looks through, lower case: the enquiry no. and the version shown,
 *  the quotation nos. (its saved quotations', and what was typed on the sheet), client,
 *  client code, reps and zone. */
const searchText = sql<string>`lower(concat_ws(' ',
  ${projects.projectCode},
  'V' || CASE WHEN ${projects.orderType} = 'spare' THEN ${projects.commercialVersionNo} ELSE ${projects.versionNo} END,
  ${projects.name}, ${projects.clientCode}, ${projects.clientPrimaryRep}, ${projects.clientSecondaryReps}, ${projects.clientZone},
  ${projects.spareDocEdits}->>'quotation',
  (SELECT string_agg(concat_ws(' ',
      'RIL/QT/' || coalesce(q.region_code, '-') || '/'
        || CASE WHEN q.fin_year ~ '^[0-9]{4}$' THEN left(q.fin_year, 2) || '-' || right(q.fin_year, 2) ELSE q.fin_year END
        || '/' || q.product_type || '/' || coalesce(q.erp_serial, q.serial::text),
      (SELECT qv.snapshot->'offer'->>'erpText' FROM quotation_version qv WHERE qv.quotation_id = q.id AND qv.track = 'client' ORDER BY qv.created_at DESC LIMIT 1)), ' ')
    FROM quotation q
    WHERE q.project_id = ${projects.id} AND (${projects.docLinks} IS NOT NULL OR EXISTS (SELECT 1 FROM quotation_version qv WHERE qv.quotation_id = q.id AND qv.track = 'client')))
))`;

const many = (params: URLSearchParams, key: string) =>
  params
    .getAll(key)
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, 200);
const dateOrNull = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v) : null);
const list = (values: string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);
const anyOf = (col: SQL, values: string[]) => sql`trim(coalesce(${col}, '')) IN (${list(values)})`;

// GET /api/operation-docs?type=pump|spare&mine=1&page=&q=&subtype=&rep=&zone=&market=
//   &reviewer=&sender=&format=&mailed=all|mailed|not&from=&to= — the enquiry versions reviewed and
// sent to operation, newest enquiry first (as the Enquiries list), a page of 50, searched
// and filtered here (user, 2026-11-30). The filters taking several values repeat the key.
// { items, total (matching the filters), all (before them), page, pageSize, options (each
// dropdown's choices, from the whole list) }. An older version stays after a new one is
// made; only what was sent to operation shows.
// mine=1: the enquiries the caller created (V0's creator; a new version's differs).
export async function GET(req: Request) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  if (!canSeeOperationDocs(claims.role)) return error("Not available for your role.", 403);
  const params = new URL(req.url).searchParams;
  const type = params.get("type");
  const mine = params.get("mine") === "1";
  if (type !== "pump" && type !== "spare") return error("'type' must be pump or spare", 400);
  const page = Math.max(1, Math.floor(Number(params.get("page")) || 1));

  // The list before the filters: this type, sent to operation, and (mine) the caller's.
  const base = and(
    isNotNull(projects.releasedToOperationAt),
    eq(projects.orderType, type),
    mine ? sql`(select v0.created_by from projects v0 where v0.id = coalesce(${projects.rootProjectId}, ${projects.id})) = ${claims.sub}` : undefined,
  );

  // The filters, each matching any of its picks. The pump / spare type is picked by its label.
  const words = (params.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10);
  const subtypeLabels = many(params, "subtype");
  const subtypes = [...ORDER_SUBTYPES.pump, ...ORDER_SUBTYPES.spare].filter((o) => subtypeLabels.includes(o.label)).map((o) => String(o.value));
  const reps = many(params, "rep");
  const zones = many(params, "zone");
  const markets = many(params, "market");
  const reviewers = many(params, "reviewer");
  const senders = many(params, "sender");
  // Client's own format (user, 2026-12-17): ticked on Review (doc_links set) or not.
  const formats = many(params, "format");
  const own = formats.includes("Client's own format");
  const portal = formats.includes("Portal format");
  const mailed = params.get("mailed");
  const from = dateOrNull(params.get("from"));
  const to = dateOrNull(params.get("to"));
  const where = and(
    base,
    ...words.map((w) => sql`strpos(${searchText}, ${w}) > 0`),
    subtypeLabels.length ? (subtypes.length ? inArray(projects.orderSubtype, subtypes) : sql`false`) : undefined,
    reps.length
      ? sql`(${anyOf(sql`${projects.clientPrimaryRep}`, reps)} OR EXISTS (SELECT 1 FROM unnest(string_to_array(coalesce(${projects.clientSecondaryReps}, ''), ',')) x WHERE trim(x) IN (${list(reps)})))`
      : undefined,
    zones.length ? anyOf(sql`${projects.clientZone}`, zones) : undefined,
    markets.length ? anyOf(sql`${projects.clientMarketType}`, markets) : undefined,
    reviewers.length ? anyOf(reviewerName, reviewers) : undefined,
    senders.length ? anyOf(senderName, senders) : undefined,
    own !== portal ? sql`coalesce(jsonb_typeof(${projects.docLinks}), 'null') ${own ? sql`<>` : sql`=`} 'null'` : undefined,
    mailed === "mailed" ? isNotNull(projects.mailedAt) : mailed === "not" ? isNull(projects.mailedAt) : undefined,
    from ? gte(projects.releasedToOperationAt, from) : undefined,
    to ? lte(projects.releasedToOperationAt, to) : undefined,
  );

  const [rows, [{ total }], [{ all }], optionRows] = await Promise.all([
    db
      .select({
        id: projects.id,
        projectCode: projects.projectCode,
        enquiryDate: projects.enquiryDate,
        clientName: projects.name,
        clientCode: projects.clientCode,
        primaryRep: projects.clientPrimaryRep,
        secondaryReps: projects.clientSecondaryReps,
        zone: projects.clientZone,
        market: projects.clientMarketType,
        subtype: projects.orderSubtype,
        version: projects.versionNo,
        commercialVersion: projects.commercialVersionNo,
        technicalVersion: projects.technicalVersionNo,
        reviewedAt: projects.reviewedAt,
        reviewedByName: reviewerName,
        sentAt: projects.releasedToOperationAt,
        sentByName: senderName,
        mailedAt: projects.mailedAt,
        mailedById: projects.mailedBy,
        mailedByName: mailerName,
        // Who the enquiry is assigned to (user, 2026-12-03).
        assignedToName: assignee.name,
        assignedAt: projects.assignedAt,
        operationDocs: projects.operationDocs,
        // A pump other than PCP may have no Technical Data Sheet to save.
        hasTechnical: sql<boolean>`exists (select 1 from ${techDocVersion} s where s.project_id = ${projects.id})`,
        links: projects.docLinks,
      })
      .from(projects)
      .leftJoin(reviewer, eq(reviewer.id, projects.reviewedBy))
      .leftJoin(sender, eq(sender.id, projects.releasedToOperationBy))
      .leftJoin(mailer, eq(mailer.id, projects.mailedBy))
      .leftJoin(assignee, eq(assignee.id, projects.assignedTo))
      .where(where)
      // Newest enquiry first, as the Enquiries list (user, 2026-11-30); not by when it was sent.
      .orderBy(desc(projects.createdAt), desc(projects.releasedToOperationAt), desc(projects.id))
      .limit(OPERATION_DOCS_PAGE_SIZE)
      .offset((page - 1) * OPERATION_DOCS_PAGE_SIZE),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(projects)
      .leftJoin(reviewer, eq(reviewer.id, projects.reviewedBy))
      .leftJoin(sender, eq(sender.id, projects.releasedToOperationBy))
      .where(where),
    db.select({ all: sql<number>`count(*)::int` }).from(projects).where(base),
    // Each dropdown's choices, from the whole list (not narrowed by the other filters).
    db
      .selectDistinct({
        subtype: projects.orderSubtype,
        zone: projects.clientZone,
        market: projects.clientMarketType,
        primaryRep: projects.clientPrimaryRep,
        secondaryReps: projects.clientSecondaryReps,
        reviewer: reviewerName,
        sender: senderName,
      })
      .from(projects)
      .leftJoin(reviewer, eq(reviewer.id, projects.reviewedBy))
      .leftJoin(sender, eq(sender.id, projects.releasedToOperationBy))
      .where(base),
  ]);

  const sorted = (values: (string | null | undefined)[]) => [...new Set(values.map((v) => (v ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const options: OperationDocOptions = {
    subtype: sorted(optionRows.map((o) => orderSubtypeLabel(o.subtype))),
    zone: sorted(optionRows.map((o) => o.zone)),
    rep: sorted(optionRows.flatMap((o) => [o.primaryRep, ...(o.secondaryReps ?? "").split(",")])),
    market: sorted(optionRows.map((o) => o.market)),
    reviewer: sorted(optionRows.map((o) => o.reviewer)),
    sender: sorted(optionRows.map((o) => o.sender)),
  };

  const quotations = await savedQuotationLines(
    rows.map((r) => r.id),
    type === "pump",
  );
  const items: OperationDoc[] = rows.map(({ version, commercialVersion, technicalVersion, reviewedAt, sentAt, mailedAt, assignedAt, subtype, operationDocs, links, mailedById, ...r }) => {
    const sentDocs: SavedDocKind[] = type === "spare" ? ["commercial"] : (operationDocKinds(operationDocs) ?? SAVED_DOC_KINDS);
    const docLinks = docLinksOrNull(links);
    const groups = quotations.get(r.id) ?? [];
    return {
      ...r,
      mailedMigrated: mailedById === MIGRATED_BY,
      sentDocs,
      links: docLinks,
      subtype: orderSubtypeLabel(subtype),
      // A spare has one document, its quotation: no Technical / Commercial sides.
      quotations:
        type === "spare"
          ? groups.map((g) => ({ side: null, line: g.commercial }))
          : quotationColumn(groups, sentDocs, docLinks),
      version: type === "spare" ? commercialVersion : version,
      versions:
        type === "spare"
          ? [{ side: null, version: commercialVersion }]
          : versionColumn({ technical: technicalVersion, commercial: commercialVersion, enquiry: version }, sentDocs, docLinks),
      reviewedAt: reviewedAt?.toISOString() ?? null,
      sentAt: sentAt!.toISOString(),
      mailedAt: mailedAt?.toISOString() ?? null,
      assignedAt: assignedAt?.toISOString() ?? null,
    };
  });
  const out: OperationDocsList = { items, total, all, page, pageSize: OPERATION_DOCS_PAGE_SIZE, options };
  return json(out);
}
