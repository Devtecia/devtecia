'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { isPageScope, pageErrorMessage, parseBlocks, parseTitle } from '../../../../lib/admin/pages-input';
import { getAdminSession } from '../../../../lib/admin/session';
import { isUuid } from '../../../../lib/admin/task-input';
import { createClient } from '../../../../lib/supabase/server';

export type NewPageState = { message?: string; values?: { title: string; scope: string } };
export type SavePageResult = { ok: true } | { ok: false; message: string; conflict?: boolean };
export type PageActionState = { message?: string };

const isVersion = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 2_147_483_647;

// Every write goes through mutate_organization_page, which checks the session, the owner of
// personal pages and the version. The table itself has no write grants.

export async function createPage(_previous: NewPageState, formData: FormData): Promise<NewPageState> {
  const values = { title: String(formData.get('title') ?? ''), scope: String(formData.get('scope') ?? '') };
  const parentId = formData.get('parentId');
  const title = parseTitle(values.title);
  if (!title.ok) return { message: title.message, values };
  if (!isPageScope(values.scope)) return { message: 'Elige si la página es compartida o personal.', values };
  if (parentId !== null && parentId !== '' && !isUuid(parentId)) return { message: 'No encontramos la página superior.', values };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('mutate_organization_page', {
    p_input: { kind: 'create', scope: values.scope, parentId: parentId || null, title: title.value, blocks: [] },
  });
  const id = (data as { id?: unknown } | null)?.id;
  if (error || !isUuid(id)) return { message: pageErrorMessage(error?.code), values };

  revalidatePath('/admin/pages', 'layout');
  redirect(`/admin/pages/${id}`);
}

export async function savePage(input: { pageId: string; version: number; parentId: string | null; title: string; blocks: unknown }): Promise<SavePageResult> {
  if (!input || !isUuid(input.pageId) || !isVersion(input.version) || (input.parentId !== null && !isUuid(input.parentId))) {
    return { ok: false, message: 'No pudimos identificar la página. Recarga e intenta de nuevo.' };
  }
  const title = parseTitle(input.title);
  if (!title.ok) return { ok: false, message: title.message };
  const blocks = parseBlocks(input.blocks);
  if (!blocks.ok) return { ok: false, message: blocks.message };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { error } = await supabase.rpc('mutate_organization_page', {
    p_input: { kind: 'update', pageId: input.pageId, version: input.version, parentId: input.parentId, title: title.value, blocks: blocks.value },
  });
  if (error) return { ok: false, message: pageErrorMessage(error.code), conflict: error.code === '40001' };

  revalidatePath('/admin/pages', 'layout');
  return { ok: true };
}

/** Archives a page with its subpages, or restores what was archived together. */
export async function changePageArchive(_previous: PageActionState, formData: FormData): Promise<PageActionState> {
  const id = formData.get('id');
  const version = Number(formData.get('version'));
  const kind = formData.get('kind');
  if (!isUuid(id) || !isVersion(version) || (kind !== 'archive' && kind !== 'restore')) return { message: 'No pudimos identificar la página. Recarga e intenta de nuevo.' };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { error } = await supabase.rpc('mutate_organization_page', { p_input: { kind, pageId: id, version } });
  if (error) {
    // 22023 here means the state changed underneath: restoring under an archived parent, or a repeated click.
    if (error.code === '22023') return { message: kind === 'restore' ? 'Restaura primero la página superior.' : 'Esta página ya estaba archivada. Recarga para verla.' };
    return { message: pageErrorMessage(error.code) };
  }

  revalidatePath('/admin/pages', 'layout');
  if (kind === 'archive') redirect('/admin/pages');
  return {};
}
