export function handleContact(
  request: Request,
  env: {
    RESEND_API_KEY?: string;
    CONTACT_FROM_EMAIL?: string;
    NEXT_PUBLIC_META_PIXEL_ID?: string;
    META_CAPI_TOKEN?: string;
    META_TEST_EVENT_CODE?: string;
    META_GRAPH_VERSION?: string;
    NEXT_PUBLIC_SUPABASE_URL?: string;
    SUPABASE_SERVICE_ROLE_KEY?: string;
    CONTACT_RATE_LIMIT_SALT?: string;
    CONTACT_RATE_LIMIT_MAX?: string;
    CONTACT_RATE_LIMIT_WINDOW_SECONDS?: string;
    CONTACT_RATE_LIMIT_GLOBAL_MAX?: string;
    CONTACT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS?: string;
  },
  transport?: typeof fetch,
  timeoutMs?: number,
  schedule?: (job: () => Promise<void>) => void,
): Promise<Response>;
