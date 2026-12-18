// A version's Send for mail history (user, 2026-12-18), read back from the audit trail:
// each send for mail (enquiry.sent_to_operation) and reopen (enquiry.review_reopened). The
// first send is the one TAT counts and the Enquiries list shows; a send after a Reopen is
// "sent again". Its own History button beside "Sent for mail". Client-safe.

export type SendKind = "sent" | "sent again" | "reopened";

export type SendEntry = {
  at: string;
  /** Who did it. */
  byName: string | null;
  kind: SendKind;
  /** A send: the documents ("technical, commercial"), when they were picked. */
  docs: string | null;
  /** A late first send: how late and why, as written then. */
  late: string | null;
};

/** The audit actions it reads. */
export const SEND_ACTIONS = ["enquiry.sent_to_operation", "enquiry.review_reopened"] as const;

/** The note a send after a Reopen carries in the audit - not shown again. */
const AGAIN_NOTE = /\s*— sent again after a reopen \(TAT as on the first send\)\s*$/;

/** One audit row as an entry ("sent again" is decided by the caller, from the first send). */
export function sendEntry(row: { action: string; detail: string | null; at: string; byName: string | null }): SendEntry | null {
  const base = { at: row.at, byName: row.byName, docs: null, late: null };
  if (row.action === "enquiry.review_reopened") return { ...base, kind: "reopened" };
  if (row.action !== "enquiry.sent_to_operation") return null;
  // "...: sent for mail (technical, commercial) — 1 day past the TAT (due ...): why"
  // (before 2026-12-12: "sent to operation").
  const m = /: sent (?:for mail|to operation)(?: \(([^)]*)\))?(?: — ([\s\S]*))?$/.exec((row.detail ?? "").replace(AGAIN_NOTE, ""));
  return { ...base, kind: "sent", docs: m?.[1]?.trim() || null, late: m?.[2]?.trim() || null };
}
