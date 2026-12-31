import { getTableColumns } from "drizzle-orm";

import { bugReports } from "@/lib/db/schema";

/** Every bug_reports column except the screenshot's bytes (up to 1 MB each). Lists and details never send
 * them -- bugReportToDict drops them anyway, and the picture is served on its own by
 * GET /api/bug-reports/[id]/screenshot -- so they aren't read from the database either. Use it as
 * `db.select(BUG_REPORT_COLUMNS)` / `.returning(BUG_REPORT_COLUMNS)`. */
export const BUG_REPORT_COLUMNS = (() => {
  const { screenshotData, ...rest } = getTableColumns(bugReports);
  void screenshotData;
  return rest;
})();
