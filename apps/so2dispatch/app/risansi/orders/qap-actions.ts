"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { logAudit } from "@/lib/audit";
import { subjectForOrder } from "@/lib/audit-subject";
import { canEditQapFiles, canSeeQapFiles } from "@/lib/roles";
import { QAP_KIND_LABEL, isQapKind } from "@/lib/qap";
import { deleteQapFile, insertQapFile, listQapFiles, type QapFileMeta } from "@/lib/qap-files";

export type QapResult = { ok: true } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BYTES = 8 * 1024 * 1024; // under the server action's body cap

/** A QAP SO's files, for its pop-up. */
export async function listQapFilesAction(orderId: string): Promise<QapFileMeta[]> {
  const user = await getCurrentUser();
  if (!user || !canSeeQapFiles(user.role)) return [];
  return listQapFiles(orderId);
}

/** Central uploads a QAP SO's client-approved QAP or technical datasheet. */
export async function uploadQapFilesAction(orderId: string, kind: string, formData: FormData): Promise<QapResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditQapFiles(user.role)) return { ok: false, error: "Only Central Visibility uploads the QAP files." };
  if (!UUID_RE.test(orderId)) return { ok: false, error: "SO not found." };
  if (!isQapKind(kind)) return { ok: false, error: "Unknown file." };
  const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { ok: false, error: "Choose a file." };
  const tooBig = files.find((f) => f.size > MAX_BYTES);
  if (tooBig) return { ok: false, error: `"${tooBig.name}" is larger than 8MB.` };
  try {
    for (const file of files) {
      await insertQapFile(orderId, kind, { name: file.name, mimeType: file.type || null, size: file.size, data: Buffer.from(await file.arrayBuffer()) }, user.id);
    }
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: "QAP files",
      details: `${QAP_KIND_LABEL[kind]}: uploaded ${files.map((f) => `"${f.name}"`).join(", ")}`,
      subject: await subjectForOrder(orderId),
    });
  } catch (e) {
    console.error("uploadQapFilesAction", e);
    return { ok: false, error: "Could not upload the file." };
  }
  revalidatePath("/risansi/orders");
  revalidatePath("/risansi/departments/qc");
  return { ok: true };
}

/** Central removes one. */
export async function deleteQapFileAction(id: string): Promise<QapResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canEditQapFiles(user.role)) return { ok: false, error: "Only Central Visibility removes the QAP files." };
  const gone = await deleteQapFile(id);
  if (!gone) return { ok: false, error: "File not found." };
  await logAudit({
    actor: { id: user.id, email: user.email, role: user.role },
    action: "order.update",
    category: "activity",
    target: "QAP files",
    details: `${isQapKind(gone.kind) ? QAP_KIND_LABEL[gone.kind] : gone.kind}: removed "${gone.file_name}"`,
    subject: await subjectForOrder(gone.order_id),
  });
  revalidatePath("/risansi/orders");
  revalidatePath("/risansi/departments/qc");
  return { ok: true };
}
