// The Dispatch Plan's Remarks: why an SO is not out yet, as Central Visibility
// picks them (any number) on the plan, with a note of its own. Plain module:
// the page, its action and its report read the same list.

export const DISPATCH_PLAN_REMARKS = [
  "Assembly delayed - part shortage",
  "BOI Delayed",
  "Alignment pending",
  "GAD pending",
  "Baseplate pending",
  "QC dossier to be submitted",
  "Photo to be submitted",
  "Packing Pending",
  "PS awaited- readiness pending",
  "Payment Awaited",
] as const;

/** The remarks stored on the SO (comma-separated), in the list's order; any no longer listed are kept, last. */
export function parseDispatchPlanRemarks(raw: string | null | undefined): string[] {
  const picked = new Set(String(raw ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  const listed: string[] = DISPATCH_PLAN_REMARKS.filter((r) => picked.has(r));
  return [...listed, ...[...picked].filter((r) => !listed.includes(r))];
}

/** The note's longest. */
export const DISPATCH_PLAN_NOTE_MAX = 500;
