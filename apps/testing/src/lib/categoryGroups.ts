/**
 * The three requisition categories: Against Quotation Test, Against EC Based and "CFT R&D based testing".
 *
 * CFT was first a display grouping on the Overview and is now the category itself: Pump Testing Project,
 * New Die Pin, Die Pin Rework, R&D Trials and Improvement Project were merged into it. Requisitions that
 * still carry one of those retired values (types/testing.ts LEGACY_CFT_CATEGORIES) count as CFT, and so do
 * requisitions and reports that state no category at all -- the same set the Overview's CFT row always had.
 */
import { REPORT_CATEGORY_NONE } from "@/lib/reportCategory";
import { CFT_CATEGORY, LEGACY_CFT_CATEGORIES, normalizeCategory } from "@/types/testing";

export const CFT_GROUP_LABEL = CFT_CATEGORY;

/** The categories that keep their own row, in display order. */
export const STANDALONE_CATEGORIES = ["Against Quotation Test", "Against EC Based"] as const;

/** Every stored value that means CFT: the category itself and the ones merged into it. */
export const CFT_STORED_CATEGORIES: string[] = [CFT_CATEGORY, ...LEGACY_CFT_CATEGORIES];

/** Report category keys counted as CFT: the category plus "none" (not stated on the report). */
export const CFT_GROUP_REPORT_KEYS: string[] = [CFT_CATEGORY, REPORT_CATEGORY_NONE];

export const isCftGroup = (value: string | null | undefined): boolean => value === CFT_GROUP_LABEL;

/** Whether a requisition's stored category matches a ?category= filter ("none" = no category). */
export const requisitionCategoryMatches = (stored: string | null | undefined, filter: string): boolean => {
  if (filter === "none") return !stored;
  if (isCftGroup(filter)) return !stored || normalizeCategory(stored) === CFT_CATEGORY;
  return normalizeCategory(stored) === filter;
};

/** Whether a report's category key (lib/reportCategory.ts) matches a ?category= filter. */
export const reportCategoryMatches = (key: string, filter: string): boolean =>
  isCftGroup(filter) ? CFT_GROUP_REPORT_KEYS.includes(key) : key === filter;
