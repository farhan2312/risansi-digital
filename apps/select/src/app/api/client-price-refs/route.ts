import { and, desc, eq, ilike, isNotNull, or, sql, type SQL } from "drizzle-orm";

import { error, json } from "@/lib/api";
import { logAudit } from "@/lib/audit";
import { AuthError, decodeToken } from "@/lib/auth";
import { fileDateFromName, priceRefUrlProblem } from "@/lib/client-price-ref";
import { db } from "@/lib/db";
import { canAddPriceRefs } from "@/lib/roles";
import { clientPriceRef as pumpRef, clientSpareRef } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

// GET /api/client-price-refs?clientCode=…&q=… — client pump price reference
// files (links to SharePoint; the files are never read or changed here).
//   clientCode  the files matched to that sales client
//   q           words, each in the file name, client name or client code
//               (any client, incl. files not matched to a client)
// At least one is required. Newest file date first; undated names last.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  // kind=spare: the client SPARE price reference files (same shape, user 2026-11-16).
  const clientPriceRef = params.get("kind") === "spare" ? (clientSpareRef as unknown as typeof pumpRef) : pumpRef;
  const clientCode = (params.get("clientCode") ?? "").trim();
  const words = (params.get("q") ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!clientCode && words.length === 0) return error("Give 'clientCode' or 'q'", 400);

  const filters: SQL[] = [];
  if (clientCode) filters.push(eq(clientPriceRef.clientCode, clientCode));
  for (const w of words) {
    const like = `%${w.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
    filters.push(
      or(ilike(clientPriceRef.fileName, like), ilike(clientPriceRef.clientName, like), ilike(clientPriceRef.clientCode, like))!,
    );
  }

  const rows = await db
    .select({
      id: clientPriceRef.id,
      clientCode: clientPriceRef.clientCode,
      clientName: clientPriceRef.clientName,
      fileName: clientPriceRef.fileName,
      url: clientPriceRef.url,
      fileDate: clientPriceRef.fileDate,
    })
    .from(clientPriceRef)
    .where(and(...filters))
    .orderBy(sql`${clientPriceRef.fileDate} desc nulls last`, desc(clientPriceRef.fileName))
    .limit(100);
  return json(rows);
}

// POST /api/client-price-refs {kind?: "spare", clientCode, clientName?, url, fileName, fileDate?}
// (user, 2026-12-23) - adds a SharePoint price reference link to a client, from Client
// Quoted Prices. Only the link is kept; the file is never read or changed. A Risansi
// SharePoint link; the file name is unique across the list (as the imported ones); the
// date defaults to the name's ddmmyyyy. Not for the view-only roles or operation. Audited.
export async function POST(req: Request) {
  let claims;
  try {
    claims = await decodeToken(req);
  } catch (e) {
    if (e instanceof AuthError) return error(e.message, e.statusCode);
    throw e;
  }
  if (!canAddPriceRefs(claims.role)) return error("Not available for your role.", 403);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return error("Request body must be JSON", 400);
  }
  const spare = body.kind === "spare";
  const table = spare ? (clientSpareRef as unknown as typeof pumpRef) : pumpRef;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  let clientCode = text(body.clientCode, 100);
  let clientName = text(body.clientName, 255) || null;
  const url = text(body.url, 2000);
  const fileName = text(body.fileName, 300);
  if (!clientCode) return error("Only for a client with a client code.", 400);
  const badUrl = priceRefUrlProblem(url);
  if (badUrl) return error(badUrl, 400);
  if (!fileName) return error("Give the file name.", 400);
  const typedDate = text(body.fileDate, 10);
  if (typedDate && !/^\d{4}-\d{2}-\d{2}$/.test(typedDate)) return error("Pick a valid file date.", 400);
  const fileDate = typedDate || fileDateFromName(fileName) || null;

  const [sameName] = await db.select({ c: table.clientName }).from(table).where(sql`lower(${table.fileName}) = lower(${fileName})`).limit(1);
  if (sameName) return error(`A file named "${fileName}" is already listed${sameName.c ? ` (${sameName.c})` : ""}.`, 409);
  const [sameUrl] = await db.select({ n: table.fileName }).from(table).where(and(eq(table.url, url), sql`lower(${table.clientCode}) = lower(${clientCode})`)).limit(1);
  if (sameUrl) return error(`This link is already listed as "${sameUrl.n}".`, 409);

  // A client with price refs already: the link joins them under the name they have, so
  // the client stays one entry (user, 2026-12-24); a new client starts its list.
  const [known] = await db
    .select({ c: table.clientCode, n: table.clientName })
    .from(table)
    .where(and(sql`lower(${table.clientCode}) = lower(${clientCode})`, isNotNull(table.clientName)))
    .limit(1);
  if (known?.c) clientCode = known.c;
  if (known?.n) clientName = known.n;

  const [row] = await db
    .insert(table)
    .values({ clientCode, clientName, fileName, url, fileDate })
    .returning({ id: table.id, clientCode: table.clientCode, clientName: table.clientName, fileName: table.fileName, url: table.url, fileDate: table.fileDate });
  await logAudit(req, {
    action: "client_price_ref.add",
    entity: spare ? "client_spare_ref" : "client_price_ref",
    entityId: row.id,
    detail: `${clientCode}${clientName ? ` ${clientName}` : ""}: ${spare ? "spare" : "pump"} price ref "${fileName}" added`,
  });
  return json(row, 201);
}
