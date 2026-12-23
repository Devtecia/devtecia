// Lead storage: every accepted contact is written to the `leads` table (supabase/migrations/0010_leads.sql) before the
// email is attempted, so a failed email never loses a contact. It talks to the Supabase REST API through the injected
// transport with the service role key, which keeps this module testable without a network and server-only by
// construction (the key never has a NEXT_PUBLIC_ name). Nothing here throws and nothing personal is ever logged.
// No IP address or user agent is stored.

export const LEAD_SAVE_TIMEOUT_MS = 2500;
export const LEAD_MARK_TIMEOUT_MS = 2000;

const attributionColumns = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid', 'angle', 'referrer', 'landing'];
const emailStatuses = ['pending', 'sent', 'failed', 'not_configured'];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unsafe = /[\s\x00-\x1f\x7f]/;

/** Returns the REST settings, or null when Supabase is not configured: the form then behaves exactly as without storage. */
export function leadStoreConfig(env) {
  const { NEXT_PUBLIC_SUPABASE_URL: rawUrl, SUPABASE_SERVICE_ROLE_KEY: key } = env ?? {};
  if (typeof rawUrl !== 'string' || typeof key !== 'string' || key === '' || unsafe.test(key)) return null;
  try {
    const url = new URL(rawUrl.trim());
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    return { endpoint: `${url.origin}/rest/v1/leads`, key };
  } catch {
    return null;
  }
}

/** The row for an already validated submission. `attribution` holds only known keys with cleaned string values. */
export function buildLeadRow({ name, email, phone = '', company = '', interest, message = '', locale, attribution = {} }, emailStatus) {
  const row = {
    name: name.trim(), email, phone: phone.trim(), company: company.trim(), interest: interest ?? null,
    message: message.trim(), locale: locale === 'en' ? 'en' : 'es',
    email_status: emailStatuses.includes(emailStatus) ? emailStatus : 'pending',
  };
  for (const column of attributionColumns) row[column] = typeof attribution[column] === 'string' ? attribution[column] : '';
  return row;
}

async function call(config, { method, query, prefer, body }, transport, timeoutMs, read) {
  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')); }, timeoutMs);
    });
    const send = (async () => {
      const result = await transport(`${config.endpoint}${query}`, {
        method,
        headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json', Prefer: prefer },
        signal: controller.signal,
        body: JSON.stringify(body),
      });
      if (!result.ok) throw new Error(`status ${result.status}`);
      return read ? read(await result.json()) : true;
    })();
    send.catch(() => { /* reported through the race below */ });
    return { value: await Promise.race([send, timeout]) };
  } catch (error) {
    return { reason: controller.signal.aborted ? 'timeout' : error instanceof Error && /^status \d{3}$/.test(error.message) ? error.message : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

/** Inserts the lead with a short bounded wait. Returns its id, or null when it could not be confirmed as stored. */
export async function insertLead(config, row, transport = fetch, timeoutMs = LEAD_SAVE_TIMEOUT_MS) {
  const { value, reason } = await call(config, { method: 'POST', query: '?select=id', prefer: 'return=representation', body: row }, transport, timeoutMs,
    body => { const id = Array.isArray(body) ? body[0]?.id : undefined; if (typeof id !== 'string' || !uuidPattern.test(id)) throw new Error('unexpected'); return id; });
  if (value) return value;
  console.warn(`[leads] lead not saved: ${reason}`);
  return null;
}

/** Records the email outcome on a stored lead. A failure leaves the row as `pending`, which the panel shows as such. */
export async function markLeadEmail(config, id, emailStatus, transport = fetch, timeoutMs = LEAD_MARK_TIMEOUT_MS) {
  if (!uuidPattern.test(id) || !emailStatuses.includes(emailStatus)) return false;
  const { value, reason } = await call(config, { method: 'PATCH', query: `?id=eq.${id}`, prefer: 'return=minimal', body: { email_status: emailStatus } }, transport, timeoutMs);
  if (value) return true;
  console.warn(`[leads] email status not recorded: ${reason}`);
  return false;
}
