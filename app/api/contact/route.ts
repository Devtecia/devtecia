import { after } from 'next/server';
import { handleContact } from '../../../lib/contact.mjs';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  // `after` sends the Meta Conversions API event and records the email outcome on the stored lead once the response
  // is out, so neither delays the visitor.
  return handleContact(request, {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    CONTACT_FROM_EMAIL: process.env.CONTACT_FROM_EMAIL,
    NEXT_PUBLIC_META_PIXEL_ID: process.env.NEXT_PUBLIC_META_PIXEL_ID,
    META_CAPI_TOKEN: process.env.META_CAPI_TOKEN,
    META_TEST_EVENT_CODE: process.env.META_TEST_EVENT_CODE,
    META_GRAPH_VERSION: process.env.META_GRAPH_VERSION,
    // With both set, every accepted contact is stored in `leads` before the email (lib/lead-store.mjs).
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    // Rate limit (lib/rate-limit.mjs): active with the two values above and migration 0011; these only tune it.
    CONTACT_RATE_LIMIT_SALT: process.env.CONTACT_RATE_LIMIT_SALT,
    CONTACT_RATE_LIMIT_MAX: process.env.CONTACT_RATE_LIMIT_MAX,
    CONTACT_RATE_LIMIT_WINDOW_SECONDS: process.env.CONTACT_RATE_LIMIT_WINDOW_SECONDS,
    CONTACT_RATE_LIMIT_GLOBAL_MAX: process.env.CONTACT_RATE_LIMIT_GLOBAL_MAX,
    CONTACT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: process.env.CONTACT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS,
  }, fetch, 8000, after);
}
