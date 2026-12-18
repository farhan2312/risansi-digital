// Amendment requests and SO amendments: the rules both the server and the
// browser read. Plain module (no database).
//
// Any department (or Central Visibility) asks Order Making and Planning, in an
// SO's chat, to amend the SO or some of its ECs. Order Making PO (or Admin)
// marks each request Done or Rejected, with a remark — or makes the SO's next
// amendment (Amd 1, Amd 2…; stored as orders.version_no) and links the
// requests it settles. An amendment the client asked for is made directly.
// Central, Order Making and Planning read the Amendments page.

/** An SO amendment's name: the original SO (0), else "Amd 1", "Amd 2"… */
export function amendmentLabel(n: number | null | undefined): string {
  const v = Number(n ?? 0) || 0;
  return v < 1 ? "Original" : `Amd ${v}`;
}

import { chatLabel, chatSide, isCentral, isOrderMaking, isOrderMakingAny, isView360, roleLabel } from "@/lib/roles";

/** The chat sides an amendment goes to. */
export const AMENDMENT_TO = ["order_making", "planning"] as const;

export const AMENDMENT_STATUSES = ["Open", "Done", "Rejected"] as const;
export type AmendmentStatus = (typeof AMENDMENT_STATUSES)[number];

/** Who a request goes to, from the sender's side: Order Making and Planning, but never their own side. */
export function amendmentTargets(role: string): string[] {
  const own = chatSide(role);
  return AMENDMENT_TO.filter((t) => t !== own);
}

/** Who marks a request Done or Rejected: Order Making PO and Admin only. */
export function canDecideAmendment(role: string): boolean {
  return isOrderMaking(role) || role === "admin";
}

/** Who opens the Amendments report: Central Visibility / Admin, Order Making and Planning. */
export function canSeeAmendmentReport(role: string): boolean {
  return isCentral(role) || isOrderMakingAny(role) || role === "planning" || isView360(role);
}

/** An amendment as a chat copy carries it. */
export type AmendmentInfo = {
  id: string;
  status: AmendmentStatus;
  ec_nos: string[];
  sent_to: string[];
  status_remark: string | null;
  status_by_name: string | null;
  status_at: string | null;
};

/**
 * The sides that may ask (the report's Department filter) and, with the
 * client, who may be named as asking for a new SO version.
 */
export const REQUEST_SIDES = [
  "central_visibility",
  "order_making",
  "operations",
  "accounts",
  "drawing",
  "planning",
  "purchase",
  "qc",
  "assembly",
  "dispatch",
  "rep",
  "operation_view",
  "production",
] as const;

/** Who may ask for a new SO version: the client, or a department. */
export const VERSION_REQUESTERS = ["client", ...REQUEST_SIDES] as const;

/** A requester's name: Client, or the department's. */
export function requesterLabel(key: string): string {
  if (key === "client") return "Client";
  if (key === "central_visibility") return "Central Visibility";
  if (key === "rep") return "Sales (Rep)";
  return chatLabel(key) || roleLabel(key);
}
