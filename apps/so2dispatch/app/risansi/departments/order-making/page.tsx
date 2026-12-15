import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { FilePlus2 } from "lucide-react";
import { getCurrentUser } from "@/lib/session";
import { canViewOrderMaking, canAssignSo, canCreateOrders, canImportEcs, isOrderMakingSo } from "@/lib/roles";
import { listSoMembers, parseAssignWindow, soMemberSummary } from "@/lib/so-assignment";
import { listOrderListOptions, listOrdersForOrderMaking } from "@/lib/orders";
import { parsePage, parseQuery } from "@/lib/pagination";
import { parseOrderMakingFilter } from "@/lib/order-making-filter";
import { cardBaseGet } from "@/lib/kpis";
import { unreadByOrder } from "@/lib/order-messages";
import { OrderMakingWorkspace } from "@/components/risansi/order-making-workspace";
import { PageHeading } from "@/components/risansi/page-heading";
import { VIEW_MODE_COOKIE, viewModeOf } from "@/lib/view-mode";
import { makesTestOrders, seesTestOrders } from "@/lib/test-orders-shared";

export const metadata: Metadata = {
  title: "Order Making | Risansi",
};

export const dynamic = "force-dynamic";

/**
 * Order Making: where an SO starts. Order Making PO creates SOs with their
 * client and purchase order details and assigns each SO's Sales Order details
 * to an Order Making SO member, who fills them on this same page (seeing only
 * the SOs assigned to them). Once those are in, Central Visibility is told
 * and fills in the rest.
 */
export default async function OrderMakingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canViewOrderMaking(user.role)) redirect("/risansi/dashboard");
  // 360° View: every SO to read; the test orders they make, to fill (lib/test-orders).
  const tester = makesTestOrders(user.role);

  const params = await searchParams;
  const filter = parseOrderMakingFilter((key) => params[key]);
  // The cards count over the filter bar as set, less the card clicked.
  filter.kpiFilter = parseOrderMakingFilter(cardBaseGet((key) => params[key]));
  // An Order Making SO member works only on the SOs assigned to them.
  const soMember = isOrderMakingSo(user.role);
  const canAssign = canAssignSo(user.role);
  // The assignment cards: today's by default, all time, or a range picked.
  const assignWindow = parseAssignWindow(params.period, params.pfrom, params.pto);
  const [queue, options, members, summary] = await Promise.all([
    listOrdersForOrderMaking({
      page: parsePage(params.page),
      // Test orders (lib/test-orders): Admin and 360° View only.
      showTest: seesTestOrders(user.role),
      withKpis: true,
      search: parseQuery(params.q),
      // An SO member sees every SO (and edits only those assigned to them).
      filter,
    }),
    listOrderListOptions(),
    // The Assigned to filter's names: for those who assign, and SO members.
    canAssign || soMember ? listSoMembers() : Promise.resolve([]),
    canAssign ? soMemberSummary(assignWindow) : Promise.resolve(null),
  ]);
  const canCreate = canCreateOrders(user.role);
  // Unread discussion messages per SO, for the chat badge.
  const unreadThreads = await unreadByOrder(queue.rows.map((r) => r.id), user);

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8">
      <OrderMakingWorkspace
        heading={
          <PageHeading
            icon={<FilePlus2 />}
            title="Order Making"
            description={
              tester
                ? "Every SO, to view. An order you create here is a test order: its SO No. carries /TEST (e.g. SO26/1/TEST001), no one is told, and Admin deletes it 12 hours after it was made."
                : soMember
                ? "Every SO, to view; fill the SO details (SO No., date, value, currency and quantity) of those assigned to you. Central Visibility is told once they are in."
                : "Create SOs with their client and purchase order details and assign each one's SO details to an Order Making SO member. Central Visibility is told once the SO details are in."
            }
          />
        }
        queue={queue}
        kpis={queue.kpis}
        filter={filter}
        options={options}
        canEdit={canCreate || soMember || tester}
        canCreate={canCreate || tester}
        tester={tester}
        mode={soMember ? "so" : "po"}
        canAssign={canAssign}
        canImportEcs={canImportEcs(user.role)}
        period={assignWindow.period}
        assignRange={assignWindow.period === "range" ? { from: assignWindow.from, to: assignWindow.to } : null}
        members={members}
        summary={summary}
        role={user.role}
        unreadThreads={unreadThreads}
        viewerId={user.id}
        split={viewModeOf((await cookies()).get(VIEW_MODE_COOKIE)?.value) === "split"}
      />
    </div>
  );
}
