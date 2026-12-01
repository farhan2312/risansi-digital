import { and, eq, isNotNull, sql } from "drizzle-orm";

import { error, isUniqueViolation, json } from "@/lib/api";
import { logAudit } from "@/lib/audit";
import { tryDecodeToken } from "@/lib/auth";
import { db } from "@/lib/db";
import { projects, quotation, quotationVersion } from "@/lib/db/schema";
import { NO_DRIVE_GROUP, NO_DRIVE_PARAM, SPARE_GROUP, finYearOf, isDriveGroup, parseErpSerial, quotationNumber } from "@/lib/commercial";
import { projectDriveGroups } from "@/lib/commercial-server";
import { buildSnapshot, loadQuotation, suggestedTsm, tsmById } from "@/lib/quotation-server";
import { workDenied, viewDenied } from "@/lib/enquiry-access";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

/** Today in India (the quotation date), yyyy-mm-dd. */
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

// GET /api/quotations?projectId=…&group=GM — one drive group's quotation (or
// null), plus the client's rep in sales (`clientTsm`). One quotation per
// enquiry AND drive group. The TSM is LOCKED to the client's rep; only when
// the client has none (or no client code) is it picked by hand.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const projectId = params.get("projectId") ?? "";
  const asked = params.get("group") ?? "";
  // NONE: client's own format with no drive system - the quotation stored with no group.
  const group = asked === NO_DRIVE_PARAM ? NO_DRIVE_GROUP : asked;
  if (!UUID.test(projectId)) return error("'projectId' query param is required", 400);
  const notYours = await viewDenied(req, { projectId });
  if (notYours) return notYours;
  if (!isDriveGroup(group) && group !== SPARE_GROUP && asked !== NO_DRIVE_PARAM) return error("'group' must be GM, GB, VB or DD", 400);
  // The quotation loads alongside the enquiry → client rep lookup.
  const [p, q] = await Promise.all([
    db
      .select({ clientCode: projects.clientCode })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1)
      .then(async ([row]) => (row ? { clientTsm: await suggestedTsm(row.clientCode).catch(() => null) } : null)),
    loadQuotation(projectId, group),
  ]);
  if (!p) return error("Enquiry not found", 404);
  return json({ quotation: q, clientTsm: p.clientTsm });
}

// POST /api/quotations {projectId, group, tsmRepId?} — creates one drive
// group's quotation for the enquiry: date = today, FY from it, region = the TSM's initials, internal
// V0 (with a snapshot of the prices), client version not sent yet. Serial =
// the enquiry's serial if another drive group already has one, else the next
// from quotation_serial_seq (6000, 6001, …). TSM = the client's rep in sales (tsmRepId is ignored then);
// tsmRepId is only used when the client has no rep.
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }
  const projectId = String(body.projectId ?? "");
  // NONE: client's own format with no tag on a drive system (user, 2026-12-01).
  const noDrive = body.group === NO_DRIVE_PARAM;
  const group = noDrive ? NO_DRIVE_GROUP : String(body.group ?? "");
  if (!UUID.test(projectId)) return error("'projectId' is required", 400);
  const noWork = await workDenied(req, { projectId });
  if (noWork) return noWork;
  const spare = group === SPARE_GROUP;
  if (!isDriveGroup(group) && !spare && !noDrive) return error("'group' must be GM, GB, VB or DD", 400);
  const erpSerial = parseErpSerial(body.erpSerial);
  if (erpSerial === undefined) return error("ERP serial: letters, digits, - or / only (max 30).", 400);

  const [p] = await db
    .select({ code: projects.projectCode, name: projects.name, clientCode: projects.clientCode, orderType: projects.orderType, spareQuote: projects.spareQuote, docLinks: projects.docLinks })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!p) return error("Enquiry not found", 404);
  const groups = await projectDriveGroups(projectId);
  if (spare !== (p.orderType === "spare")) return error(spare ? "This enquiry is not a spare order." : "A spare order has its own quotation.", 400);
  if (spare) {
    // Needed: the TSM (below) and ERP serial. Reference POs are per part, entered later.
    if (!erpSerial) return error("Enter the Quotation No. serial (ERP).", 400);
  }
  if (noDrive) {
    // Only for the client's own format, and only while no tag has a drive system.
    if (p.docLinks === null) return error("A quotation without a drive system is only for the client's own format.", 400);
    if (groups.length > 0) return error("This enquiry has tags with a drive system - generate their quotations instead.", 400);
    if (!erpSerial) return error("Enter the Quotation No. serial (ERP).", 400);
  } else if (!spare && !groups.includes(group as (typeof groups)[number])) return error("This enquiry has no tag on that drive system.", 400);

  let tsm;
  try {
    tsm = await suggestedTsm(p.clientCode);
  } catch {
    return error("Couldn't read the client's rep from the sales portal. Try again.", 502);
  }
  if (!tsm) {
    const tsmRepId = Number(body.tsmRepId);
    if (!Number.isInteger(tsmRepId)) return error("This client has no rep in sales — select the TSM.", 400);
    tsm = await tsmById(tsmRepId);
    if (!tsm) return error("That TSM was not found in the sales user list.", 400);
  }

  const claims = await tryDecodeToken(req);
  const createdBy = claims?.sub && UUID.test(claims.sub) ? claims.sub : null;
  const quoteDate = todayIst();
  const snapshot = await buildSnapshot(projectId, group);

  try {
    const created = await db.transaction(async (tx) => {
      // One serial per enquiry: its drive groups share it (they differ by the
      // /GM… suffix). The lock stops two groups created at once from each
      // taking a new number.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${projectId}))`);
      const [existing] = await tx
        .select({ serial: quotation.serial })
        .from(quotation)
        .where(and(eq(quotation.projectId, projectId), isNotNull(quotation.serial)))
        .limit(1);
      const serial =
        existing?.serial ??
        Number(
          (await tx.execute<{ n: string }>(sql`select nextval('quotation_serial_seq')::text as n`)).rows[0].n,
        );
      const [q] = await tx
        .insert(quotation)
        .values({
          projectId,
          driveGroup: group,
          productType: spare ? "SPR" : "PCP",
          quoteDate,
          finYear: finYearOf(quoteDate),
          serial,
          erpSerial,
          regionCode: tsm.initials,
          tsmRepId: tsm.id,
          tsmName: tsm.name,
          tsmInitials: tsm.initials,
          tsmZone: tsm.zone,
          clientCode: p.clientCode,
          clientName: p.name,
          internalVersion: 0,
          createdBy,
        })
        .returning();
      await tx.insert(quotationVersion).values({
        quotationId: q.id,
        track: "internal",
        version: 0,
        reason: "Quotation created",
        tsmName: tsm.name,
        tsmInitials: tsm.initials,
        snapshot,
        createdBy,
      });
      return q;
    });
    await logAudit(req, {
      action: "quotation.create",
      entity: "quotation",
      entityId: created.id,
      detail: `Created quotation ${quotationNumber(created, groups.length > 1)} for ${p.code} (TSM ${tsm.name}) — internal V0`,
    });
  } catch (err) {
    if (isUniqueViolation(err)) return error("This drive group already has a quotation.", 409);
    throw err;
  }
  return json(await loadQuotation(projectId, group), 201);
}
