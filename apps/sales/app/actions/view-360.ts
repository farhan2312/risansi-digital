'use server';

/**
 * Picking the pages a 360° View account sees.
 *
 * Sysadmin only, to match the page it lives on: everything else about an
 * account — the role itself, whether it is switched on — is decided at Risansi
 * Digital, and the one thing left here is this portal's own. See
 * lib/risansi-view-pages.ts for what a tick means.
 */

import { revalidatePath } from 'next/cache';
import { getCurrentUser, getSession } from '@/lib/risansi-auth';
import { recordAudit } from '@/lib/audit';
import { VIEW_PAGES, VIEW_PAGE_HREFS } from '@/lib/risansi-view-pages';
import { listViewPagesPeople, setViewPages } from '@/lib/risansi-view-pages-db';

export type SaveResult = { ok: true } | { ok: false; error: string };

export async function saveViewPages(userId: number, pages: string[]): Promise<SaveResult> {
  const session = await getSession();
  if ((session?.user?.role ?? '') !== 'sysadmin') {
    return { ok: false, error: 'Only a system admin can pick the pages.' };
  }

  // The target has to be somebody who actually holds the role. Not a formality:
  // `user_view_pages` has no role column, so a row written against an ordinary
  // account would sit there doing nothing until that person was made a 360°
  // View one, and then grant pages nobody remembers ticking.
  const person = (await listViewPagesPeople()).find(p => p.id === Number(userId));
  if (!person) return { ok: false, error: 'No 360° View account with that id.' };

  const chosen = (Array.isArray(pages) ? pages : []).filter(p => VIEW_PAGE_HREFS.includes(p));

  try {
    const actor = await getCurrentUser();
    await setViewPages(person.id, chosen, actor.id);
  } catch (err) {
    console.error('[view-360] could not save the pages for', person.email, err);
    return { ok: false, error: 'Could not save the pages. Try again.' };
  }

  const labels = VIEW_PAGES.filter(p => chosen.includes(p.href)).map(p => p.label);
  await recordAudit({
    action: 'update',
    entityType: 'user_view_pages',
    entityId: person.id,
    entityLabel: person.email,
    summary: `360° View pages: ${labels.join(', ') || 'none'}`,
    metadata: { before: person.pages, after: chosen },
  });

  revalidatePath('/admin');
  return { ok: true };
}
