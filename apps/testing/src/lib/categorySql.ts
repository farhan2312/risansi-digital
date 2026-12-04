import { eq, inArray, isNull, or, type SQL } from "drizzle-orm";

import { CFT_STORED_CATEGORIES, isCftGroup } from "@/lib/categoryGroups";
import { testRequisitions } from "@/lib/db/schema";

/** The WHERE condition for a requisition ?category= filter -- the SQL twin of requisitionCategoryMatches.
 * "none" is no category; CFT is the category, the ones merged into it, and no category. */
export function requisitionCategoryCondition(category: string): SQL {
  if (category === "none") return isNull(testRequisitions.category);
  if (isCftGroup(category)) return or(isNull(testRequisitions.category), inArray(testRequisitions.category, CFT_STORED_CATEGORIES))!;
  return eq(testRequisitions.category, category);
}
