/** Largest file a requisition attachment may be -- checked in the browser before upload and again by
 * POST /api/requisitions/[id]/attachments. One place, so the two can never disagree. */
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;

/** The same limit as people read it. */
export const MAX_ATTACHMENT_LABEL = "2 MB";

/** Largest screenshot a bug report may carry -- checked by the Report a Bug form and again by
 * POST /api/bug-reports. */
export const MAX_SCREENSHOT_BYTES = 1024 * 1024;

/** The same limit as people read it. */
export const MAX_SCREENSHOT_LABEL = "1 MB";
