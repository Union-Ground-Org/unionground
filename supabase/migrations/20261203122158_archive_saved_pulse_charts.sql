-- #11120: archive Pulse chart specs without keeping or exposing their figures.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.save_pulse_chart(uuid,text,jsonb,text,boolean,boolean,text,uuid)'::regprocedure))
      is distinct from 'd2dddc4fc765cfa28bfeb6ffe535b3d8'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.remove_pulse_chart(uuid,boolean)'::regprocedure))
      is distinct from '4ab96946ed7c7f93730ca5e6f11cfb66' then
    raise exception 'Unreviewed saved Pulse chart writer predecessor';
  end if;
end;
$preflight$;

-- Only the owner can archive, so owner_id also records who archived it.
-- Retain the existing deleted_at filter across all active and shared reads.
-- An older deletion (including an already scrubbed receipt) is not an archive.
alter table private.pulse_saved_charts add column archived_at timestamptz,
  add constraint pulse_saved_charts_archive_marker_check
    check (archived_at is null or deleted_at is not distinct from archived_at);
create index pulse_saved_charts_archive_idx on private.pulse_saved_charts
  (owner_id, organization_id, chapter_id, archived_at desc, id desc)
  where archived_at is not null;
alter policy pulse_chart_read on private.pulse_saved_charts
  using (deleted_at is null and private.pulse_chart_readable(owner_id, organization_id, chapter_id, scope));
comment on policy pulse_chart_read on private.pulse_saved_charts is
  'Active chart specs follow the existing viewer permissions. Archived metadata is available only from the owner-scoped archive RPC.';

-- Keep keyed create replay intact. Cleanup applies only to legacy deletions.
create or replace function public.save_pulse_chart(
  p_id uuid, p_title text, p_spec jsonb, p_scope text, p_pinned boolean, p_home boolean, p_hat text,
  p_create_key uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $function$
declare org uuid; chapter text; checked jsonb; result uuid;
  stamp_ms bigint;
  accept_floor uuid;
  retain_floor uuid;
  future_ceiling uuid;
  payload_hash bytea;
  prior private.pulse_saved_charts%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context(p_hat);
  chapter := private.current_member_chapter();
  checked := private.pulse_chart_spec(p_spec,p_hat,chapter);
  if p_scope is null or p_scope not in ('personal','chapter','organization')
    or (checked->>'measure' = 'my_actions' and p_scope <> 'personal') or (p_scope = 'organization' and p_hat = 'member') then
    raise exception 'chart cannot be shared in that scope' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pulse-charts:' || auth.uid()::text,0));
  -- A UUIDv7 orders by its 48-bit Unix millisecond prefix. Compare against
  -- server wall time after taking the lock, even for a delayed transaction.
  stamp_ms := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  accept_floor := (pg_catalog.lpad(pg_catalog.to_hex(stamp_ms - 86400000),12,'0') || '00000000000000000000')::uuid;
  -- Keep receipts for an extra hour to cover ordinary server clock adjustments.
  retain_floor := (pg_catalog.lpad(pg_catalog.to_hex(stamp_ms - 90000000),12,'0') || '00000000000000000000')::uuid;
  -- Check before cleanup and the cap. The original create may have filled the
  -- last slot. A reused key must never write over a saved chart.
  if p_id is null and p_create_key is not null then
    if pg_catalog.substr(p_create_key::text,15,1) <> '7'
      or pg_catalog.substr(p_create_key::text,20,1) not in ('8','9','a','b') then
      raise exception 'invalid chart create key' using errcode = '22023';
    end if;
    if p_create_key < accept_floor then
      raise exception 'chart create key expired' using errcode = '22023';
    end if;
    future_ceiling := (pg_catalog.lpad(pg_catalog.to_hex(stamp_ms + 300001),12,'0') || '00000000000000000000')::uuid;
    if p_create_key >= future_ceiling then
      raise exception 'invalid chart create key time' using errcode = '22023';
    end if;
    -- Compare to the original create even if the owner has since edited it.
    payload_hash := pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.jsonb_build_array(pg_catalog.btrim(p_title),checked,p_scope,
        coalesce(p_pinned,false),coalesce(p_pinned,false) and coalesce(p_home,false))::text, 'UTF8'));
    select * into prior from private.pulse_saved_charts c
      where c.owner_id = auth.uid() and c.create_key = p_create_key;
    if found then
      if prior.organization_id is distinct from org or prior.chapter_id is distinct from chapter
        or prior.deleted_at is not null then
        raise exception 'chart unavailable' using errcode = '42501';
      end if;
      if prior.create_payload_hash is distinct from payload_hash then
        raise exception 'chart create key already used for another draft' using errcode = '22023';
      end if;
      return prior.id;
    end if;
  end if;

  -- Retire expired-undo chart content. Expired receipts can be reclaimed
  -- across the owner's workspaces because they contain no chart content.
  delete from private.pulse_saved_charts where owner_id = auth.uid() and archived_at is null and deleted_at is not null
    and ((create_key < retain_floor and create_payload_hash is null)
      or (organization_id = org and deleted_at <= pg_catalog.now() - interval '30 seconds'
        and (create_key is null or create_key < retain_floor)));
  update private.pulse_saved_charts set title = 'Deleted chart', spec = '{}'::jsonb,
    scope = 'personal', pinned = false, home = false, create_payload_hash = null
  where owner_id = auth.uid() and organization_id = org and archived_at is null and create_key >= retain_floor
    and create_payload_hash is not null and deleted_at <= pg_catalog.now() - interval '30 seconds';
  if p_id is null then
    -- Count live and deleted receipts together, globally for this owner.
    -- Refuse fresh keys at capacity instead of evicting a retryable key.
    if p_create_key is not null and (select pg_catalog.count(*) from private.pulse_saved_charts
      where owner_id = auth.uid() and create_key >= retain_floor) >= 256 then
      raise exception 'chart create retry limit reached' using errcode = '22023';
    end if;
    if (select pg_catalog.count(*) from private.pulse_saved_charts where owner_id = auth.uid()
      and organization_id = org and chapter_id = chapter and deleted_at is null) >= 30 then
      raise exception 'chart limit reached' using errcode = '22023';
    end if;
    insert into private.pulse_saved_charts(organization_id,chapter_id,owner_id,title,spec,scope,pinned,home,create_key,create_payload_hash)
      values(org,chapter,auth.uid(),pg_catalog.btrim(p_title),checked,p_scope,coalesce(p_pinned,false),coalesce(p_pinned,false) and coalesce(p_home,false),p_create_key,payload_hash) returning id into result;
  else
    update private.pulse_saved_charts set title = pg_catalog.btrim(p_title),spec = checked,scope = p_scope,
      pinned = coalesce(p_pinned,false), home = coalesce(p_pinned,false) and coalesce(p_home,false), updated_at = pg_catalog.now()
    where id = p_id and owner_id = auth.uid() and organization_id = org and chapter_id = chapter and deleted_at is null returning id into result;
    if result is null then raise exception 'chart unavailable' using errcode = '42501'; end if;
  end if;
  return result;
end;
$function$;

create or replace function public.remove_pulse_chart(p_id uuid, p_undo boolean default false)
returns void language plpgsql security definer set search_path = '' as $function$
declare org uuid; chapter text; stamp timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context('member');
  chapter := private.current_member_chapter();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pulse-charts:' || auth.uid()::text,0));
  stamp := pg_catalog.clock_timestamp();
  if p_undo and (select pg_catalog.count(*) from private.pulse_saved_charts c
    where c.owner_id = auth.uid() and c.organization_id = org and c.chapter_id = chapter
    and c.deleted_at is null) >= 30 then
    raise exception 'chart limit reached' using errcode = '22023';
  end if;
  -- Older phone builds only offer thirty-second Undo. Their removals keep
  -- the existing cleanup policy and never become durable archives.
  update private.pulse_saved_charts
  set deleted_at = case when p_undo then null else stamp end,
      updated_at = stamp
  where id = p_id and owner_id = auth.uid() and organization_id = org and chapter_id = chapter
    and archived_at is null
    and ((p_undo and deleted_at > stamp - interval '30 seconds'
      and (create_key is null or create_payload_hash is not null))
      or (not p_undo and deleted_at is null));
  if not found then raise exception 'chart unavailable or undo expired' using errcode = '42501'; end if;
end;
$function$;

-- Only a client offering durable restore calls this entry point. Its absence
-- on an older database must fail closed rather than trigger legacy removal.
create function public.archive_pulse_chart(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $function$
declare org uuid; chapter text; stamp timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context('member');
  chapter := private.current_member_chapter();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pulse-charts:' || auth.uid()::text,0));
  stamp := pg_catalog.clock_timestamp();
  update private.pulse_saved_charts set deleted_at = stamp, archived_at = stamp, updated_at = stamp
  where id = p_id and owner_id = auth.uid() and organization_id = org and chapter_id = chapter
    and deleted_at is null;
  if not found then raise exception 'chart unavailable or undo expired' using errcode = '42501'; end if;
end;
$function$;

-- Match the active chart reader: lifecycle admission takes a transaction
-- lock before reading, so this reader must use a read-committed snapshot.
create function public.list_archived_pulse_charts(p_hat text, p_before timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare org uuid; chapter text; result jsonb;
begin
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context(p_hat);
  chapter := private.current_member_chapter();
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archived chart cursor' using errcode = '22023';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',c.id,'title',c.title,'archivedAt',c.archived_at
  ) order by c.archived_at desc,c.id desc),'[]'::jsonb)
  into result
  from (
    select a.id,a.title,a.archived_at from private.pulse_saved_charts a
    where a.owner_id = auth.uid() and a.organization_id = org and a.chapter_id = chapter
      and a.archived_at is not null
      and (p_before is null or (a.archived_at,a.id) < (p_before,p_before_id))
    order by a.archived_at desc,a.id desc limit 31
  ) c;
  return result;
end;
$function$;

create function public.restore_pulse_chart(p_id uuid, p_hat text)
returns void language plpgsql security definer set search_path = '' as $function$
declare org uuid; chapter text; chart private.pulse_saved_charts%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context(p_hat);
  chapter := private.current_member_chapter();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pulse-charts:' || auth.uid()::text,0));
  select c.* into chart from private.pulse_saved_charts c
    where c.id = p_id and c.owner_id = auth.uid() and c.organization_id = org
      and c.chapter_id = chapter and c.archived_at is not null for update;
  if not found or (chart.scope = 'organization' and p_hat = 'member') then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  -- A role or unit can have changed since the chart was saved.
  begin
    perform private.pulse_chart_spec(chart.spec,p_hat,chapter);
  exception when insufficient_privilege or invalid_parameter_value then
    raise exception 'chart unavailable' using errcode = '42501';
  end;
  if (select pg_catalog.count(*) from private.pulse_saved_charts c
    where c.owner_id = auth.uid() and c.organization_id = org and c.chapter_id = chapter
      and c.deleted_at is null) >= 30 then
    raise exception 'chart limit reached' using errcode = '22023';
  end if;
  update private.pulse_saved_charts
  set archived_at = null, deleted_at = null, updated_at = pg_catalog.now()
  where id = chart.id;
end;
$function$;

revoke all on function public.archive_pulse_chart(uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_archived_pulse_charts(text,timestamptz,uuid) from public, anon, authenticated, service_role;
revoke all on function public.restore_pulse_chart(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.archive_pulse_chart(uuid) to authenticated;
grant execute on function public.list_archived_pulse_charts(text,timestamptz,uuid) to authenticated;
grant execute on function public.restore_pulse_chart(uuid,text) to authenticated;
notify pgrst, 'reload schema';
commit;
