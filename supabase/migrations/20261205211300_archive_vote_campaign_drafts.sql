-- REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
-- "Ballot and Pulse campaign drafts". Deleting a never-published standard
-- ballot or pulse draft now archives it: the row, its options and its
-- nominations stay where they are, under archived_at, so account erasure and
-- every retention rule keep reaching them. Staff list their archived drafts
-- and restore one as a draft after authority is checked again; nothing is
-- published, scheduled or sent. Every draft read skips an archived draft: the
-- staff list, editing, publishing, the nominations period and member
-- nominations. Readers of published campaigns already exclude drafts
-- (campaign_state <> 'draft'), and an archived row stays a draft.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
declare
  previous record;
begin
  for previous in select * from (values
    ('private.ballot_nominations_open(text)', 'e92e3212933320baa1480e52114908bf'),
    ('public.set_ballot_nominations_period(text,timestamp with time zone)', 'b93694ff4e15d8681ac533d9e73fcb32'),
    ('public.publish_vote_campaign(text,text)', 'cec4fd822ee30a017b17406bedd125c2'),
    ('public.save_vote_campaign_draft(text,text,text,text,text,timestamp with time zone,integer,text,text,jsonb)', '4d77151c3922f1ca4b42b71cdf771fb8'),
    ('public.get_staff_vote_campaigns(text,integer,jsonb)', 'f8396a088e3d7ecaee24961c728e65f4'),
    ('public.delete_vote_campaign_draft(text,text)', '29c1161024b95517089891ab4c3f0bcd')
  ) as checked(signature, hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

alter table public.member_ballots add column archived_at timestamptz;
alter table public.member_surveys add column archived_at timestamptz;
comment on column public.member_ballots.archived_at is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): set when staff archive a never-published standard draft (delete_vote_campaign_draft); cleared by restore_vote_campaign_draft. Only a draft is ever archived.';
comment on column public.member_surveys.archived_at is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): set when staff archive a never-published pulse draft (delete_vote_campaign_draft); cleared by restore_vote_campaign_draft. Only a draft is ever archived.';
alter table public.member_ballots add constraint member_ballots_archived_only_drafts
  check (archived_at is null or (campaign_state = 'draft' and published_at is null));
alter table public.member_surveys add constraint member_surveys_archived_only_drafts
  check (archived_at is null or (campaign_state = 'draft' and published_at is null));

create or replace function private.ballot_nominations_open(p_ballot_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.member_ballots b
    where b.id = p_ballot_id
      and b.ballot_type = 'standard'
      and b.campaign_state = 'draft' and b.published_at is null
      and b.archived_at is null
      and b.nominations_close_at is not null and b.nominations_close_at > pg_catalog.now()
      and b.organization_id is not null
      and b.organization_id = private.current_member_organization()
      and private.can_read_vote_campaign(b.organization_id, b.chapter_id)
  )
$function$;

create or replace function public.set_ballot_nominations_period(p_ballot_id text, p_close_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  ballot record;
begin
  if caller is null
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select b.id, b.chapter_id into ballot
  from public.member_ballots b
  where b.id = p_ballot_id
    and private.can_manage_vote_campaign(b.organization_id, b.chapter_id)
    and b.ballot_type = 'standard'
    and b.campaign_state = 'draft' and b.published_at is null
    and b.archived_at is null
  for update;
  if not found then raise exception 'campaign not found' using errcode = '22023'; end if;
  update public.member_ballots set nominations_close_at = p_close_at where id = p_ballot_id;
  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'update_campaign_draft', pg_catalog.jsonb_build_object(
    'campaignId', p_ballot_id, 'kind', 'ballot',
    'scope', case when ballot.chapter_id is null then 'union' else 'chapter' end,
    'state', 'draft', 'nominationsCloseAt', p_close_at));
  return pg_catalog.jsonb_build_object('id', p_ballot_id, 'nominationsCloseAt', p_close_at);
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
      and b.archived_at is null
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
      and s.archived_at is null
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
      where b.id = campaign_id and b.campaign_state = 'draft' and b.archived_at is null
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
      where s.id = campaign_id and s.campaign_state = 'draft' and s.archived_at is null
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

create or replace function public.delete_vote_campaign_draft(p_kind text, p_campaign_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  campaign record;
begin
  if caller is null
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  -- #12411: the draft is archived, not deleted. Its options and nominations
  -- stay in place, and every draft read (the staff list, editing, publishing,
  -- the nominations period) skips an archived draft.
  if p_kind = 'ballot' then
    select b.id, b.chapter_id into campaign
    from public.member_ballots b
    where b.id = p_campaign_id
      and private.can_manage_vote_campaign(b.organization_id, b.chapter_id)
      and b.campaign_state = 'draft' and b.published_at is null
      and b.ballot_type = 'standard'
      and b.archived_at is null
    for update;
    if not found then raise exception 'campaign not found' using errcode = '22023'; end if;
    update public.member_ballots set archived_at = pg_catalog.now() where id = p_campaign_id;
  elsif p_kind = 'pulse' then
    select s.id, s.chapter_id into campaign
    from public.member_surveys s
    where s.id = p_campaign_id
      and private.can_manage_vote_campaign(s.organization_id, s.chapter_id)
      and s.campaign_state = 'draft' and s.published_at is null
      and s.archived_at is null
    for update;
    if not found then raise exception 'campaign not found' using errcode = '22023'; end if;
    update public.member_surveys set archived_at = pg_catalog.now() where id = p_campaign_id;
  else
    raise exception 'invalid campaign kind' using errcode = '22023';
  end if;
  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'update_campaign_draft', pg_catalog.jsonb_build_object(
    'campaignId', p_campaign_id, 'kind', p_kind,
    'scope', case when campaign.chapter_id is null then 'union' else 'chapter' end,
    'state', 'archived'));
  return pg_catalog.jsonb_build_object('id', p_campaign_id, 'kind', p_kind, 'state', 'archived');
end;
end;
$function$;

-- #12411: the caller's archived ballot and pulse drafts, newest first. Only
-- drafts the caller may manage now are listed (the publish predicate), so a
-- steward who lost a unit no longer sees that unit's archive.
create function public.list_archived_vote_campaign_drafts(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  page_size integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  items jsonb;
begin
  if caller is null
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'kind', archived.kind, 'id', archived.id, 'title', archived.title, 'titleEs', archived.title_es,
      'scope', case when archived.chapter_id is null then 'union' else 'chapter' end,
      'archivedAt', archived.archived_at, 'optionCount', archived.option_count)
      order by archived.archived_at desc, archived.kind, archived.id), '[]'::jsonb)
    into items
  from (
    select 'ballot'::text as kind, b.id, b.title, b.title_es, b.chapter_id, b.archived_at,
      (select pg_catalog.count(*) from public.member_ballot_options o where o.ballot_id = b.id)::integer as option_count
    from public.member_ballots b
    where b.archived_at is not null
      and b.campaign_state = 'draft' and b.published_at is null and b.ballot_type = 'standard'
      and private.can_manage_vote_campaign(b.organization_id, b.chapter_id)
    union all
    select 'pulse'::text, s.id, s.title, s.title_es, s.chapter_id, s.archived_at,
      (select pg_catalog.count(*) from public.member_survey_options o where o.survey_id = s.id)::integer
    from public.member_surveys s
    where s.archived_at is not null
      and s.campaign_state = 'draft' and s.published_at is null
      and private.can_manage_vote_campaign(s.organization_id, s.chapter_id)
    order by 6 desc, 1, 2
    limit page_size
  ) archived;
  return pg_catalog.jsonb_build_object('items', items);
end;
$function$;

revoke all on function public.list_archived_vote_campaign_drafts(integer) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_vote_campaign_drafts(integer) to authenticated;
comment on function public.list_archived_vote_campaign_drafts(integer) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): lists the archived ballot and pulse drafts the caller may manage now (the publish_vote_campaign predicate), newest first, at most 100.';

-- #12411: put an archived draft back as a draft. Authority is checked again
-- now with the publish predicate; a draft the caller can no longer manage
-- reads exactly like a missing one. Restoring never publishes, schedules or
-- notifies: the row only loses its archive stamp and stays a draft.
create function public.restore_vote_campaign_draft(p_kind text, p_campaign_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  campaign record;
begin
  if caller is null
     or not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_kind = 'ballot' then
    select b.id, b.chapter_id into campaign
    from public.member_ballots b
    where b.id = p_campaign_id
      and private.can_manage_vote_campaign(b.organization_id, b.chapter_id)
      and b.campaign_state = 'draft' and b.published_at is null
      and b.ballot_type = 'standard'
      and b.archived_at is not null
    for update;
    if not found then raise exception 'campaign not found' using errcode = '22023'; end if;
    update public.member_ballots set archived_at = null where id = p_campaign_id;
  elsif p_kind = 'pulse' then
    select s.id, s.chapter_id into campaign
    from public.member_surveys s
    where s.id = p_campaign_id
      and private.can_manage_vote_campaign(s.organization_id, s.chapter_id)
      and s.campaign_state = 'draft' and s.published_at is null
      and s.archived_at is not null
    for update;
    if not found then raise exception 'campaign not found' using errcode = '22023'; end if;
    update public.member_surveys set archived_at = null where id = p_campaign_id;
  else
    raise exception 'invalid campaign kind' using errcode = '22023';
  end if;
  insert into public.member_admin_audit (actor, action, detail)
  values (caller, 'update_campaign_draft', pg_catalog.jsonb_build_object(
    'campaignId', p_campaign_id, 'kind', p_kind,
    'scope', case when campaign.chapter_id is null then 'union' else 'chapter' end,
    'state', 'restored'));
  return pg_catalog.jsonb_build_object('id', p_campaign_id, 'kind', p_kind, 'state', 'draft');
end;
end;
$function$;

revoke all on function public.restore_vote_campaign_draft(text, text) from public, anon, authenticated, service_role;
grant execute on function public.restore_vote_campaign_draft(text, text) to authenticated;
comment on function public.restore_vote_campaign_draft(text, text) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): restores an archived ballot or pulse draft as a draft after rechecking authority with the publish_vote_campaign predicate; never publishes. Audited as update_campaign_draft with state restored.';

-- Refresh existing lifecycle receipts without creating new exceptions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'private.ballot_nominations_open(text)'::regprocedure,
     'public.set_ballot_nominations_period(text,timestamp with time zone)'::regprocedure,
     'public.publish_vote_campaign(text,text)'::regprocedure,
     'public.save_vote_campaign_draft(text,text,text,text,text,timestamp with time zone,integer,text,text,jsonb)'::regprocedure,
     'public.get_staff_vote_campaigns(text,integer,jsonb)'::regprocedure,
     'public.delete_vote_campaign_draft(text,text)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

comment on function public.delete_vote_campaign_draft(text, text) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): archives a never-published standard ballot or pulse draft the caller may manage (the publish_vote_campaign predicate) instead of deleting it; officer-removal drafts are refused. Audited as update_campaign_draft with state archived.';

commit;
