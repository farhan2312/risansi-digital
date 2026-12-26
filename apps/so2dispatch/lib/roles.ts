// Roles and per-department edit permissions. Plain module (no server imports)
// so both client components and server actions can use it.

import type { OrderTable } from "@/lib/order-schema";

export const ROLE_LABELS = {
  admin: "Admin",
  central_visibility: "Central Visibility",
  operations: "Proforma Invoice",
  accounts: "Accounts",
  drawing: "Drawing",
  planning: "Planning",
  purchase: "Purchase",
  qc: "Quality",
  assembly: "Assembly & Packing",
  // Dispatch is its own department, after Assembly & Packing: it invoices what
  // has been packed and records the dispatch. The role named `dispatch` used to
  // be the packing team — see the guarded rename in db/schema.sql.
  dispatch: "Dispatch",
  // Order Making PO: creates SOs, fills their Client and Purchase Order
  // details (and may fill the Sales Order details too), and assigns each SO
  // to an Order Making SO member. Central Visibility does the rest.
  order_making: "Order Making PO",
  // Order Making SO: fills the Sales Order details (SO No., date, value,
  // currency, quantity) of the SOs assigned to them — nothing else.
  order_making_so: "Order Making SO",
  // Sees what Central Visibility sees, read-only, for their own SOs only (the
  // orders whose Rep is the name Admin linked to the user). May post in an
  // SO's discussion.
  rep: "Rep",
  // A sales manager: a Rep's view of their own SOs and of every SO of the
  // reps who report to them. Who reports to whom is the sales portal's
  // manager_reps, read live (lib/market-intell.ts) — never kept here.
  rep_manager: "Rep Manager",
  // CRM: the Dashboard and the Orders list, read-only, for every SO — no
  // department pages, no chat.
  crm: "CRM",
  // 360° View: every SO and every page, Admin's included (seesAdminPages),
  // read-only — what those pages do stays Admin's. No chat, no notifications.
  view_360: "360° View",
  // Operation: what Central Visibility sees, read-only, for every SO — the
  // Dashboard, the Orders list, every department, the Dispatch Plan and the
  // Order Making page — changing nothing. May chat and post in an SO's
  // discussion, as a Rep. (Not `operations`, which is Proforma Invoice.)
  operation_view: "Operation",
  // Production: the Planning page and the Dispatch Plan, read-only, for the
  // SOs Planning works — changing nothing, no notifications, no client name.
  // May chat and post in an SO's discussion, as its own side.
  production: "Production",
} as const;

export type Role = keyof typeof ROLE_LABELS;

export const ALL_ROLES = Object.keys(ROLE_LABELS) as Role[];

// Roles selectable when requesting access. `central_visibility` grants
// cross-department access; `admin` also manages users.
export const REQUESTABLE_ROLES: Role[] = [
  "order_making",
  "order_making_so",
  "operations",
  "accounts",
  "drawing",
  "planning",
  "purchase",
  "qc",
  "assembly",
  "dispatch",
  "central_visibility",
  "crm",
  "view_360",
  "operation_view",
  "production",
  "admin",
];

// The single department role that owns (can edit) each order section table.
// The core `orders` identity is owned by Central Visibility. QC is owned by
// the `qc` role, but its Required QC Documents / Target Date fields are
// marked `centralOnly` in order-schema.ts (Mitali fills those; QC only fills
// Actual Date of Doc. Submission and Remarks).
const TABLE_OWNER: Record<OrderTable, Role> = {
  orders: "central_visibility",
  order_items: "central_visibility",
  order_billing: "operations",
  order_accounts: "accounts",
  order_drawing: "drawing",
  order_purchase: "purchase",
  order_qc: "qc",
  order_planning: "planning",
  order_assembly_dispatch: "assembly",
  // Dispatch owns its own SO-level row; the invoice cards hang off it.
  order_dispatch: "dispatch",
};

/** Admin and Central Visibility (Mitali). Own `centralOnly` fields. */
export function isCentral(role: string): boolean {
  return role === "admin" || role === "central_visibility";
}

/**
 * A sales Rep or Rep Manager: Central's view, read-only, of the SOs whose rep
 * is theirs — their own, and for a manager their team's too (User.rep_names).
 */
export function isRep(role: string): boolean {
  return role === "rep" || role === "rep_manager";
}

/** Admin, Rep and Rep Manager: the SO's Quotation No. on the Orders list, and its PO / Quotation search. */
export function seesOrderRefs(role: string): boolean {
  return role === "admin" || isRep(role);
}

/** CRM: every SO on the Dashboard and the Orders list, read-only — nothing else. */
export function isCrm(role: string): boolean {
  return role === "crm";
}

/** Operation: Central Visibility's view, read-only, of every SO — and chat, as a Rep. */
export function isOperationView(role: string): boolean {
  return role === "operation_view";
}

/** Production: the Planning page and the Dispatch Plan, read-only — and chat. */
export function isProduction(role: string): boolean {
  return role === "production";
}

/** 360° View: every SO and every page, Admin's included — read only. */
export function isView360(role: string): boolean {
  return role === "view_360";
}

/** Admin's pages (Users & Access, Reps, Audit Log, Bug Tracker, ERP API, Reports): Admin, and 360° View to read — what they do stays Admin's. */
export function seesAdminPages(role: string): boolean {
  return role === "admin" || isView360(role);
}

/** Who records an SO's follow-ups on the Orders list: Central, a Rep (their own SOs), CRM. 360° View only reads them. */
export function canAddFollowup(role: string): boolean {
  return isCentral(role) || isRep(role) || isCrm(role);
}

/** Sees the SOs but changes nothing: a Rep (their own), CRM, 360° View, Operation (all) or Production (Planning's). */
export function isReadOnlyViewer(role: string): boolean {
  return isRep(role) || isCrm(role) || isView360(role) || isOperationView(role) || isProduction(role);
}

/**
 * How Planning's readiness dates moved (the lot history): Planning, Central,
 * Admin, Assembly, and the read-only viewers — a Rep (their own SOs), CRM,
 * 360° View, Operation and Production.
 */
export function seesReadinessHistory(role: string): boolean {
  return isCentral(role) || role === "planning" || role === "assembly" || isReadOnlyViewer(role);
}

/** Reads, never talks: no chat for CRM or 360° View. */
export function hasNoChat(role: string): boolean {
  return isCrm(role) || isView360(role);
}

/** The Notifications page and its badge: everyone but a Rep, Rep Manager or CRM (they only read). */
export function getsNotifications(role: string): boolean {
  return !isReadOnlyViewer(role);
}

/** Sees the whole tracker's screens (the Orders list; Central, Admin and a Rep every department too): Central, Admin, a Rep, CRM. */
export function canViewAll(role: string): boolean {
  return isCentral(role) || isRep(role) || isCrm(role) || isView360(role) || isOperationView(role);
}

/** May open a department's queue — its own, or (Central, Admin, a Rep) any. Editing is canEditSection. */
export function canViewDepartment(role: string, table: OrderTable): boolean {
  if (isProduction(role)) return table === "order_planning";
  return canAccessDepartment(role, table) || isRep(role) || isView360(role) || isOperationView(role);
}

/** Admin and Central Visibility can edit any section; others only their own. */
export function canEditSection(role: string, table: OrderTable): boolean {
  if (isCentral(role)) return true;
  return TABLE_OWNER[table] === role;
}

/** Who can open a department workspace (view). Same as edit access. */
export function canAccessDepartment(role: string, table: OrderTable): boolean {
  return canEditSection(role, table);
}

/**
 * Admin, Central Visibility and Order Making create orders (form or Excel
 * import). Order Making's go in with their Client and Purchase Order details
 * only — see ORDER_MAKING_GROUPS.
 */
export function canCreateOrders(role: string): boolean {
  return role === "admin" || role === "central_visibility" || role === "order_making";
}

/**
 * Who fills an SO's EC form (Pump or Spare Add-On) and edits or deletes its
 * ECs: Order Making PO, Central Visibility and Admin on any SO, and an Order
 * Making SO member on the SOs assigned to them.
 */
export function canManageEcs(role: string): boolean {
  return isCentral(role) || role === "order_making" || role === "order_making_so";
}

/** The EC import (the ERP's EC export, onto SOs already in the portal): Order Making PO and SO (an SO member onto the SOs assigned to them), Central Visibility and Admin. */
export function canImportEcs(role: string): boolean {
  return isCentral(role) || role === "order_making" || role === "order_making_so";
}

/** Bulk Excel import of orders: Admin and Central Visibility only. */
export function canImportOrders(role: string): boolean {
  return role === "admin" || role === "central_visibility";
}

/** Who opens an SO's versions: Order Making, Central Visibility and Admin. The departments see the number only. */
export function canOpenVersions(role: string): boolean {
  return isCentral(role) || role === "order_making" || role === "order_making_so";
}

/** Who makes a new version of a Pump SO: Order Making PO, Central Visibility and Admin. */
export function canMakeVersions(role: string): boolean {
  return role === "order_making" || isCentral(role);
}

/** Order Making PO: an SO's Client, Purchase Order and Sales Order details, nothing more. */
export function isOrderMaking(role: string): boolean {
  return role === "order_making";
}

/** Order Making SO: the Sales Order details of the SOs assigned to them. */
export function isOrderMakingSo(role: string): boolean {
  return role === "order_making_so";
}

/** Either Order Making role — they see the Order Making page and nothing of the tracker beyond it. */
export function isOrderMakingAny(role: string): boolean {
  return isOrderMaking(role) || isOrderMakingSo(role);
}

/** Who opens the Order Making page: either Order Making role, and Central Visibility / Admin. */
export function canAccessOrderMaking(role: string): boolean {
  return isOrderMakingAny(role) || isCentral(role);
}

/** Who may open the Order Making page and its report: those above, and 360° View (read-only). Writes stay canAccessOrderMaking. */
export function canViewOrderMaking(role: string): boolean {
  return canAccessOrderMaking(role) || isView360(role) || isOperationView(role);
}

/** Who assigns an SO's Sales Order details to an Order Making SO member. */
export function canAssignSo(role: string): boolean {
  return isOrderMaking(role) || isCentral(role);
}

/** Payment holds escalate to Central Visibility (and Admin). */
/**
 * Who the customer is does not change what Planning, Assembly & Packing,
 * Purchase or Quality do — they work to dates, statuses and items — so they
 * never see the client's name or code (lib/client-visibility).
 */
export function canSeeClient(role: string): boolean {
  return !["planning", "assembly", "purchase", "qc", "production"].includes(role);
}

/** In the Discussion chat too (no client name, no search by it): as canSeeClient. */
export function canSeeClientInChat(role: string): boolean {
  return canSeeClient(role);
}

export function canSeeEscalations(role: string): boolean {
  return role === "admin" || role === "central_visibility";
}

/** The central full-visibility dashboard is for Central Visibility and Admin. */
export function canSeeCentralDashboard(role: string): boolean {
  return role === "admin" || role === "central_visibility" || isRep(role) || isCrm(role) || isView360(role) || isOperationView(role);
}

/**
 * The month-wise dispatch summary with rupee values and client names — on
 * the Dashboard, company-wide: not for Reps or CRM (their Dashboard is their
 * own SOs). The Dispatch Plan's has quantities only.
 */
export function canSeeDispatchSummaryValues(role: string): boolean {
  return canSeeCentralDashboard(role) && canSeeDispatchPlan(role);
}

/**
 * The dispatch-completed / LR register: oversight for Central Visibility and
 * Admin, and Dispatch's own record of what it has sent out.
 */
export function canSeeDispatched(role: string): boolean {
  return role === "admin" || role === "central_visibility" || role === "dispatch" || isOperationView(role);
}

/** The Dispatch Plan — the pump SOs that can go out in the next two weeks: every department (Order Making too), Central and Admin; not a Rep, CRM or Drawing. */
export function canSeeDispatchPlan(role: string): boolean {
  return !isRep(role) && !isCrm(role) && role !== "drawing";
}

/**
 * Who may edit each 1:many list. PIs (`order_billing_docs`) are Billing-only
 * now — Accounts views them read-only.
 */
export function canEditChild(
  role: string,
  table:
    | "order_payment_terms"
    | "order_lots"
    | "order_boi_items"
    | "order_billing_docs"
    | "order_packing_slips"
    | "order_invoices"
    | "order_drawing_revisions"
    | "order_ready_lots"
): boolean {
  // Drawing owns the revision rows; Central Visibility also edits them so it
  // can record approval (the two approval fields are `centralOnly`).
  if (table === "order_drawing_revisions") {
    return canEditSection(role, "order_drawing") || isCentral(role);
  }
  if (table === "order_boi_items") return canEditSection(role, "order_purchase");
  // A Spare's readiness lots are Planning's.
  if (table === "order_ready_lots") return canEditSection(role, "order_planning");
  // The order's payment terms are part of its identity: Central Visibility's.
  if (table === "order_payment_terms") return canEditSection(role, "orders");
  // PIs are Billing's; the invoice-and-dispatch cards are Dispatch's.
  if (table === "order_billing_docs") return canEditSection(role, "order_billing");
  if (table === "order_invoices") return canEditSection(role, "order_dispatch");
  // Packing slips are Assembly & Packing's (Planning no longer files a
  // tentative set).
  if (table === "order_packing_slips") return canEditSection(role, "order_assembly_dispatch");
  return canEditSection(role, "order_assembly_dispatch");
}

/**
 * QC document attachments — unlike the rest of the QC section (filled by
 * Central Visibility), the QC role itself uploads/deletes these.
 */
export function canEditQcDocuments(role: string): boolean {
  return role === "qc" || isCentral(role);
}

/**
 * QC requirement documents — the reverse direction: Central Visibility
 * uploads reference/requirement files for QC to work from. Only Central may
 * upload/delete; QC (+ Central) may view/download via canAccessDepartment.
 */
export function canEditQcRequirementDocs(role: string): boolean {
  return isCentral(role);
}

/** A QAP SO's documents (lib/qap): Central Visibility gives their SharePoint links. */
export function canEditQapFiles(role: string): boolean {
  return isCentral(role);
}

/** …and whoever sees Quality's page reads them. */
export function canSeeQapFiles(role: string): boolean {
  return isCentral(role) || canViewDepartment(role, "order_qc");
}

// Departments that work to a target date and therefore get deadline reminders
// (7 days / 72h / 24h out). Billing and Accounts have no such date. Planning
// has no target date of its own, so it borrows the order's Dispatch Target
// Date — pump/order readiness (planning_readiness_date) must be in before
// dispatch — which is also the date Dispatch itself works to, while
// Assembly & Packing works to the packing team's own target.
export type ReminderDept =
  | "drawing"
  | "purchase"
  | "qc"
  | "planning"
  | "assembly"
  | "dispatch";

const REMINDER_DEPT_BY_ROLE: Partial<Record<Role, ReminderDept>> = {
  drawing: "drawing",
  purchase: "purchase",
  qc: "qc",
  planning: "planning",
  assembly: "assembly",
  dispatch: "dispatch",
};

const REMINDER_DEPT_BY_TABLE: Partial<Record<OrderTable, ReminderDept>> = {
  order_drawing: "drawing",
  order_purchase: "purchase",
  order_qc: "qc",
  order_planning: "planning",
  order_assembly_dispatch: "assembly",
  order_dispatch: "dispatch",
};

/** The reminder department a role is responsible for, if any. */
export function reminderDeptForRole(role: string): ReminderDept | null {
  return REMINDER_DEPT_BY_ROLE[role as Role] ?? null;
}

/** The reminder department a section table belongs to, if any. */
export function reminderDeptForTable(table: OrderTable): ReminderDept | null {
  return REMINDER_DEPT_BY_TABLE[table] ?? null;
}

// Each department role's workspace page (mirrors the sidebar's DEPARTMENT_NAV).
const DEPARTMENT_HREF: Partial<Record<Role, string>> = {
  order_making: "/risansi/departments/order-making",
  order_making_so: "/risansi/departments/order-making",
  operations: "/risansi/departments/billing",
  accounts: "/risansi/departments/accounts",
  drawing: "/risansi/departments/drawing",
  planning: "/risansi/departments/planning",
  purchase: "/risansi/departments/purchase",
  qc: "/risansi/departments/qc",
  // The old Assembly & Packing address: it sends a link on to Assembly or Packing, by its SO (Pump or Spare).
  assembly: "/risansi/departments/assembly-dispatch",
  dispatch: "/risansi/departments/dispatch",
  // Production reads Planning's page.
  production: "/risansi/departments/planning",
};

/** The department workspace page a role owns, if any (null for central/admin). */
export function departmentHrefForRole(role: string): string | null {
  return DEPARTMENT_HREF[role as Role] ?? null;
}

export function roleLabel(role: string): string {
  return (ROLE_LABELS as Record<string, string>)[role] ?? role;
}

/**
 * The side of a chat a role speaks for. A Rep Manager is on the Reps' side;
 * Order Making SO and PO are one side, Order Making — both read and answer
 * what is sent to it, and talk together as its own team.
 */
export function chatLane(role: string): string {
  return role === "rep_manager" ? "rep" : role === "order_making_so" ? "order_making" : role;
}

/** A chat side's name: Order Making for both its teams, else the role's. */
export function chatLabel(lane: string): string {
  return lane === "order_making" || lane === "order_making_so" ? "Order Making" : roleLabel(lane);
}

/** The chat side a user is on: Central Visibility for Central and Admin, else their lane. */
export function chatSide(role: string): string {
  return isCentral(role) ? "central_visibility" : chatLane(role);
}

/**
 * A chat someone was tagged into from outside it: the pair of its two sides,
 * as one key ("g:drawing|planning", sides in order). It stands in for the
 * other side wherever a chat is named by who it is with.
 */
export function guestPeer(a: string, b: string): string {
  return a <= b ? `g:${a}|${b}` : `g:${b}|${a}`;
}

/** The two sides of a guest chat's key, or null when it is not one. */
export function parseGuestPeer(peer: string): [string, string] | null {
  const m = /^g:([a-z_0-9]+)\|([a-z_0-9]+)$/.exec(peer);
  return m && m[1] <= m[2] ? [m[1], m[2]] : null;
}

/** A chat's name from the viewer's side: the other side, their own team, or a chat they were tagged into. */
export function chatPeerName(peer: string, ownPeer: string): string {
  const pair = parseGuestPeer(peer);
  if (pair) return pair[0] === pair[1] ? `${chatLabel(pair[0])} team (tagged)` : `${chatLabel(pair[0])} ↔ ${chatLabel(pair[1])} (tagged)`;
  return peer === ownPeer ? `${chatLabel(peer)} (own team)` : chatLabel(peer);
}
