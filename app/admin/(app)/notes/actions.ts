'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { cloneBlocks } from '../../../../lib/admin/page-editing';
import { getVersion, MAX_NOTE_IMAGES, NOTE_IMAGE_BUCKET, type NoteImage } from '../../../../lib/admin/note-extras';
import { getPage, listPagesForSearch } from '../../../../lib/admin/pages';
import { isPageScope, MAX_COMMENT, MAX_TITLE, pageErrorMessage, parseBlocks, parseIcon, parseTitle, searchNotes, type SearchHit } from '../../../../lib/admin/pages-input';
import { getAdminSession } from '../../../../lib/admin/session';
import { processTaskImage } from '../../../../lib/admin/task-image-processor';
import { MAX_IMAGE_BYTES } from '../../../../lib/admin/task-images';
import { isUuid } from '../../../../lib/admin/task-input';
import { createAdminClient } from '../../../../lib/supabase/admin';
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
  if (!isPageScope(values.scope)) return { message: 'Elige si la nota es compartida o personal.', values };
  if (parentId !== null && parentId !== '' && !isUuid(parentId)) return { message: 'No encontramos la nota superior.', values };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('mutate_organization_page', {
    p_input: { kind: 'create', scope: values.scope, parentId: parentId || null, title: title.value, blocks: [] },
  });
  const id = (data as { id?: unknown } | null)?.id;
  if (error || !isUuid(id)) return { message: pageErrorMessage(error?.code), values };

  revalidatePath('/admin/notes', 'layout');
  redirect(`/admin/notes/${id}`);
}

export async function savePage(input: { pageId: string; version: number; parentId: string | null; title: string; icon?: string | null; blocks: unknown }): Promise<SavePageResult> {
  if (!input || !isUuid(input.pageId) || !isVersion(input.version) || (input.parentId !== null && !isUuid(input.parentId))) {
    return { ok: false, message: 'No pudimos identificar la nota. Recarga e intenta de nuevo.' };
  }
  const title = parseTitle(input.title);
  if (!title.ok) return { ok: false, message: title.message };
  const blocks = parseBlocks(input.blocks);
  if (!blocks.ok) return { ok: false, message: blocks.message };
  const icon = parseIcon(input.icon);
  if (!icon.ok) return { ok: false, message: icon.message };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { error } = await supabase.rpc('mutate_organization_page', {
    p_input: { kind: 'update', pageId: input.pageId, version: input.version, parentId: input.parentId, title: title.value, icon: icon.value, blocks: blocks.value },
  });
  if (error) return { ok: false, message: pageErrorMessage(error.code), conflict: error.code === '40001' };

  revalidatePath('/admin/notes', 'layout');
  return { ok: true };
}

/** Archives a page with its subpages, or restores what was archived together. */
export async function changePageArchive(_previous: PageActionState, formData: FormData): Promise<PageActionState> {
  const id = formData.get('id');
  const version = Number(formData.get('version'));
  const kind = formData.get('kind');
  if (!isUuid(id) || !isVersion(version) || (kind !== 'archive' && kind !== 'restore')) return { message: 'No pudimos identificar la nota. Recarga e intenta de nuevo.' };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { error } = await supabase.rpc('mutate_organization_page', { p_input: { kind, pageId: id, version } });
  if (error) {
    // 22023 here means the state changed underneath: restoring under an archived parent, or a repeated click.
    if (error.code === '22023') return { message: kind === 'restore' ? 'Restaura primero la nota superior.' : 'Esta nota ya estaba archivada. Recarga para verla.' };
    return { message: pageErrorMessage(error.code) };
  }

  revalidatePath('/admin/notes', 'layout');
  if (kind === 'archive') redirect('/admin/notes');
  return {};
}

/** Copies a note next to the original. Its subnotes are not copied. */
export async function duplicatePage(_previous: PageActionState, formData: FormData): Promise<PageActionState> {
  const id = formData.get('id');
  if (!isUuid(id)) return { message: 'No pudimos identificar la nota. Recarga e intenta de nuevo.' };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const page = await getPage(id).catch(() => null);
  if (!page || page.archived_at) return { message: pageErrorMessage('P0002') };
  const blocks = parseBlocks(cloneBlocks(page.blocks));
  if (!blocks.ok) return { message: blocks.message };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('mutate_organization_page', {
    p_input: { kind: 'create', scope: page.scope, parentId: page.parent_id, title: `Copia de ${page.title}`.slice(0, MAX_TITLE), icon: page.icon, blocks: blocks.value },
  });
  const copy = (data as { id?: unknown } | null)?.id;
  if (error || !isUuid(copy)) return { message: pageErrorMessage(error?.code) };

  revalidatePath('/admin/notes', 'layout');
  redirect(`/admin/notes/${copy}`);
}

/** Quick search over the notes the signed in person may see. */
export async function findNotes(query: string): Promise<SearchHit[]> {
  if (typeof query !== 'string' || !query.trim() || query.length > 100) return [];
  const session = await getAdminSession();
  if (session.status !== 'active') return [];
  try {
    return searchNotes(await listPagesForSearch(), query);
  } catch {
    return [];
  }
}

/** Brings back what a note said in an earlier version. What it says now is kept in the history first. */
export async function restoreVersion(_previous: PageActionState, formData: FormData): Promise<PageActionState> {
  const pageId = formData.get('pageId');
  const versionId = formData.get('versionId');
  const version = Number(formData.get('version'));
  if (!isUuid(pageId) || !isUuid(versionId) || !isVersion(version)) return { message: 'No pudimos identificar la versión. Recarga e intenta de nuevo.' };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const [page, old] = await Promise.all([getPage(pageId).catch(() => null), getVersion(pageId, versionId)]);
  if (!page || page.archived_at || !old) return { message: pageErrorMessage('P0002') };
  const blocks = parseBlocks(old.blocks);
  if (!blocks.ok) return { message: 'Esta versión ya no se puede restaurar.' };

  const supabase = await createClient();
  const { error } = await supabase.rpc('mutate_organization_page', {
    p_input: { kind: 'update', pageId, version, parentId: page.parent_id, title: old.title, icon: old.icon, blocks: blocks.value, snapshot: true },
  });
  if (error) return { message: pageErrorMessage(error.code) };

  revalidatePath('/admin/notes', 'layout');
  redirect(`/admin/notes/${pageId}`);
}

export type CommentState = { message?: string; sent?: number };

export async function addComment(_previous: CommentState, formData: FormData): Promise<CommentState> {
  const pageId = formData.get('pageId');
  const body = String(formData.get('body') ?? '').trim();
  if (!isUuid(pageId)) return { message: 'No pudimos identificar la nota. Recarga e intenta de nuevo.' };
  if (!body || body.length > MAX_COMMENT) return { message: `Escribe un comentario de máximo ${MAX_COMMENT} caracteres.` };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { error } = await supabase.rpc('add_organization_page_comment', { p_page_id: pageId, p_body: body });
  if (error) return { message: error.code === 'P0002' ? pageErrorMessage('P0002') : 'No pudimos publicar el comentario. Intenta de nuevo.' };

  revalidatePath(`/admin/notes/${pageId}`);
  return { sent: Date.now() };
}

/** Resolves, reopens or deletes a comment. The database decides who may do each one. */
export async function changeComment(_previous: PageActionState, formData: FormData): Promise<PageActionState> {
  const id = formData.get('id');
  const pageId = formData.get('pageId');
  const kind = formData.get('kind');
  if (!isUuid(id) || !isUuid(pageId) || (kind !== 'resolve' && kind !== 'reopen' && kind !== 'delete')) return { message: 'No pudimos identificar el comentario. Recarga e intenta de nuevo.' };

  const session = await getAdminSession();
  if (session.status !== 'active') redirect('/admin/login');

  const supabase = await createClient();
  const { error } = kind === 'delete'
    ? await supabase.rpc('delete_organization_page_comment', { p_id: id })
    : await supabase.rpc('resolve_organization_page_comment', { p_id: id, p_resolved: kind === 'resolve' });
  if (error) return { message: error.code === 'P0002' ? 'Este comentario ya no está disponible o no puedes cambiarlo.' : 'No pudimos cambiar el comentario. Intenta de nuevo.' };

  revalidatePath(`/admin/notes/${pageId}`);
  return {};
}

export type ImageUploadResult = { ok: true; id: string; image: NoteImage } | { ok: false; message: string };

/**
 * Stores a picture for a note. The browser sends an already reduced WebP; the server decodes and
 * re-encodes it anyway, so nothing a browser sends reaches storage as is.
 */
export async function addNoteImage(pageId: string, form: FormData): Promise<ImageUploadResult> {
  const fail = (message: string): ImageUploadResult => ({ ok: false, message });
  const file = form.get('image');
  if (!isUuid(pageId)) return fail('No pudimos identificar la nota. Recarga e intenta de nuevo.');
  if (!(file instanceof File) || !file.size || file.size > MAX_IMAGE_BYTES) return fail('La imagen debe pesar como máximo 400 KiB después de optimizarla.');

  const session = await getAdminSession();
  if (session.status !== 'active') return fail('Tu sesión terminó. Vuelve a entrar.');

  // Read with the person's own session: row level security says whether they may use this note.
  const supabase = await createClient();
  const { data: page, error: pageError } = await supabase.from('organization_pages').select('id, archived_at').eq('id', pageId).maybeSingle<{ id: string; archived_at: string | null }>();
  if (pageError || !page || page.archived_at) return fail(pageErrorMessage('P0002'));
  const { count, error: countError } = await supabase.from('organization_page_images').select('id', { count: 'exact', head: true }).eq('page_id', pageId);
  if (countError || count === null) return fail('Las imágenes no están disponibles en este momento.');
  if (count >= MAX_NOTE_IMAGES) return fail(`Una nota admite hasta ${MAX_NOTE_IMAGES} imágenes.`);

  let processed;
  try { processed = await processTaskImage(new Uint8Array(await file.arrayBuffer())); }
  catch (error) { return fail(error instanceof Error ? error.message : 'No pudimos leer la imagen.'); }

  // Only now, with the person authorized, does the trusted client write.
  const id = crypto.randomUUID();
  const key = `${pageId}/${id}.webp`;
  try {
    const admin = createAdminClient();
    const { error: uploadError } = await admin.storage.from(NOTE_IMAGE_BUCKET).upload(key, processed.bytes, { contentType: 'image/webp', upsert: false });
    if (uploadError) return fail('No pudimos guardar la imagen. Intenta de nuevo.');
    const { error: insertError } = await admin.from('organization_page_images')
      .insert({ id, page_id: pageId, uploaded_by: session.profile.id, object_key: key, byte_size: processed.byteSize, width: processed.width, height: processed.height });
    if (insertError) {
      await admin.storage.from(NOTE_IMAGE_BUCKET).remove([key]).catch(() => undefined);
      return fail('No pudimos guardar la imagen. Intenta de nuevo.');
    }
  } catch { return fail('No pudimos guardar la imagen. Intenta de nuevo.'); }

  const { data: signed } = await supabase.storage.from(NOTE_IMAGE_BUCKET).createSignedUrl(key, 6 * 60 * 60);
  if (!signed?.signedUrl) return fail('La imagen se guardó, pero no pudimos mostrarla. Recarga la nota.');
  return { ok: true, id, image: { url: signed.signedUrl, width: processed.width, height: processed.height } };
}
