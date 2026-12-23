export type RateLimitConfig = {
  endpoint: string;
  key: string;
  secret: string;
  max: number;
  windowSeconds: number;
  globalMax: number;
  globalWindowSeconds: number;
};
export type RateLimitEnv = {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  CONTACT_RATE_LIMIT_SALT?: string;
  CONTACT_RATE_LIMIT_MAX?: string;
  CONTACT_RATE_LIMIT_WINDOW_SECONDS?: string;
  CONTACT_RATE_LIMIT_GLOBAL_MAX?: string;
  CONTACT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS?: string;
};

export const RATE_LIMIT_TIMEOUT_MS: number;
export const RATE_LIMIT_DEFAULTS: { max: number; windowSeconds: number; globalMax: number; globalWindowSeconds: number };

export function rateLimitConfig(env: RateLimitEnv | null | undefined): RateLimitConfig | null;
export function senderAddress(headers: Headers): string | undefined;
export function senderKey(headers: Headers, secret: string): string | null;
export function checkRateLimit(config: RateLimitConfig | null, headers: Headers, transport?: typeof fetch, timeoutMs?: number): Promise<'ok' | 'origin' | 'global'>;
