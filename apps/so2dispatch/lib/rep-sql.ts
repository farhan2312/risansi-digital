// An SO's reps in SQL: its primary rep (orders.reps) and its secondary reps
// (orders.secondary_reps, comma-separated). A secondary rep sees the SO as the
// primary does. Plain module: no imports.

/** Which of an SO's reps a Rep filter reads: both (unset), the primary only, the secondary only. */
export type RepAs = "primary" | "secondary";

/** "Rep as" choices, for a filter bar (nothing picked: either). */
export const REP_AS_OPTIONS: { value: RepAs; label: string }[] = [
  { value: "primary", label: "Primary only" },
  { value: "secondary", label: "Secondary only" },
];

/** The URL value of "Rep as", or undefined for both. */
export function parseRepAs(v: string | null | undefined): RepAs | undefined {
  return v === "primary" || v === "secondary" ? v : undefined;
}

/**
 * Whether the SO (alias `o`) has one of the names in `param` — a text[] of
 * names lower-cased and trimmed — as its rep: primary or secondary, or only
 * the one `as` names.
 */
export function repMatchSql(o: string, param: string, as?: RepAs | null): string {
  const primary = `lower(btrim(COALESCE(${o}.reps, ''))) = ANY(${param}::text[])`;
  const secondary = `EXISTS (SELECT 1 FROM unnest(string_to_array(${o}.secondary_reps, ',')) AS sr(n)
                     WHERE lower(btrim(sr.n)) = ANY(${param}::text[]))`;
  if (as === "primary") return primary;
  if (as === "secondary") return secondary;
  return `(${primary} OR ${secondary})`;
}

/** Names as repMatchSql compares them. */
export function repKeys(names: readonly string[]): string[] {
  return names.map((n) => n.trim().toLowerCase()).filter(Boolean);
}

/** An SO's secondary reps as names. */
export function secondaryRepNames(v: unknown): string[] {
  return String(v ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
}
