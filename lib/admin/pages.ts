import 'server-only';
import { cache } from 'react';
import { createClient } from '../supabase/server';
import type { OrganizationPage, PageSummary } from './pages-input';

const SUMMARY = 'id, scope, owner_id, parent_id, title, icon, version, archived_at, updated_at';

/** Every page the signed in person may see: shared pages and their own personal ones. */
export const listPages = cache(async (): Promise<PageSummary[]> => {
  const supabase = await createClient();
  const { data, error } = await supabase.from('organization_pages').select(SUMMARY).order('title').order('id').limit(2000).returns<PageSummary[]>();
  if (error) throw new Error('Could not load pages.');
  return data ?? [];
});

export async function getPage(id: string): Promise<OrganizationPage | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('organization_pages').select(`${SUMMARY}, blocks`).eq('id', id).maybeSingle<OrganizationPage>();
  if (error) throw new Error('Could not load the page.');
  return data;
}

/** Active notes with their content, for search. Row level security limits them to what the person may see. */
export async function listPagesForSearch(): Promise<Pick<OrganizationPage, 'id' | 'title' | 'icon' | 'scope' | 'blocks'>[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('organization_pages').select('id, title, icon, scope, blocks')
    .is('archived_at', null).order('updated_at', { ascending: false }).limit(1000)
    .returns<Pick<OrganizationPage, 'id' | 'title' | 'icon' | 'scope' | 'blocks'>[]>();
  if (error) throw new Error('Could not search pages.');
  return data ?? [];
}
