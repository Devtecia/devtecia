import 'server-only';
import { createClient } from '../supabase/server';
import type { PageBlock } from './pages-input';

// History, comments and pictures of a note. Each loader returns null when it cannot read,
// so the note itself still opens and the section is simply left out.

export const NOTE_IMAGE_BUCKET = 'note-images';
export const MAX_NOTE_IMAGES = 100;
const SIGNED_SECONDS = 6 * 60 * 60;

export type NoteVersion = { id: string; page_version: number; title: string; icon: string | null; replaced_by: string | null; created_at: string };
export type NoteVersionContent = NoteVersion & { page_id: string; blocks: PageBlock[] };
export type NoteComment = { id: string; author_id: string | null; body: string; resolved_at: string | null; created_at: string };
export type NoteImage = { url: string; width: number; height: number };

const VERSION = 'id, page_version, title, icon, replaced_by, created_at';

export async function listVersions(pageId: string): Promise<NoteVersion[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('organization_page_versions').select(VERSION)
    .eq('page_id', pageId).order('created_at', { ascending: false }).order('page_version', { ascending: false }).limit(50).returns<NoteVersion[]>();
  return error ? null : data ?? [];
}

export async function getVersion(pageId: string, versionId: string): Promise<NoteVersionContent | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('organization_page_versions').select(`${VERSION}, page_id, blocks`)
    .eq('id', versionId).eq('page_id', pageId).maybeSingle<NoteVersionContent>();
  return error ? null : data;
}

export async function listComments(pageId: string): Promise<NoteComment[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('organization_page_comments').select('id, author_id, body, resolved_at, created_at')
    .eq('page_id', pageId).order('created_at').limit(500).returns<NoteComment[]>();
  return error ? null : data ?? [];
}

/**
 * Signed links for the given pictures, or null when pictures are not available.
 * Row level security leaves out pictures of notes the person may not read.
 */
export async function loadImages(ids: string[]): Promise<Record<string, NoteImage> | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('organization_page_images').select('id, object_key, width, height')
    .in('id', ids.length ? ids.slice(0, 200) : ['00000000-0000-0000-0000-000000000000'])
    .returns<{ id: string; object_key: string; width: number; height: number }[]>();
  if (error) return null;
  const rows = data ?? [];
  if (rows.length === 0) return {};
  const { data: signed, error: signError } = await supabase.storage.from(NOTE_IMAGE_BUCKET).createSignedUrls(rows.map(row => row.object_key), SIGNED_SECONDS);
  if (signError || !signed) return {};
  const images: Record<string, NoteImage> = {};
  rows.forEach((row, index) => {
    const url = signed[index]?.signedUrl;
    if (url) images[row.id] = { url, width: row.width, height: row.height };
  });
  return images;
}
