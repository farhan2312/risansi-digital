"use server";

import { revalidatePath } from "next/cache";
import { query, withTransaction } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
// 360° View on a test order makes and deletes its amendments as Admin (lib/test-orders).
import { asTesterAdmin } from "@/lib/test-orders";
import { amendmentLabel, requesterLabel } from "@/lib/amendments-shared";
import { AmendmentError, listOpenRequests, lockOpenRequests, settleRequests, type OpenRequest } from "@/lib/amendments";
import { canMakeVersions } from "@/lib/roles";
import { isClosedStatus } from "@/lib/dept-view";
import type { DeptKey } from "@/lib/dept-completion";
import { deptInvolvedInOrder } from "@/lib/orders";
import { logAudit } from "@/lib/audit";
import { emitNotification, emitToUser } from "@/lib/notifications";
import {
  freezeVersion,
  getDeptVersionsData,
  getVersionsData,
  isVersionedType,
  VERSION_DEPT_ROLES,
  type DeptVersionsData,
  type VersionsData,
} from "@/lib/order-versions";
import { ecChangeDept } from "@/lib/ec-version-changes";
import { CHOICE_DEPTS, CHOICE_LABEL, chooseOnVersion, listVersionChoices, type DeptChoice, type VersionChoice } from "@/lib/version-choice";
import { subjectForOrder } from "@/lib/audit-subject";
import { deleteCurrentVersion, VersionDeleteError, versionDeleteFiles, type VersionDeleteFiles } from "@/lib/version-revert";

export type NewVersionResult = { ok: true; version: number } | { ok: false; error: string };

/** The SO's versions for the pop-up, at the version asked (the current one when null). */
export async function loadOrderVersionsAction(
  orderId: string,
  version: number | null
): Promise<{ ok: true; data: VersionsData } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  try {
    const data = await getVersionsData(orderId, version === null ? null : Math.trunc(version), user);
    return data ? { ok: true, data } : { ok: false, error: "Only Order Making, Central Visibility or Admin opens an SO's amendments." };
  } catch (error) {
    console.error("loadOrderVersions failed:", error);
    return { ok: false, error: "Could not load the amendments." };
  }
}

/** A department's earlier versions of the SO, its own work only, at the version asked (the one before the current when null). */
export async function loadDeptVersionsAction(
  orderId: string,
  version: number | null
): Promise<{ ok: true; data: DeptVersionsData } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  const dept = ecChangeDept(user.role);
  if (!dept || !CHOICE_DEPTS[dept]) return { ok: false, error: "Only Drawing, Purchase, Quality, Planning and Assembly & Packing open their earlier amendments here." };
  try {
    const data = await getDeptVersionsData(orderId, version === null ? null : Math.trunc(version), dept);
    return data ? { ok: true, data } : { ok: false, error: "This SO has no earlier amendment." };
  } catch (error) {
    console.error("loadDeptVersions failed:", error);
    return { ok: false, error: "Could not load the earlier amendment." };
  }
}

/**
 * A department's choice on the SO's new version: Not needed, or Acknowledge
 * with Copy (its work carried over) or Flush (its work on the ECs changed in
 * this version cleared; the version before keeps it). Once per version.
 * Admin may choose for a department (`asDept`), for testing.
 */
export async function chooseOnVersionAction(
  orderId: string,
  choice: VersionChoice,
  asDept?: string | null
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  const forDept = user.role === "admin" && asDept && CHOICE_DEPTS[asDept] ? asDept : null;
  const dept = forDept ?? ecChangeDept(user.role);
  if (!dept || !CHOICE_DEPTS[dept]) return { ok: false, error: "Only Drawing, Purchase, Quality, Planning and Assembly & Packing choose on an amendment." };
  try {
    const own = user.full_name.trim() || user.email;
    const name = forDept ? `${own} (Admin for ${CHOICE_DEPTS[forDept]})` : own;
    const res = await chooseOnVersion(orderId, dept, choice, { id: user.id, name });
    if (!res.ok) return res;
    const subject = await subjectForOrder(orderId);
    const label = subject?.soNo ?? orderId;
    const flushed = res.flushedEcs.length ? ` — cleared on ${res.flushedEcs.map((e) => e || "EC").join(", ")}` : "";
    await logAudit({
      actor: { id: user.id, email: user.email, role: user.role },
      action: "order.update",
      category: "activity",
      target: label,
      details: `${amendmentLabel(res.version)}: ${CHOICE_DEPTS[dept]} — ${CHOICE_LABEL[choice]}${flushed}`,
      subject,
    });
    // Central Visibility hears what each department chose.
    await emitNotification({
      roles: ["central_visibility"],
      orderId,
      type: "dept_update",
      message: `${label} ${amendmentLabel(res.version)}: ${CHOICE_DEPTS[dept]} — ${CHOICE_LABEL[choice]}${flushed}`,
    });
    revalidatePath(`/risansi/orders/${orderId}`);
    return { ok: true };
  } catch (error) {
    console.error("chooseOnVersion failed:", error);
    return { ok: false, error: "Could not save your choice." };
  }
}

/** Admin: what each department chose on the SO's current version (to choose for one, for testing). */
export async function versionChoicesAction(orderId: string): Promise<{ ok: true; choices: DeptChoice[] } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user || user.role !== "admin") return { ok: false, error: "Only Admin sees every department's choice here." };
  try {
    const v = (await query<{ version_no: number }>(`SELECT version_no FROM orders WHERE id = $1`, [orderId])).rows[0];
    if (!v) return { ok: false, error: "SO not found." };
    return { ok: true, choices: await listVersionChoices(orderId, Number(v.version_no) || 0) };
  } catch (error) {
    console.error("versionChoices failed:", error);
    return { ok: false, error: "Could not load the choices." };
  }
}

/** The SO's Open amendment requests: what a new amendment may settle. */
export async function openRequestsAction(orderId: string): Promise<{ ok: true; requests: OpenRequest[] } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canMakeVersions(user.role)) return { ok: false, error: "Only Order Making PO, Central Visibility or Admin makes an amendment." };
  try {
    return { ok: true, requests: await listOpenRequests(orderId) };
  } catch (error) {
    console.error("openRequests failed:", error);
    return { ok: false, error: "Could not load the open requests." };
  }
}

/**
 * Order Making PO, Central Visibility or Admin makes a Pump SO's next
 * amendment: the SO as it stands is kept read-only, and the SO goes on as the
 * next amendment, a copy of it, which they then edit as usual. Asked by the
 * client, and / or by the departments' Open requests it settles (each marked
 * Done in it). The departments working on it hear of it.
 */
export async function createOrderVersionAction(
  orderId: string,
  reason: string,
  byClient: boolean,
  requestIds: string[] = []
): Promise<NewVersionResult> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canMakeVersions(user.role)) return { ok: false, error: "Only Order Making PO, Central Visibility or Admin makes an amendment." };
  const why = reason.trim().slice(0, 1000);
  if (!why) return { ok: false, error: "Say why the amendment is made." };
  const ids = [...new Set((Array.isArray(requestIds) ? requestIds : []).filter((x) => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)))];
  if (!byClient && ids.length === 0) return { ok: false, error: "Pick who asked: the client, or the requests it settles." };

  try {
    const o = (
      await query<{ so_no: string | null; sl_no: number; order_type: string | null; status_override: string | null }>(
        `SELECT so_no, sl_no::int AS sl_no, order_type, status_override FROM orders WHERE id = $1`,
        [orderId]
      )
    ).rows[0];
    if (!o) return { ok: false, error: "Order not found." };
    if (!isVersionedType(o.order_type)) return { ok: false, error: "Only a Pump SO has amendments." };
    if (isClosedStatus(o.status_override)) return { ok: false, error: "This SO is cancelled or diverted." };
    const label = o.so_no ?? `#${o.sl_no}`;
    const userName = user.full_name.trim() || user.email;

    const { frozen, current, settled, askers } = await withTransaction(async (client) => {
      // The requests it settles, still Open, locked with it.
      const reqs = await lockOpenRequests(client, orderId, ids);
      const askers = [...(byClient ? ["client"] : []), ...new Set(reqs.map((r) => r.requested_side))];
      const made = await freezeVersion(client, { orderId, reason: why, requestedBy: askers, userId: user.id, userName });
      await settleRequests(client, ids, made.current, { id: user.id, name: userName });
      return { ...made, settled: reqs, askers };
    });
    const askedBy = askers.map(requesterLabel).join(", ");
    const amd = amendmentLabel(current);

    // Who works on it: each of them hears of the new version.
    const depts = Object.keys(VERSION_DEPT_ROLES) as DeptKey[];
    const involved = (await Promise.all(depts.map((d) => deptInvolvedInOrder(d, orderId).then((yes) => (yes ? d : null))))).filter(
      (d): d is DeptKey => d !== null
    );
    const roles = [...involved.map((d) => VERSION_DEPT_ROLES[d]), "central_visibility"];
    await Promise.all([
      logAudit({
        actor: { id: user.id, email: user.email, role: user.role },
        action: "order.update",
        category: "activity",
        target: label,
        details: `New amendment: ${label} is now ${amd} (${amendmentLabel(frozen)} kept read-only) — asked by ${askedBy} — reason: ${why}${settled.length ? ` — settles ${settled.length} request(s)` : ""}`,
        subject: { orderId, soNo: label },
      }),
      emitNotification({
        roles,
        orderId,
        type: "dept_update",
        message: `${label}: ${amd} made · ${why} (asked by ${askedBy}) · ${amendmentLabel(frozen)} is kept read-only under the SO's Amendments`,
      }),
      // Each requester hears their request was done in it.
      ...settled
        .filter((r) => r.requested_by && r.requested_by !== user.id)
        .map((r) =>
          emitToUser({
            userId: r.requested_by!,
            type: "amendment",
            orderId,
            message: `Your amendment request on ${label}${r.ec_nos.length ? ` (${r.ec_nos.join(", ")})` : ""} was done in ${amd} by ${userName}.`,
          })
        ),
    ]);
    revalidatePath("/risansi/departments/order-making");
    revalidatePath(`/risansi/orders/${orderId}`);
    revalidatePath(`/risansi/orders/${orderId}/versions`);
    return { ok: true, version: current };
  } catch (error) {
    if (error instanceof AmendmentError) return { ok: false, error: error.message };
    console.error("createOrderVersion failed:", error);
    return { ok: false, error: "Could not make the amendment." };
  }
}

/** What deleting the SO's current version would undo: the version now and the one before, and the files. */
export type VersionDeletePreview = { data: VersionsData; files: VersionDeleteFiles };

export async function loadVersionDeletePreviewAction(
  orderId: string
): Promise<{ ok: true; preview: VersionDeletePreview } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canMakeVersions(user.role)) return { ok: false, error: "Only Order Making PO, Central Visibility or Admin deletes an amendment of an SO." };
  try {
    const data = await getVersionsData(orderId, null, user);
    if (!data) return { ok: false, error: "Order not found." };
    if (data.currentNo < 1 || !data.before) return { ok: false, error: "This SO has no earlier amendment to go back to." };
    const files = await versionDeleteFiles(orderId, data.before);
    return { ok: true, preview: { data, files } };
  } catch (error) {
    console.error("loadVersionDeletePreview failed:", error);
    return { ok: false, error: "Could not read what the delete would undo." };
  }
}

/**
 * Order Making PO, Central Visibility or Admin deletes a Pump SO's current
 * version: the SO goes back to the version before, as it was saved, with every
 * department's work. The deleted version is kept on record. The departments
 * working on it hear of it.
 */
export async function deleteCurrentVersionAction(
  orderId: string,
  expected: number,
  reason: string
): Promise<{ ok: true; version: number } | { ok: false; error: string }> {
  const user = await asTesterAdmin(await getCurrentUser(), orderId);
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canMakeVersions(user.role)) return { ok: false, error: "Only Order Making PO, Central Visibility or Admin deletes an amendment of an SO." };
  const why = reason.trim().slice(0, 1000);
  if (!why) return { ok: false, error: "Say why the amendment is deleted." };

  try {
    const o = (
      await query<{ so_no: string | null; sl_no: number; order_type: string | null; status_override: string | null }>(
        `SELECT so_no, sl_no::int AS sl_no, order_type, status_override FROM orders WHERE id = $1`,
        [orderId]
      )
    ).rows[0];
    if (!o) return { ok: false, error: "Order not found." };
    if (!isVersionedType(o.order_type)) return { ok: false, error: "Only a Pump SO has amendments." };
    if (isClosedStatus(o.status_override)) return { ok: false, error: "This SO is cancelled or diverted." };
    const label = o.so_no ?? `#${o.sl_no}`;
    const userName = user.full_name.trim() || user.email;

    const { deleted, current, docsNotBack } = await withTransaction((client) =>
      deleteCurrentVersion(client, { orderId, expected: Math.trunc(expected), reason: why, userId: user.id, userName })
    );

    const depts = Object.keys(VERSION_DEPT_ROLES) as DeptKey[];
    const involved = (await Promise.all(depts.map((d) => deptInvolvedInOrder(d, orderId).then((yes) => (yes ? d : null))))).filter(
      (d): d is DeptKey => d !== null
    );
    const roles = [...involved.map((d) => VERSION_DEPT_ROLES[d]), "central_visibility"];
    const lost = docsNotBack ? ` · ${docsNotBack} QC document(s) deleted in ${amendmentLabel(deleted)} could not come back` : "";
    await Promise.all([
      logAudit({
        actor: { id: user.id, email: user.email, role: user.role },
        action: "order.update",
        category: "activity",
        target: label,
        details: `Amendment deleted: ${amendmentLabel(deleted)} removed, the SO is back to ${amendmentLabel(current)} as it was saved — reason: ${why}${lost}`,
        subject: { orderId, soNo: label },
      }),
      emitNotification({
        roles,
        orderId,
        type: "dept_update",
        message: `${label}: ${amendmentLabel(deleted)} deleted, back to ${amendmentLabel(current)} as it was saved · ${why}`,
      }),
    ]);
    revalidatePath("/risansi/departments/order-making");
    revalidatePath(`/risansi/orders/${orderId}`);
    revalidatePath(`/risansi/orders/${orderId}/versions`);
    return { ok: true, version: current };
  } catch (error) {
    if (error instanceof VersionDeleteError) return { ok: false, error: error.message };
    console.error("deleteCurrentVersion failed:", error);
    return { ok: false, error: "Could not delete the amendment. Nothing was changed." };
  }
}
