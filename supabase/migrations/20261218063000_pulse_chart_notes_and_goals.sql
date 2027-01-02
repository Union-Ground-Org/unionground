-- #14480 (project decision and 5A, December 16, 2026): saved monthly goals and
-- dated notes on Pulse charts. Notes start private to the chart's owner; only
-- the owner publishes a reviewed note to the chart's existing audience. A
-- published note and a goal keep the chart basis (scope, measure, breakdown,
-- level, unit, case type) they were set under, and the audience sees them only
-- while the chart still has that basis, so a later scope change never widens
-- who reads them. Exports never carry notes or goals.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.save_pulse_chart(uuid,text,jsonb,text,boolean,boolean,text,uuid)'::regprocedure))
      is distinct from 'edceedfe76b82e4af52482fece4e13b5'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.read_pulse_chart(uuid,text,boolean)'::regprocedure))
      is distinct from '1f3035d91a563a795ea02a2fcefb64b7'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('private.account_lifecycle_export_pulse_saved_charts(uuid)'::regprocedure))
      is distinct from '69ae40bfcca554b6b042db4a36ad5abd' then
    raise exception 'Unreviewed saved Pulse chart predecessor';
  end if;
end;
$preflight$;

-- Notes: one entry per calendar month, {"text","shared","revision"} and, once
-- published, "basis". A removed note keeps its revision with empty text so a
-- stale review cannot bring the text back. Goal: {"value","basis"}. The
-- size cap holds 120 published notes of 100 four-byte characters with their
-- basis, so the 120-month limit is always the one a person reaches first.
alter table private.pulse_saved_charts
  add column notes jsonb not null default '{}'::jsonb,
  add column goal jsonb,
  add constraint pulse_saved_charts_notes_check
    check (pg_catalog.jsonb_typeof(notes) = 'object' and pg_catalog.octet_length(notes::text) <= 98304),
  add constraint pulse_saved_charts_goal_check
    check (goal is null or (pg_catalog.jsonb_typeof(goal) = 'object'
      and pg_catalog.jsonb_typeof(goal->'value') = 'number'
      and (goal->>'value')::numeric between 1 and 999
      and pg_catalog.jsonb_typeof(goal->'basis') = 'array'));
comment on column private.pulse_saved_charts.notes is
  'Dated chart notes by YYYY-MM, written only by the owner. Private until the owner publishes a reviewed note; the audience reads a published note only while the chart basis matches. Never in chart downloads; included in the owner''s account export.';
comment on column private.pulse_saved_charts.goal is
  'The owner''s labelled monthly goal for the chart audience, shown only while the chart basis matches. Never in chart downloads; included in the owner''s account export.';

-- What an audience agreed to see: who reads the chart and what it counts.
create function private.pulse_chart_basis(p_scope text, p_spec jsonb)
returns jsonb language sql immutable set search_path = '' as $function$
  select pg_catalog.jsonb_build_array(p_scope, p_spec->>'measure', p_spec->>'breakdown',
    coalesce(p_spec->>'level','chapter'), coalesce(p_spec->>'unitID',''), coalesce(p_spec->>'caseType',''));
$function$;
revoke all on function private.pulse_chart_basis(text,jsonb) from public, anon, authenticated, service_role;

-- A scrubbed delete receipt keeps no note or goal text. Otherwise unchanged.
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
  update private.pulse_saved_charts set title = 'Deleted chart', spec = '{}'::jsonb, notes = '{}'::jsonb, goal = null,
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

-- The audience reads published notes and the goal only while the basis they
-- were set under still matches. The owner reads every note, including the
-- revision of a removed one. A picture or download read carries neither.
create or replace function public.read_pulse_chart(p_id uuid, p_hat text, p_export boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; chart private.pulse_saved_charts%rowtype; figures jsonb; owned boolean; basis jsonb; notes jsonb; result jsonb;
begin
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context(p_hat);
  select * into chart from private.pulse_saved_charts c where c.id = p_id and c.organization_id = org and c.deleted_at is null
    and private.pulse_chart_readable(c.owner_id,c.organization_id,c.chapter_id,c.scope);
  if not found then raise exception 'chart unavailable' using errcode = '42501'; end if;
  if p_export and (chart.spec->>'measure' = 'my_actions' or chart.scope = 'personal') then
    raise exception 'personal charts cannot be shared' using errcode = '42501';
  end if;
  figures := private.pulse_chart_values(chart.spec,p_hat,chart.chapter_id);
  owned := chart.owner_id = auth.uid();
  result := pg_catalog.jsonb_build_object('id',chart.id,'title',chart.title,'spec',chart.spec,'scope',chart.scope,
    'pinned',chart.pinned,'home',chart.home,'owned',owned,'figures',figures);
  if p_export then return result; end if;
  basis := private.pulse_chart_basis(chart.scope,chart.spec);
  select coalesce(pg_catalog.jsonb_agg(case when owned then pg_catalog.jsonb_build_object('month',n.key,'text',n.value->>'text',
      'shared',coalesce((n.value->>'shared')::boolean,false) and n.value->'basis' = basis,'revision',(n.value->>'revision')::integer)
    else pg_catalog.jsonb_build_object('month',n.key,'text',n.value->>'text','shared',true) end order by n.key),'[]'::jsonb)
  into notes from pg_catalog.jsonb_each(chart.notes) n
  where owned or (n.value->>'text' <> '' and coalesce((n.value->>'shared')::boolean,false) and n.value->'basis' = basis);
  return result || pg_catalog.jsonb_build_object('notes',notes,
    'goal',case when chart.goal->'basis' = basis then chart.goal->'value' else 'null'::jsonb end);
end;
$function$;

-- Save, publish, withdraw or remove one month's note on the caller's own
-- monthly chart. p_revision is the revision the caller last read; publishing
-- needs the exact saved text the owner reviewed. Editing never republishes.
create function public.save_pulse_chart_note(p_id uuid, p_month text, p_revision integer, p_action text, p_text text, p_hat text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; chart private.pulse_saved_charts%rowtype; prior jsonb; basis jsonb; body text; next jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context(p_hat);
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid note month' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('save','publish','withdraw','remove') then
    raise exception 'unknown note action' using errcode = '22023';
  end if;
  select * into chart from private.pulse_saved_charts c where c.id = p_id and c.owner_id = auth.uid()
    and c.organization_id = org and c.chapter_id = private.current_member_chapter() and c.deleted_at is null for update;
  if not found then raise exception 'chart unavailable' using errcode = '42501'; end if;
  if chart.spec->>'breakdown' is distinct from 'month' then
    raise exception 'notes need a monthly chart' using errcode = '22023';
  end if;
  prior := coalesce(chart.notes->p_month,pg_catalog.jsonb_build_object('text','','shared',false,'revision',0));
  if p_revision is distinct from (prior->>'revision')::integer then
    raise exception 'someone else has changed this since' using errcode = 'PT409';
  end if;
  basis := private.pulse_chart_basis(chart.scope,chart.spec);
  if p_action = 'save' then
    body := pg_catalog.btrim(coalesce(p_text,''));
    if pg_catalog.char_length(body) not between 1 and 100 or body ~ '[[:cntrl:]<>]' then
      raise exception 'invalid note' using errcode = '22023';
    end if;
    if not (chart.notes ? p_month) and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(chart.notes)) >= 120 then
      raise exception 'note limit reached' using errcode = '22023';
    end if;
    next := pg_catalog.jsonb_build_object('text',body,'shared',false,'revision',(prior->>'revision')::integer + 1);
  elsif coalesce(prior->>'text','') = '' then
    raise exception 'note unavailable' using errcode = '22023';
  elsif p_action = 'publish' then
    if chart.scope = 'personal' or chart.spec->>'measure' = 'my_actions' then
      raise exception 'personal charts cannot be shared' using errcode = '42501';
    end if;
    if (coalesce((prior->>'shared')::boolean,false) and prior->'basis' = basis) or p_text is distinct from prior->>'text' then
      raise exception 'review the saved note' using errcode = 'PT409';
    end if;
    next := pg_catalog.jsonb_build_object('text',prior->>'text','shared',true,'revision',(prior->>'revision')::integer + 1,'basis',basis);
  elsif p_action = 'withdraw' then
    next := pg_catalog.jsonb_build_object('text',prior->>'text','shared',false,'revision',(prior->>'revision')::integer + 1);
  else
    next := pg_catalog.jsonb_build_object('text','','shared',false,'revision',(prior->>'revision')::integer + 1);
  end if;
  update private.pulse_saved_charts set notes = pg_catalog.jsonb_set(notes,array[p_month],next) where id = chart.id;
  return pg_catalog.jsonb_build_object('month',p_month,'text',next->>'text','shared',(next->>'shared')::boolean,
    'revision',(next->>'revision')::integer);
end;
$function$;

-- Set or clear the owner's monthly goal for a monthly chart, for its audience.
create function public.set_pulse_chart_goal(p_id uuid, p_goal integer, p_hat text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; chart private.pulse_saved_charts%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  org := private.pulse_chart_context(p_hat);
  if p_goal is not null and p_goal not between 1 and 999 then
    raise exception 'invalid monthly goal' using errcode = '22023';
  end if;
  select * into chart from private.pulse_saved_charts c where c.id = p_id and c.owner_id = auth.uid()
    and c.organization_id = org and c.chapter_id = private.current_member_chapter() and c.deleted_at is null for update;
  if not found then raise exception 'chart unavailable' using errcode = '42501'; end if;
  if p_goal is not null and chart.spec->>'breakdown' is distinct from 'month' then
    raise exception 'goals need a monthly chart' using errcode = '22023';
  end if;
  update private.pulse_saved_charts set goal = case when p_goal is null then null
    else pg_catalog.jsonb_build_object('value',p_goal,'basis',private.pulse_chart_basis(chart.scope,chart.spec)) end
  where id = chart.id;
  return pg_catalog.jsonb_build_object('goal',p_goal);
end;
$function$;

revoke all on function public.save_pulse_chart_note(uuid,text,integer,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.save_pulse_chart_note(uuid,text,integer,text,text,text) to authenticated;
revoke all on function public.set_pulse_chart_goal(uuid,integer,text) from public, anon, authenticated, service_role;
grant execute on function public.set_pulse_chart_goal(uuid,integer,text) to authenticated;

-- A person's own notes and goals are part of their account export.
create or replace function private.account_lifecycle_export_pulse_saved_charts(p_caller uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
 'id',c.id,'owner_id',c.owner_id,'organization_id',c.organization_id,'chapter_id',c.chapter_id,'title',c.title,
 'spec',c.spec,'scope',c.scope,'pinned',c.pinned,'home',c.home,'deleted_at',c.deleted_at,'created_at',c.created_at,'updated_at',c.updated_at,
 'notes',c.notes,'goal',c.goal)
 order by c.created_at,c.id),'[]'::jsonb) from private.pulse_saved_charts c where c.owner_id = p_caller
   and (c.create_key is null or c.create_payload_hash is not null);
$function$;

-- The reviewed export inventory names the two new exported columns.
update private.account_lifecycle_manifest
set export_columns = export_columns || array['notes','goal']::text[]
where schema_name = 'private' and table_name = 'pulse_saved_charts' and user_column = 'owner_id'
  and not ('notes' = any(export_columns));

notify pgrst, 'reload schema';
commit;
