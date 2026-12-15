-- Notes: more block types, nesting and an icon per note.
-- Both changes only widen what is accepted, so notes already stored and clients that send
-- neither `indent` nor `icon` keep working.

alter table public.organization_pages
  add column icon text check (icon is null or char_length(icon) between 1 and 8);

create or replace function public.validate_organization_blocks(p_blocks jsonb) returns boolean
language plpgsql immutable set search_path = pg_catalog as $$
declare b jsonb; seen text[] := '{}'; block_id text; allowed text[];
begin
  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' then return false; end if;
  if jsonb_array_length(p_blocks) > 200 or octet_length(p_blocks::text) > 100000 then return false; end if;
  for b in select value from jsonb_array_elements(p_blocks) loop
    if jsonb_typeof(b) <> 'object' then return false; end if;
    if not (b ?& array['id', 'type', 'text']) then return false; end if;
    if jsonb_typeof(b->'id') <> 'string' or jsonb_typeof(b->'type') <> 'string' or jsonb_typeof(b->'text') <> 'string' then return false; end if;
    block_id := lower(b->>'id');
    if block_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or block_id = any(seen) then return false; end if;
    seen := array_append(seen, block_id);
    if b->>'type' not in ('paragraph', 'heading1', 'heading2', 'heading3', 'bullet', 'numbered', 'checklist', 'toggle', 'quote', 'callout', 'code', 'divider') or char_length(b->>'text') > 10000 then return false; end if;
    allowed := array['id', 'type', 'text'];
    if b->>'type' = 'checklist' then
      allowed := array_append(allowed, 'checked');
      if not (b ? 'checked') or jsonb_typeof(b->'checked') <> 'boolean' then return false; end if;
    end if;
    -- Optional nesting level, 0 to 6.
    if b ? 'indent' then
      allowed := array_append(allowed, 'indent');
      if jsonb_typeof(b->'indent') <> 'number' or (b->>'indent') !~ '^[0-6]$' then return false; end if;
    end if;
    if exists (select 1 from jsonb_object_keys(b) k where not (k = any(allowed))) then return false; end if;
    if b->>'type' = 'divider' and b->>'text' <> '' then return false; end if;
  end loop;
  return true;
end;
$$;

create or replace function public.mutate_organization_page(p_input jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  actor uuid := auth.uid(); operation text; page public.organization_pages;
  parent public.organization_pages; target uuid; parent_target uuid; expected integer;
  page_scope text; page_owner uuid; allowed text[]; batch uuid; has_cycle boolean; depth integer;
begin
  if actor is null or not public.is_active_member() then raise exception 'Inactive session' using errcode = '42501'; end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object' or octet_length(p_input::text) > 100000 then
    raise exception 'Invalid input' using errcode = '22023';
  end if;
  operation := p_input->>'kind';
  if operation is null or operation not in ('create', 'update', 'archive', 'restore') then raise exception 'Invalid operation' using errcode = '22023'; end if;
  allowed := case operation
    when 'create' then array['kind', 'scope', 'parentId', 'title', 'blocks']
    when 'update' then array['kind', 'pageId', 'version', 'parentId', 'title', 'blocks']
    else array['kind', 'pageId', 'version'] end;
  if not (p_input ?& allowed) or exists (select 1 from jsonb_object_keys(p_input) k where not (k = any(allowed)) and not (k = 'icon' and operation in ('create', 'update'))) then
    raise exception 'Unknown or missing fields' using errcode = '22023';
  end if;
  -- Serialize tree edits, including create/move/archive races. All user writes use this lock.
  perform pg_advisory_xact_lock(6006, 1);
  if operation = 'create' then
    page_scope := p_input->>'scope';
    if page_scope is null or page_scope not in ('shared', 'personal') then raise exception 'Invalid scope' using errcode = '22023'; end if;
    page_owner := case when page_scope = 'personal' then actor else null end;
  else
    if jsonb_typeof(p_input->'pageId') <> 'string' or (p_input->>'pageId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(p_input->'version') <> 'number' or (p_input->>'version') !~ '^[0-9]{1,10}$' then
      raise exception 'Invalid identity or version' using errcode = '22023';
    end if;
    target := (p_input->>'pageId')::uuid;
    if (p_input->>'version')::bigint not between 1 and 2147483646 then raise exception 'Invalid version' using errcode = '22023'; end if;
    expected := (p_input->>'version')::integer;
    select * into page from public.organization_pages where id = target for update;
    if not found or (page.scope = 'personal' and page.owner_id is distinct from actor) then raise exception 'Unavailable page' using errcode = 'P0002'; end if;
    if page.version <> expected then raise exception 'Version conflict' using errcode = '40001'; end if;
    page_scope := page.scope; page_owner := page.owner_id;
  end if;
  if operation in ('create', 'update') then
    if jsonb_typeof(p_input->'title') <> 'string' or char_length(btrim(p_input->>'title')) not between 1 and 200
      or not public.validate_organization_blocks(p_input->'blocks') then raise exception 'Invalid content' using errcode = '22023'; end if;
    -- The icon is optional so clients that do not send it keep working: absent leaves it as it is.
    if p_input ? 'icon' and p_input->'icon' <> 'null'::jsonb and (jsonb_typeof(p_input->'icon') <> 'string' or char_length(p_input->>'icon') not between 1 and 8) then
      raise exception 'Invalid icon' using errcode = '22023';
    end if;
    if operation = 'update' and page.archived_at is not null then raise exception 'Archived page' using errcode = '22023'; end if;
    if p_input->'parentId' <> 'null'::jsonb then
      if jsonb_typeof(p_input->'parentId') <> 'string' or (p_input->>'parentId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid parent' using errcode = '22023'; end if;
      parent_target := (p_input->>'parentId')::uuid;
      select * into parent from public.organization_pages where id = parent_target;
      if not found or parent.scope <> page_scope or parent.owner_id is distinct from page_owner or parent.archived_at is not null then
        raise exception 'Invalid parent' using errcode = '22023';
      end if;
      with recursive ancestors as (
        select id, parent_id, 1 as n from public.organization_pages where id = parent_target
        union all select p.id, p.parent_id, a.n + 1 from public.organization_pages p join ancestors a on p.id = a.parent_id where a.n <= 32
      ) select coalesce(bool_or(id = target), false), max(n) into has_cycle, depth from ancestors;
      if has_cycle or depth >= 32 then raise exception 'Cycle or excessive depth' using errcode = '22023'; end if;
    end if;
    if operation = 'create' then
      insert into public.organization_pages(scope, owner_id, parent_id, title, blocks, icon)
        values(page_scope, page_owner, parent_target, btrim(p_input->>'title'), p_input->'blocks', p_input->>'icon') returning id into target;
    else
      update public.organization_pages set parent_id = parent_target, title = btrim(p_input->>'title'), blocks = p_input->'blocks', icon = case when p_input ? 'icon' then p_input->>'icon' else icon end, version = version + 1, updated_at = now() where id = target;
    end if;
  elsif operation = 'archive' then
    if page.archived_at is not null then raise exception 'Already archived' using errcode = '22023'; end if;
    batch := gen_random_uuid();
    -- Only newly archived descendants get this batch. Independently archived pages stay archived on restore.
    with recursive subtree as (
      select id from public.organization_pages where id = target
      union all select p.id from public.organization_pages p join subtree s on p.parent_id = s.id
    ) update public.organization_pages set archived_at = now(), archive_batch = batch, version = version + 1, updated_at = now()
      where id in (select id from subtree) and archived_at is null;
  else
    if page.archived_at is null then raise exception 'Not archived' using errcode = '22023'; end if;
    if exists (select 1 from public.organization_pages where id = page.parent_id and archived_at is not null) then
      raise exception 'Restore the parent first' using errcode = '22023';
    end if;
    update public.organization_pages set archived_at = null, archive_batch = null, version = version + 1, updated_at = now()
      where archive_batch = page.archive_batch;
  end if;
  return jsonb_build_object('id', target);
end;
$$;
