"use server";

import { revalidatePath } from "next/cache";
import { query, withTransaction } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { VERSION_REQUESTERS, requesterLabel } from "@/lib/amendments-shared";
import { canMakeVersions } from "@/lib/roles";
import { isClosedStatus } from "@/lib/dept-view";
import type { DeptKey } from "@/lib/dept-completion";
import { deptInvolvedInOrder } from "@/lib/orders";
import { logAudit } from "@/lib/audit";
import { emitNotification } from "@/lib/notifications";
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
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  try {
    const data = await getVersionsData(orderId, version === null ? null : Math.trunc(version), user);
    return data ? { ok: true, data } : { ok: false, error: "Only Order Making, Central Visibility or Admin opens an SO's versions." };
  } catch (error) {
    console.error("loadOrderVersions failed:", error);
    return { ok: false, error: "Could not load the versions." };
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
  if (!dept || !CHOICE_DEPTS[dept]) return { ok: false, error: "Only Drawing, Purchase, Quality, Planning and Assembly & Packing open their earlier versions here." };
  try {
    const data = await getDeptVersionsData(orderId, version === null ? null : Math.trunc(version), dept);
    return data ? { ok: true, data } : { ok: false, error: "This SO has no earlier version." };
  } catch (error) {
    console.error("loadDeptVersions failed:", error);
    return { ok: false, error: "Could not load the earlier version." };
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
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  const forDept = user.role === "admin" && asDept && CHOICE_DEPTS[asDept] ? asDept : null;
  const dept = forDept ?? ecChangeDept(user.role);
  if (!dept || !CHOICE_DEPTS[dept]) return { ok: false, error: "Only Drawing, Purchase, Quality, Planning and Assembly & Packing choose on a version." };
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
      details: `v${res.version}: ${CHOICE_DEPTS[dept]} — ${CHOICE_LABEL[choice]}${flushed}`,
      subject,
    });
    // Central Visibility hears what each department chose.
    await emitNotification({
      roles: ["central_visibility"],
      orderId,
      type: "dept_update",
      message: `${label} v${res.version}: ${CHOICE_DEPTS[dept]} — ${CHOICE_LABEL[choice]}${flushed}`,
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
  const user = await getCurrentUser();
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

/**
 * Order Making PO, Central Visibility or Admin saves a Pump SO as it stands as a read-only version; the SO
 * goes on as the next version, a copy of it, which they then edit as usual.
 * The departments working on it hear of the new version.
 */
export async function createOrderVersionAction(orderId: string, reason: string, requestedBy: string[] = []): Promise<NewVersionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canMakeVersions(user.role)) return { ok: false, error: "Only Order Making PO, Central Visibility or Admin makes a new version of an SO." };
  const why = reason.trim().slice(0, 1000);
  if (!why) return { ok: false, error: "Say why the new version is made." };
  // Who asked for it: the client and / or departments, at least one.
  const askers = VERSION_REQUESTERS.filter((k) => (Array.isArray(requestedBy) ? requestedBy : []).includes(k));
  if (askers.length === 0) return { ok: false, error: "Pick who asked for the new version." };
  const askedBy = askers.map(requesterLabel).join(", ");

  try {
    const o = (
      await query<{ so_no: string | null; sl_no: number; order_type: string | null; status_override: string | null }>(
        `SELECT so_no, sl_no::int AS sl_no, order_type, status_override FROM orders WHERE id = $1`,
        [orderId]
      )
    ).rows[0];
    if (!o) return { ok: false, error: "Order not found." };
    if (!isVersionedType(o.order_type)) return { ok: false, error: "Only a Pump SO has versions." };
    if (isClosedStatus(o.status_override)) return { ok: false, error: "This SO is cancelled or diverted." };
    const label = o.so_no ?? `#${o.sl_no}`;

    const { frozen, current } = await withTransaction((client) =>
      freezeVersion(client, { orderId, reason: why, requestedBy: [...askers], userId: user.id, userName: user.full_name.trim() || user.email })
    );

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
        details: `New version: v${frozen} saved read-only, the SO is now v${current} — asked by ${askedBy} — reason: ${why}`,
        subject: { orderId, soNo: label },
      }),
      emitNotification({
        roles,
        orderId,
        type: "dept_update",
        message: `${label} revised to v${current} · ${why} (asked by ${askedBy}) · v${frozen} is kept read-only under the SO's Versions`,
      }),
    ]);
    revalidatePath("/risansi/departments/order-making");
    revalidatePath(`/risansi/orders/${orderId}`);
    revalidatePath(`/risansi/orders/${orderId}/versions`);
    return { ok: true, version: current };
  } catch (error) {
    console.error("createOrderVersion failed:", error);
    return { ok: false, error: "Could not make the new version." };
  }
}

/** What deleting the SO's current version would undo: the version now and the one before, and the files. */
export type VersionDeletePreview = { data: VersionsData; files: VersionDeleteFiles };

export async function loadVersionDeletePreviewAction(
  orderId: string
): Promise<{ ok: true; preview: VersionDeletePreview } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canMakeVersions(user.role)) return { ok: false, error: "Only Order Making PO, Central Visibility or Admin deletes a version of an SO." };
  try {
    const data = await getVersionsData(orderId, null, user);
    if (!data) return { ok: false, error: "Order not found." };
    if (data.currentNo < 1 || !data.before) return { ok: false, error: "This SO has no earlier version to go back to." };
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
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You are not signed in." };
  if (!canMakeVersions(user.role)) return { ok: false, error: "Only Order Making PO, Central Visibility or Admin deletes a version of an SO." };
  const why = reason.trim().slice(0, 1000);
  if (!why) return { ok: false, error: "Say why the version is deleted." };

  try {
    const o = (
      await query<{ so_no: string | null; sl_no: number; order_type: string | null; status_override: string | null }>(
        `SELECT so_no, sl_no::int AS sl_no, order_type, status_override FROM orders WHERE id = $1`,
        [orderId]
      )
    ).rows[0];
    if (!o) return { ok: false, error: "Order not found." };
    if (!isVersionedType(o.order_type)) return { ok: false, error: "Only a Pump SO has versions." };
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
    const lost = docsNotBack ? ` · ${docsNotBack} QC document(s) deleted in v${deleted} could not come back` : "";
    await Promise.all([
      logAudit({
        actor: { id: user.id, email: user.email, role: user.role },
        action: "order.update",
        category: "activity",
        target: label,
        details: `Version deleted: v${deleted} removed, the SO is back to v${current} as it was saved — reason: ${why}${lost}`,
        subject: { orderId, soNo: label },
      }),
      emitNotification({
        roles,
        orderId,
        type: "dept_update",
        message: `${label}: v${deleted} deleted, back to v${current} as it was saved · ${why}`,
      }),
    ]);
    revalidatePath("/risansi/departments/order-making");
    revalidatePath(`/risansi/orders/${orderId}`);
    revalidatePath(`/risansi/orders/${orderId}/versions`);
    return { ok: true, version: current };
  } catch (error) {
    if (error instanceof VersionDeleteError) return { ok: false, error: error.message };
    console.error("deleteCurrentVersion failed:", error);
    return { ok: false, error: "Could not delete the version. Nothing was changed." };
  }
}
