-- #9504: one secret ballot per voter, with up to the configured number of picks.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.member_ballots
  add column max_selections integer not null default 1,
  add constraint member_ballots_max_selections_check
    check (max_selections between 1 and 100 and (ballot_type = 'standard' or max_selections = 1));

-- The member catalog has an allowlist of selectable columns; the selection
-- limit is public to the same eligible voters as the ballot and its options.
grant select (max_selections) on public.member_ballots to authenticated;

-- Historical and legacy writes cast one pick, so each of those rows counts.
-- A multi-pick vote contributes one random row to turnout. Keeping the count
-- in the anonymous choice store preserves totals when a voter account is
-- deleted. The choice table's grants remain unchanged.
alter table public.member_ballot_choices
  add column counts_for_turnout boolean not null default true;

create or replace function private.mix_recent_ballot_choices()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

  -- Mix new and old choices on an affected multi-pick ballot in the same
  -- transaction. Mixing only receipt-matching rows could leave a small
  -- batch identifiable until the nightly sweep. Detect separate transactions
  -- even if a voter has deleted their account and its receipt before the mix.
  with multi_batch_ballots as (
    select choice.ballot_id
    from public.member_ballots ballot
    join public.member_ballot_choices choice on choice.ballot_id = ballot.id
    where ballot.max_selections > 1
    group by choice.ballot_id
    having pg_catalog.min(choice.xmin::text) <> pg_catalog.max(choice.xmin::text)
  )
  update public.member_ballot_choices c
  set ballot_id = c.ballot_id
  where c.ballot_id in (select ballot_id from multi_batch_ballots)
    or c.xmin::text in (select r.xmin::text from public.member_ballot_receipts r);
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_vote_campaign_draft(p_kind text, p_campaign_id text, p_scope text, p_title_en text, p_title_es text, p_closes_at timestamp with time zone, p_quorum_target integer, p_body_en text, p_body_es text, p_options jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  target_chapter text;
  campaign_id text := nullif(pg_catalog.btrim(coalesce(p_campaign_id, '')), '');
  created boolean := campaign_id is null;
  option_row record;
  max_picks integer;
  option_limit integer;
begin
  if caller is null
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  if p_scope = 'union' then
    if not private.can_manage_vote_scope(null) then
      raise exception 'campaign scope unavailable' using errcode = '42501';
    end if;
    target_chapter := null;
  elsif p_scope = 'chapter' and caller_chapter is not null then
    if not private.can_manage_vote_scope(caller_chapter) then
      raise exception 'campaign scope unavailable' using errcode = '42501';
    end if;
    target_chapter := caller_chapter;
  else
    raise exception 'campaign scope unavailable' using errcode = '42501';
  end if;

  if p_kind is null or p_kind not in ('ballot', 'pulse') then
    raise exception 'invalid campaign kind' using errcode = '22023';
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title_en, ''))) not between 3 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title_es, ''))) not between 3 and 160
     or p_title_en ~ '[[:cntrl:]]' or p_title_es ~ '[[:cntrl:]]' then
    raise exception 'both campaign titles are required' using errcode = '22023';
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body_en, ''))) > 1000
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body_es, ''))) > 1000 then
    raise exception 'campaign details are too long' using errcode = '22023';
  end if;
  if p_closes_at is null then
    raise exception 'close time is required' using errcode = '22023';
  end if;
  if p_kind = 'ballot' and (p_quorum_target is null or p_quorum_target not between 1 and 1000000) then
    raise exception 'ballot quorum is required' using errcode = '22023';
  end if;
  if p_kind = 'pulse' and p_quorum_target is not null then
    raise exception 'pulses do not use quorum' using errcode = '22023';
  end if;
  -- Older clients send the bare array. They preserve a saved draft's limit.
  if p_kind = 'ballot' and pg_catalog.jsonb_typeof(p_options) = 'object' then
    if pg_catalog.jsonb_typeof(p_options->'maxSelections') is distinct from 'number'
       or coalesce(p_options->>'maxSelections', '') !~ '^[0-9]{1,3}$' then
      raise exception 'invalid ballot selection limit' using errcode = '22023';
    end if;
    max_picks := (p_options->>'maxSelections')::integer;
    p_options := p_options->'options';
  end if;
  option_limit := case when p_kind = 'ballot' then 100 else 20 end;
  if coalesce(pg_catalog.jsonb_typeof(p_options), '') <> 'array' then
    raise exception 'campaigns need between 2 and % options', option_limit using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_options) not between 2 and option_limit then
    raise exception 'campaigns need between 2 and % options', option_limit using errcode = '22023';
  end if;
  if max_picks is not null and max_picks not between 1 and pg_catalog.jsonb_array_length(p_options) then
    raise exception 'invalid ballot selection limit' using errcode = '22023';
  end if;
  for option_row in
    select value, ordinality from pg_catalog.jsonb_array_elements(p_options) with ordinality
  loop
    if pg_catalog.char_length(pg_catalog.btrim(coalesce(option_row.value->>'labelEn', ''))) not between 1 and 160
       or pg_catalog.char_length(pg_catalog.btrim(coalesce(option_row.value->>'labelEs', ''))) not between 1 and 160
       or (option_row.value->>'labelEn') ~ '[[:cntrl:]]'
       or (option_row.value->>'labelEs') ~ '[[:cntrl:]]' then
      raise exception 'both option labels are required' using errcode = '22023';
    end if;
  end loop;

  if campaign_id is null then
    campaign_id := p_kind || '-' || extensions.gen_random_uuid()::text;
  end if;

  if p_kind = 'ballot' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('member_ballots:order_index'));
    if created then
      insert into public.member_ballots
        (id, title, title_es, body, body_es, closes_at, active, order_index,
         quorum_target, chapter_id, campaign_state, created_by, max_selections)
      values
        (campaign_id, pg_catalog.btrim(p_title_en), pg_catalog.btrim(p_title_es),
         pg_catalog.btrim(coalesce(p_body_en, '')), pg_catalog.btrim(coalesce(p_body_es, '')),
         p_closes_at, false, coalesce((select pg_catalog.max(order_index) + 1 from public.member_ballots), 1),
         p_quorum_target, target_chapter, 'draft', caller, coalesce(max_picks, 1));
    else
      update public.member_ballots b
      set title = pg_catalog.btrim(p_title_en), title_es = pg_catalog.btrim(p_title_es),
          body = pg_catalog.btrim(coalesce(p_body_en, '')), body_es = pg_catalog.btrim(coalesce(p_body_es, '')),
          closes_at = p_closes_at, quorum_target = p_quorum_target, chapter_id = target_chapter,
          max_selections = coalesce(max_picks, b.max_selections)
      where b.id = campaign_id and b.campaign_state = 'draft'
        and private.can_manage_vote_campaign(b.organization_id, b.chapter_id)
      returning b.max_selections into max_picks;
      if not found then raise exception 'campaign not found' using errcode = '22023'; end if;
      if max_picks > pg_catalog.jsonb_array_length(p_options) then
        raise exception 'invalid ballot selection limit' using errcode = '22023';
      end if;
      delete from public.member_ballot_options where ballot_id = campaign_id;
    end if;
    insert into public.member_ballot_options (id, ballot_id, label, label_es, order_index)
    select campaign_id || '-option-' || extensions.gen_random_uuid()::text, campaign_id,
      pg_catalog.btrim(value->>'labelEn'), pg_catalog.btrim(value->>'labelEs'), ordinality::integer
    from pg_catalog.jsonb_array_elements(p_options) with ordinality;
  else
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('member_surveys:order_index'));
    if created then
      insert into public.member_surveys
        (id, title, title_es, body, body_es, closes_at, active, order_index,
         chapter_id, campaign_state, created_by)
      values
        (campaign_id, pg_catalog.btrim(p_title_en), pg_catalog.btrim(p_title_es),
         pg_catalog.btrim(coalesce(p_body_en, '')), pg_catalog.btrim(coalesce(p_body_es, '')),
         p_closes_at, false, coalesce((select pg_catalog.max(order_index) + 1 from public.member_surveys), 1),
         target_chapter, 'draft', caller);
    else
      update public.member_surveys s
      set title = pg_catalog.btrim(p_title_en), title_es = pg_catalog.btrim(p_title_es),
          body = pg_catalog.btrim(coalesce(p_body_en, '')), body_es = pg_catalog.btrim(coalesce(p_body_es, '')),
          closes_at = p_closes_at, chapter_id = target_chapter
      where s.id = campaign_id and s.campaign_state = 'draft'
        and private.can_manage_vote_campaign(s.organization_id, s.chapter_id);
      if not found then raise exception 'campaign not found' using errcode = '22023'; end if;
      delete from public.member_survey_options where survey_id = campaign_id;
    end if;
    insert into public.member_survey_options (id, survey_id, label, label_es, order_index)
    select campaign_id || '-option-' || extensions.gen_random_uuid()::text, campaign_id,
      pg_catalog.btrim(value->>'labelEn'), pg_catalog.btrim(value->>'labelEs'), ordinality::integer
    from pg_catalog.jsonb_array_elements(p_options) with ordinality;
  end if;

  insert into public.member_admin_audit (actor, action, detail)
  values (caller, case when created then 'create_campaign' else 'update_campaign_draft' end,
    pg_catalog.jsonb_build_object('campaignId', campaign_id, 'kind', p_kind,
      'scope', p_scope, 'state', 'draft'));

  return pg_catalog.jsonb_build_object('id', campaign_id, 'kind', p_kind, 'state', 'draft');
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_vote_campaign(p_kind text, p_campaign_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  campaign record;
  option_count integer;
begin
  if caller is null
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_kind = 'ballot' then
    select b.id, b.chapter_id, b.campaign_state, b.closes_at, b.quorum_target, b.max_selections into campaign
    from public.member_ballots b
    where b.id = p_campaign_id and private.can_manage_vote_campaign(b.organization_id, b.chapter_id)
    for update;
    if not found or campaign.campaign_state <> 'draft' then raise exception 'campaign not found' using errcode = '22023'; end if;
    select count(*) into option_count from public.member_ballot_options where ballot_id = p_campaign_id;
    if campaign.quorum_target is null or campaign.closes_at <= now() or option_count not between 2 and 100
       or campaign.max_selections > option_count then
      raise exception 'campaign is not ready to publish' using errcode = '22023';
    end if;
    update public.member_ballots set campaign_state = 'open', active = true, published_at = now(), closed_at = null
    where id = p_campaign_id;
  elsif p_kind = 'pulse' then
    select s.id, s.chapter_id, s.campaign_state, s.closes_at into campaign
    from public.member_surveys s
    where s.id = p_campaign_id and private.can_manage_vote_campaign(s.organization_id, s.chapter_id)
    for update;
    if not found or campaign.campaign_state <> 'draft' then raise exception 'campaign not found' using errcode = '22023'; end if;
    select count(*) into option_count from public.member_survey_options where survey_id = p_campaign_id;
    if campaign.closes_at <= now() or option_count < 2 then
      raise exception 'campaign is not ready to publish' using errcode = '22023';
    end if;
    update public.member_surveys set campaign_state = 'open', active = true, published_at = now(), closed_at = null
    where id = p_campaign_id;
  else
    raise exception 'invalid campaign kind' using errcode = '22023';
  end if;
  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'publish_campaign', pg_catalog.jsonb_build_object(
    'campaignId', p_campaign_id, 'kind', p_kind,
    'scope', case when campaign.chapter_id is null then 'union' else 'chapter' end,
    'state', 'open'));
  return pg_catalog.jsonb_build_object('id', p_campaign_id, 'kind', p_kind, 'state', 'open');
end;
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
    union all
    select s.id, 'pulse'::text as kind, s.closes_at, s.campaign_state as state
    from public.member_surveys s
    where private.can_manage_vote_campaign(s.organization_id, s.chapter_id)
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

CREATE OR REPLACE FUNCTION public.submit_ballot_choices(p_ballot_id text, p_option_ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  ballot record;
  akey text;
  awarded integer;
  logged boolean;
  code text;
begin
  if caller is null or not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  select b.id, b.active, b.closes_at, b.max_selections into ballot
  from public.member_ballots b
  where b.id = p_ballot_id and b.campaign_state = 'open'
    and private.can_read_vote_campaign(b.organization_id, b.chapter_id)
  for share;
  if not found then raise exception 'ballot not found' using errcode = '22023'; end if;
  if not ballot.active or ballot.closes_at <= now() then raise exception 'this ballot is closed' using errcode = '22023'; end if;
  if pg_catalog.array_ndims(p_option_ids) is distinct from 1
     or pg_catalog.cardinality(p_option_ids) not between 1 and ballot.max_selections then
    raise exception 'invalid ballot selection count' using errcode = '22023';
  end if;
  if (select count(*) from public.member_ballot_options o
      where o.ballot_id = p_ballot_id and o.id = any(p_option_ids)) <> pg_catalog.cardinality(p_option_ids) then
    raise exception 'invalid option for this ballot' using errcode = '22023';
  end if;
  code := private.issue_ballot_receipt(p_ballot_id, caller);
  if code is null then raise exception 'your vote is already recorded' using errcode = '22023'; end if;
  -- No selection order or shared ballot-submission identifier is stored.
  -- Pick a random turnout row so that it carries no meaning about the order.
  insert into public.member_ballot_choices (ballot_id, option_id, stress_run_id, counts_for_turnout)
  select p_ballot_id, picked.id,
    (select l.run_id from private.member_stress_ledger l where l.user_id = caller limit 1),
    pg_catalog.row_number() over (order by pg_catalog.random()) = 1
  from pg_catalog.unnest(p_option_ids) as picked(id);
  akey := 'vote-' || p_ballot_id;
  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, akey, 'vote') on conflict (user_id, action_key) do nothing returning true into logged;
  if coalesce(logged, false) then select e.points into awarded from public.member_point_events e where e.user_id = caller and e.action_key = akey; end if;
  return pg_catalog.jsonb_build_object('receiptCode', code, 'awardedPoints', coalesce(awarded, 0));
end;
end;
$function$;

revoke all on function public.submit_ballot_choices(text, text[]) from public, anon, authenticated, service_role;
grant execute on function public.submit_ballot_choices(text, text[]) to authenticated;

CREATE OR REPLACE FUNCTION public.get_ballot_tally(p_ballot_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  ballot record;
  total integer;
  option_counts jsonb;
begin
  if caller is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select id, organization_id, title, closes_at, active, quorum_target, campaign_state into ballot
  from public.member_ballots
  where id = p_ballot_id and campaign_state <> 'draft'
    and private.can_read_vote_campaign(organization_id, chapter_id);
  if not found then raise exception 'ballot not found' using errcode = '22023'; end if;
  if private.organization_is_platform(ballot.organization_id) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  select count(*) into total from public.member_ballot_choices where ballot_id = ballot.id and counts_for_turnout;
  -- Publication gate = exact complement of submit_ballot_vote's refusal
  -- ("if not ballot.active or ballot.closes_at <= now() then raise exception
  -- 'this ballot is closed'"): the moment a vote can no longer be cast, the
  -- counts are readable — no staff close required.
  if not ballot.active or ballot.closes_at <= now() then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'optionId', counts.option_id, 'label', counts.label, 'labelEs', counts.label_es,
      'votes', counts.votes) order by counts.order_index), '[]'::jsonb)
    into option_counts
    from (
      select options.id as option_id, options.label, options.label_es, options.order_index,
        count(choices.option_id) as votes
      from public.member_ballot_options options
      left join public.member_ballot_choices choices
        on choices.ballot_id = options.ballot_id and choices.option_id = options.id
      where options.ballot_id = ballot.id
      group by options.id, options.label, options.label_es, options.order_index
    ) counts;
  end if;
  return pg_catalog.jsonb_build_object('ballotId', ballot.id, 'totalVotes', total,
    'quorumTarget', ballot.quorum_target, 'closesAt', ballot.closes_at,
    'active', ballot.active, 'options', option_counts);
end;
$function$;

create or replace function public.get_vp_overview()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid;
  caller_chapter text;
  member_count integer;
  new_this_year integer;
  active_grievances integer;
  turnout jsonb;
  attention jsonb;
  upcoming jsonb;
  priorities jsonb;
  trend jsonb;
  leadership_open boolean := false;
  caller_has_scopes boolean := false;
begin
  if caller is null or not public.member_has_role(array['vp', 'admin']) then
    raise exception 'vp role required' using errcode = '42501';
  end if;

  -- Fail closed: no selected organization or chapter means no tenant to
  -- report on, never a database-wide scan.
  caller_org := private.current_member_organization();
  caller_chapter := private.current_member_chapter();
  if caller_org is null or caller_chapter is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not private.organization_is_union(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- The leadership read's caller-constant gates, once for this statement. The
  -- outer reads already require the case organization and chapter to be the
  -- caller's, so the role and staff-factor checks do not vary per case. A
  -- closed gate is zero grievances and an empty attention list.
  leadership_open := private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and (not private.staff_mfa_required(caller_org) or private.has_second_factor(caller))
    and (
      private.member_has_chapter_role(caller_chapter, array['admin', 'vp'])
      or private.has_organization_role(caller_org, array['admin', 'vp'])
    );
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );

  -- #9533: the chapter's members are its active chapter memberships whose
  -- holder is an active member of the organization, the population Admin's
  -- Organization & chapters counts (public.get_admin_org_structure). A
  -- profile whose home chapter is this one without an active membership is
  -- not a member. The figures are counts and name no one; a closed
  -- leadership gate counts none, as it reports no grievances.
  if leadership_open then
    select
      pg_catalog.count(*),
      pg_catalog.count(*) filter (where p.member_since = pg_catalog.date_part('year', pg_catalog.now())::int)
    into member_count, new_this_year
    from (
      select distinct membership.user_id
      from public.member_chapter_memberships membership
      join public.organization_memberships organization_membership
        on organization_membership.user_id = membership.user_id
       and organization_membership.organization_id = caller_org
       and organization_membership.status = 'active'
      where membership.chapter_id = caller_chapter
        and membership.status = 'active'
    ) m
    left join public.member_profiles p on p.id = m.user_id;
  else
    member_count := 0;
    new_this_year := 0;
  end if;

  if leadership_open then
    select pg_catalog.count(*)
    into active_grievances
    from public.member_cases c
    where c.status = 'active'
      and c.organization_id is not null
      and c.learning_undone_at is null
      and case
        when c.user_id = caller then true
        when not caller_has_scopes
          and not exists (
            select 1 from private.case_identity_privacy privacy
            where privacy.case_id = c.id
          )
          then true
        else private.actor_case_scope_and_identity_allowed(caller, c)
      end
      and c.organization_id = caller_org
      and c.chapter_id = caller_chapter;

    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id,
        'reference', s.reference,
        'title', s.title,
        'step', s.step,
        'deadline', s.deadline,
        'memberName', s.member_name) order by s.deadline, s.id), '[]'::jsonb)
    into attention
    from (
      select c.id, c.reference, c.title, c.step, c.deadline, p.full_name as member_name
      from public.member_cases c
      join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
      where c.status = 'active'
        and c.deadline is not null
        and c.deadline < private.local_day(c.time_zone, pg_catalog.now())
        and c.organization_id is not null
        and c.chapter_id is not null
        and c.learning_undone_at is null
        and case
          when c.user_id = caller then true
          when not caller_has_scopes
            and not exists (
              select 1 from private.case_identity_privacy privacy
              where privacy.case_id = c.id
            )
            then true
          else private.actor_case_scope_and_identity_allowed(caller, c)
        end
        and c.organization_id = caller_org
        and c.chapter_id = caller_chapter
      order by c.deadline
      limit 6
    ) s;
  else
    active_grievances := 0;
    attention := '[]'::jsonb;
  end if;

  select pg_catalog.jsonb_build_object(
      'title', b.title,
      'totalVotes', v.n,
      'quorumTarget', b.quorum_target)
  into turnout
  from public.member_ballots b
  left join lateral (
    select pg_catalog.count(*) as n
    from public.member_ballot_choices
    where ballot_id = b.id and counts_for_turnout
  ) v on true
  where (b.active = false or b.closes_at < pg_catalog.now())
    and b.campaign_state <> 'draft'
    and b.organization_id = caller_org
    and (b.chapter_id is null or b.chapter_id = caller_chapter)
  order by b.closes_at desc
  limit 1;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', e.id,
      'title', e.title,
      'startsAt', e.starts_at,
      'location', e.location,
      'summary', e.summary) order by e.starts_at, e.id), '[]'::jsonb)
  into upcoming
  from (
    select ev.id, ev.title, ev.starts_at, ev.location, ev.summary
    from public.member_events ev
    join public.chapters event_chapter
      on event_chapter.id = ev.chapter_id
     and event_chapter.organization_id = caller_org
    where ev.starts_at >= pg_catalog.now()
      and ev.cancelled_at is null
      -- #9533: "Next on the chapter calendar" is the caller's chapter only;
      -- another chapter's public event is not on it.
      and ev.chapter_id = caller_chapter
      and private.member_event_scope_allows(
        (select private.member_event_caller_scope()),
        ev.chapter_id,
        ev.is_public,
        ev.is_public_across_agencies)
    order by ev.starts_at
    limit 5
  ) e;

  -- The aggregate-level ORDER BY is the guarantee; the subquery's ORDER BY
  -- only picks WHICH 8 survive the limit.
  select coalesce(pg_catalog.jsonb_agg(x.obj order by x.order_index), '[]'::jsonb)
  into priorities
  from (
    select pg_catalog.jsonb_build_object('id', id, 'title', title, 'kind', 'ballot') as obj, order_index
    from public.member_ballots
    where active = true
      and campaign_state <> 'draft'
      and organization_id = caller_org
      and (chapter_id is null or chapter_id = caller_chapter)
    union all
    select pg_catalog.jsonb_build_object('id', id, 'title', title, 'kind', 'survey'), order_index
    from public.member_surveys
    where active = true
      and campaign_state <> 'draft'
      and organization_id = caller_org
      and (chapter_id is null or chapter_id = caller_chapter)
    order by order_index
    limit 8
  ) x;

  -- #9533: the trend counts the same members, so its last point is the
  -- member count. A member with no year joined, or a year before the first
  -- year shown, counts from the first year shown, and one whose year is after
  -- this one counts in this year, so no member drops out and the trend is
  -- never empty while the count is not.
  if leadership_open then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'year', y.yr, 'count', y.cumulative) order by y.yr), '[]'::jsonb)
    into trend
    from (
      select g.yr, pg_catalog.sum(g.n) over (order by g.yr) as cumulative
      from (
        select greatest(least(coalesce(p.member_since, pg_catalog.date_part('year', pg_catalog.now())::int - 5),
            pg_catalog.date_part('year', pg_catalog.now())::int),
            pg_catalog.date_part('year', pg_catalog.now())::int - 5) as yr,
          pg_catalog.count(*) as n
        from (
          select distinct membership.user_id
          from public.member_chapter_memberships membership
          join public.organization_memberships organization_membership
            on organization_membership.user_id = membership.user_id
           and organization_membership.organization_id = caller_org
           and organization_membership.status = 'active'
          where membership.chapter_id = caller_chapter
            and membership.status = 'active'
        ) m
        left join public.member_profiles p on p.id = m.user_id
        group by 1
      ) g
    ) y
    where y.yr >= pg_catalog.date_part('year', pg_catalog.now())::int - 5;
  else
    trend := '[]'::jsonb;
  end if;

  return pg_catalog.jsonb_build_object(
    'memberCount', member_count,
    'newThisYear', new_this_year,
    'activeGrievances', active_grievances,
    'turnout', turnout,
    'attention', attention,
    'upcomingEvents', upcoming,
    'priorities', priorities,
    'membershipTrend', trend);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_advisor_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  caller_org uuid := private.current_member_organization();
  members_covered integer;
  open_cases integer;
  resolved_cases integer;
  overdue_cases integer;
  steward_count integer;
  organization_steward_assigned boolean := false;
  turnout jsonb;
  mfa_ok boolean := false;
  mobile_org uuid;
  elevated_org uuid;
  chapter_coverage_open boolean := false;
  caller_has_scopes boolean := false;
  staff_chapters text[] := '{}'::text[];
  coordinator_ids uuid[] := '{}'::uuid[];
begin
  if caller is null or not public.member_has_role(array['advisor', 'admin']) then
    raise exception 'advisor role required' using errcode = '42501';
  end if;
  -- A legacy advisor on an ownerless chapter resolves no organization; only a
  -- platform caller is refused, and only platform-owned rows leave the totals.
  if private.organization_is_platform(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  -- The selected workspace, never a NULL legacy role row, sets the scope.
  -- Keep an explicitly selected ownerless legacy chapter isolated as well.
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter
      and chapter.organization_id is not distinct from caller_org
  ) then
    raise exception 'organization or legacy chapter required' using errcode = '42501';
  end if;

  -- Caller-constant half of the staff case read. SQL CASE below stops before
  -- the coordinator and grievance branches when an elevated organization role
  -- already admits the row, which is the desk that was paying once per case.
  mfa_ok := private.mfa_satisfied();
  mobile_org := private.current_mobile_staff_organization();
  if mobile_org is not null
    and private.has_organization_role(mobile_org, array['advisor', 'admin', 'vp']) then
    elevated_org := mobile_org;
  end if;
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );
  select coalesce(pg_catalog.array_agg(chapter.id), '{}'::text[])
    into staff_chapters
  from public.chapters chapter
  where private.actor_has_chapter_staff_role(caller, chapter.id);
  select coalesce(pg_catalog.array_agg(visible.id), '{}'::uuid[])
    into coordinator_ids
  from private.staff_visible_member_ids('coordinator') visible(id);

  if caller_org is null then
    -- Retained ownerless chapters have no organization membership to join.
    select pg_catalog.count(*)
    into members_covered
    from (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p
    where p.chapter_id = caller_chapter
      and not private.chapter_belongs_to_platform(p.chapter_id);
  else
    -- The owned chapter roster uses the same active memberships as Admin.
    -- Full coverage opens for an elevated organization advisor, admin or vp
    -- admitted by the outer advisor/admin role check, or for an unscoped
    -- advisor or admin in the selected chapter. This includes active secondary
    -- memberships. A scoped caller counts only their own and visible members.
    chapter_coverage_open := coalesce(elevated_org = caller_org, false)
      or private.member_has_chapter_role(caller_chapter, array['advisor','admin']);
    select pg_catalog.count(distinct membership.user_id)
    into members_covered
    from public.member_chapter_memberships membership
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = caller_org
     and organization_membership.status = 'active'
    where membership.chapter_id = caller_chapter
      and membership.status = 'active'
      and (
        membership.user_id = caller
        or chapter_coverage_open
        or membership.user_id in (
          select private.staff_visible_member_ids(readable_role)
          from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role
        )
      );
  end if;

  with base as materialized (
    select c.status, c.deadline, c.time_zone
    from public.member_cases c
    join (select access_row.* from public.member_profiles access_row where (access_row.id = (select auth.uid()) or access_row.id in (select private.staff_visible_member_ids(readable_role) from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role))) p on p.id = c.user_id
    where c.organization_id is not distinct from caller_org
      and c.chapter_id = caller_chapter
      and not private.organization_is_platform(c.organization_id)
      and (
        (c.organization_id is null and caller_org is null)
        or (
          c.learning_undone_at is null
          and mfa_ok
          and case
            when c.user_id = caller then true
            when c.organization_id is not null
              and c.chapter_id is not null
              and case
                when c.user_id = caller then true
                when not caller_has_scopes
                  and not exists (
                    select 1 from private.case_identity_privacy privacy
                    where privacy.case_id = c.id
                  )
                  then true
                else private.actor_case_scope_and_identity_allowed(caller, c)
              end
              and case
                when c.chapter_id = any (staff_chapters)
                  and (
                    c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or c.user_id = any (coordinator_ids)
                  )
                  and (
                    not c.is_restricted
                    or c.steward_user_id = caller
                    or c.coordinator_user_id = caller
                    or (elevated_org is not null and c.organization_id = elevated_org)
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                when c.organization_id = caller_org
                  and private.actor_role_covers_member(caller, c.chapter_id, 'coordinator', c.user_id, true)
                  and (
                    not c.is_restricted
                    or c.coordinator_user_id = caller
                    or private.casework_actor_has_active_grant(c.id)
                  )
                  then true
                else false
              end
              then true
            when c.user_id <> caller
              and not c.is_restricted
              and c.organization_id = caller_org
              and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id = c.chapter_id), true)
              and private.chapter_grievance_steward_scope(c.chapter_id, c.user_id)
              and private.member_case_row_visible(c)
              then true
            else false
          end
        )
      )
  )
  select
    pg_catalog.count(*) filter (where b.status = 'active'),
    pg_catalog.count(*) filter (where b.status = 'resolved'),
    pg_catalog.count(*) filter (where b.status = 'active'
      and b.deadline is not null
      and b.deadline < private.local_day(b.time_zone, pg_catalog.now()))
  into open_cases, resolved_cases, overdue_cases
  from base b;

  -- Resolve chapter and organization grants through the same live scope
  -- projection as the staff roster. Membership in a second tenant never
  -- transfers a steward grant there. Count only active members of the
  -- selected chapter, as Admin does: an organization-wide grant held outside
  -- this chapter is not one of its stewards.
  if caller_org is not null then
    select pg_catalog.count(*) into steward_count
    from public.organization_memberships membership
    where membership.organization_id = caller_org and membership.status = 'active'
      and exists (
        select 1 from public.member_chapter_memberships chapter_membership
        where chapter_membership.user_id = membership.user_id
          and chapter_membership.chapter_id = caller_chapter
          and chapter_membership.status = 'active'
      )
      and private.organization_member_roles(membership.user_id, caller_org, caller_chapter) @> '["steward"]'::jsonb;
    -- A retained organization-backed steward assignment for this chapter is
    -- live coverage even without a chapter membership (20261113115000), so
    -- the chapter is not unstaffed. It is not one of the member stewards
    -- counted above.
    organization_steward_assigned := exists (
      select 1 from private.organization_steward_unit_assignments assignment
      join public.organization_role_grants steward_grant
        on steward_grant.organization_id = assignment.organization_id
       and steward_grant.user_id = assignment.user_id
       and steward_grant.role = 'steward'
      join public.organization_memberships assignee
        on assignee.organization_id = assignment.organization_id
       and assignee.user_id = assignment.user_id
       and assignee.status = 'active'
      where assignment.organization_id = caller_org
        and assignment.chapter_id = caller_chapter
        and assignment.role = 'steward'
    );
  else
    -- No organization-wide NULL role can be attributed to an ownerless
    -- chapter. Its exact chapter steward remains valid, including #6369.
    select pg_catalog.count(distinct r.user_id) into steward_count
    from public.member_roles r
    where r.role = 'steward' and r.chapter_id = caller_chapter;
  end if;

  select pg_catalog.jsonb_build_object(
      'title', b.title,
      'totalVotes', v.n,
      'quorumTarget', b.quorum_target)
  into turnout
  from public.member_ballots b
  left join lateral (
    select pg_catalog.count(*) as n
    from public.member_ballot_choices
    where ballot_id = b.id and counts_for_turnout
  ) v on true
  where (b.active = false or b.closes_at < pg_catalog.now())
    and b.organization_id is not distinct from caller_org
    and (b.chapter_id = caller_chapter or (caller_org is not null and b.chapter_id is null))
    and b.campaign_state <> 'draft'
    and not private.organization_is_platform(b.organization_id)
  order by b.closes_at desc, b.id
  limit 1;

  return pg_catalog.jsonb_build_object(
    'membersCovered', members_covered,
    'openGrievances', open_cases,
    'resolvedGrievances', resolved_cases,
    'stewardCount', steward_count,
    'coverageRatio', case when steward_count = 0 then null
      else pg_catalog.round(members_covered::numeric / steward_count) end,
    'resolutionRate', case when open_cases + resolved_cases = 0 then null
      else pg_catalog.round(100.0 * resolved_cases / (open_cases + resolved_cases)) end,
    'turnout', turnout,
    'atRisk', pg_catalog.jsonb_build_object(
      'overdueCases', overdue_cases,
      'unstaffed', steward_count = 0 and not organization_steward_assigned));
end;
$function$;

-- Keep the batched Home projection identical to the direct member read.
CREATE OR REPLACE FUNCTION public.get_member_home_bootstrap(p_action_log_since timestamp with time zone, p_resources text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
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
    -- select id,case_id,user_id,body,occurred_on,created_at ... eq user_id ... order created_at
    'member_case_updates', case when 'member_case_updates' = any(p_resources) then (
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.created_at), '[]'::jsonb)
      from (select id, case_id, user_id, body, occurred_on, created_at from public.member_case_updates where user_id = caller order by created_at limit 1000) t) end,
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

commit;
