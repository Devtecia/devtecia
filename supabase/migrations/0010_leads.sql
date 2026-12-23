-- Contact form leads.
-- Every accepted submission is stored here before the email is attempted, so a failed
-- email never loses a contact. Rows are inserted by the web server with the service role;
-- the team follows up from /admin/leads and can change only the status and the note.
-- No IP address or user agent is stored.

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  -- Form fields, as the visitor sent them (the server validates before inserting).
  name text not null check (char_length(btrim(name)) between 1 and 100),
  email text not null check (char_length(email) between 3 and 254),
  phone text not null default '' check (char_length(phone) <= 40),
  company text not null default '' check (char_length(company) <= 150),
  interest text check (interest in ('operations', 'automation', 'integrations', 'other')),
  message text not null default '' check (char_length(message) <= 4000),
  locale text not null default 'es' check (locale in ('es', 'en')),
  -- Attribution. Free text on purpose: losing a lead over tracking data is worse than
  -- storing an unexpected value. The server cuts every value to 200 characters.
  utm_source text not null default '' check (char_length(utm_source) <= 200),
  utm_medium text not null default '' check (char_length(utm_medium) <= 200),
  utm_campaign text not null default '' check (char_length(utm_campaign) <= 200),
  utm_content text not null default '' check (char_length(utm_content) <= 200),
  utm_term text not null default '' check (char_length(utm_term) <= 200),
  fbclid text not null default '' check (char_length(fbclid) <= 200),
  gclid text not null default '' check (char_length(gclid) <= 200),
  angle text not null default '' check (char_length(angle) <= 200),
  referrer text not null default '' check (char_length(referrer) <= 200),
  landing text not null default '' check (char_length(landing) <= 200),
  -- Follow up.
  status text not null default 'nuevo'
    check (status in ('nuevo', 'contactado', 'propuesta', 'ganado', 'descartado')),
  note text not null default '' check (char_length(note) <= 4000),
  -- pending: stored, email outcome not recorded yet. failed: nobody received the email.
  email_status text not null default 'pending'
    check (email_status in ('pending', 'sent', 'failed', 'not_configured')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index leads_created_idx on public.leads (created_at desc);
create index leads_status_idx on public.leads (status, created_at desc);

create trigger leads_touch_updated_at
  before update on public.leads
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.leads enable row level security;

create policy "Active members read leads" on public.leads
  for select to authenticated using (public.is_active_member());

create policy "Active members update leads" on public.leads
  for update to authenticated using (public.is_active_member()) with check (public.is_active_member());

-- No insert or delete policy: visitors never write here directly, and the team cannot
-- create or remove leads. The service role (web server) bypasses row level security.
revoke all on public.leads from public, anon, authenticated;
grant select on public.leads to authenticated;
-- What the visitor sent is a record: the team edits only the follow up.
grant update (status, note) on public.leads to authenticated;
grant all on public.leads to service_role;
