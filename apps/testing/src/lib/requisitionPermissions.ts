/** Who may delete a requisition -- shared by the DELETE API route and the button on the detail page,
 * so the UI never offers something the server will refuse. Admins only: deletion is permanent, and
 * every other role can still close out a requisition through its status instead. */
export const canDeleteRequisition = (role: string | undefined): boolean => role === "admin";

/** Who may set a requisition's Expected Completion Date and Reason for Delay in the All Requisitions table --
 * the people who run the tests. Shared by PATCH /api/requisitions/[id] and that table. */
export const canSetTestSchedule = (role: string | undefined): boolean =>
  role === "testing" || role === "central-admin" || role === "admin";

/** Who may record a Performance review (why a pump improved or deteriorated between two reports) on Compare
 * Reports -- the people who run and judge the tests. Shared by POST /api/performance-reviews and the page. */
export const canRecordPerformanceReview = (role: string | undefined): boolean =>
  role === "testing" || role === "central-admin" || role === "admin";
