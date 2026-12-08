"use server";

import { getCurrentUser } from "@/lib/session";
import { canSeeClient, canViewAll } from "@/lib/roles";
import { mayOpenPage } from "@/lib/view-pages";
import { boardFilterOf, loadDeptBoard, loadDeptPage } from "@/lib/dept-board";
import { boardDept, ownBoards, type BoardData, type BoardDeptKey, type DeptSoRow } from "@/lib/dept-board-keys";
import { describeOrderListFilter } from "@/lib/order-list-filter";
import type { KpiCard } from "@/lib/kpis";

/** The department board for the Orders page's filter (its query string). Read only. */
export async function loadDeptBoardAction(qs: string): Promise<{ ok: true; data: BoardData } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  if (!user || !canViewAll(user.role) || !mayOpenPage(user, "/risansi/orders")) return { ok: false, error: "Not allowed." };
  try {
    const params = new URLSearchParams(qs);
    const filter = boardFilterOf(user, (k) => params.get(k) ?? undefined);
    return { ok: true, data: await loadDeptBoard(filter) };
  } catch (e) {
    console.error("loadDeptBoardAction failed:", e);
    return { ok: false, error: "Could not load the department board." };
  }
}

export type DeptAnalysis = {
  cards: KpiCard[];
  rows: DeptSoRow[];
  kind: "spare" | "pump";
  today: string;
  scope: string;
  /** Client names and order values: not for those who may not see clients. */
  showClient: boolean;
  /** The departments the viewer may switch between here. */
  depts: BoardDeptKey[];
};

/**
 * One department's analysis for a department page's pop-up, over the page's
 * filter (its query string). Those who see the Orders page open any
 * department's; a department's own people their own. No client name nor
 * order value leaves the server for those who may not see clients.
 */
export async function loadDeptAnalysisAction(dept: string, qs: string): Promise<{ ok: true; data: DeptAnalysis } | { ok: false; error: string }> {
  const user = await getCurrentUser();
  const d = boardDept(dept);
  if (!user || !d) return { ok: false, error: "Not allowed." };
  const all = canViewAll(user.role) && mayOpenPage(user, "/risansi/orders");
  const own = ownBoards(user.role);
  if (!all && !own.includes(d.key)) return { ok: false, error: "Not allowed." };
  try {
    const params = new URLSearchParams(qs);
    const filter = boardFilterOf(user, (k) => params.get(k) ?? undefined);
    const { cards, rows, kind, today } = await loadDeptPage(filter, d.key);
    const showClient = canSeeClient(user.role);
    return {
      ok: true,
      data: {
        cards,
        rows: showClient ? rows : rows.map((r) => ({ ...r, client: "", value: 0 })),
        kind,
        today,
        scope: describeOrderListFilter(filter),
        showClient,
        depts: all ? [] : own,
      },
    };
  } catch (e) {
    console.error("loadDeptAnalysisAction failed:", e);
    return { ok: false, error: "Could not load the analysis." };
  }
}
