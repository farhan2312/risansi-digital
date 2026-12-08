import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { canViewAll } from "@/lib/roles";
import { mayOpenPage } from "@/lib/view-pages";
import { boardHref, ownBoards, type BoardDeptKey } from "@/lib/dept-board-keys";

/**
 * A department page's Analysis button: its department analysis (the Orders
 * page's department board) over the page's filter. For the department's own
 * people, and those who see the Orders page; nobody else.
 */
export function DeptAnalysisButton({
  user,
  dept,
  params,
  kind,
}: {
  user: { role: string; view_pages?: string[] | null };
  dept: BoardDeptKey;
  params: Record<string, string | string[] | undefined>;
  kind: "spare" | "pump";
}) {
  const allowed = (canViewAll(user.role) && mayOpenPage(user as Parameters<typeof mayOpenPage>[0], "/risansi/orders")) || ownBoards(user.role).includes(dept);
  if (!allowed) return null;
  return (
    <Link
      href={boardHref(dept, params, kind)}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F5496]/30 bg-surface px-3.5 text-sm font-semibold text-[#1F3864] shadow-sm transition-colors hover:bg-[#2F5496]/5"
    >
      <BarChart3 className="h-4 w-4" />
      Analysis
    </Link>
  );
}
