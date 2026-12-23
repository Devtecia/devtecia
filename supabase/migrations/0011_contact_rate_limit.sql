-- Contact form rate limit.
-- The web server calls contact_rate_limit_hit() with the service role before it stores a
-- lead or sends the email. Counters live here because the site runs on serverless
-- instances that share no memory. Fixed windows: one row per key and window.
-- No IP address is stored: the key is 'global' or 'ip:' plus an HMAC-SHA-256 that the
-- server computes with a secret that never reaches the database (lib/rate-limit.mjs).

create table public.contact_rate_limits (
  key text not null check (key ~ '^(global|ip:[0-9a-f]{64})$'),
  window_start timestamptz not null,
  hits integer not null default 1 check (hits > 0),
  primary key (key, window_start)
);

create index contact_rate_limits_window_idx on public.contact_rate_limits (window_start);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

-- No policy at all: anon and authenticated can do nothing here, with or without grants.
-- The service role (web server) bypasses row level security.
alter table public.contact_rate_limits enable row level security;

revoke all on public.contact_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on public.contact_rate_limits to service_role;

-- ---------------------------------------------------------------------------
-- Counter
-- ---------------------------------------------------------------------------

-- Counts one submission and says whether it may go on: 'ok', 'origin' (that sender is
-- over its limit) or 'global' (the whole site is over its limit).
-- p_key is the hex HMAC of the sender, or null when the sender is unknown: then only the
-- global limit applies. A limit of 0 turns that check off. Windows are in seconds.
-- A sender over its own limit never adds to the global count, so one noisy sender
-- cannot use up the allowance of everyone else.
-- Old windows are deleted on every call, so the table stays small without a scheduled job.
create function public.contact_rate_limit_hit(
  p_key text,
  p_limit integer,
  p_window_seconds integer,
  p_global_limit integer,
  p_global_window_seconds integer
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_window integer := least(greatest(coalesce(p_window_seconds, 600), 60), 86400);
  v_global_window integer := least(greatest(coalesce(p_global_window_seconds, 3600), 60), 86400);
  v_hits integer;
begin
  if p_key is not null and p_key !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid key' using errcode = '22023';
  end if;

  -- Windows last one day at most, so anything older than two days is never read again.
  delete from public.contact_rate_limits where window_start < v_now - interval '2 days';

  if p_key is not null and coalesce(p_limit, 0) > 0 then
    insert into public.contact_rate_limits as c (key, window_start)
    values ('ip:' || p_key, to_timestamp(floor(extract(epoch from v_now) / v_window) * v_window))
    on conflict (key, window_start) do update set hits = c.hits + 1
    returning c.hits into v_hits;
    if v_hits > p_limit then
      return 'origin';
    end if;
  end if;

  if coalesce(p_global_limit, 0) > 0 then
    insert into public.contact_rate_limits as c (key, window_start)
    values ('global', to_timestamp(floor(extract(epoch from v_now) / v_global_window) * v_global_window))
    on conflict (key, window_start) do update set hits = c.hits + 1
    returning c.hits into v_hits;
    if v_hits > p_global_limit then
      return 'global';
    end if;
  end if;

  return 'ok';
end;
$$;

-- Only the web server may count. Supabase grants execute on new functions to anon and
-- authenticated by default, so those are revoked by name.
revoke all on function public.contact_rate_limit_hit(text, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.contact_rate_limit_hit(text, integer, integer, integer, integer) to service_role;
