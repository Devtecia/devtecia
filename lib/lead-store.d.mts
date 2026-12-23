export type LeadEmailStatus = 'pending' | 'sent' | 'failed' | 'not_configured';
export type LeadStoreConfig = { endpoint: string; key: string };

export const LEAD_SAVE_TIMEOUT_MS: number;
export const LEAD_MARK_TIMEOUT_MS: number;

export function leadStoreConfig(env: { NEXT_PUBLIC_SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string } | null | undefined): LeadStoreConfig | null;
export function buildLeadRow(
  lead: { name: string; email: string; phone?: string; company?: string; interest?: string; message?: string; locale?: string; attribution?: Record<string, string> },
  emailStatus: LeadEmailStatus,
): Record<string, string | null>;
export function insertLead(config: LeadStoreConfig, row: Record<string, string | null>, transport?: typeof fetch, timeoutMs?: number): Promise<string | null>;
export function markLeadEmail(config: LeadStoreConfig, id: string, emailStatus: LeadEmailStatus, transport?: typeof fetch, timeoutMs?: number): Promise<boolean>;
