// Contact form rate limit. The site runs on serverless instances that share no memory, so the counters live in
// Supabase: one call to the SQL function `contact_rate_limit_hit` (supabase/migrations/0011_contact_rate_limit.sql)
// counts the submission and answers in the same atomic step. It goes through the injected transport with the service
// role key, like lib/lead-store.mjs, so it is testable without a network and server-only by construction.
//
// It fails open: without Supabase, without the migration, on any error, unexpected answer or timeout the submission
// goes on as if there were no limit. Losing a real contact is worse than letting an abusive one through.
//
// The IP address never leaves this module in the clear: the database only receives an HMAC-SHA-256 of it, keyed with a
// secret that is not in the database. Nothing here throws and nothing personal is logged.
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

export const RATE_LIMIT_TIMEOUT_MS = 1500;
/** Per sender: 5 submissions every 10 minutes. Whole site: 60 every hour. A limit of 0 turns that check off. */
export const RATE_LIMIT_DEFAULTS = { max: 5, windowSeconds: 600, globalMax: 60, globalWindowSeconds: 3600 };

const unsafe = /[\s\x00-\x1f\x7f]/;
const whole = (value, fallback, min, max) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{1,6}$/.test(text)) return fallback;
  const number = Number(text);
  return number >= min && number <= max ? number : fallback;
};

/**
 * Returns the settings, or null when Supabase is not configured (no limit, the form behaves as before).
 * Without CONTACT_RATE_LIMIT_SALT the service role key keys the hash: it is already a server-only secret, so the limit
 * needs no extra variable to work.
 */
export function rateLimitConfig(env) {
  const { NEXT_PUBLIC_SUPABASE_URL: rawUrl, SUPABASE_SERVICE_ROLE_KEY: key, CONTACT_RATE_LIMIT_SALT: salt } = env ?? {};
  if (typeof rawUrl !== 'string' || typeof key !== 'string' || key === '' || unsafe.test(key)) return null;
  let origin;
  try {
    const url = new URL(rawUrl.trim());
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    origin = url.origin;
  } catch {
    return null;
  }
  return {
    endpoint: `${origin}/rest/v1/rpc/contact_rate_limit_hit`,
    key,
    secret: typeof salt === 'string' && salt.trim().length >= 16 ? salt.trim() : key,
    max: whole(env.CONTACT_RATE_LIMIT_MAX, RATE_LIMIT_DEFAULTS.max, 0, 1000),
    windowSeconds: whole(env.CONTACT_RATE_LIMIT_WINDOW_SECONDS, RATE_LIMIT_DEFAULTS.windowSeconds, 60, 86400),
    globalMax: whole(env.CONTACT_RATE_LIMIT_GLOBAL_MAX, RATE_LIMIT_DEFAULTS.globalMax, 0, 100000),
    globalWindowSeconds: whole(env.CONTACT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS, RATE_LIMIT_DEFAULTS.globalWindowSeconds, 60, 86400),
  };
}

/** One IPv6 customer usually owns a whole /64, so the limit counts the /64 and not each of its addresses. */
function ipv6Prefix(address) {
  const [head, tail] = address.split('::');
  const groups = part => (part ? part.split(':') : []);
  const left = groups(head);
  const right = tail === undefined ? [] : groups(tail);
  // A dotted IPv4 tail stands for two groups.
  const dotted = [...left, ...right].some(group => group.includes('.')) ? 1 : 0;
  const missing = tail === undefined ? 0 : 8 - left.length - right.length - dotted;
  const all = [...left, ...Array(Math.max(missing, 0)).fill('0'), ...right];
  return all.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(':');
}

/**
 * The sender's address in one canonical form, or undefined when no trustworthy looking address is present.
 * `x-real-ip` goes first and then the first entry of `x-forwarded-for`: on Vercel the edge overwrites both with the
 * visitor's public address. Behind a proxy that does not overwrite them a client can forge them, which is why the
 * global limit exists.
 */
export function senderAddress(headers) {
  for (const raw of [headers.get('x-real-ip'), headers.get('x-forwarded-for')?.split(',')[0]]) {
    const value = raw?.trim().toLowerCase();
    if (!value || value.length > 45) continue;
    if (isIP(value) === 4) return value;
    if (isIP(value) === 6) {
      const mapped = value.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/)?.[1];
      return mapped && isIP(mapped) === 4 ? mapped : `${ipv6Prefix(value)}::/64`;
    }
  }
  return undefined;
}

/** The only form in which a sender reaches the database: 64 hex characters, or null when the sender is unknown. */
export function senderKey(headers, secret) {
  const address = senderAddress(headers);
  return address ? createHmac('sha256', secret).update(address).digest('hex') : null;
}

/**
 * Counts this submission and returns 'ok', 'origin' (this sender is over its limit) or 'global' (the whole site is).
 * Any doubt is 'ok'. A sender without a usable address is only counted against the global limit.
 */
export async function checkRateLimit(config, headers, transport = fetch, timeoutMs = RATE_LIMIT_TIMEOUT_MS) {
  if (!config || (config.max === 0 && config.globalMax === 0)) return 'ok';
  const controller = new AbortController();
  let timer;
  try {
    const body = JSON.stringify({
      p_key: config.max > 0 ? senderKey(headers, config.secret) : null,
      p_limit: config.max, p_window_seconds: config.windowSeconds,
      p_global_limit: config.globalMax, p_global_window_seconds: config.globalWindowSeconds,
    });
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error('timeout')); }, timeoutMs);
    });
    const send = (async () => {
      const result = await transport(config.endpoint, {
        method: 'POST',
        headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
        signal: controller.signal,
        body,
      });
      if (!result.ok) throw new Error(`status ${result.status}`);
      const verdict = await result.json();
      if (verdict !== 'ok' && verdict !== 'origin' && verdict !== 'global') throw new Error('unexpected');
      return verdict;
    })();
    send.catch(() => { /* reported through the race below */ });
    return await Promise.race([send, timeout]);
  } catch (error) {
    const reason = controller.signal.aborted ? 'timeout' : error instanceof Error && /^(status \d{3}|unexpected)$/.test(error.message) ? error.message : 'network';
    console.warn(`[rate-limit] not checked, submission allowed: ${reason}`);
    return 'ok';
  } finally {
    clearTimeout(timer);
  }
}
