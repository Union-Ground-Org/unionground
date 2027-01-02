-- #14614. A change of audience or of what the chart counts ends the
-- publication, even if the owner later restores the old settings.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.save_pulse_chart(uuid,text,jsonb,text,boolean,boolean,text,uuid)'::regprocedure))
      is distinct from 'c12a8c243e917bf36a51bb0457a14f75'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.save_pulse_chart_note(uuid,text,integer,text,text,text)'::regprocedure))
      is distinct from 'f324f3fd794dfeebc0b04fc197cab220' then
    raise exception 'Unreviewed Pulse chart predecessor';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.save_pulse_chart(p_id uuid, p_title text, p_spec jsonb, p_scope text, p_pinned boolean, p_home boolean, p_hat text, p_create_key uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- #14987: Pulse is read only for a Regional rep.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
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
      -- Evaluate against the locked row, not an earlier client snapshot.
      -- Invalidate pending reviews of private notes too. Keep tombstones
      -- so a stale save cannot bring a removed note back.
      notes = case when private.pulse_chart_basis(scope,spec) = private.pulse_chart_basis(p_scope,checked) then notes
        else coalesce((select pg_catalog.jsonb_object_agg(n.key, case when n.value->>'text' = '' then n.value
          else pg_catalog.jsonb_build_object('text',n.value->>'text','shared',false,
            'revision',(n.value->>'revision')::integer + 1) end)
          from pg_catalog.jsonb_each(notes) n), '{}'::jsonb) end,
      goal = case when private.pulse_chart_basis(scope,spec) = private.pulse_chart_basis(p_scope,checked) then goal else null end,
      pinned = coalesce(p_pinned,false), home = coalesce(p_pinned,false) and coalesce(p_home,false), updated_at = pg_catalog.now()
    where id = p_id and owner_id = auth.uid() and organization_id = org and chapter_id = chapter and deleted_at is null returning id into result;
    if result is null then raise exception 'chart unavailable' using errcode = '42501'; end if;
  end if;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_pulse_chart_note(p_id uuid, p_month text, p_revision integer, p_action text, p_text text, p_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; chart private.pulse_saved_charts%rowtype; prior jsonb; basis jsonb; body text; next jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- #14987: Pulse is read only for a Regional rep.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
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
    if prior->>'text' = '' and (select pg_catalog.count(*) from pg_catalog.jsonb_each(chart.notes) n
      where n.value->>'text' <> '') >= 120 then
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

-- Phones must never silently retry with the three-argument writer: it
-- cannot tell which audience or previous goal the owner reviewed. Keep
-- that API and its grants unchanged for clients already in use.
create function public.set_pulse_chart_goal_checked(
  p_id uuid, p_goal integer, p_hat text, p_expected_scope text, p_expected_spec jsonb, p_expected_goal integer
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  org uuid;
  chart private.pulse_saved_charts%rowtype;
  basis jsonb;
  prior_goal integer;
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  org := private.pulse_chart_context(p_hat);
  if p_goal is not null and p_goal not between 1 and 999 then
    raise exception 'invalid monthly goal' using errcode = '22023';
  end if;
  select * into chart from private.pulse_saved_charts c where c.id = p_id and c.owner_id = auth.uid()
    and c.organization_id = org and c.chapter_id = private.current_member_chapter() and c.deleted_at is null for update;
  if not found then raise exception 'chart unavailable' using errcode = '42501'; end if;

  -- Match read_pulse_chart, including old goals hidden by a basis change.
  -- NULL is a reviewed absence, never a request to skip comparison.
  basis := private.pulse_chart_basis(chart.scope,chart.spec);
  prior_goal := case when chart.goal->'basis' = basis then (chart.goal->>'value')::integer end;
  if basis is distinct from private.pulse_chart_basis(p_expected_scope,p_expected_spec)
    or prior_goal is distinct from p_expected_goal then
    raise exception 'someone else has changed this since' using errcode = 'PT409';
  end if;
  if chart.spec->>'breakdown' is distinct from 'month' then
    raise exception 'goals need a monthly chart' using errcode = '22023';
  end if;
  update private.pulse_saved_charts set goal = case when p_goal is null then null
    else pg_catalog.jsonb_build_object('value',p_goal,'basis',basis) end
  where id = chart.id;
  return pg_catalog.jsonb_build_object('goal',p_goal);
end;
$function$;

revoke all on function public.set_pulse_chart_goal_checked(uuid,integer,text,text,jsonb,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.set_pulse_chart_goal_checked(uuid,integer,text,text,jsonb,integer) to authenticated;
notify pgrst, 'reload schema';
commit;
