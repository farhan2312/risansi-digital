// The wizard's Pump Type (Specifications step) as shown and printed. The saved value stays
// as it was; "Horizontal Standard" shows as "Horizontal Mounted Screw Pump" (user,
// 2026-12-29). Client-safe.

const PUMP_TYPE_NAME: Record<string, string> = {
  "Horizontal Standard": "Horizontal Mounted Screw Pump",
};

/** A saved pump type's name as shown ("" stays ""). */
export const pumpTypeLabel = (v: string | null | undefined): string => {
  const s = String(v ?? "").trim();
  return PUMP_TYPE_NAME[s] ?? s;
};
