import 'server-only';
import { createClient } from '../supabase/server';
import type { Lead, LeadFilter, LeadSummary } from './leads-input';

const SUMMARY_COLUMNS = 'id, name, email, company, interest, utm_source, utm_campaign, angle, referrer, status, email_status, created_at';
const LEAD_COLUMNS = `${SUMMARY_COLUMNS}, phone, message, locale, utm_medium, utm_content, utm_term, fbclid, gclid, landing, note, updated_at`;
/** The list shows the most recent leads only; the page says so when the limit is reached. */
export const LEADS_LIMIT = 200;

/** Newest first. Runs as the signed in user: row level security returns nothing to inactive accounts. */
export async function listLeads(filter: LeadFilter): Promise<LeadSummary[]> {
  const supabase = await createClient();
  let request = supabase.from('leads').select(SUMMARY_COLUMNS);
  if (filter.status !== 'todos') request = request.eq('status', filter.status);
  const { data, error } = await request.order('created_at', { ascending: false }).order('id').limit(LEADS_LIMIT).returns<LeadSummary[]>();
  if (error) throw new Error('Could not load leads.');
  return data ?? [];
}

export async function getLead(id: string): Promise<Lead | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('leads').select(LEAD_COLUMNS).eq('id', id).maybeSingle<Lead>();
  if (error) throw new Error('Could not load the lead.');
  return data;
}
