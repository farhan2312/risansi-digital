/**
 * 360° View (user, 2026-12-02; migrations/identity/0017): sees everything in
 * the Testing portal - every requisition and report, the calendar, the
 * dashboards, the Action Registry and every Admin page - but only views.
 *
 * lib/auth.ts decodeToken refuses this role every call but GET / HEAD, so a
 * route that saves is closed to them without remembering to, except the few
 * below that change no testing data. The pages hide what would save.
 *
 * Client-safe (no DB import): the screens and the routes read the same rule.
 */
export const VIEW_360 = "view_360";

export const isView360 = (role: string | null | undefined): boolean => role === VIEW_360;

/** The non-GET calls 360° View may still make, as "METHOD /path": the page-view
 *  audit, signing out, reporting a bug and marking its own bug notifications seen. */
export const VIEW_360_ALLOWED_WRITES = new Set([
  "POST /api/audit/pageview",
  "POST /api/auth/logout",
  "POST /api/bug-reports",
  "PATCH /api/bug-notifications",
]);

/** Is this request a read 360° View may make? */
export function view360MayCall(method: string, pathname: string): boolean {
  const m = method.toUpperCase();
  if (m === "GET" || m === "HEAD") return true;
  return VIEW_360_ALLOWED_WRITES.has(`${m} ${pathname.replace(/\/+$/, "")}`);
}
