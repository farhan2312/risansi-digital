// An enquiry's clearance (user, 2026-11-04): Clear or Hold, with remarks; Hold also
// has a reason. Every change is a row in enquiry_clearance, so the history is kept
// and the newest row is the current one. Client-safe.

export const CLEARANCE_STATUSES = ["Clear", "Hold"] as const;
export type ClearanceStatus = (typeof CLEARANCE_STATUSES)[number];

/** Reasons added by hand go here (table clearance_reason). */
export const OTHER_REASON_GROUP = "Other";

/** The Hold reasons: a group alone, or a group with its own choices. */
export const HOLD_REASONS: { group: string; reasons: string[] }[] = [
  { group: "Client Side delay", reasons: ["Technical Awaited", "Part confirmation", "Model not Clear"] },
  { group: "Agent Side Delay", reasons: [] },
  { group: "Delay from Assign person", reasons: ["Overloaded with quotations", "Overloaded with Order making"] },
  { group: "Approval Awaited by Ma'am", reasons: [] },
  { group: "Purchase Awaited", reasons: [] },
  { group: "Holiday & Sunday", reasons: [] },
  { group: "Not Quoted & Regret", reasons: [] },
];

/** "Client Side delay - Technical Awaited", or the group alone. */
export const holdReasonText = (group: string | null | undefined, reason: string | null | undefined): string =>
  [group === OTHER_REASON_GROUP ? null : group, reason].filter(Boolean).join(" - ");

/** A reason picked from the Hold list (group, and its choice if the group has any; Other:
 *  one of the reasons added by hand), or null when it isn't one. Used by the TAT late
 *  reason (lib/tat.ts). */
export function knownHoldReason(group: unknown, reason: unknown, others: string[]): { group: string; reason: string | null } | null {
  const g = String(group ?? "").trim();
  const r = String(reason ?? "").trim() || null;
  if (g === OTHER_REASON_GROUP) return r && others.includes(r) ? { group: g, reason: r } : null;
  const known = HOLD_REASONS.find((x) => x.group === g);
  if (!known) return null;
  if (known.reasons.length ? !r || !known.reasons.includes(r) : r !== null) return null;
  return { group: g, reason: r };
}

/** The current clearance, on an enquiry row of the list. */
export type ClearanceNow = {
  status: ClearanceStatus;
  group: string | null;
  reason: string | null;
  remarks: string | null;
  at: string;
};

/** Sent for mail: no Hold until it is reopened (user, 2026-12-22). */
export const NO_HOLD_WHEN_SENT = "Already sent for mail: Reopen it first to put it on Hold.";

/** The remarks on the Clear that Send for mail adds to an enquiry on Hold (user, 2026-12-22). */
export const CLEARED_ON_SEND = "Cleared on Send for mail";

/** One change in the history. */
export type ClearanceEntry = {
  id: string;
  status: ClearanceStatus;
  group: string | null;
  reason: string | null;
  remarks: string | null;
  at: string;
  byName: string | null;
  /** Which version of the enquiry it was made on. */
  version: number;
};
