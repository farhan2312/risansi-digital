/**
 * Test orders — the pure part, for the browser too. See lib/test-orders.ts.
 *
 * An SO a 360° View account creates is a test order: it is for trying the
 * portal out, not real work. Its SO No. carries /TEST, is numbered from
 * 900001 (clear of the real Sl. Nos.), tells no one, reaches neither the ERP
 * nor any other department, and is due for Admin to delete 12 hours after it
 * was made.
 */
import { isView360 } from "@/lib/roles";

/**
 * A test order's SO No. carries this (SO26/1/TEST001): the mark every card,
 * dashboard and report already leaves out (lib/orders TEST_SO_SQL), and one
 * no real SO No. takes.
 */
export const TEST_SO_MARK = "/TEST";

/** How long a test order stays before it is due for delete. */
export const TEST_ORDER_HOURS = 12;

/** Test orders are numbered from here up (#900001, …), clear of the real Sl. Nos. */
export const TEST_SL_NO_BASE = 900000;

/** Who sees test orders at all: the 360° View team who make them, and Admin who deletes them. */
export function seesTestOrders(role: string): boolean {
  return role === "admin" || isView360(role);
}

/** Who makes and works on test orders: 360° View. */
export function makesTestOrders(role: string): boolean {
  return isView360(role);
}

/** An SO No. a test order may carry: blank (not given yet) or one with /TEST in it. */
export function testSoNoProblem(soNo: unknown): string | null {
  const v = String(soNo ?? "").trim();
  if (!v || v.toUpperCase().includes(TEST_SO_MARK)) return null;
  return `A test order's SO No. carries ${TEST_SO_MARK}, e.g. SO26/1/TEST001.`;
}

/** When a test order made at `createdAt` is due for delete. */
export function testDueAt(createdAt: string | Date): Date {
  return new Date(new Date(createdAt).getTime() + TEST_ORDER_HOURS * 3600_000);
}

/** Is a test order made at `createdAt` due for delete by `now`? */
export function testIsDue(createdAt: string | Date, now: Date = new Date()): boolean {
  return testDueAt(createdAt).getTime() <= now.getTime();
}
