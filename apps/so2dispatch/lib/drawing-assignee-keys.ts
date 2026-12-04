// Drawing's Assigned to, as both the server and the page read it.

export type DrawingMember = { id: string; full_name: string };
export type DrawingAssignee = { id: string; name: string; at: string | null };
/** Assigned to (who does the SO's drawings), or Checked by (who checks them). */
export type DrawingRole = "assignee" | "checker";
export const DRAWING_ROLES: DrawingRole[] = ["assignee", "checker"];

/** Unassigned, as the filter names it in the URL. */
export const DRAWING_UNASSIGNED = "none";
/** The filter's URL key. */
export const DRAWING_ASSIGNEE_KEY = "drg_to";
