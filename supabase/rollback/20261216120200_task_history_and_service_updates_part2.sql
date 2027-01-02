begin;
-- Part 2 of 4 of the former single file 20261216010000_task_history_and_service_updates.sql,
-- which was never applied: it exceeded the hosted apply route's time limit as one transaction.
-- Sections 9, statements unchanged. Parts apply in stamp order; roll back in reverse.
set local search_path = pg_catalog;
-- One atomic apply. The catalog, per-function guards and local settings
-- follow the source sections. Locks are transaction-scoped, not section-scoped.
-- The two organization_job_runs indexes must be prebuilt outside this file.
-- Roll back only before activation and after draining writers.

do $settings$
begin
  perform pg_catalog.set_config('batch_20261216.lock_timeout', pg_catalog.current_setting('lock_timeout'), true);
  perform pg_catalog.set_config('batch_20261216.statement_timeout', pg_catalog.current_setting('statement_timeout'), true);
  perform pg_catalog.set_config('batch_20261216.quote_all_identifiers', pg_catalog.current_setting('quote_all_identifiers'), true);
end;
$settings$;

-- Take the same transaction lock used by the reward and message sections
-- before locking any application table. Otherwise a task writer holding the
-- graph lock could block on our activity CHECK while we wait for that writer.
set local lock_timeout = '3s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: campaign_poll_floor_1681 | Ledger 1681 | forward source c6e31b87b3ceccf0e9e4f49cb1bbeac38f1a8c11
-- Rollback inverse for supabase/migrations/DRAFT_campaign_poll_floor_1681.sql
-- Restores the exact Main 93324cf6 + #14394 (8b9359b4) definitions for the 5
-- replaced functions and removes the new functions, trigger, review rows,
-- column grant, check constraint and columns from public.member_surveys.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

drop function if exists public.submit_disclosed_campaign_pulse_response(text, text, integer);

CREATE OR REPLACE FUNCTION public.submit_survey_response(p_survey_id text, p_option_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  survey record;
  akey text;
  awarded integer;
  logged boolean;
begin
  if caller is null or not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  select s.id, s.active, s.closes_at into survey
  from public.member_surveys s
  where s.id = p_survey_id and s.campaign_state = 'open'
    and private.can_read_vote_campaign(s.organization_id, s.chapter_id)
  for share of s;
  if not found then raise exception 'pulse not found' using errcode = '22023'; end if;
  if not survey.active or survey.closes_at <= now() then raise exception 'this pulse is closed' using errcode = '22023'; end if;
  if not exists (select 1 from public.member_survey_options o where o.id = p_option_id and o.survey_id = p_survey_id) then
    raise exception 'invalid option for this pulse' using errcode = '22023';
  end if;
  insert into public.member_survey_responses (survey_id, user_id, option_id)
  values (p_survey_id, caller, p_option_id)
  on conflict (survey_id, user_id) do update set option_id = excluded.option_id;
  akey := 'survey-' || p_survey_id;
  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, akey, 'survey') on conflict (user_id, action_key) do nothing returning true into logged;
  if coalesce(logged, false) then select e.points into awarded from public.member_point_events e where e.user_id = caller and e.action_key = akey; end if;
  return pg_catalog.jsonb_build_object('awardedPoints', coalesce(awarded, 0));
end;
end;
$function$;

drop function if exists private.write_campaign_pulse_response(text, text, integer);

create or replace function public.publish_campaign_pulse_results(p_survey_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  campaign record;
  counts jsonb;
  response_count bigint;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select s.id, s.organization_id, s.chapter_id, s.campaign_state, s.published_at
    into campaign
  from public.member_surveys s
  where s.id = p_survey_id and s.organization_id is not null
    and private.can_manage_vote_campaign(s.organization_id, s.chapter_id)
    and not private.organization_is_platform(s.organization_id)
  for update of s;
  if not found then raise exception 'pulse not found' using errcode = '22023'; end if;
  if campaign.campaign_state <> 'closed' or campaign.published_at is null then
    raise exception 'close the poll before publishing results' using errcode = '22023';
  end if;

  if exists (select 1 from private.campaign_pulse_result_publications p where p.survey_id = campaign.id) then
    return pg_catalog.jsonb_build_object('resultsPublished', true);
  end if;

  -- Use the staff tally's exact suppression, with the survey row locked so a
  -- concurrent response or close cannot change this publication's snapshot.
  counts := public.get_campaign_pulse_tally(campaign.id) -> 'options';
  if counts is null then
    raise exception 'poll results are withheld' using errcode = '22023';
  end if;
  select sum((cell ->> 'votes')::bigint) into response_count
  from pg_catalog.jsonb_array_elements(counts) as cell;

  insert into private.campaign_pulse_result_publications (survey_id, response_count, options)
  values (campaign.id, response_count, counts);
  insert into public.member_admin_audit (actor, action, detail, organization_id)
  values (caller, 'publish_campaign', pg_catalog.jsonb_build_object(
    'campaignId', campaign.id, 'kind', 'pulse',
    'scope', case when campaign.chapter_id is null then 'union' else 'chapter' end,
    'state', 'results_published'), campaign.organization_id);
  return pg_catalog.jsonb_build_object('resultsPublished', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_member_home_bootstrap(p_action_log_since timestamp with time zone, p_resources text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.require_member_session();
  if p_action_log_since is null then
    raise exception 'action log window required' using errcode = '22023';
  end if;
  if p_resources is null or pg_catalog.cardinality(p_resources) = 0 then
    raise exception 'resource list required' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object(
    'user_id', caller,
    -- select * ... eq user_id ... order created_at desc
    'member_notifications', case when 'member_notifications' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.created_at desc), '[]'::jsonb)
      from (select * from public.member_notifications where user_id = caller order by created_at desc limit 1000) t) end,
    -- select role ... eq user_id
    'member_roles', case when 'member_roles' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role', t.role)), '[]'::jsonb)
      from (select role from public.member_roles where user_id = caller limit 1000) t) end,
    -- select id,name ... order order_index
    'chapters', case when 'chapters' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', t.id, 'name', t.name) order by t.order_index), '[]'::jsonb)
      from (select id, name, order_index from public.chapters order by order_index limit 1000) t) end,
    -- select MEMBER_CASE_COLUMNS ... eq user_id ... order updated_at desc (time_zone: #9446)
    'member_cases', case when 'member_cases' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.updated_at desc), '[]'::jsonb)
      from (select id, user_id, reference, title, deadline, case_type, articles, step, status, created_at, updated_at, steward_name, coordinator_name, time_zone
            from public.member_cases where user_id = caller order by updated_at desc limit 1000) t) end,
    -- Select the latest bounded window, then keep chronological order for existing clients.
    'member_case_updates', case when 'member_case_updates' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.created_at, t.id), '[]'::jsonb)
      from (select id, case_id, user_id, body, occurred_on, created_at from public.member_case_updates where user_id = caller order by created_at desc, id desc limit 1000) t) end,
    -- select id,sender,title,body,published_at,locale,audience_scope ... is retracted_at null ... order published_at desc ... limit 50
    'member_broadcasts', case when 'member_broadcasts' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.published_at desc), '[]'::jsonb)
      from (select id, sender, title, body, published_at, locale, audience_scope
            from public.member_broadcasts where retracted_at is null order by published_at desc limit 50) t) end,
    -- select broadcast_id,read_at ... eq user_id
    'member_broadcast_receipts', case when 'member_broadcast_receipts' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)), '[]'::jsonb)
      from (select broadcast_id, read_at from public.member_broadcast_receipts where user_id = caller limit 1000) t) end,
    -- select <ballot columns>,member_ballot_options(id,ballot_id,label,label_es,order_index) ... order order_index
    'member_ballots', case when 'member_ballots' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.order_index), '[]'::jsonb)
      from (select b.id, b.title, b.title_es, b.body, b.body_es, b.closes_at, b.active, b.order_index, b.quorum_target, b.chapter_id,
                   b.campaign_state, b.published_at, b.closed_at, b.max_selections,
                   (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(o) order by o.order_index), '[]'::jsonb)
                    from (select id, ballot_id, label, label_es, order_index from public.member_ballot_options where ballot_id = b.id) o)
                     as member_ballot_options
            from public.member_ballots b order by b.order_index limit 1000) t) end,
    -- select <survey columns>,member_survey_options(id,survey_id,label,label_es,order_index) ... order order_index
    'member_surveys', case when 'member_surveys' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.order_index), '[]'::jsonb)
      from (select s.id, s.title, s.title_es, s.body, s.body_es, s.closes_at, s.active, s.order_index, s.chapter_id,
                   s.campaign_state, s.published_at, s.closed_at,
                   (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(o) order by o.order_index), '[]'::jsonb)
                    from (select id, survey_id, label, label_es, order_index from public.member_survey_options where survey_id = s.id) o)
                     as member_survey_options
            from public.member_surveys s order by s.order_index limit 1000) t) end,
    -- select survey_id,option_id ... eq user_id
    'member_survey_responses', case when 'member_survey_responses' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)), '[]'::jsonb)
      from (select survey_id, option_id from public.member_survey_responses where user_id = caller limit 1000) t) end,
    -- select * ... order order_index
    'member_rights_lessons', case when 'member_rights_lessons' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.order_index), '[]'::jsonb)
      from (select * from public.member_rights_lessons order by order_index limit 1000) t) end,
    -- select lesson_id,completed_steps ... eq user_id
    'member_rights_progress', case when 'member_rights_progress' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)), '[]'::jsonb)
      from (select lesson_id, completed_steps from public.member_rights_progress where user_id = caller limit 1000) t) end,
    -- select action_key,action_kind,occurred_at ... eq user_id ... gte occurred_at <since> ... order occurred_at
    'member_action_log', case when 'member_action_log' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.occurred_at), '[]'::jsonb)
      from (select action_key, action_kind, occurred_at from public.member_action_log
            where user_id = caller and occurred_at >= p_action_log_since order by occurred_at limit 1000) t) end,
    -- select ballot_id,receipt_code,issued_at ... eq user_id
    'member_ballot_receipts', case when 'member_ballot_receipts' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)), '[]'::jsonb)
      from (select ballot_id, receipt_code, issued_at from public.member_ballot_receipts where user_id = caller limit 1000) t) end,
    -- select event_id,status ... eq user_id
    'member_event_rsvps', case when 'member_event_rsvps' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)), '[]'::jsonb)
      from (select event_id, status from public.member_event_rsvps where user_id = caller limit 1000) t) end,
    -- select event_id ... eq user_id
    'member_event_checkins', case when 'member_event_checkins' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)), '[]'::jsonb)
      from (select event_id from public.member_event_checkins where user_id = caller limit 1000) t) end,
    -- select action_kind,label,points,weekly_cap ... order points desc
    -- Retired with the points economy: no client may read this table.
    'member_point_rules', case when 'member_point_rules' = any(p_resources) then '[]'::jsonb end,
    -- select tier,name,min_points ... order tier
    -- Retired with the points economy: no client may read this table.
    'member_reward_tiers', case when 'member_reward_tiers' = any(p_resources) then '[]'::jsonb end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_staff_vote_campaigns(p_state text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_cursor jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  can_union boolean;
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  after_rank integer;
  after_closes_at timestamptz;
  after_kind text;
  after_id text;
  page_rows jsonb;
  has_more boolean;
  next_cursor jsonb;
  counts jsonb;
  campaigns jsonb;
begin
  if caller is null
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_state is not null and p_state not in ('draft', 'open', 'closed') then
    raise exception 'unknown campaign state' using errcode = '22023';
  end if;
  if p_cursor is not null then
    begin
      after_rank := (p_cursor ->> 'rank')::integer;
      after_closes_at := (p_cursor ->> 'closesAt')::timestamptz;
      after_kind := p_cursor ->> 'kind';
      after_id := p_cursor ->> 'id';
    exception when others then
      raise exception 'invalid campaign cursor' using errcode = '22023';
    end;
    if after_rank is null or after_closes_at is null or after_id is null
       or after_kind is null or after_kind not in ('ballot', 'pulse') then
      raise exception 'invalid campaign cursor' using errcode = '22023';
    end if;
  end if;

  can_union := private.can_manage_vote_scope(null);

  with manageable as (
    select b.id, 'ballot'::text as kind, b.closes_at, b.campaign_state as state
    from public.member_ballots b
    where private.can_manage_vote_campaign(b.organization_id, b.chapter_id)
      and b.archived_at is null
    union all
    select s.id, 'pulse'::text as kind, s.closes_at, s.campaign_state as state
    from public.member_surveys s
    where private.can_manage_vote_campaign(s.organization_id, s.chapter_id)
      and s.archived_at is null
  ), ranked as (
    select manageable.*,
      case manageable.state when 'draft' then 0 when 'open' then 1 else 2 end as state_rank
    from manageable
  ), window_rows as (
    select ranked.*,
      pg_catalog.row_number() over (order by ranked.state_rank, ranked.closes_at desc, ranked.kind, ranked.id) as position
    from ranked
    where (p_state is null or ranked.state = p_state)
      and (after_rank is null
        or ranked.state_rank > after_rank
        or (ranked.state_rank = after_rank and (
          ranked.closes_at < after_closes_at
          or (ranked.closes_at = after_closes_at and (ranked.kind, ranked.id) > (after_kind, after_id)))))
    order by ranked.state_rank, ranked.closes_at desc, ranked.kind, ranked.id
    limit page_limit + 1
  )
  select
    (select pg_catalog.jsonb_build_object(
      'all', pg_catalog.count(*),
      'draft', pg_catalog.count(*) filter (where manageable.state = 'draft'),
      'open', pg_catalog.count(*) filter (where manageable.state = 'open'),
      'closed', pg_catalog.count(*) filter (where manageable.state = 'closed'))
     from manageable),
    (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind', window_rows.kind, 'id', window_rows.id, 'position', window_rows.position
      ) order by window_rows.position) filter (where window_rows.position <= page_limit), '[]'::jsonb)
     from window_rows),
    (select pg_catalog.count(*) > page_limit from window_rows),
    (select pg_catalog.jsonb_build_object(
        'rank', window_rows.state_rank, 'closesAt', window_rows.closes_at,
        'kind', window_rows.kind, 'id', window_rows.id)
     from window_rows where window_rows.position = page_limit)
  into counts, page_rows, has_more, next_cursor;

  select coalesce(pg_catalog.jsonb_agg(c.payload order by c.position), '[]'::jsonb)
  into campaigns
  from (
    select page.position,
      pg_catalog.jsonb_build_object(
        'id', b.id, 'kind', 'ballot', 'titleEn', b.title,
        'titleEs', b.title_es, 'bodyEn', b.body, 'bodyEs', b.body_es,
        'scope', case when b.chapter_id is null then 'union' else 'chapter' end,
        'chapterId', b.chapter_id, 'closesAt', b.closes_at,
        'quorumTarget', b.quorum_target, 'maxSelections', b.max_selections, 'state', b.campaign_state,
        'active', b.active, 'publishedAt', b.published_at,
        'closedAt', b.closed_at, 'createdBy', b.created_by,
        'options', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', o.id, 'labelEn', o.label, 'labelEs', o.label_es,
            'orderIndex', o.order_index) order by o.order_index)
          from public.member_ballot_options o where o.ballot_id = b.id
        ), '[]'::jsonb)) as payload
    from pg_catalog.jsonb_to_recordset(page_rows) as page(kind text, id text, position bigint)
    join public.member_ballots b on page.kind = 'ballot' and b.id = page.id
    union all
    select page.position,
      pg_catalog.jsonb_build_object(
        'id', s.id, 'kind', 'pulse', 'titleEn', s.title,
        'titleEs', s.title_es, 'bodyEn', s.body, 'bodyEs', s.body_es,
        'scope', case when s.chapter_id is null then 'union' else 'chapter' end,
        'chapterId', s.chapter_id, 'closesAt', s.closes_at,
        'quorumTarget', null, 'state', s.campaign_state,
        'active', s.active, 'publishedAt', s.published_at,
        'closedAt', s.closed_at, 'createdBy', s.created_by,
        'options', coalesce((
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', o.id, 'labelEn', o.label, 'labelEs', o.label_es,
            'orderIndex', o.order_index) order by o.order_index)
          from public.member_survey_options o where o.survey_id = s.id
        ), '[]'::jsonb))
    from pg_catalog.jsonb_to_recordset(page_rows) as page(kind text, id text, position bigint)
    join public.member_surveys s on page.kind = 'pulse' and s.id = page.id
  ) c;

  return pg_catalog.jsonb_build_object(
    'campaigns', campaigns,
    'canManageUnion', can_union,
    -- #8941: false for a steward limited to one unit, so a client offers no
    -- chapter-wide authoring the save would refuse.
    'canManageChapter', caller_chapter is not null and coalesce(private.can_manage_vote_scope(caller_chapter), false),
    'chapterId', caller_chapter,
    'counts', counts,
    'nextCursor', case when has_more then next_cursor else null end,
    'state', p_state,
    'limit', page_limit);
end;
$function$;

create or replace function private.campaign_pulse_result_options(p_survey_id text)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $function$
declare
  -- Owner pick 2A: 25 respondents for members
  -- and staff alike. An organization's stricter analytics anonymity floor
  -- still applies, as it did before this migration (#14317 gate r1o2).
  respondent_floor constant integer := 25;
  floor_size integer;
begin
  select greatest(respondent_floor, coalesce(private.organization_limit(
    s.organization_id, 'limits.analytics.anonymity_floor'), respondent_floor))
  into floor_size
  from public.member_surveys s where s.id = p_survey_id;
  return (
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'optionId', bucket.id, 'label', bucket.label, 'labelEs', bucket.label_es,
    'votes', bucket.votes) order by bucket.order_index, bucket.id)
  from (
    select o.id, o.label, o.label_es, o.order_index, pg_catalog.count(r.user_id) as votes
    from public.member_survey_options o
    left join public.member_survey_responses r
      on r.survey_id = o.survey_id and r.option_id = o.id
    where o.survey_id = p_survey_id
    group by o.id
  ) bucket
  having sum(bucket.votes) >= coalesce(floor_size, respondent_floor)
  );
end;
$function$;
revoke all on function private.campaign_pulse_result_options(text) from public, anon, authenticated, service_role;

drop function if exists public.save_campaign_pulse_draft_with_floor(text, text, text, text, timestamptz, text, text, jsonb, integer, integer, boolean);
drop function if exists public.restore_campaign_pulse_default(text);
drop function if exists public.set_campaign_pulse_floor_waiver(text, boolean, integer);

delete from private.account_lifecycle_trigger_review
where (kind = 'trigger' and schema_name = 'public' and table_name = 'member_surveys' and object_name = 'campaign_pulse_floor_guard')
   or (kind = 'function' and schema_name = 'private' and table_name = '' and object_name = 'guard_campaign_pulse_floor()');

drop trigger if exists campaign_pulse_floor_guard on public.member_surveys;
drop function if exists private.guard_campaign_pulse_floor();

revoke select (privacy_min_responses) on public.member_surveys from authenticated;
alter table public.member_surveys
  drop constraint if exists campaign_pulse_floor_valid,
  drop column if exists floor_waived_at,
  drop column if exists privacy_min_responses;
-- End section: campaign_poll_floor_1681
-- The shared result helper waits for the last writer and refreshes its
-- snapshot. Keep both direct readers and the public SQL wrapper in sync.
do $result_readers$
declare
  reader record;
begin
  for reader in select * from (values
    ('public.get_campaign_pulse_tally(text)', '10317a7b34ce1dc5f377dfe48ee5cfb3'),
    ('private.get_member_campaign_pulse_results(timestamptz,text,text[])', '8e5b93fd05b3d047794098e7dbc64b6d'),
    ('public.get_member_campaign_pulse_results(timestamptz,text,text[])', '070faad779998bc4935ab2498cf4f7d2')
  ) as readers(signature, source_md5) loop
    if not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reader.signature)
        and pg_catalog.md5(p.prosrc) = reader.source_md5 and p.provolatile = 'v'
    ) then
      raise exception 'unexpected campaign result reader: %', reader.signature using errcode = '55000';
    end if;
  end loop;
end;
$result_readers$;
alter function public.get_campaign_pulse_tally(text) stable;
alter function private.get_member_campaign_pulse_results(timestamptz,text,text[]) stable;
alter function public.get_member_campaign_pulse_results(timestamptz,text,text[]) stable;
-- Remove our two review rows only once no trigger reaches the predicates.
delete from private.account_lifecycle_trigger_review r
where r.kind = 'function' and r.schema_name = 'private' and r.table_name = ''
  and (r.object_name, r.definition_hash) in (
    ('can_manage_vote_campaign(p_organization_id uuid, p_chapter_id text)', 'faca6cc7d5a8598997fba9a5d5635dc6'),
    ('can_manage_vote_scope(p_chapter_id text)', '402e56007e758db587f3d7faaf2591e5')
  )
  and not exists (
    select from private.account_lifecycle_trigger_surface() s
    where s.kind = r.kind and s.schema_name = r.schema_name
      and s.table_name = r.table_name and s.object_name = r.object_name
  );
set local search_path = pg_catalog;
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

commit;
