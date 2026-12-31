// Shortage planning (temporary module): who opens it, who changes it.
// Plain module: the SO2Dispatch sidebar reads it for its one link here.

/** Open the shortage pages. */
const VIEW = new Set(["admin", "planning", "central_visibility", "view_360", "purchase", "assembly"]);
/** Upload the daily files, change allocations, select a BOM for a model. */
const EDIT = new Set(["admin", "planning"]);

export const canSeeShortage = (role: string) => VIEW.has(role);
export const canEditShortage = (role: string) => EDIT.has(role);

export const SHORTAGE_HREF = "/shortage";
