-- Staff directory and time off.
-- Access (profiles) and people (staff) are separate on purpose: a person can exist without
-- a login, and deactivating a login does not end the engagement.
-- Contact details live in staff_private, readable by admins only.

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references public.profiles (id) on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  email text not null default '' check (char_length(email) <= 254),
  job_title text not null default '' check (char_length(job_title) <= 120),
  area text not null default '' check (char_length(area) <= 80),
  employment_type text not null default 'employee'
    check (employment_type in ('employee', 'contractor', 'freelance', 'intern')),
  start_date date,
  end_date date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);

create table public.staff_private (
  staff_id uuid primary key references public.staff (id) on delete cascade,
  phone text not null default '' check (char_length(phone) <= 40),
  emergency_contact text not null default '' check (char_length(emergency_contact) <= 200),
  notes text not null default '' check (char_length(notes) <= 4000),
  updated_at timestamptz not null default now()
);

create table public.time_off (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff (id) on delete cascade,
  kind text not null check (kind in ('vacation', 'leave', 'other')),
  start_date date not null,
  end_date date not null,
  note text not null default '' check (char_length(note) <= 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by uuid references public.profiles (id) on delete set null,
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (end_date >= start_date and end_date - start_date <= 365)
);

create index staff_active_idx on public.staff (active, name);
create index time_off_staff_idx on public.time_off (staff_id, start_date);
create index time_off_status_idx on public.time_off (status, start_date);

create trigger staff_touch_updated_at
  before update on public.staff
  for each row execute function public.touch_updated_at();

create trigger staff_private_touch_updated_at
  before update on public.staff_private
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Every login gets a staff record. An unlinked record with the same email is
-- linked instead of duplicated, so a person can be registered before being invited.
-- A failure here must never block sign up, so errors are swallowed.
-- ---------------------------------------------------------------------------

create function public.staff_from_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := left(coalesce(nullif(btrim(new.name), ''), nullif(split_part(new.email, '@', 1), ''), 'Sin nombre'), 120);
  v_staff uuid;
begin
  if exists (select 1 from public.staff where profile_id = new.id) then
    return new;
  end if;

  if coalesce(new.email, '') <> '' then
    select id into v_staff
      from public.staff
     where profile_id is null and lower(email) = lower(new.email)
     order by created_at
     limit 1
       for update;
  end if;

  if v_staff is not null then
    update public.staff set profile_id = new.id where id = v_staff;
  else
    insert into public.staff (profile_id, name, email)
    values (new.id, v_name, left(coalesce(new.email, ''), 254));
  end if;
  return new;
exception when others then
  return new;
end;
$$;

create trigger staff_on_profile_created
  after insert on public.profiles
  for each row execute function public.staff_from_profile();

-- Backfill the people who already have a login.
insert into public.staff (profile_id, name, email, active)
select p.id,
       left(coalesce(nullif(btrim(p.name), ''), nullif(split_part(p.email, '@', 1), ''), 'Sin nombre'), 120),
       left(coalesce(p.email, ''), 254),
       p.active
  from public.profiles as p
 where not exists (select 1 from public.staff as s where s.profile_id = p.id);

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.staff enable row level security;
alter table public.staff_private enable row level security;
alter table public.time_off enable row level security;

create policy "Active members read staff" on public.staff
  for select to authenticated using (public.is_active_member());

create policy "Admins insert staff" on public.staff
  for insert to authenticated with check (public.is_admin());

create policy "Admins update staff" on public.staff
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "Admins delete staff" on public.staff
  for delete to authenticated using (public.is_admin());

create policy "Admins manage private staff data" on public.staff_private
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- A request is visible to admins and to the person it belongs to. The rest of the team
-- learns who is away through team_time_off(), which never returns the note.
create policy "Admins and owners read time off" on public.time_off
  for select to authenticated
  using (
    public.is_active_member() and (
      public.is_admin()
      or exists (select 1 from public.staff as s where s.id = time_off.staff_id and s.profile_id = auth.uid())
    )
  );

revoke all on public.staff, public.staff_private, public.time_off from public, anon, authenticated;
grant select, insert, update, delete on public.staff to authenticated;
grant select, insert, update, delete on public.staff_private to authenticated;
-- Requests change only through the functions below.
grant select on public.time_off to authenticated;
grant all on public.staff, public.staff_private, public.time_off to service_role;

-- ---------------------------------------------------------------------------
-- Time off functions (definer: the table has no write grants, so every rule lives here).
-- Errors: 42501 not allowed, P0002 not found, 22023 invalid input, 23P01 overlapping dates.
-- ---------------------------------------------------------------------------

create function public.request_time_off(
  p_staff_id uuid,
  p_kind text,
  p_start_date date,
  p_end_date date,
  p_note text default ''
)
returns public.time_off
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff;
  v_row public.time_off;
begin
  if not public.is_active_member() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  -- The row lock serializes concurrent requests for the same person.
  select * into v_staff from public.staff where id = p_staff_id and active for update;
  if not found then
    raise exception 'staff_not_found' using errcode = 'P0002';
  end if;
  if not (public.is_admin() or coalesce(v_staff.profile_id = auth.uid(), false)) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if p_kind is null or p_kind not in ('vacation', 'leave', 'other') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date or p_end_date - p_start_date > 365 then
    raise exception 'invalid_range' using errcode = '22023';
  end if;
  if char_length(coalesce(p_note, '')) > 500 then
    raise exception 'invalid_note' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.time_off
     where staff_id = p_staff_id and status in ('pending', 'approved')
       and start_date <= p_end_date and end_date >= p_start_date
  ) then
    raise exception 'overlap' using errcode = '23P01';
  end if;

  insert into public.time_off (staff_id, kind, start_date, end_date, note, requested_by)
  values (p_staff_id, p_kind, p_start_date, p_end_date, btrim(coalesce(p_note, '')), auth.uid())
  returning * into v_row;
  return v_row;
end;
$$;

create function public.decide_time_off(p_id uuid, p_status text)
returns public.time_off
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.time_off;
begin
  if not public.is_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('approved', 'rejected') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  update public.time_off
     set status = p_status, decided_by = auth.uid(), decided_at = now()
   where id = p_id and status = 'pending'
  returning * into v_row;
  if not found then
    raise exception 'time_off_not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

-- The owner can withdraw a pending request; an admin can also cancel an approved one.
create function public.cancel_time_off(p_id uuid)
returns public.time_off
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.time_off;
begin
  if not public.is_active_member() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  update public.time_off as t
     set status = 'cancelled', decided_by = auth.uid(), decided_at = now()
   where t.id = p_id and (
     (public.is_admin() and t.status in ('pending', 'approved'))
     or (t.status = 'pending' and exists (
       select 1 from public.staff as s where s.id = t.staff_id and s.profile_id = auth.uid()
     ))
   )
  returning * into v_row;
  if not found then
    raise exception 'time_off_not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

-- Approved absences overlapping a date range, for the whole team and without notes.
create function public.team_time_off(p_from date, p_to date)
returns table (staff_id uuid, kind text, start_date date, end_date date)
language sql
stable
security definer
set search_path = ''
as $$
  select t.staff_id, t.kind, t.start_date, t.end_date
    from public.time_off as t
   where public.is_active_member()
     and t.status = 'approved'
     and t.start_date <= p_to
     and t.end_date >= p_from
   order by t.start_date, t.staff_id;
$$;

revoke execute on function public.staff_from_profile() from public, anon, authenticated;
revoke execute on function public.request_time_off(uuid, text, date, date, text) from public, anon;
revoke execute on function public.decide_time_off(uuid, text) from public, anon;
revoke execute on function public.cancel_time_off(uuid) from public, anon;
revoke execute on function public.team_time_off(date, date) from public, anon;
grant execute on function public.request_time_off(uuid, text, date, date, text) to authenticated;
grant execute on function public.decide_time_off(uuid, text) to authenticated;
grant execute on function public.cancel_time_off(uuid) to authenticated;
grant execute on function public.team_time_off(date, date) to authenticated;
