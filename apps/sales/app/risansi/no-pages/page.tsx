/**
 * Where a 360° View account with nothing ticked lands.
 *
 * It exists so the failure is legible. Without it the layout would have nowhere
 * to send them, so it would send them to the dashboard, which would send them
 * back — and a redirect loop reads as the portal being broken rather than as an
 * account nobody has finished setting up. This says which it is, and who fixes
 * it.
 */

import { redirect } from 'next/navigation';
import { Topbar } from '@/components/risansi';
import { getCurrentUser, getSession, isView360 } from '@/lib/risansi-auth';
import { homeFor } from '@/lib/risansi-view-pages';

export const dynamic = 'force-dynamic';

export default async function NoPagesPage() {
  const session = await getSession();
  if (!session?.user?.email) redirect('/api/auth/signin');

  const me = await getCurrentUser();
  // Nobody else has any business here, and a 360° View account that HAS been
  // ticked since should go to its first page rather than read this.
  if (!isView360(me.role)) redirect('/risansi');
  const home = homeFor(me.viewPages);
  if (home !== '/risansi/no-pages') redirect(home);

  return (
    <>
      <Topbar crumbs={[{ label: '360° View', href: '/risansi/no-pages' }]} />
      <div style={{ maxWidth: 620, padding: '48px 28px' }}>
        <h1 style={{ fontSize: 22, fontWeight: 600, color: 'var(--title)', margin: 0 }}>
          No pages picked yet
        </h1>
        <p style={{ marginTop: 12, color: 'var(--fg-2)', lineHeight: 1.6 }}>
          Your account is a <strong>360° View</strong>: you read the whole
          company and change nothing, on the pages a system admin picks for you.
          None have been picked yet, so there is nothing here to show you.
        </p>
        <p style={{ marginTop: 12, color: 'var(--fg-2)', lineHeight: 1.6 }}>
          Ask a system admin to open <strong>Users &amp; Access</strong> and tick
          the pages you need under <strong>360° View pages</strong>. It takes
          effect the moment they save — sign out and in again is not needed.
        </p>
        <p style={{ marginTop: 22, fontSize: 13, color: 'var(--fg-3)', lineHeight: 1.6 }}>
          Signed in as {me.email}.
        </p>
      </div>
    </>
  );
}
