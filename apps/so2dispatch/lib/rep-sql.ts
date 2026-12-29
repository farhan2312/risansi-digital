// An SO's reps in SQL: its primary rep (orders.reps) and its secondary reps
// (orders.secondary_reps, comma-separated). A secondary rep sees the SO as the
// primary does. Plain module: no imports.

/** Which of an SO's reps to match: the primary, the secondary, or either (both). */
export type RepAs = "primary" | "secondary" | "both";

/**
 * A Rep filter's "Rep as" (URL `repas`): unset is the primary only — the
 * default — else either rep (both) or the secondary only.
 */
export type RepAsChoice = "both" | "secondary";

/** What "Rep as" reads with nothing picked. */
export const REP_AS_DEFAULT_LABEL = "Primary only";

/** "Rep as" choices beside the default, for a filter bar. */
export const REP_AS_OPTIONS: { value: RepAsChoice; label: string }[] = [
  { value: "both", label: "Primary or secondary" },
  { value: "secondary", label: "Secondary only" },
];

/** The URL value of "Rep as", or undefined for the default (primary only). */
export function parseRepAs(v: string | null | undefined): RepAsChoice | undefined {
  return v === "both" || v === "secondary" ? v : undefined;
}

/** What a Rep filter matches: its "Rep as", else the primary only. */
export function repAsOf(choice: RepAsChoice | null | undefined): RepAs {
  return choice ?? "primary";
}

/**
 * Whether the SO (alias `o`) has one of the names in `param` — a text[] of
 * names lower-cased and trimmed — as its rep: primary or secondary (unset or
 * both: who may see the SO), or only the one `as` names.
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
