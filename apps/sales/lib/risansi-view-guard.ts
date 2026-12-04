import 'server-only';

/**
 * The per-account half of 360° View's page rule, for pages outside `/risansi`.
 *
 * Everything under `/risansi` is narrowed by app/risansi/layout.tsx, which runs
 * on every one of those pages and has the account's ticks to hand. The print
 * views are not under that layout — `/print/*` is its own tree — so the only
 * gate they get from the routing is the role-wide bound in `proxy.ts`, which
 * says "a 360° View account could be allowed this" and cannot say whether THIS
 * one is: the edge has no database to read the ticks from.
 *
 * That gap is not theoretical. A print view is the page's own data on paper, so
 * an account ticked for Revenue alone would otherwise read a client's full
 * profile at `/print/client/5` by typing it.
 *
 * Call it with the href of the nav page the print view belongs to — the same
 * href the tick records — at the top of each of them.
 */

import { notFound } from 'next/navigation';
import { getCurrentUser, isView360 } from '@/lib/risansi-auth';

export async function requireViewPage(href: string): Promise<void> {
  const me = await getCurrentUser();
  // Every other role is answered by its own gates; this adds nothing for them.
  if (!isView360(me.role)) return;
  // notFound rather than a redirect: these are print views, usually opened in
  // their own tab from a button, and bouncing one to a dashboard in a bare
  // window reads as the export being broken. Fails narrow — undefined ticks
  // (an unreadable list) is not-found, never allowed.
  if (!(me.viewPages ?? []).includes(href)) notFound();
}
