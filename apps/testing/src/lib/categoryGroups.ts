/**
 * "CFT R&D based testing" -- the Overview's Requisitions by category table shows every category except
 * Quotation Test and EC Based as this one combined row (Pump Testing Project, New Die Pin, R&D Trials,
 * Die Pin Rework, Improvement Project, and uncategorised requisitions / reports that state no category).
 *
 * It is a display grouping only: requisitions and reports keep their own category, and the category
 * filter dropdowns still list every category individually. The group's label doubles as a `?category=`
 * value, so a click on that row lists everything in it -- the requisition and report list routes expand
 * it into its member categories (see requisitionCategoryCondition / reportCategoryMatches).
 */
import { REPORT_CATEGORY_NONE } from "@/lib/reportCategory";
import { REQUISITION_CATEGORIES } from "@/types/testing";

export const CFT_GROUP_LABEL = "CFT R&D based testing";

/** The categories that keep their own row, in display order. */
export const STANDALONE_CATEGORIES = ["Against Quotation Test", "Against EC Based"] as const;

/** Requisition categories folded into the CFT row. A requisition with no category (null) is folded in too. */
export const CFT_GROUP_CATEGORIES: string[] = REQUISITION_CATEGORIES.filter(
  (c) => !(STANDALONE_CATEGORIES as readonly string[]).includes(c)
);

/** Report category keys folded into the CFT row: the same categories plus "none" (not stated on the report). */
export const CFT_GROUP_REPORT_KEYS: string[] = [...CFT_GROUP_CATEGORIES, REPORT_CATEGORY_NONE];

export const isCftGroup = (value: string | null | undefined): boolean => value === CFT_GROUP_LABEL;
