"use server";

import { revalidatePath } from "next/cache";
import { query } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { asTesterAdmin } from "@/lib/test-orders";
import { readinessMissingForItem } from "@/lib/drawing-readiness";
import { logAudit } from "@/lib/audit";
import { subjectForItem } from "@/lib/audit-subject";
import { emitNotification } from "@/lib/notifications";
import { getOrderLabel } from "@/lib/orders";
import { canEditChild, canEditSection } from "@/lib/roles";
import { PUMP_LIKE } from "@/lib/order-schema";
import { OTHER_PART_SECTION, partDrawingStatus, type PartListItem } from "@/lib/part-drawings";

export type PartDrawingResult = { ok: true } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type EcFacts = { order_id: string; ec_no: string | null; item_type: string | null; part_drawing: string | null };

async function ecFacts(itemId: string): Promise<EcFacts | null> {
  if (!UUID_RE.test(itemId)) return null;
  const res = await query<EcFacts>(
    `SELECT it.order_id, it.ec_no, it.item_type, pl.part_drawing
       FROM order_items it LEFT JOIN order_planning pl ON pl.item_id = it.id
      WHERE it.id = $1`,
    [itemId]
  );
  return res.rows[0] ?? null;
}

async function partRows(itemId: string): Promise<Record<string, unknown>[]> {
  const res = await query<Record<string, unknown>>(
    `SELECT * FROM order_part_drawings WHERE item_id = $1 ORDER BY seq`,
    [itemId]
  );
  return res.rows;
}

const keyOf = (p: { section?: unknown; part_no?: unknown; part_name?: unknown }) =>
  [p.section, p.part_no, p.part_name].map((v) => String(v ?? "").trim().toLowerCase()).join("|");

/**
 * Who hears of Drawing's part drawing work, under Drawing in the feed: Planning,
 * and Central Visibility unless Central did it themselves.
 */
function drawingNoticeRoles(actorRole: string): string[] {
  return actorRole === "central_visibility" ? ["planning"] : ["planning", "central_visibility"];
}

function refresh() {
  revalidatePath("/risansi/departments/planning");
  revalidatePath("/risansi/departments/drawing");
}

/**
 * Drawing's call on an EC: its GAD Standard (No) or Non Standard (Yes), and
 * for a Non Standard one the parts it needs drawn. Parts no longer picked are
 * dropped; those already there keep what has been recorded. Standard keeps the
 * parts, so Non Standard again brings them back.
 */
export async function savePartSelectionAction(
  itemId: string,
  required: string,
  parts: PartListItem[]
): Promise<PartDrawingResult> {
  const user = await asTesterAdmin(await getCurrentUser(), itemId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_drawing_revisions")) {
    return { ok: false, error: "Only Drawing can choose Standard or Non Standard." };
  }
  const ec = await ecFacts(itemId);
  if (!ec) return { ok: false, error: "EC not found." };
  if (!PUMP_LIKE.includes(String(ec.item_type ?? ""))) {
    return { ok: false, error: "Part drawings are for pump ECs." };
  }
  const missing = await readinessMissingForItem(itemId);
  if (missing) return { ok: false, error: missing };
  const yes = required === "Yes";
  // Each part once, named; an "other" carries its own name.
  const wanted = new Map<string, PartListItem>();
  for (const p of Array.isArray(parts) ? parts : []) {
    const name = String(p?.part_name ?? "").trim().slice(0, 200);
    if (!name) continue;
    const item = {
      section: String(p.section ?? OTHER_PART_SECTION).trim().slice(0, 100) || OTHER_PART_SECTION,
      part_no: String(p.part_no ?? "").trim().slice(0, 50),
      part_name: name,
    };
    wanted.set(keyOf(item), item);
  }
  // Non Standard may be saved before its parts are known: it stays Pending until they are picked and drawn.

  try {
    const existing = yes ? await partRows(itemId) : [];
    const have = new Set(existing.map(keyOf));
    const drop = existing.filter((r) => !wanted.has(keyOf(r))).map((r) => String(r.id));
    // A part with files uploaded comes off only once they are deleted (Planning hears each).
    if (drop.length > 0) {
      const withFiles = await query<{ part_name: string }>(
        `SELECT DISTINCT pd.part_name FROM order_part_drawing_files f JOIN order_part_drawings pd ON pd.id = f.part_id
          WHERE f.part_id = ANY($1::uuid[]) AND f.deleted_at IS NULL`,
        [drop]
      );
      if (withFiles.rows.length) {
        return { ok: false, error: `Delete the files of ${withFiles.rows.map((r) => r.part_name).join(", ")} before taking it off.` };
      }
    }
    await query(
      `INSERT INTO order_planning (item_id, part_drawing) VALUES ($1, $2)
       ON CONFLICT (item_id) DO UPDATE SET part_drawing = EXCLUDED.part_drawing`,
      [itemId, yes ? "Yes" : "No"]
    );
    let added = 0;
    let removed = 0;
    const addedNames: string[] = [];
    if (yes) {
      if (drop.length > 0) {
        await query(`DELETE FROM order_part_drawings WHERE item_id = $1 AND id = ANY($2)`, [itemId, drop]);
        removed = drop.length;
      }
      for (const [k, p] of wanted) {
        if (have.has(k)) continue;
        await query(
          `INSERT INTO order_part_drawings (item_id, section, part_no, part_name) VALUES ($1, $2, NULLIF($3, ''), $4)`,
          [itemId, p.section, p.part_no, p.part_name]
        );
        added++;
        addedNames.push(p.part_name);
      }
    }
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Part drawing",
      details: yes
        ? `GAD Non Standard · ${wanted.size} part${wanted.size === 1 ? "" : "s"} (${added} added, ${removed} removed)`
        : "GAD Standard",
      subject: await subjectForItem(itemId),
    });
    // Planning hears Drawing's call when it changes, and a Non Standard GAD's parts when they change.
    const wasYes = String(ec.part_drawing ?? "").trim().toLowerCase() === "yes";
    const wasSet = String(ec.part_drawing ?? "").trim() !== "";
    if (!wasSet || wasYes !== yes || (yes && (added > 0 || removed > 0))) {
      const so = (await getOrderLabel(ec.order_id)) ?? ec.order_id;
      const where = `${so} · EC ${ec.ec_no ?? "—"}`;
      const names = [...wanted.values()].map((p) => p.part_name);
      const list = (n: string[]) => (n.length > 6 ? `${n.slice(0, 6).join(", ")} +${n.length - 6} more` : n.join(", "));
      const message = !yes
        ? `GAD Standard: no part drawings — ${where}`
        : wasYes && wasSet
          ? `Part drawings changed: ${names.length} to make${addedNames.length ? ` (added ${list(addedNames)})` : ""}${removed ? `, ${removed} removed` : ""} — ${where}`
          : `GAD Non Standard: ${names.length ? `${names.length} part drawing${names.length === 1 ? "" : "s"} to make (${list(names)})` : "parts to be picked"} — ${where}`;
      await emitNotification({ roles: drawingNoticeRoles(user.role), orderId: ec.order_id, itemId, type: "drawing", message });
    }
    refresh();
    return { ok: true };
  } catch (error) {
    console.error("savePartSelection failed:", error);
    return { ok: false, error: "Could not save the parts." };
  }
}

/** Drawing marks parts drawn: each part's Complete, date, DOCs link and remarks. */
export async function savePartProgressAction(
  itemId: string,
  rows: { id: string; completed: string; completed_date: string; doc_link?: string; remarks: string }[]
): Promise<PartDrawingResult> {
  const user = await asTesterAdmin(await getCurrentUser(), itemId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_drawing_revisions")) {
    return { ok: false, error: "Only Drawing can mark part drawings." };
  }
  const ec = await ecFacts(itemId);
  if (!ec) return { ok: false, error: "EC not found." };
  const missing = await readinessMissingForItem(itemId);
  if (missing) return { ok: false, error: missing };
  for (const r of rows) {
    if (r.completed === "Yes" && r.completed_date && !/^\d{4}-\d{2}-\d{2}$/.test(r.completed_date)) {
      return { ok: false, error: "A completed date is not a date." };
    }
    const link = String(r.doc_link ?? "").trim();
    if (link && !/^https?:\/\/\S+$/i.test(link)) {
      return { ok: false, error: "A DOCs link must be a web address (https://…)." };
    }
  }
  try {
    const existing = await partRows(itemId);
    const before = partDrawingStatus(ec.part_drawing, existing);
    const oldLink = new Map(existing.map((p) => [String(p.id), String(p.doc_link ?? "").trim()]));
    // Part drawings are uploaded as files now: a SharePoint link already there may stay or go, but none is added.
    for (const r of rows) {
      const now = String(r.doc_link ?? "").trim();
      if (now && now !== (oldLink.get(String(r.id)) ?? "")) {
        return { ok: false, error: "Upload the part's files instead: a SharePoint link can no longer be added." };
      }
    }
    const partName = new Map(existing.map((p) => [String(p.id), String(p.part_name ?? "").trim()]));
    const wasDone = new Set(existing.filter((p) => String(p.completed ?? "").trim().toLowerCase() === "yes").map((p) => String(p.id)));
    // Parts drawn with this save: Planning hears each one.
    const drawn: string[] = [];
    // Parts whose SharePoint link was removed: Planning hears.
    const relinked: string[] = [];
    for (const r of rows) {
      if (!UUID_RE.test(String(r.id))) continue;
      const done = r.completed === "Yes";
      // A link replaced (or removed) is kept: the old one, when and by whom.
      const was = oldLink.get(String(r.id)) ?? "";
      const now = String(r.doc_link ?? "").trim().slice(0, 2000);
      const replaced = was && was !== now ? JSON.stringify([{ link: was, until: new Date().toISOString(), by: user.full_name }]) : null;
      if (replaced) relinked.push(partName.get(String(r.id)) || "a part");
      if (done && !wasDone.has(String(r.id))) drawn.push(partName.get(String(r.id)) || "a part");
      await query(
        `UPDATE order_part_drawings
            SET completed = $3, completed_date = $4::date, remarks = NULLIF($5, ''), doc_link = NULLIF($6, ''),
                doc_link_history = CASE WHEN $7::jsonb IS NULL THEN doc_link_history ELSE doc_link_history || $7::jsonb END
          WHERE id = $1 AND item_id = $2`,
        [
          r.id,
          itemId,
          done ? "Yes" : null,
          done && r.completed_date ? r.completed_date : null,
          String(r.remarks ?? "").trim().slice(0, 1000),
          now,
          replaced,
        ]
      );
    }
    const after = partDrawingStatus(ec.part_drawing, await partRows(itemId));
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Part drawing",
      details: `Part drawings: ${after ? `${after.done}/${after.total} complete` : "updated"}`,
      subject: await subjectForItem(itemId),
    });
    // Planning hears when a part's SharePoint link is removed — only then, not on every save.
    if (relinked.length) {
      const so = (await getOrderLabel(ec.order_id)) ?? ec.order_id;
      await emitNotification({
        roles: drawingNoticeRoles(user.role),
        orderId: ec.order_id,
        itemId,
        type: "drawing",
        message: `Part drawing SharePoint link removed by ${user.full_name}: ${relinked.join(", ")} — ${so} · EC ${ec.ec_no ?? "—"}`,
      });
    }
    // Planning hears each part drawn, and when the EC's part drawings are all done.
    const allDone = after?.label === "Fully complete" && before?.label !== "Fully complete";
    if (drawn.length || allDone) {
      const so = (await getOrderLabel(ec.order_id)) ?? ec.order_id;
      const count = after ? ` (${after.done} of ${after.total})` : "";
      const parts = drawn.length ? `: ${drawn.join(", ")}` : "";
      await emitNotification({
        roles: drawingNoticeRoles(user.role),
        orderId: ec.order_id,
        itemId,
        type: "drawing",
        message: allDone
          ? `Part drawings complete${count}${parts} — ${so} · EC ${ec.ec_no ?? "—"}`
          : `Part drawing${drawn.length === 1 ? "" : "s"} done${parts}${count} — ${so} · EC ${ec.ec_no ?? "—"}`,
      });
    }
    refresh();
    return { ok: true };
  } catch (error) {
    console.error("savePartProgress failed:", error);
    return { ok: false, error: "Could not save the part drawings." };
  }
}

// ---------------------------------------------------------------------------
// Part drawing files: PDFs and images Drawing uploads to the portal (2 MB each)
// ---------------------------------------------------------------------------

/** The most a part drawing file may weigh. */
const MAX_PART_FILE = 2 * 1024 * 1024;

/** The names a part drawing file may have: a PDF or an image. */
const PART_FILE_NAME = /\.(pdf|jpe?g|png|webp)$/i;

/** A part drawing file's type, by its first bytes (not its name): a PDF, JPEG, PNG or WebP, else null. */
function partFileType(bytes: Buffer): string | null {
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

type PartFacts = EcFacts & { part_id: string; item_id: string; part_name: string; doc_link: string | null };

async function partFacts(partId: string): Promise<PartFacts | null> {
  if (!UUID_RE.test(partId)) return null;
  const res = await query<PartFacts>(
    `SELECT pd.id AS part_id, pd.item_id, pd.part_name, pd.doc_link, it.order_id, it.ec_no, it.item_type, pl.part_drawing
       FROM order_part_drawings pd
       JOIN order_items it ON it.id = pd.item_id
       LEFT JOIN order_planning pl ON pl.item_id = it.id
      WHERE pd.id = $1`,
    [partId]
  );
  return res.rows[0] ?? null;
}

/** Drawing (or Central) working on one part's files, or why not. */
async function partEditor(partId: string) {
  const part = await partFacts(partId);
  if (!part) return { error: "Part not found." } as const;
  const user = await asTesterAdmin(await getCurrentUser(), part.item_id);
  if (!user) return { error: "You are not signed in." } as const;
  if (!canEditChild(user.role, "order_drawing_revisions")) return { error: "Only Drawing can change part drawing files." } as const;
  const missing = await readinessMissingForItem(part.item_id);
  if (missing) return { error: missing } as const;
  return { user, part } as const;
}

/** "SO26/1/999 · EC 123", for a part's notice. */
async function partWhere(part: PartFacts): Promise<string> {
  return `${(await getOrderLabel(part.order_id)) ?? part.order_id} · EC ${part.ec_no ?? "—"}`;
}

/**
 * One file (a PDF or an image) onto a part. The browser sends them one at a time (each well under a
 * request's limit) and then notifyPartFilesAddedAction once, so Planning hears
 * a single notice for the lot.
 */
export async function uploadPartFileAction(
  partId: string,
  form: FormData
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const got = await partEditor(partId);
  if ("error" in got) return { ok: false, error: got.error ?? "Not allowed." };
  const { user, part } = got;
  if (String(part.part_drawing ?? "").trim().toLowerCase() !== "yes") {
    return { ok: false, error: "Part drawings are for a Non Standard GAD." };
  }
  const file = form.get("file");
  if (!(file instanceof File)) return { ok: false, error: "No file was sent." };
  const name = file.name.trim().slice(0, 200) || "part-drawing";
  if (!PART_FILE_NAME.test(name)) return { ok: false, error: `${name}: only a PDF or an image (JPG, PNG, WebP) can be uploaded.` };
  if (file.size === 0) return { ok: false, error: `${name} is empty.` };
  if (file.size > MAX_PART_FILE) return { ok: false, error: `${name} is over 2 MB.` };
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = partFileType(bytes);
  if (!type) return { ok: false, error: `${name} is not a PDF or an image.` };
  try {
    const res = await query<{ id: string }>(
      `INSERT INTO order_part_drawing_files (part_id, item_id, file_name, mime_type, file_size, file_data, uploaded_by, uploaded_by_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [part.part_id, part.item_id, name, type, bytes.length, bytes, user.id, user.full_name || user.email]
    );
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Part drawing",
      details: `Uploaded ${name} to ${part.part_name}`,
      subject: await subjectForItem(part.item_id),
    });
    return { ok: true, id: res.rows[0].id };
  } catch (error) {
    console.error("uploadPartFile failed:", error);
    return { ok: false, error: `Could not upload ${name}.` };
  }
}

/** After an upload: Planning hears once which files went onto which parts of the EC. */
export async function notifyPartFilesAddedAction(itemId: string, fileIds: string[]): Promise<PartDrawingResult> {
  const user = await asTesterAdmin(await getCurrentUser(), itemId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_drawing_revisions")) return { ok: false, error: "Only Drawing uploads part drawings." };
  const ec = await ecFacts(itemId);
  if (!ec) return { ok: false, error: "EC not found." };
  const ids = (Array.isArray(fileIds) ? fileIds : []).filter((id) => UUID_RE.test(String(id))).slice(0, 200);
  try {
    // Only this user's own uploads on this EC, still there.
    const res = await query<{ part_name: string; names: string[] }>(
      `SELECT pd.part_name, array_agg(f.file_name ORDER BY f.uploaded_at) AS names
         FROM order_part_drawing_files f JOIN order_part_drawings pd ON pd.id = f.part_id
        WHERE f.id = ANY($1::uuid[]) AND f.item_id = $2 AND f.uploaded_by = $3 AND f.deleted_at IS NULL
        GROUP BY pd.part_name, pd.seq ORDER BY pd.seq`,
      [ids, itemId, user.id]
    );
    if (res.rows.length) {
      const so = (await getOrderLabel(ec.order_id)) ?? ec.order_id;
      await emitNotification({
        roles: drawingNoticeRoles(user.role),
        orderId: ec.order_id,
        itemId,
        type: "drawing",
        message: `Part drawing files uploaded by ${user.full_name}: ${res.rows.map((r) => `${r.part_name} — ${r.names.join(", ")}`).join("; ")} — ${so} · EC ${ec.ec_no ?? "—"}`,
      });
    }
    refresh();
    return { ok: true };
  } catch (error) {
    console.error("notifyPartFilesAdded failed:", error);
    return { ok: false, error: "The files are up, but Planning could not be told." };
  }
}

/** Delete a part drawing file: its contents go, its name stays in the part's history. Planning hears. */
export async function deletePartFileAction(fileId: string): Promise<PartDrawingResult> {
  if (!UUID_RE.test(fileId)) return { ok: false, error: "File not found." };
  const f = await query<{ part_id: string }>(`SELECT part_id FROM order_part_drawing_files WHERE id = $1 AND deleted_at IS NULL`, [fileId]);
  if (!f.rows[0]) return { ok: false, error: "That file is already gone." };
  const got = await partEditor(f.rows[0].part_id);
  if ("error" in got) return { ok: false, error: got.error ?? "Not allowed." };
  const { user, part } = got;
  try {
    const gone = await query<{ file_name: string }>(
      `UPDATE order_part_drawing_files SET deleted_at = now(), deleted_by_name = $2, file_data = NULL
        WHERE id = $1 AND deleted_at IS NULL RETURNING file_name`,
      [fileId, user.full_name || user.email]
    );
    const name = gone.rows[0]?.file_name;
    if (!name) return { ok: false, error: "That file is already gone." };
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Part drawing",
      details: `Deleted ${name} from ${part.part_name}`,
      subject: await subjectForItem(part.item_id),
    });
    await emitNotification({
      roles: drawingNoticeRoles(user.role),
      orderId: part.order_id,
      itemId: part.item_id,
      type: "drawing",
      message: `Part drawing file deleted by ${user.full_name}: ${part.part_name} — ${name} — ${await partWhere(part)}`,
    });
    refresh();
    return { ok: true };
  } catch (error) {
    console.error("deletePartFile failed:", error);
    return { ok: false, error: "Could not delete the file." };
  }
}

/**
 * A part that keeps its SharePoint link: Drawing says its files there were
 * updated, and what changed. Kept on the part; Planning hears.
 */
export async function markSharePointUpdatedAction(partId: string, remark: string): Promise<PartDrawingResult> {
  const got = await partEditor(partId);
  if ("error" in got) return { ok: false, error: got.error ?? "Not allowed." };
  const { user, part } = got;
  if (!String(part.doc_link ?? "").trim()) return { ok: false, error: "This part has no SharePoint link." };
  const text = String(remark ?? "").trim().slice(0, 500);
  if (!text) return { ok: false, error: "Write what changed." };
  try {
    await query(
      `UPDATE order_part_drawings SET link_updates = COALESCE(link_updates, '[]'::jsonb) || $2::jsonb WHERE id = $1`,
      [part.part_id, JSON.stringify([{ at: new Date().toISOString(), by: user.full_name || user.email, remark: text }])]
    );
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "Part drawing",
      details: `${part.part_name}: updated in SharePoint — ${text}`,
      subject: await subjectForItem(part.item_id),
    });
    await emitNotification({
      roles: drawingNoticeRoles(user.role),
      orderId: part.order_id,
      itemId: part.item_id,
      type: "drawing",
      message: `Part drawing updated in SharePoint by ${user.full_name}: ${part.part_name} — ${text} — ${await partWhere(part)}`,
    });
    refresh();
    return { ok: true };
  } catch (error) {
    console.error("markSharePointUpdated failed:", error);
    return { ok: false, error: "Could not save that." };
  }
}

/** Planning marks the parts a pump or Spare EC is short of, and how many of each; the list replaces the last. */
export async function saveShortageAction(
  itemId: string,
  parts: (PartListItem & { qty?: number | string | null; moc?: string | null })[],
  /** The EC's shortage remarks: one for the EC. Left as it is when not sent. */
  remarks?: string | null
): Promise<PartDrawingResult> {
  const user = await asTesterAdmin(await getCurrentUser(), itemId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditSection(user.role, "order_planning")) {
    return { ok: false, error: "Only Planning can mark shortages." };
  }
  const ec = await ecFacts(itemId);
  if (!ec) return { ok: false, error: "EC not found." };
  if (![...PUMP_LIKE, "Spare"].includes(String(ec.item_type ?? ""))) {
    return { ok: false, error: "Shortages are for pump and Spare ECs." };
  }
  const wanted = new Map<string, PartListItem & { qty: number; moc: string }>();
  for (const p of Array.isArray(parts) ? parts : []) {
    const name = String(p?.part_name ?? "").trim().slice(0, 200);
    if (!name) continue;
    // How many are short: a whole number above nought, for every part.
    const qty = Number(String(p.qty ?? "").trim());
    if (!Number.isInteger(qty) || qty <= 0) return { ok: false, error: `Enter how many ${name} are short.` };
    const item = {
      section: String(p.section ?? OTHER_PART_SECTION).trim().slice(0, 100) || OTHER_PART_SECTION,
      part_no: String(p.part_no ?? "").trim().slice(0, 50),
      part_name: name,
      qty,
      // Its material (MOC), when given.
      moc: String(p.moc ?? "").trim().slice(0, 100),
    };
    wanted.set(keyOf(item), item);
  }
  try {
    const existing = await query<Record<string, unknown>>(
      `SELECT * FROM order_part_shortages WHERE item_id = $1 ORDER BY seq`,
      [itemId]
    );
    const have = new Map(existing.rows.map((r) => [keyOf(r), r]));
    const drop = existing.rows.filter((r) => !wanted.has(keyOf(r))).map((r) => String(r.id));
    if (drop.length > 0) {
      await query(`DELETE FROM order_part_shortages WHERE item_id = $1 AND id = ANY($2)`, [itemId, drop]);
    }
    let added = 0;
    for (const [k, p] of wanted) {
      const row = have.get(k);
      if (row) {
        // Already short: only its qty and MOC may have changed.
        if (Number(row.qty) !== p.qty || String(row.moc ?? "") !== p.moc) {
          await query(`UPDATE order_part_shortages SET qty = $2, moc = NULLIF($3, '') WHERE id = $1`, [row.id, p.qty, p.moc]);
          added++;
        }
        continue;
      }
      await query(
        `INSERT INTO order_part_shortages (item_id, section, part_no, part_name, qty, moc) VALUES ($1, $2, NULLIF($3, ''), $4, $5, NULLIF($6, ''))`,
        [itemId, p.section, p.part_no, p.part_name, p.qty, p.moc]
      );
      added++;
    }
    // The EC's remarks on its shortage, one for the EC.
    if (remarks !== undefined && remarks !== null) {
      const text = String(remarks).trim().slice(0, 1000);
      const was = await query<{ shortage_remarks: string | null }>(`SELECT shortage_remarks FROM order_planning WHERE item_id = $1`, [itemId]);
      if ((was.rows[0]?.shortage_remarks ?? "") !== text) {
        await query(
          `INSERT INTO order_planning (item_id, shortage_remarks) VALUES ($1, NULLIF($2, ''))
           ON CONFLICT (item_id) DO UPDATE SET shortage_remarks = EXCLUDED.shortage_remarks`,
          [itemId, text]
        );
        added++;
      }
    }
    if (added > 0 || drop.length > 0) {
      await logAudit({
        actor: { id: user.id, email: user.email, role: user.role },
        action: "order.update",
        category: "activity",
        target: "Shortage",
        details: wanted.size
          ? `Shortage: ${[...wanted.values()].map((p) => `${p.part_name} ×${p.qty}${p.moc ? ` (MOC ${p.moc})` : ""}`).join(", ")}`
          : "Shortage cleared",
        subject: await subjectForItem(itemId),
      });
    }
    refresh();
    return { ok: true };
  } catch (error) {
    console.error("saveShortage failed:", error);
    return { ok: false, error: "Could not save the shortage." };
  }
}

/** The parts named under Others before, to tick from the list. */
export async function listPartExtrasAction(): Promise<(PartListItem & { id: string })[]> {
  const user = await getCurrentUser();
  if (!user) return [];
  const r = await query<{ id: string; part_no: string; part_name: string }>(
    `SELECT id, part_no, part_name FROM part_list_extras ORDER BY lower(part_name), part_no`
  );
  return r.rows.map((p) => ({ id: p.id, section: OTHER_PART_SECTION, part_no: p.part_no, part_name: p.part_name }));
}

/** A part named under Others joins the list (once), for everyone to tick next time. */
export async function addPartExtraAction(input: { part_no: string; part_name: string }): Promise<{ ok: true; item: PartListItem & { id: string } } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditChild(user.role, "order_drawing_revisions") && !canEditSection(user.role, "order_planning")) {
    return { ok: false, error: "Only Drawing or Planning add parts." };
  }
  const part_name = String(input?.part_name ?? "").trim().slice(0, 200);
  const part_no = String(input?.part_no ?? "").trim().slice(0, 50);
  if (!part_name) return { ok: false, error: "Give the part a name." };
  // Already there (any case): the one in the list stands.
  const r = await query<{ id: string; part_no: string; part_name: string }>(
    `WITH ins AS (
       INSERT INTO part_list_extras (part_no, part_name, created_by_name) VALUES ($1, $2, $3)
       ON CONFLICT (lower(btrim(part_name)), lower(btrim(part_no))) DO NOTHING
       RETURNING id, part_no, part_name)
     SELECT id, part_no, part_name FROM ins
     UNION ALL
     SELECT id, part_no, part_name FROM part_list_extras
      WHERE lower(btrim(part_name)) = lower($2) AND lower(btrim(part_no)) = lower($1)
     LIMIT 1`,
    [part_no, part_name, user.full_name || user.email]
  );
  const p = r.rows[0];
  if (!p) return { ok: false, error: "Could not add the part." };
  return { ok: true, item: { id: p.id, section: OTHER_PART_SECTION, part_no: p.part_no, part_name: p.part_name } };
}

const mayEditParts = (role: string) => canEditChild(role, "order_drawing_revisions") || canEditSection(role, "order_planning");

/** Correct an added part in the list. ECs that already have it keep it as it was named. */
export async function updatePartExtraAction(
  id: string,
  input: { part_no: string; part_name: string }
): Promise<{ ok: true; item: PartListItem & { id: string } } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!mayEditParts(user.role)) return { ok: false, error: "Only Drawing or Planning edit parts." };
  if (!UUID_RE.test(id)) return { ok: false, error: "Part not found." };
  const part_name = String(input?.part_name ?? "").trim().slice(0, 200);
  const part_no = String(input?.part_no ?? "").trim().slice(0, 50);
  if (!part_name) return { ok: false, error: "Give the part a name." };
  const clash = await query(
    `SELECT 1 FROM part_list_extras WHERE id <> $1 AND lower(btrim(part_name)) = lower($2) AND lower(btrim(part_no)) = lower($3)`,
    [id, part_name, part_no]
  );
  if (clash.rows.length) return { ok: false, error: "That part is already in the list." };
  const r = await query<{ id: string; part_no: string; part_name: string }>(
    `UPDATE part_list_extras SET part_no = $2, part_name = $3 WHERE id = $1 RETURNING id, part_no, part_name`,
    [id, part_no, part_name]
  );
  const p = r.rows[0];
  if (!p) return { ok: false, error: "Part not found." };
  return { ok: true, item: { id: p.id, section: OTHER_PART_SECTION, part_no: p.part_no, part_name: p.part_name } };
}

/** Take an added part off the list. ECs that already have it keep it. */
export async function deletePartExtraAction(id: string): Promise<PartDrawingResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!mayEditParts(user.role)) return { ok: false, error: "Only Drawing or Planning delete parts." };
  if (!UUID_RE.test(id)) return { ok: false, error: "Part not found." };
  await query(`DELETE FROM part_list_extras WHERE id = $1`, [id]);
  return { ok: true };
}

/** A part of a pump list (MMP / PCP) as the picker edits it. */
export type ListPart = PartListItem & { id: string };

/**
 * The pump's parts lists from the database: its own when its type names one
 * (MMP a Rota pump, PCP a Screw pump), both when it says neither.
 */
export async function listPumpPartListsAction(pumpType: string): Promise<{ title: string; parts: ListPart[] }[]> {
  const user = await getCurrentUser();
  if (!user) return [];
  const t = String(pumpType ?? "").trim().toUpperCase();
  const want = t === "MMP" ? ["MMP"] : t === "PCP" ? ["PCP"] : ["MMP", "PCP"];
  const r = await query<{ id: string; list: string; section: string; part_no: string; part_name: string }>(
    `SELECT id, list, section, part_no, part_name FROM part_list_items WHERE list = ANY($1::text[]) ORDER BY list, seq, lower(part_name)`,
    [want]
  );
  const TITLE: Record<string, string> = { MMP: "Rota Pump (MMP)", PCP: "Screw Pump (PCP)" };
  return want.map((l) => ({
    title: TITLE[l],
    parts: r.rows.filter((p) => p.list === l).map((p) => ({ id: p.id, section: p.section, part_no: p.part_no, part_name: p.part_name })),
  }));
}

/** Correct a part of a pump list. ECs that already have it keep it as it was named. */
export async function updatePumpPartAction(
  id: string,
  input: { part_no: string; part_name: string }
): Promise<{ ok: true; item: ListPart } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!mayEditParts(user.role)) return { ok: false, error: "Only Drawing or Planning edit parts." };
  if (!UUID_RE.test(id)) return { ok: false, error: "Part not found." };
  const part_name = String(input?.part_name ?? "").trim().slice(0, 200);
  const part_no = String(input?.part_no ?? "").trim().slice(0, 50);
  if (!part_name) return { ok: false, error: "Give the part a name." };
  const clash = await query(
    `SELECT 1 FROM part_list_items x JOIN part_list_items me ON me.id = $1 AND me.list = x.list
      WHERE x.id <> $1 AND lower(btrim(x.part_name)) = lower($2) AND lower(btrim(x.part_no)) = lower($3)`,
    [id, part_name, part_no]
  );
  if (clash.rows.length) return { ok: false, error: "That part is already in the list." };
  const r = await query<{ id: string; section: string; part_no: string; part_name: string }>(
    `UPDATE part_list_items SET part_no = $2, part_name = $3, updated_by_name = $4, updated_at = now()
      WHERE id = $1 RETURNING id, section, part_no, part_name`,
    [id, part_no, part_name, user.full_name || user.email]
  );
  const p = r.rows[0];
  return p ? { ok: true, item: p } : { ok: false, error: "Part not found." };
}

/** Take a part off a pump list. ECs that already have it keep it. */
export async function deletePumpPartAction(id: string): Promise<PartDrawingResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!mayEditParts(user.role)) return { ok: false, error: "Only Drawing or Planning delete parts." };
  if (!UUID_RE.test(id)) return { ok: false, error: "Part not found." };
  await query(`DELETE FROM part_list_items WHERE id = $1`, [id]);
  return { ok: true };
}
