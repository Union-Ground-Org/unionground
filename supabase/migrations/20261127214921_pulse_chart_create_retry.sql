-- #10322: a saved-chart create can commit even if its reply is lost.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $assert_chart_predecessors$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'public.save_pulse_chart(uuid,text,jsonb,text,boolean,boolean,text)'::pg_catalog.regprocedure)
      is distinct from '96acfe678afed167d8ece704123032fb' then
    raise exception 'Unreviewed saved Pulse chart writer predecessor';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.account_lifecycle_export_pulse_saved_charts(uuid)'::pg_catalog.regprocedure)
      is distinct from '412777e068e34cb2b2356581bfcb0309' then
    raise exception 'Unreviewed saved Pulse chart export predecessor';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'public.remove_pulse_chart(uuid,boolean)'::pg_catalog.regprocedure)
      is distinct from '0056f72b0da16792e2ef10a19ba7402e' then
    raise exception 'Unreviewed saved Pulse chart remove predecessor';
  end if;
end;
$assert_chart_predecessors$;

alter table private.pulse_saved_charts add column create_key uuid, add column create_payload_hash bytea;
create unique index pulse_saved_charts_create_key_idx on private.pulse_saved_charts(owner_id, create_key)
  where create_key is not null;

-- One signature for PostgREST. The default keeps installed clients working.
drop function public.save_pulse_chart(uuid,text,jsonb,text,boolean,boolean,text);
create function public.save_pulse_chart(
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
  delete from private.pulse_saved_charts where owner_id = auth.uid() and deleted_at is not null
    and ((create_key < retain_floor and create_payload_hash is null)
      or (organization_id = org and deleted_at <= pg_catalog.now() - interval '30 seconds'
        and (create_key is null or create_key < retain_floor)));
  update private.pulse_saved_charts set title = 'Deleted chart', spec = '{}'::jsonb,
    scope = 'personal', pinned = false, home = false, create_payload_hash = null
  where owner_id = auth.uid() and organization_id = org and create_key >= retain_floor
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

revoke all on function public.save_pulse_chart(uuid,text,jsonb,text,boolean,boolean,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.save_pulse_chart(uuid,text,jsonb,text,boolean,boolean,text,uuid) to authenticated;

-- Undo must not resurrect a receipt, even if its transaction began before cleanup.
CREATE OR REPLACE FUNCTION public.remove_pulse_chart(p_id uuid, p_undo boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context('member');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pulse-charts:' || auth.uid()::text,0));
  if p_undo and (select pg_catalog.count(*) from private.pulse_saved_charts c where c.owner_id = auth.uid()
    and c.organization_id = org and c.deleted_at is null and c.chapter_id = (select r.chapter_id from private.pulse_saved_charts r
      where r.id = p_id and r.owner_id = auth.uid())) >= 30 then
    raise exception 'chart limit reached' using errcode = '22023';
  end if;
  update private.pulse_saved_charts set deleted_at = case when p_undo then null else pg_catalog.now() end,
    updated_at = pg_catalog.now()
  where id = p_id and owner_id = auth.uid() and organization_id = org
    and ((p_undo and deleted_at > pg_catalog.now() - interval '30 seconds'
      and (create_key is null or create_payload_hash is not null))
      or (not p_undo and deleted_at is null));
  if not found then raise exception 'chart unavailable or undo expired' using errcode = '42501'; end if;
end;
$function$;

-- Retired keys are internal request receipts, not exportable chart drafts.
create or replace function private.account_lifecycle_export_pulse_saved_charts(p_caller uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
 'id',c.id,'owner_id',c.owner_id,'organization_id',c.organization_id,'chapter_id',c.chapter_id,'title',c.title,
 'spec',c.spec,'scope',c.scope,'pinned',c.pinned,'home',c.home,'deleted_at',c.deleted_at,'created_at',c.created_at,'updated_at',c.updated_at)
 order by c.created_at,c.id),'[]'::jsonb) from private.pulse_saved_charts c where c.owner_id = p_caller
   and (c.create_key is null or c.create_payload_hash is not null);
$function$;

notify pgrst, 'reload schema';
commit;
