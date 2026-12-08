import { canViewAll } from "@/lib/roles";
import { mayOpenPage } from "@/lib/view-pages";
import { boardQuery, ownBoards, type BoardDeptKey } from "@/lib/dept-board-keys";
import { DeptAnalysisDialog } from "./dept-analysis-dialog";

/**
 * A department page's Analysis button, in the top bar beside Refresh: its
 * department analysis over the page's filter, in a wide pop-up. For the
 * department's own people, and those who see the Orders page; nobody else.
 * Renders nothing where it is placed.
 */
export function DeptAnalysisButton({
  user,
  dept,
  params,
  kind,
}: {
  user: Parameters<typeof mayOpenPage>[0];
  dept: BoardDeptKey;
  params: Record<string, string | string[] | undefined>;
  kind: "spare" | "pump";
}) {
  const allowed = (canViewAll(user.role) && mayOpenPage(user, "/risansi/orders")) || ownBoards(user.role).includes(dept);
  if (!allowed) return null;
  return <DeptAnalysisDialog dept={dept} query={boardQuery(params, kind)} />;
}
