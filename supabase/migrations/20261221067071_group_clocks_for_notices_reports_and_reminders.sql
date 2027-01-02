-- REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446): the database parts
-- still on one clock, in three sections that share no function or table
-- ( project decision: one file, one stamp).
--
-- ## Notices, digests and the current week
-- REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446): notices, digests and
-- the current week, each on the clock of the group or person it is for.
--
-- 1. Weeks and years in progress. Weekly questions use the chapter's week; a
--    contextual pulse's weekly target and its sampling week use the chapter's;
--    reward streaks, weekly point caps and the points and referral year use
--    the person's group clock. The streak and cap weeks were the session's,
--    UTC on the hosted databases, so New York's now start on Monday there.
-- 2. An organization's daily outbound cap counts the organization's day. The
--    cap for mail with no organization is the platform operator's and stays.
-- 3. Deadline notices. The job ran once, at 13:05 UTC: 8:05 AM in New York in
--    winter, 9:05 in summer, 10:05 PM in Tokyo. It now runs every quarter
--    hour. A member's notice waits for 8 AM on their own group's clock; a
--    staff notice, one mark for the steward and the coordinator, for 8 AM on
--    the deadline's clock. Each stage is still sent once, and only by the
--    first run of that hour, so a deadline changed after it waits for the
--    next morning as it did.
-- 4. The usage digest and the weekly issue digest go at 9 AM on each
--    organization's own clock. The weeks they cover are published figures, below.
--
-- While features.governance.group_time_zones is held every zone read here is
-- New York's. What New York sees change is what the project chose on
-- December 1, 2026: deadline notices at 8 AM all
-- year, and weeks that start on New York's Monday.
--
-- ## Published figures
-- REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446): published figures on
-- each group's own calendar, with no published period moved.
--
-- Pulse casework, history, saved charts and the weekly meeting snapshots,
-- chapter standing, chapter connections, the union statistics, the usage
-- digest, the weekly issue digest and the quarterly survey gate counted New
-- York's weeks, months and quarters.
-- Reading them on the group's zone from one day to the next would publish
-- past periods a second time under new bounds, and a difference of a few
-- hours between two answers can single a person out.
--
-- So a small ledger records from which Monday a group's reports use a new
-- clock. It is written ahead: the change takes effect when the running week
-- ends on the clock in force. Every moment then falls on exactly one report
-- day: before the change on the old clock, after it on the new one, and the
-- hours between the two midnights belong to the first new day. No past week,
-- month or quarter changes, and none overlaps the next.
--
-- With no ledger row a group's reports are on New York's calendar, as now.
-- While features.governance.group_time_zones is held no row is written, so
-- nothing anyone sees changes, but for one hour twice a year: the issue
-- digest counted back 168 hours from Monday midnight, an hour off in the two
-- weeks a daylight change makes shorter or longer. It now counts that week.
--
-- ## Stored zones and personal reminders
-- REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446): zones a loader wrote,
-- and the clock time a personal reminder was set for.
--
-- 1. A case, a step deadline, a retaliation flag and a dues obligation store
--    the zone they were set in. An ordinary write is given it by a trigger; a
--    write with triggers set aside (seed and sample loaders) took the
--    column's New York default, wrong for a group anywhere else. The default
--    becomes an empty marker, and a trigger that fires in every replication
--    mode replaces only the marker with the record's group zone.
-- 2. A personal reminder stored a moment and a zone, so a daily 2:30 AM moved
--    to 3:30 for good after one spring change and a monthly 31st to the 28th
--    after February. It now also keeps the clock time it was set for and
--    which repeat it is. A repeat is worked out from those on the person's
--    group clock; when that clock changes, a pending reminder follows it,
--    unless the move would carry it past the present moment: then the pending
--    one keeps its instant once and later repeats use the new clock (OD
--    20261212-1527, 1A). A person who leaves their home group keeps the
--    instants they set. A reminder with no clock time on record keeps its
--    instant, and its repeats start from it.
--
-- While features.governance.group_time_zones is held every zone is New
-- York's and no clock time is recorded, so reminders repeat as before.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- ===== Notices, digests and the current week =====

-- Every body below restates the one Main holds; refuse any other.
do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.award_steward_interaction()'::pg_catalog.regprocedure) is distinct from 'e1dec911290cdefe6eb2cc629bebd716' then
    raise exception 'unreviewed predecessor: private.award_steward_interaction()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.case_deadline_notice_sweep()'::pg_catalog.regprocedure) is distinct from '45dd3134229377acea5b5c8fe0f46ed4' then
    raise exception 'unreviewed predecessor: private.case_deadline_notice_sweep()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.enqueue_notification_deliveries()'::pg_catalog.regprocedure) is distinct from 'f19c40fb7ae675e4a447931ca76a49b6' then
    raise exception 'unreviewed predecessor: private.enqueue_notification_deliveries()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.generate_analytics_usage_digests(timestamp with time zone,integer,boolean)'::pg_catalog.regprocedure) is distinct from '235bf6c146c33e76d485b0f204dee69b' then
    raise exception 'unreviewed predecessor: private.generate_analytics_usage_digests(timestamp with time zone,integer,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.generate_issue_intelligence_weekly_digests(timestamp with time zone,integer,boolean)'::pg_catalog.regprocedure) is distinct from '0583455febf123815194e84c4f6f5a5e' then
    raise exception 'unreviewed predecessor: private.generate_issue_intelligence_weekly_digests(timestamp with time zone,integer,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.issue_digest_completed_week(timestamp with time zone)'::pg_catalog.regprocedure) is distinct from 'a46945d19fc09ddb801354599ed2dd99' then
    raise exception 'unreviewed predecessor: private.issue_digest_completed_week(timestamp with time zone)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.pay_waiting_member_referrals(uuid)'::pg_catalog.regprocedure) is distinct from '41f24e992aa3db2a34d8369f14eb8135' then
    raise exception 'unreviewed predecessor: private.pay_waiting_member_referrals(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.staff_deadline_notice_sweep()'::pg_catalog.regprocedure) is distinct from '15fab3ad70f1574178890401e84bf82e' then
    raise exception 'unreviewed predecessor: private.staff_deadline_notice_sweep()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.usage_digest_bucket(uuid,date,date,integer)'::pg_catalog.regprocedure) is distinct from 'c909d20ab2d0ce173ae2e43b298785cd' then
    raise exception 'unreviewed predecessor: private.usage_digest_bucket(uuid,date,date,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.usage_digest_window_publishable(uuid,date,date,integer,text)'::pg_catalog.regprocedure) is distinct from '4b01fb26cb7bb93101cf2f0e3a4f743b' then
    raise exception 'unreviewed predecessor: private.usage_digest_window_publishable(uuid,date,date,integer,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.usage_digest_windows(text,timestamp with time zone)'::pg_catalog.regprocedure) is distinct from '76b5fae9fa9635f5e934672c05200ac4' then
    raise exception 'unreviewed predecessor: private.usage_digest_windows(text,timestamp with time zone)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.boost_weekly_question(uuid)'::pg_catalog.regprocedure) is distinct from '4511ddd2777ac7f2ee181145730e66c4' then
    raise exception 'unreviewed predecessor: public.boost_weekly_question(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.evaluate_contextual_pulse_in_context(text,uuid,integer,integer)'::pg_catalog.regprocedure) is distinct from 'f6116f0267db8c6dd5c175847a239574' then
    raise exception 'unreviewed predecessor: public.evaluate_contextual_pulse_in_context(text,uuid,integer,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_member_referral_summary()'::pg_catalog.regprocedure) is distinct from '512f3f0ffe3e1e9d1a7e7f0cfc046d4f' then
    raise exception 'unreviewed predecessor: public.get_member_referral_summary()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.list_weekly_questions()'::pg_catalog.regprocedure) is distinct from 'f444f352ae98d2e2954d6e1ae2d5ec47' then
    raise exception 'unreviewed predecessor: public.list_weekly_questions()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.promote_weekly_question(uuid)'::pg_catalog.regprocedure) is distinct from '5fbba17ceb59fd9505c72ffefd15babf' then
    raise exception 'unreviewed predecessor: public.promote_weekly_question(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.submit_weekly_poll_question(text,jsonb)'::pg_catalog.regprocedure) is distinct from '0b81c4235bf9d83b5cde72086ff832c5' then
    raise exception 'unreviewed predecessor: public.submit_weekly_poll_question(text,jsonb)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.submit_weekly_question(text)'::pg_catalog.regprocedure) is distinct from 'e3808f0399c175fef055be1cf78dbd63' then
    raise exception 'unreviewed predecessor: public.submit_weekly_question(text)' using errcode = '55000';
  end if;
end;
$preflight$;

-- public.list_weekly_questions
create or replace function public.list_weekly_questions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  caller_org uuid := private.current_member_organization();
  -- The publishing window is the chapter's own week (#9446).
  current_week date := pg_catalog.date_trunc('week', private.chapter_local_day(caller_chapter)::timestamp)::date;
  promotion_available boolean;
begin
  if caller is null or caller_chapter is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select caller_org is not null
    and private.organization_feature_enabled(caller_org, 'features.engagement_voice.weekly_question_priority_slot')
    and exists (
    select 1
    from public.member_reward_grants g
    join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) i
      on (not g.organization_catalog or private.reward_economy_scope(caller_org) = g.organization_id) and i.active
    where g.organization_id = caller_org
      and g.user_id = caller
      and g.item_key = 'priority-wq-slot'
      and g.status in ('granted','shipped','delivered')
      and not exists (
        select 1 from public.member_weekly_question_promotions used
        where used.reward_grant_id = g.id
      )
  ) into promotion_available;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', ranked.id,
      'body', ranked.body,
      'options', ranked.options,
      'editorialState', ranked.editorial_state,
      'submittedByMe', ranked.user_id = caller,
      'boostedByMe', ranked.boosted_by_me,
      'promotedByMe', ranked.user_id = caller and ranked.priority,
      'promotionAvailable', promotion_available,
      'priority', ranked.priority,
      'score', ranked.score,
      'createdAt', ranked.created_at
    ) order by ranked.priority desc, ranked.score desc, ranked.created_at, ranked.id)
    from (
      select q.id, q.user_id, q.body, q.options, q.editorial_state, q.created_at,
        exists (
          select 1 from public.member_weekly_question_promotions p
          where p.question_id = q.id
        ) as priority,
        exists (
          select 1 from public.member_weekly_question_supports mine
          where mine.question_id = q.id and mine.user_id = caller
        ) as boosted_by_me,
        coalesce((
          select pg_catalog.sum(case
            when private.member_reward_effect_enabled(s.user_id, 'wq-boost-2x') then 2 else 1 end)::integer
          from public.member_weekly_question_supports s where s.question_id = q.id
        ), 0) as score
      from public.member_weekly_questions q
      where q.chapter_id = caller_chapter
        and q.week_start = current_week
        and q.editorial_state in ('submitted', 'reserved', 'published')
      order by priority desc, score desc, q.created_at, q.id
      limit 25
    ) ranked
  ), '[]'::jsonb);
end;
$function$;

-- public.promote_weekly_question
create or replace function public.promote_weekly_question(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  caller_org uuid := private.current_member_organization();
  -- The publishing window is the chapter's own week (#9446).
  current_week date := pg_catalog.date_trunc('week', private.chapter_local_day(caller_chapter)::timestamp)::date;
  grant_id uuid;
begin
  if caller is null or caller_chapter is null or caller_org is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- REQ-UG-WEEKLY-QUESTION-PRIORITY-AND-WEIGHTED-DRAW-20261001: refuse
  -- before a reward is spent when the organization turned the slot off.
  if not private.organization_feature_enabled(caller_org, 'features.engagement_voice.weekly_question_priority_slot') then
    raise exception 'weekly question priority is turned off' using errcode = '55000';
  end if;

  perform 1
  from public.member_weekly_questions q
  where q.id = p_question_id
    and q.user_id = caller
    and q.chapter_id = caller_chapter
    and q.week_start = current_week
    and q.editorial_state in ('submitted', 'reserved')
  for update;
  if not found then
    raise exception 'only your available question can be promoted' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.member_weekly_question_promotions p
    where p.question_id = p_question_id
  ) then
    return pg_catalog.jsonb_build_object('questionId', p_question_id, 'promoted', false, 'alreadyPromoted', true);
  end if;

  select g.id into grant_id
  from public.member_reward_grants g
  join lateral private.reward_item_for_existing_grant(
      case when g.organization_catalog then g.organization_id end, g.item_key) i
      on (not g.organization_catalog or private.reward_economy_scope(caller_org) = g.organization_id) and i.active
  where g.organization_id = caller_org
    and g.user_id = caller
    and g.item_key = 'priority-wq-slot'
    and g.status in ('granted','shipped','delivered')
    and not exists (
      select 1 from public.member_weekly_question_promotions used
      where used.reward_grant_id = g.id
    )
  order by g.created_at, g.id
  limit 1
  for update of g;

  if grant_id is null then
    raise exception 'no unused promotion entitlement' using errcode = '22023';
  end if;

  insert into public.member_weekly_question_promotions (
    question_id, reward_grant_id, organization_id, chapter_id, user_id
  ) values (p_question_id, grant_id, caller_org, caller_chapter, caller);

  return pg_catalog.jsonb_build_object(
    'questionId', p_question_id,
    'promoted', true,
    'promotionCredits', 0
  );
end;
end;
$function$;

-- public.submit_weekly_question
create or replace function public.submit_weekly_question(p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  current_week date := pg_catalog.date_trunc('week', private.chapter_local_day(caller_chapter)::timestamp)::date;
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  question_id uuid;
  inserted boolean := false;
begin
  if caller is null or caller_chapter is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 10 and 280 then
    raise exception 'question must be 10 to 280 characters' using errcode = '22023';
  end if;

  insert into public.member_weekly_questions (chapter_id, user_id, week_start, body)
  values (caller_chapter, caller, current_week, clean_body)
  on conflict (user_id, chapter_id, week_start) do nothing
  returning id into question_id;
  inserted := question_id is not null;
  if not inserted then
    select q.id into question_id from public.member_weekly_questions q
    where q.user_id = caller and q.chapter_id = caller_chapter and q.week_start = current_week;
  end if;

  return pg_catalog.jsonb_build_object('id', question_id, 'created', inserted);
end;
end;
$$;

-- public.submit_weekly_poll_question
create or replace function public.submit_weekly_poll_question(p_body text, p_options jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  current_week date := pg_catalog.date_trunc('week', private.chapter_local_day(caller_chapter)::timestamp)::date;
  clean_body text := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_body, ''), '[[:cntrl:]]', ' ', 'g'));
  option_item jsonb;
  option_value text;
  option_values text[] := array[]::text[];
  clean_options jsonb := '[]'::jsonb;
  question_id uuid;
  inserted boolean := false;
begin
  if caller is null or caller_chapter is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 10 and 280
     or pg_catalog.jsonb_typeof(p_options) <> 'array'
     or pg_catalog.jsonb_array_length(p_options) not between 2 and 8 then
    raise exception 'question and 2 to 8 answer options are required' using errcode = '22023';
  end if;
  for option_item in select value from pg_catalog.jsonb_array_elements(p_options)
  loop
    option_value := case when pg_catalog.jsonb_typeof(option_item) = 'string' then option_item #>> '{}' else null end;
    option_value := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(option_value, ''), '[[:cntrl:]]', ' ', 'g'));
    if pg_catalog.char_length(option_value) not between 1 and 120 then
      raise exception 'answer options must be plain text up to 120 characters' using errcode = '22023';
    end if;
    if option_value = any(option_values) then
      raise exception 'answer options must be unique' using errcode = '22023';
    end if;
    option_values := pg_catalog.array_append(option_values, option_value);
    clean_options := clean_options || pg_catalog.jsonb_build_array(option_value);
  end loop;

  insert into public.member_weekly_questions (chapter_id, user_id, week_start, body, options)
  values (caller_chapter, caller, current_week, clean_body, clean_options)
  on conflict (user_id, chapter_id, week_start) do nothing
  returning id into question_id;
  inserted := question_id is not null;
  if not inserted then
    select q.id into question_id
    from public.member_weekly_questions q
    where q.user_id = caller and q.chapter_id = caller_chapter and q.week_start = current_week
    for update;
    update public.member_weekly_questions
    set body = clean_body, options = clean_options, updated_at = pg_catalog.now()
    where id = question_id and chapter_id = caller_chapter and editorial_state = 'submitted';
    if not found then
      raise exception 'reserved or published questions cannot be edited' using errcode = '22023';
    end if;
  end if;
  return pg_catalog.jsonb_build_object('id', question_id, 'created', inserted);
end;
end;
$function$;

-- public.boost_weekly_question
create or replace function public.boost_weekly_question(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.current_member_chapter();
  current_week date := pg_catalog.date_trunc('week', private.chapter_local_day(caller_chapter)::timestamp)::date;
  inserted boolean := false;
begin
  if caller is null or caller_chapter is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_question_id is null or not exists (
    select 1 from public.member_weekly_questions q
    where q.id = p_question_id
      and q.chapter_id = caller_chapter
      and q.week_start = current_week
      and q.editorial_state in ('submitted', 'reserved')
      and q.user_id <> caller
  ) then
    raise exception 'question unavailable' using errcode = '22023';
  end if;
  insert into public.member_weekly_question_supports (question_id, user_id)
  values (p_question_id, caller)
  on conflict (question_id, user_id) do nothing;
  inserted := found;
  return pg_catalog.jsonb_build_object(
    'questionId', p_question_id,
    'created', inserted,
    'weight', case when private.member_reward_effect_enabled(caller, 'wq-boost-2x') then 2 else 1 end
  );
end;
end;
$function$;

-- private.award_member_points
-- private.award_member_points() is not re-created: this edition retired the
-- points economy (20261014003000) and dropped the function and its trigger.


-- private.award_steward_interaction
create or replace function private.award_steward_interaction()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform private.lock_case_graph(array[new.user_id], array[]::uuid[]);
declare
  award_org uuid := private.reward_organization_for_member(new.user_id);
  award_scope uuid := private.reward_economy_scope(award_org);
  rule record;
  awarded_this_week integer;
begin
  if new.handled_by = new.user_id then
    return new;
  end if;
  select points, weekly_cap into rule
  from private.reward_point_rules_for(award_org)
  where action_kind = 'steward' and points > 0;
  if not found then
    return new;
  end if;
  if rule.weekly_cap is not null then
    select count(*) into awarded_this_week
    from public.member_point_events
    where user_id = new.user_id and action_kind = 'steward'
      and (organization_id is null or organization_id = award_scope)
      and occurred_at >= (pg_catalog.date_trunc('week', pg_catalog.now() at time zone private.person_time_zone(new.user_id)) at time zone private.person_time_zone(new.user_id));
    if awarded_this_week >= rule.weekly_cap then
      return new;
    end if;
  end if;
  insert into public.member_point_events (user_id, action_key, action_kind, points, organization_id)
  values (new.user_id, 'steward-' || new.id::text, 'steward', rule.points, award_scope)
  on conflict (user_id, action_key) do nothing;
  return new;
end;
end;
$$;

-- private.pay_waiting_member_referrals
create or replace function private.pay_waiting_member_referrals(p_referrer uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  perform private.lock_case_graph(array[p_referrer], array[]::uuid[]);
declare
  v_rule record;
  v_this_week integer;
  v_waiting record;
  v_paid integer;
begin
  v_paid := 0;
  if not exists (
    select 1 from private.member_referral_payouts_waiting w
     where w.referrer_user_id = p_referrer) then
    return 0;
  end if;
  for v_waiting in
    select w.award_key, w.organization_id
    from private.member_referral_payouts_waiting w
    where w.referrer_user_id = p_referrer
    order by w.waiting_since, w.award_key
  loop
    if v_waiting.organization_id is not null
       and private.reward_economy_scope(v_waiting.organization_id) is distinct from v_waiting.organization_id then
      continue;
    end if;
    select points, weekly_cap into v_rule
    from private.reward_point_rules_for(v_waiting.organization_id)
    where action_kind = 'referral' and points > 0;
    if not found then
      continue;
    end if;
    if v_rule.weekly_cap is not null then
      select pg_catalog.count(*) into v_this_week
        from public.member_point_events e
       where e.user_id = p_referrer and e.action_kind = 'referral'
         and (e.organization_id is null or e.organization_id = v_waiting.organization_id)
         and e.occurred_at >= (pg_catalog.date_trunc('week', pg_catalog.now() at time zone private.person_time_zone(p_referrer)) at time zone private.person_time_zone(p_referrer));
      if v_this_week >= v_rule.weekly_cap then
        continue;
      end if;
    end if;
    insert into public.member_point_events (user_id, action_key, action_kind, points, organization_id)
    values (p_referrer, v_waiting.award_key, 'referral', v_rule.points, v_waiting.organization_id)
    on conflict (user_id, action_key) do nothing;
    if found then
      v_paid := v_paid + 1;
    end if;
    delete from private.member_referral_payouts_waiting w
     where w.award_key = v_waiting.award_key;
  end loop;
  return v_paid;
end;
end
$fn$;

-- public.get_member_rewards_summary
-- public.get_member_rewards_summary() keeps this edition's neutral reply
-- (20261014003000, 20261111184100); it is not re-created here.


-- public.get_member_referral_summary
create or replace function public.get_member_referral_summary()
returns pg_catalog.jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select case when exists (
      select 1 from public.organization_memberships m
       where m.user_id = auth.uid() and m.status = 'active')
    then pg_catalog.jsonb_build_object(
      'code', private.member_referral_code(auth.uid()),
      'recruitedYtd', (
        select pg_catalog.count(*)
          from private.member_referrals r
         where r.referrer_user_id = auth.uid()
           and r.created_at >= (pg_catalog.date_trunc('year', pg_catalog.now() at time zone private.person_time_zone(auth.uid())) at time zone private.person_time_zone(auth.uid()))))
    else null end
$fn$;

-- public.evaluate_contextual_pulse_in_context
create or replace function public.evaluate_contextual_pulse_in_context(
  p_context_key text,
  p_session_key uuid,
  p_dwell_seconds integer,
  p_scroll_percent integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  actor_chapter text := private.current_member_chapter();
  screen_key text := pg_catalog.btrim(coalesce(p_context_key, ''));
  context_class text;
  week_start timestamptz := pg_catalog.date_trunc('week', pg_catalog.now() at time zone private.record_time_zone(org, actor_chapter, null)) at time zone private.record_time_zone(org, actor_chapter, null);
  week_bucket text := pg_catalog.to_char(pg_catalog.now() at time zone private.record_time_zone(org, actor_chapter, null), 'IYYY-"W"IW');
  weekly_target integer;
  sampling_percent integer;
  candidate public.organization_pulse_prompts%rowtype;
  fallback text;
  event_row public.organization_pulse_events%rowtype;
begin
  if actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if screen_key !~ '^[a-z0-9._:-]{1,80}$' then
    raise exception 'invalid pulse context' using errcode = '22023';
  end if;
  if p_session_key is null
     or p_dwell_seconds is null or p_dwell_seconds < 0 or p_dwell_seconds > 86400
     or p_scroll_percent is null or p_scroll_percent < 0 or p_scroll_percent > 100 then
    raise exception 'invalid pulse engagement' using errcode = '22023';
  end if;
  context_class := private.contextual_pulse_context_class(screen_key);
  if context_class = 'blocked' then
    return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'blocked_context');
  end if;
  if context_class is distinct from 'product' then
    raise exception 'invalid pulse context' using errcode = '22023';
  end if;
  -- A newly provisioned account has no organization yet: quiet, no records.
  if org is null then
    return null;
  end if;
  if not private.is_organization_member(org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.engagement_voice.contextual_pulses') then
    return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'disabled');
  end if;
  -- Old pulse-actions.ts evaluateContextualPulse: suppressed only when BOTH
  -- the reading time and the scroll depth are below their thresholds.
  if p_dwell_seconds < private.organization_limit(org, 'limits.engagement_voice.pulse_dwell_seconds')
     and p_scroll_percent < private.organization_limit(org, 'limits.engagement_voice.pulse_scroll_percent') then
    return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'engagement_not_met');
  end if;

  -- Two tabs of one session evaluating at once still show one prompt.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'contextual-pulse-session:' || actor::text || ':' || p_session_key::text, 0));
  if exists (
    select 1 from public.organization_pulse_events seen
    where seen.user_id = actor and seen.session_key = p_session_key
  ) then
    return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'session_already_used');
  end if;

  weekly_target := private.organization_limit(org, 'limits.engagement_voice.pulse_weekly_target');
  sampling_percent := private.organization_limit(org, 'limits.engagement_voice.pulse_sampling_percent');

  for candidate in
    select prompt.*
    from public.organization_pulse_prompts prompt
    where prompt.organization_id = org
      and prompt.active
      and prompt.event_key = screen_key
      and (prompt.chapter_id is null or prompt.chapter_id = actor_chapter)
    order by (prompt.chapter_id is not null) desc, prompt.updated_at desc, prompt.id
  loop
    if exists (
      select 1 from public.organization_pulse_events previous
      where previous.prompt_id = candidate.id
        and previous.user_id = actor
        and previous.updated_at > pg_catalog.now() - pg_catalog.make_interval(hours => candidate.cooldown_hours)
    ) then
      fallback := coalesce(fallback, 'cooldown_active');
      continue;
    end if;
    if (
      select pg_catalog.count(*) from public.organization_pulse_events answered
      where answered.prompt_id = candidate.id
        and answered.state = 'responded'
        and answered.responded_at >= week_start
    ) >= weekly_target then
      fallback := coalesce(fallback, 'target_reached');
      continue;
    end if;
    -- Deterministic per member, prompt and ISO week, as the old FNV bucket.
    if ((pg_catalog.hashtextextended(actor::text || ':' || candidate.id::text || ':' || week_bucket, 0) % 100) + 100) % 100
       >= sampling_percent then
      fallback := coalesce(fallback, 'sampled_out');
      continue;
    end if;

    insert into public.organization_pulse_events (
      organization_id, prompt_id, user_id, context_key, session_key
    ) values (
      org, candidate.id, actor, screen_key || ':' || p_session_key::text, p_session_key
    )
    on conflict (prompt_id, user_id, context_key) do nothing
    returning * into event_row;
    if not found then
      return pg_catalog.jsonb_build_object('eligible', false, 'reason', 'session_already_used');
    end if;
    return pg_catalog.jsonb_build_object(
      'eligible', true,
      'eventId', event_row.id,
      'promptId', candidate.id,
      'question', candidate.question,
      'options', candidate.options,
      'contextKey', screen_key
    );
  end loop;

  return pg_catalog.jsonb_build_object('eligible', false, 'reason', coalesce(fallback, 'no_matching_prompt'));
end;
end;
$function$;

-- private.enqueue_notification_deliveries
create or replace function private.enqueue_notification_deliveries()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  prefs jsonb;
  pref_value jsonb;
  delivery_kind text := case when new.kind = 'general' then private.general_notice_outbound_topic(new.copy_key) else new.kind end;
  outbound_on boolean;
  recent_hour integer;
  recent_day integer;
  recent_week integer := 0;
  org_today integer;
  limit_reason text;
  transactional_receipt boolean := new.kind = 'workload' and new.workload_event = 'receipt';
  notification_org uuid;
  max_per_recipient_hour integer;
  max_per_recipient_day integer;
  max_per_recipient_week integer;
  max_org_day integer;
begin
  -- Only a receipt created/locked by this very transaction can suppress task
  -- transport. A caller-set GUC alone, an old receipt, or another backend's
  -- pending receipt grants nothing. In-app notifications and audit still run.
  if new.kind='tasks' and exists(
    select 1 from public.organization_automation_effects e
    join public.organization_automation_runs r on r.id=e.run_id and r.organization_id=e.organization_id and r.status='in_progress'
    join public.organization_automation_definitions d on d.id=e.definition_id and d.schema_version=2
    where e.id::text=current_setting('app.automation_task_receipt',true)
    and e.status='pending' and e.mutation_xid=pg_current_xact_id()
    and e.action_kind in ('create_standard_task','assign_task','raise_task_priority')
    and (d.version=r.definition_version or e.rollback_target is not null)
  ) then return new; end if;
  if delivery_kind is null or delivery_kind not in (
    'deadlines', 'cases', 'forms', 'votes', 'events', 'tasks',
    'appointments', 'workload', 'dues', 'messages'
  ) then
    return new;
  end if;
  if exists (
    select 1 from private.member_stress_ledger l
    where l.user_id = new.user_id
  ) then
    return new;
  end if;
  begin
    select controls.outbound_enabled into outbound_on
    from private.notification_controls controls where controls.id;
    if not coalesce(outbound_on, false) then return new; end if;
    select p.notification_prefs into prefs
    from public.member_profiles p where p.id = new.user_id;
    pref_value := prefs -> delivery_kind;
    -- The recipient's active primary chapter is the durable tenant for this
    -- legacy notification row, which itself has no organization_id column.
    select c.organization_id into notification_org
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id
    join public.member_chapter_memberships cm
      on cm.chapter_id = c.id and cm.user_id = p.id and cm.status = 'active'
    join public.organization_memberships om
      on om.organization_id = c.organization_id and om.user_id = p.id and om.status = 'active'
    where p.id = new.user_id;
    if new.kind = 'general' and new.copy_key in ('member_qa.official_reply','digital_action.published') then
      notification_org := new.organization_id;
    end if;
    max_per_recipient_hour := private.organization_limit(notification_org, 'limits.notifications.member_hourly');
    max_per_recipient_day := private.organization_limit(notification_org, 'limits.notifications.member_daily');
    max_per_recipient_week := private.organization_limit(notification_org, 'limits.notifications.member_weekly_nudges');
    max_org_day := private.organization_limit(notification_org, 'limits.notifications.organization_daily');
    if pref_value = 'false'::jsonb then return new; end if;

    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('member_notification_rate:' || new.user_id::text, 0)
    );
    select pg_catalog.count(*) into recent_hour
    from public.member_notification_deliveries d
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '1 hour';
    select pg_catalog.count(*) into recent_day
    from public.member_notification_deliveries d
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '24 hours';
    if delivery_kind not in ('deadlines', 'cases') and not transactional_receipt then
      select pg_catalog.count(*) into recent_week
      from public.member_notification_deliveries d
      join public.member_notifications n2 on n2.id = d.notification_id
      where d.user_id = new.user_id
        and d.channel = 'email'
        and d.status <> 'skipped'
        and d.created_at > pg_catalog.now() - interval '7 days'
        and coalesce(case when n2.kind = 'general' then private.general_notice_outbound_topic(n2.copy_key) end, n2.kind)
          not in ('deadlines', 'cases')
        and not (
          n2.kind = 'workload' and n2.workload_event = 'receipt'
      );
    end if;
    -- Serialize the organization total across counter shards. Every enqueue
    -- takes the member lock first, then this tenant lock, in the same order.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'organization_notification_rate:' || coalesce(notification_org::text, 'legacy'), 0
      )
    );
    select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
    from private.notification_outbound_counters c
    -- The operator's bucket, read and written on one day.
    where c.day = (select private.eastern_day()) and notification_org is null; -- fixed-zone: the platform's own cap for mail with no organization is the operator's (contract, platform operator screens)
    if notification_org is not null then
      select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
      from private.organization_notification_outbound_counters c
      -- An organization's bucket is its own day, read and written alike (#9446).
      where c.organization_id = notification_org and c.day = (select private.local_day(private.record_time_zone(notification_org, null, null)));
    end if;
    if recent_hour >= max_per_recipient_hour then
      limit_reason := 'rate limited: recipient hour';
    elsif recent_day >= max_per_recipient_day then
      limit_reason := 'rate limited: recipient day';
    elsif delivery_kind not in ('deadlines', 'cases') and not transactional_receipt
      and recent_week >= max_per_recipient_week then
      limit_reason := 'rate limited: weekly nudge cap';
    elsif org_today >= max_org_day then
      limit_reason := 'rate limited: org day';
    end if;
    if limit_reason is not null then
      insert into public.member_notification_deliveries (
        notification_id, user_id, channel, status, last_error
      ) values (
        new.id, new.user_id, case when new.kind = 'general' and new.copy_key in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published') then 'push' else 'email' end, 'skipped', limit_reason
      ) on conflict (notification_id, channel) do nothing;
      return new;
    end if;
    if notification_org is null then
      insert into private.notification_outbound_counters (day, shard, enqueued)
      -- The operator's bucket, read and written on one day.
      values ((select private.eastern_day()), (pg_catalog.pg_backend_pid() % 16)::smallint, 1) -- fixed-zone: the platform's own cap for mail with no organization is the operator's (contract, platform operator screens)
      on conflict (day, shard) do update
        set enqueued = private.notification_outbound_counters.enqueued + 1;
    else
      insert into private.organization_notification_outbound_counters
        (organization_id, day, shard, enqueued)
      -- An organization's bucket is its own day, read and written alike (#9446).
      values (notification_org, (select private.local_day(private.record_time_zone(notification_org, null, null))), (pg_catalog.pg_backend_pid() % 16)::smallint, 1)
      on conflict (organization_id, day, shard) do update
        set enqueued = private.organization_notification_outbound_counters.enqueued + 1;
    end if;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel
    )
    select new.id, new.user_id, 'email'
    where not (new.kind = 'general' and coalesce(new.copy_key, '') in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published'))
    on conflict (notification_id, channel) do nothing;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel
    )
    select new.id, new.user_id, 'push'
    where exists (
      select 1 from public.member_push_subscriptions s
      where s.user_id = new.user_id
    ) or exists (
      select 1 from public.member_native_push_installations i
      where i.user_id = new.user_id
    )
    on conflict (notification_id, channel) do nothing;
  exception
    when query_canceled then
      raise warning 'enqueue_notification_deliveries cancelled for notification %', new.id;
    when others then
      raise warning 'enqueue_notification_deliveries failed for notification %: % (%)',
        new.id, sqlerrm, sqlstate;
  end;
  return new;
end;
end;
$function$;

-- private.case_deadline_notice_sweep: the sweep, given the local hour it may start at
create function private.case_deadline_notice_sweep(p_local_hour integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  r record;
begin
  for r in
    select c.id, c.user_id, (c.deadline - private.local_day(c.time_zone, pg_catalog.now())) as days_left
    from public.member_cases c
    where c.status = 'active' and c.learning_undone_at is null
      and c.deadline is not null
      -- An outer range a day wider than any zone keeps the deadline index.
      and c.deadline between (pg_catalog.now() at time zone 'UTC')::date - 1 and (pg_catalog.now() at time zone 'UTC')::date + 8 -- utc-day: outer index bound only, a day wider than any zone
      -- From the job a notice goes in the first quarter hour of its
      -- recipient's own morning, one run a day. A deadline set or changed
      -- after it waits for the next morning.
      and (p_local_hour is null or pg_catalog.date_bin('15 minutes', pg_catalog.now() at time zone private.person_time_zone(c.user_id), timestamp '2000-01-01')::time = pg_catalog.make_time(p_local_hour, 0, 0))
      and (c.deadline - private.local_day(c.time_zone, pg_catalog.now())) between 0 and 7
      and (
        ((c.deadline - private.local_day(c.time_zone, pg_catalog.now())) <= 1 and c.deadline_notice_1_sent_at is null)
        or ((c.deadline - private.local_day(c.time_zone, pg_catalog.now())) between 2 and 3 and c.deadline_notice_3_sent_at is null)
        or ((c.deadline - private.local_day(c.time_zone, pg_catalog.now())) between 4 and 7 and c.deadline_notice_7_sent_at is null)
      )
    for update skip locked
  loop
    if r.days_left <= 1 then
      update public.member_cases
        set deadline_notice_1_sent_at = now(),
            deadline_notice_3_sent_at = coalesce(deadline_notice_3_sent_at, now()),
            deadline_notice_7_sent_at = coalesce(deadline_notice_7_sent_at, now())
        where id = r.id;
      perform private.notify_member(
        r.user_id,
        case when r.days_left <= 0 then 'deadline.case.today' else 'deadline.case.tomorrow' end,
        '{}'::jsonb, 'deadlines');
    elsif r.days_left <= 3 then
      update public.member_cases
        set deadline_notice_3_sent_at = now(),
            deadline_notice_7_sent_at = coalesce(deadline_notice_7_sent_at, now())
        where id = r.id;
      perform private.notify_member(
        r.user_id, 'deadline.case.days',
        pg_catalog.jsonb_build_object('days', r.days_left::text), 'deadlines');
    else
      update public.member_cases
        set deadline_notice_7_sent_at = now()
        where id = r.id;
      perform private.notify_member(
        r.user_id, 'deadline.case.days',
        pg_catalog.jsonb_build_object('days', r.days_left::text), 'deadlines');
    end if;
  end loop;
  begin
    perform private.staff_deadline_notice_sweep(p_local_hour);
  exception
    when query_canceled then
      raise;
    when others then
      raise warning 'staff_deadline_notice_sweep failed: % (%)', sqlerrm, sqlstate;
  end;
end;
end;
$function$;
revoke all on function private.case_deadline_notice_sweep(integer) from public, anon, authenticated, service_role;

-- Every notice that is due, whatever the hour, for a direct call.
create or replace function private.case_deadline_notice_sweep()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.case_deadline_notice_sweep(null::integer);
end;
$function$;

-- private.staff_deadline_notice_sweep: the sweep, given the local hour it may start at
create function private.staff_deadline_notice_sweep(p_local_hour integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deadline record;
  v_today date;
  v_recipient uuid;
  v_cover uuid;
  v_sent integer;
  v_read integer;
  v_batch_rows integer;
  v_batch_size integer;
  v_max_rows integer;
  v_after_due date;
  v_after_source text;
  v_after_id uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- Only the clean-up of old marks and the outer bound on a case's
  -- deadline read one day for everyone; their margins (a week, two days)
  -- cover every zone's day, which is never more than one day from it.
  v_today := (pg_catalog.now() at time zone 'America/New_York')::date; -- fixed-zone: clean-up horizon and outer index bound only, with margins past any zone's day
  v_sent := 0;
  v_read := 0;
  -- The case-graph lock is held for this transaction, so one run reads at
  -- most v_max_rows due deadlines in keyset batches. Only work that is due
  -- (inside the organization's window and not yet announced at today's
  -- stage) is read; switched-off organizations never enter the scan. Nearer
  -- deadlines come first and the remainder is reached on the next run.
  v_batch_size := 100;
  v_max_rows := 500;
  v_after_due := '-infinity'::date;
  v_after_source := '';
  v_after_id := '00000000-0000-0000-0000-000000000000'::uuid;
  delete from private.staff_deadline_notice_marks mark
   where mark.due_on < v_today - 7;
  loop
    v_batch_rows := 0;
    for v_deadline in
      select candidate.source, candidate.deadline_id, candidate.case_id,
             candidate.organization_id, candidate.owner_id,
             candidate.steward_user_id, candidate.coordinator_user_id,
             candidate.due_on, stage.days, stage.stage
        from (
          select 'member_case'::text as source, c.id as deadline_id, c.id as case_id,
                 c.organization_id, c.user_id as owner_id,
                 c.steward_user_id, c.coordinator_user_id, c.deadline as due_on,
                 private.local_day(c.time_zone, pg_catalog.now()) as today, c.time_zone
            from public.member_cases c
           where c.status = 'active'
             -- A constant range keeps the (status, deadline) index (#9678
             -- round 1); the day in the case's own zone decides.
             and c.deadline between v_today - 2 and v_today + 32
             and c.deadline between private.local_day(c.time_zone, pg_catalog.now()) and private.local_day(c.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
          union all
          select 'casework_deadline', d.id, c.id,
                 c.organization_id, c.user_id,
                 c.steward_user_id, c.coordinator_user_id, private.local_day(d.time_zone, d.due_at),
                 private.local_day(d.time_zone, pg_catalog.now()), d.time_zone
            from public.casework_deadlines d
            join public.member_cases c on c.id = d.case_id and c.organization_id = d.organization_id
           where d.status in ('active', 'extended')
             and c.status = 'active'
             -- A wide window on the moment keeps the index; the day in the
             -- deadline's own zone decides.
             and d.due_at >= pg_catalog.now() - interval '2 days'
             and d.due_at < pg_catalog.now() + interval '33 days'
             and private.local_day(d.time_zone, d.due_at) between private.local_day(d.time_zone, pg_catalog.now()) and private.local_day(d.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
          union all
          -- #14674: an open information request to the employer, due on a day
          -- of its own zone; the same window, stages and notice copy.
          select 'information_request', r.id, c.id,
                 c.organization_id, c.user_id,
                 c.steward_user_id, c.coordinator_user_id, r.due_on,
                 private.local_day(r.time_zone, pg_catalog.now()), r.time_zone
            from public.casework_information_requests r
            join public.member_cases c on c.id = r.case_id and c.organization_id = r.organization_id
           where r.status = 'open'
             and c.status = 'active'
             -- A constant range keeps the (organization, chapter, status,
             -- due_on) index; the day in the request's own zone decides.
             and r.due_on between v_today - 2 and v_today + 32
             and r.due_on between private.local_day(r.time_zone, pg_catalog.now()) and private.local_day(r.time_zone, pg_catalog.now()) + 30
             and (c.steward_user_id is not null or c.coordinator_user_id is not null)
             and private.organization_feature_enabled(c.organization_id, 'features.notifications.steward_deadline_reminders')
        ) candidate
        cross join lateral (
          select candidate.due_on - candidate.today as days,
                 (case
                    when candidate.due_on - candidate.today <= 0 then 3
                    when candidate.due_on - candidate.today = 1 then 2
                    when candidate.due_on - candidate.today <= least(greatest(coalesce(private.organization_limit(
                      candidate.organization_id, 'limits.notifications.steward_deadline_reminder_days'), 3), 1), 30) then 1
                  end)::smallint as stage
        ) stage
       where stage.stage is not null
         -- One mark serves the steward and the coordinator, so from the job a
         -- staff notice waits for the morning on the deadline's own clock.
         and (p_local_hour is null or pg_catalog.date_bin('15 minutes', pg_catalog.now() at time zone candidate.time_zone, timestamp '2000-01-01')::time = pg_catalog.make_time(p_local_hour, 0, 0))
         and (candidate.due_on, candidate.source, candidate.deadline_id)
             > (v_after_due, v_after_source, v_after_id)
         and not exists (
           select 1 from private.staff_deadline_notice_marks mark
            where mark.source = candidate.source
              and mark.deadline_id = candidate.deadline_id
              and mark.due_on = candidate.due_on
              and mark.eastern_day
              and mark.stage >= stage.stage
         )
       order by candidate.due_on, candidate.source, candidate.deadline_id
       limit least(v_batch_size, v_max_rows - v_read)
    loop
      v_batch_rows := v_batch_rows + 1;
      v_read := v_read + 1;
      v_after_due := v_deadline.due_on;
      v_after_source := v_deadline.source;
      v_after_id := v_deadline.deadline_id;
      insert into private.staff_deadline_notice_marks as mark (source, deadline_id, due_on, stage, marked_at, eastern_day)
      values (v_deadline.source, v_deadline.deadline_id, v_deadline.due_on, v_deadline.stage, pg_catalog.clock_timestamp(), true)
      on conflict (source, deadline_id, due_on) do update
        set stage = excluded.stage, marked_at = pg_catalog.clock_timestamp(), eastern_day = true
        where not mark.eastern_day or mark.stage < excluded.stage;
      if not found then
        continue;
      end if;
      v_cover := private.steward_away_deadline_cover(v_deadline.case_id);
      for v_recipient in
        select distinct assignee.user_id
          from (values (coalesce(v_cover,v_deadline.steward_user_id)), (v_deadline.coordinator_user_id)) as assignee(user_id)
         where assignee.user_id is not null
           -- The case owner already gets the member deadline notice.
           and not (v_deadline.source = 'member_case' and assignee.user_id = v_deadline.owner_id)
      loop
        if v_recipient = v_cover or private.casework_reminder_owner_can_read(v_recipient, v_deadline.case_id) then
          perform private.notify_member(
            v_recipient,
            case v_deadline.stage when 3 then 'deadline.staff.today' when 2 then 'deadline.staff.tomorrow' else 'deadline.staff.days' end,
            case when v_deadline.stage = 1 then pg_catalog.jsonb_build_object('days', v_deadline.days::text) else '{}'::jsonb end,
            'deadlines');
          v_sent := v_sent + 1;
        end if;
      end loop;
    end loop;
    exit when v_batch_rows < v_batch_size or v_read >= v_max_rows;
  end loop;
  return v_sent;
end;
$function$;
revoke all on function private.staff_deadline_notice_sweep(integer) from public, anon, authenticated, service_role;

create or replace function private.staff_deadline_notice_sweep()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  return private.staff_deadline_notice_sweep(null::integer);
end;
$function$;

-- The jobs run so every zone's 9 AM is reached, from UTC+14 to UTC-12, at the
-- minutes they had: the usage digest all day, the issue digest on Sunday,
-- Monday and Tuesday UTC (every zone's Monday). Each organization's own clock
-- and visit marks decide what a run does.
do $block$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then return; end if;
  if coalesce(pg_catalog.current_setting('cron.database_name', true), 'postgres') <> pg_catalog.current_database() then return; end if;
  execute 'create extension if not exists pg_cron';
  perform cron.unschedule(jobid) from cron.job where jobname = 'analytics-usage-digest';
  perform cron.schedule('analytics-usage-digest', '7-47/20 * * * *', 'select private.generate_analytics_usage_digests(pg_catalog.now(), 200, false)');
  perform cron.unschedule(jobid) from cron.job where jobname = 'issue-intelligence-weekly-digest';
  perform cron.schedule('issue-intelligence-weekly-digest', '8-58/10 * * * 0,1,2', 'select private.generate_issue_intelligence_weekly_digests(pg_catalog.now(), 200, false)');
end;
$block$;

-- The deadline job runs every quarter hour, the step every zone's offset
-- falls on, and hands the sweeps the hour a local morning starts.
do $job$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then return; end if;
  if coalesce(pg_catalog.current_setting('cron.database_name', true), 'postgres') <> pg_catalog.current_database() then return; end if;
  execute 'create extension if not exists pg_cron';
  perform cron.unschedule(jobid) from cron.job where jobname = 'deadline-notices-tick';
  perform cron.schedule('deadline-notices-tick', '5-50/15 * * * *', 'select private.case_deadline_notice_sweep(8)');
end;
$job$;


-- ===== Published figures =====

create table private.report_clock_changes (
  organization_id uuid not null references public.organizations(id) on update cascade on delete cascade,
  -- Null for the organization's own reports. A chapter with no row of its own follows the organization's.
  chapter_id text,
  -- The Monday the clock takes effect, and the instant that Monday begins on the clock before it.
  starts_on date not null check (pg_catalog.date_part('isodow', starts_on) = 1),
  starts_at timestamptz not null,
  time_zone text not null check (pg_catalog.char_length(time_zone) between 1 and 64),
  recorded_at timestamptz not null default pg_catalog.now(),
  constraint report_clock_changes_one_a_week unique nulls not distinct (organization_id, chapter_id, starts_on),
  foreign key (organization_id, chapter_id) references public.chapters(organization_id, id) on update cascade on delete cascade
);
create index report_clock_changes_in_force on private.report_clock_changes (organization_id, chapter_id, starts_at desc);
alter table private.report_clock_changes enable row level security;
alter table private.report_clock_changes force row level security;
revoke all on private.report_clock_changes from public, anon, authenticated, service_role;
comment on table private.report_clock_changes is
  'From which Monday a group''s published figures use a new time zone (#9446). Written ahead by private.record_report_clocks, never rewritten once begun. No member data.';
create trigger a00_case_graph_lock before insert or update or delete on private.report_clock_changes
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.report_clock_changes
for each row execute function private.lock_case_graph_row_keys('', '');

-- The report day an instant falls on: one day for every instant, whatever changes.
create function private.report_day(p_organization_id uuid, p_chapter_id text, p_at timestamptz)
returns date language sql stable set search_path = '' as $function$
  select coalesce(
    (select greatest(private.local_day(change.time_zone, p_at), change.starts_on)
       from private.report_clock_changes change
      where change.organization_id = p_organization_id and change.starts_at <= p_at
        and (change.chapter_id is null or change.chapter_id = p_chapter_id)
      order by change.chapter_id nulls last, change.starts_at desc limit 1),
    private.local_day('America/New_York', p_at)); -- fixed-zone: the published calendar of a group with no recorded change
$function$;

-- The instant a report day begins. The first day of a new clock begins when the old clock's week ended.
create function private.report_day_start(p_organization_id uuid, p_chapter_id text, p_day date)
returns timestamptz language sql stable set search_path = '' as $function$
  select coalesce(
    (select case when change.starts_on = p_day then change.starts_at else private.local_day_start(change.time_zone, p_day) end
       from private.report_clock_changes change
      where change.organization_id = p_organization_id and change.starts_on <= p_day
        and (change.chapter_id is null or change.chapter_id = p_chapter_id)
      order by change.chapter_id nulls last, change.starts_at desc limit 1),
    private.local_day_start('America/New_York', p_day)); -- fixed-zone: the published calendar of a group with no recorded change
$function$;

-- Record every group whose clock is no longer the one its reports are headed
-- for. A change noted in the same week replaces one that has not begun.
create function private.record_report_clocks(p_now timestamptz default pg_catalog.now())
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  grp record; headed text; actual text; monday date; begins timestamptz; written integer;
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  written := 0;
  for grp in
    select o.id as organization_id, null::text as chapter_id from public.organizations o
    union all
    select c.organization_id, c.id from public.chapters c where c.organization_id is not null
    order by organization_id, chapter_id nulls first
  loop
    actual := private.group_time_zone(grp.organization_id, grp.chapter_id, null);
    headed := coalesce((select change.time_zone from private.report_clock_changes change
      where change.organization_id = grp.organization_id and (change.chapter_id is null or change.chapter_id = grp.chapter_id)
      order by change.chapter_id nulls last, change.starts_at desc limit 1), 'America/New_York'); -- fixed-zone: the published calendar of a group with no recorded change
    continue when actual = headed;
    monday := (pg_catalog.date_trunc('week', private.report_day(grp.organization_id, grp.chapter_id, p_now)::timestamp) + interval '7 days')::date;
    -- Midnight on the clock in force until then, so a row not yet begun is left out.
    begins := coalesce((select private.local_day_start(change.time_zone, monday) from private.report_clock_changes change
      where change.organization_id = grp.organization_id and (change.chapter_id is null or change.chapter_id = grp.chapter_id)
        and change.starts_at <= p_now
      order by change.chapter_id nulls last, change.starts_at desc limit 1),
      private.local_day_start('America/New_York', monday)); -- fixed-zone: the published calendar of a group with no recorded change
    insert into private.report_clock_changes as change (organization_id, chapter_id, starts_on, starts_at, time_zone)
    values (grp.organization_id, grp.chapter_id, monday, begins, actual)
    on conflict on constraint report_clock_changes_one_a_week do update
      set time_zone = excluded.time_zone, recorded_at = pg_catalog.now() where change.starts_at > p_now;
    written := written + 1;
  end loop;
  return written;
end;
$function$;
revoke all on function private.report_day(uuid, text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.report_day_start(uuid, text, date) from public, anon, authenticated, service_role;
revoke all on function private.record_report_clocks(timestamptz) from public, anon, authenticated, service_role;

-- Every body below restates the one Main holds; refuse any other.
do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.issue_intelligence_family_signal(uuid,text,timestamp with time zone,integer)'::pg_catalog.regprocedure) is distinct from '07cbac130edaabdeb382f4e20928917b' then
    raise exception 'unreviewed predecessor: private.issue_intelligence_family_signal(uuid,text,timestamp with time zone,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_connection_previous_quarter()'::pg_catalog.regprocedure) is distinct from '432111d4f3435cdf66ef6b03e6011a29' then
    raise exception 'unreviewed predecessor: private.chapter_connection_previous_quarter()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_connection_workspace(uuid,text,boolean)'::pg_catalog.regprocedure) is distinct from 'd08a444a74d31af5e22a934153d61348' then
    raise exception 'unreviewed predecessor: private.chapter_connection_workspace(uuid,text,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.pulse_casework_rows(uuid,text)'::pg_catalog.regprocedure) is distinct from '934e237010d4561eb7dfc1dda32abfee' then
    raise exception 'unreviewed predecessor: private.pulse_casework_rows(uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.pulse_chart_values(jsonb,text,text)'::pg_catalog.regprocedure) is distinct from 'c9f29771f30e3d635c388788da8cf964' then
    raise exception 'unreviewed predecessor: private.pulse_chart_values(jsonb,text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.pulse_days_to_resolve_owners(uuid,text,date[])'::pg_catalog.regprocedure) is distinct from '1084e59ac29492c87b958615772c670b' then
    raise exception 'unreviewed predecessor: private.pulse_days_to_resolve_owners(uuid,text,date[])' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.quarterly_survey_gate_state(uuid)'::pg_catalog.regprocedure) is distinct from 'fd19315b0452c95f57558831dcd9c64d' then
    raise exception 'unreviewed predecessor: private.quarterly_survey_gate_state(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.take_pulse_weekly_snapshots(timestamp with time zone)'::pg_catalog.regprocedure) is distinct from '516f83289482c5be02e4c104c7abe542' then
    raise exception 'unreviewed predecessor: private.take_pulse_weekly_snapshots(timestamp with time zone)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.freeze_chapter_connection_issue_aggregates(text,text)'::pg_catalog.regprocedure) is distinct from '9d08c81223c47ca202fbb4862d9a4145' then
    raise exception 'unreviewed predecessor: public.freeze_chapter_connection_issue_aggregates(text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_chapter_standing()'::pg_catalog.regprocedure) is distinct from '00f892190317562bf14b2a77a05208a2' then
    raise exception 'unreviewed predecessor: public.get_chapter_standing()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_member_engagement_snapshot()'::pg_catalog.regprocedure) is distinct from '179e128d6c2f981c6fea203421823475' then
    raise exception 'unreviewed predecessor: public.get_member_engagement_snapshot()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_member_union_statistics()'::pg_catalog.regprocedure) is distinct from '1454ecafb30aac1bac1788ccafa0c2ec' then
    raise exception 'unreviewed predecessor: public.get_member_union_statistics()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_pulse_casework(text)'::pg_catalog.regprocedure) is distinct from '451278bc1e1ea4c6bb6842ed8760b7a1' then
    raise exception 'unreviewed predecessor: public.get_pulse_casework(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_pulse_days_to_resolve(text)'::pg_catalog.regprocedure) is distinct from '2bfff065ec1002f611ac83fa94067121' then
    raise exception 'unreviewed predecessor: public.get_pulse_days_to_resolve(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_pulse_history(text,integer)'::pg_catalog.regprocedure) is distinct from 'e8ca55f06ab037ecf34ba4b61c409b48' then
    raise exception 'unreviewed predecessor: public.get_pulse_history(text,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_pulse_open_overdue(text)'::pg_catalog.regprocedure) is distinct from 'c180c269eec683b87004e04ec76b6a5d' then
    raise exception 'unreviewed predecessor: public.get_pulse_open_overdue(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_pulse_resolution_rate(text)'::pg_catalog.regprocedure) is distinct from 'b1ee2298b6601f8a26f919fbdb4aef3a' then
    raise exception 'unreviewed predecessor: public.get_pulse_resolution_rate(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.set_chapter_connection_source_tags(text,text,text,uuid,text[])'::pg_catalog.regprocedure) is distinct from '1e4a96b9432f7b0d19430f98b0ca6431' then
    raise exception 'unreviewed predecessor: public.set_chapter_connection_source_tags(text,text,text,uuid,text[])' using errcode = '55000';
  end if;
end;
$preflight$;

-- public.get_pulse_casework
create or replace function public.get_pulse_casework(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', private.report_day(org, chapter, pg_catalog.now())::timestamp)::date;
  week_start date;
  opened_people jsonb; resolved_people jsonb;
  cohort_people jsonb; finished_people jsonb; active_people jsonb; closed_people jsonb;
  safe boolean; every_week boolean := true; status_safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  -- #12684: the organization's floor in force keys each stored week, so a
  -- floor change, either way, recomputes the week under the live guard.
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  -- Tooling ledger 1489: every completed week, the latest one too, is stored
  -- on its first served read. A case's history time is clock_timestamp() at
  -- the write (casework_record_versions.at), taken after the writer holds the
  -- case-graph lock this read waits on, so no write can land in a week after
  -- a read has served it.
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= week_start and s.intake_on < week_start + 7), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on >= week_start and s.resolved_on < week_start + 7), '[]'::jsonb)
    into opened_people, resolved_people
    from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date) where s.trusted;
    safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(opened_people, resolved_people), 'casework:' || week_start::text);
    -- #12684: each week's own live guard still runs, stored or not, and the
    -- eight-weeks status is released only when every week's partition would
    -- release that week now, as before (#13554 r4o1): a member removed after
    -- their week was stored withholds the status, not just the live week.
    every_week := every_week and safe;
    -- A completed week this reader was already shown is served as frozen.
    figure := (select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'casework' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);
    if figure is null then
    figure := pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when safe then 'ready' else 'withheld' end,
      'opened', case when safe then pg_catalog.jsonb_array_length(opened_people) end,
      'resolved', case when safe then pg_catalog.jsonb_array_length(resolved_people) end);
    -- Stored for this reader the first time it is served, under the floor in
    -- force; the first committed read wins, and every later read under that
    -- floor serves the stored week.
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'casework', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'casework' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    -- A week served withheld, frozen or live, also withholds the status.
    every_week := every_week and figure->>'state' = 'ready';
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.resolved_on >= this_week - 56 and s.resolved_on < this_week), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week and s.is_open), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.intake_on >= this_week - 56 and s.intake_on < this_week and not s.is_open), '[]'::jsonb)
  into cohort_people, finished_people, active_people, closed_people
  from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
  where s.trusted;
  status_safe := false;
  if every_week then status_safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(cohort_people, finished_people, active_people, closed_people),
    'casework-status:' || this_week::text); end if;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks,
    'status', pg_catalog.jsonb_build_object(
      'state', case when not status_safe then 'withheld'
        when pg_catalog.jsonb_array_length(cohort_people) = 0 and pg_catalog.jsonb_array_length(finished_people) = 0 then 'no_eligible_records' else 'ready' end,
      'cohortStart', this_week - 56,
      'opened', case when status_safe then pg_catalog.jsonb_array_length(cohort_people) end,
      'resolvedInWeeks', case when status_safe then pg_catalog.jsonb_array_length(finished_people) end,
      'open', case when status_safe then pg_catalog.jsonb_array_length(active_people) end,
      'resolved', case when status_safe then pg_catalog.jsonb_array_length(closed_people) end),
    'tags', pg_catalog.jsonb_build_object('state','unavailable','reason','no_approved_taxonomy'));
end;
end;
$function$;

-- public.get_pulse_days_to_resolve
create or replace function public.get_pulse_days_to_resolve(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', private.report_day(org, chapter, pg_catalog.now())::timestamp)::date;
  week_start date;
  quick jsonb; middle jsonb; slow jsonb; cases bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb := '[]'::jsonb; scoped date[] := '{}'::date[]; pending date[];
  figure jsonb; floor_value integer;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- #12684: the organization's floor in force keys each stored week, so a
  -- floor change, either way, recomputes the week under the live guard.
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  -- Tooling ledger 1489: every completed week, the latest one too, is stored
  -- on its first served read. A case's history time is clock_timestamp() at
  -- the write (casework_record_versions.at), taken after the writer holds the
  -- case-graph lock this read waits on, so no write can land in a week after
  -- a read has served it.
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    -- #12684: a completed week this reader was already shown is served as frozen.
    figure := (select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'days-to-resolve' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);
    if figure is null then
    -- LEDGER-1664: one snapshot of the readable owners, taken the first time a
    -- week needs it, for this week and every later week of this read not stored.
    if not (week_start = any(scoped)) then
      pending := array(select this_week - 7 * later from pg_catalog.generate_series(ago, 1, -1) later
        where later = ago or (not ((this_week - 7 * later) = any(scoped)) and not exists(select 1 from private.pulse_casework_frozen_weeks f
          where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
            and f.chart = 'days-to-resolve' and f.week_starts_on = this_week - 7 * later and f.anonymity_floor = floor_value)));
      select scope || coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(o)), '[]'::jsonb)
      into scope from private.pulse_days_to_resolve_owners(org, chapter, pending) o;
      scoped := scoped || pending;
    end if;
    select coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = 1), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = 2), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(distinct s.person::text) filter (where s.band = 3), '[]'::jsonb),
      pg_catalog.count(*)
    into quick, middle, slow, cases
    from pg_catalog.jsonb_to_recordset(scope) as s(week_starts_on date, band integer, person uuid)
    where s.week_starts_on = week_start;
    if cases = 0 then safe := true; else safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(quick, middle, slow), 'days-to-resolve:' || week_start::text); end if;
    figure := pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cases = 0 then 'no_eligible_records' else 'ready' end,
      'under30', case when safe and cases > 0 then pg_catalog.jsonb_array_length(quick) end,
      'from30to60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(middle) end,
      'over60', case when safe and cases > 0 then pg_catalog.jsonb_array_length(slow) end);
    -- Stored for this reader the first time it is served, under the floor in
    -- force; the first committed read wins, and every later read under that
    -- floor serves the stored week.
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'days-to-resolve', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'days-to-resolve' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_resolution_rate
create or replace function public.get_pulse_resolution_rate(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  this_week date := pg_catalog.date_trunc('week', private.report_day(org, chapter, pg_catalog.now())::timestamp)::date;
  week_start date;
  due_people jsonb; ontime_people jsonb; cohort bigint; resolved bigint;
  safe boolean;
  weeks jsonb := '[]'::jsonb; scope jsonb; figure jsonb; floor_value integer;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One snapshot of the readable rows for every week (no temporary table).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r)), '[]'::jsonb)
  into scope from private.pulse_casework_rows(org, chapter) r;
  -- #12684: the organization's floor in force keys each stored week, so a
  -- floor change, either way, recomputes the week under the live guard.
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  -- Tooling ledger 1489: every completed week, the latest one too, is stored
  -- on its first served read. A case's history time is clock_timestamp() at
  -- the write (casework_record_versions.at), taken after the writer holds the
  -- case-graph lock this read waits on, so no write can land in a week after
  -- a read has served it.
  for ago in reverse 8..1 loop
    week_start := this_week - 7 * ago;
    -- #12684: a completed week this reader was already shown is served as frozen.
    figure := (select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'resolution-rate' and f.week_starts_on = week_start and f.anonymity_floor = floor_value);
    if figure is null then
    select coalesce(pg_catalog.jsonb_agg(m.person), '[]'::jsonb),
      coalesce(pg_catalog.jsonb_agg(m.person) filter (where m.on_time), '[]'::jsonb),
      pg_catalog.count(*), pg_catalog.count(*) filter (where m.on_time)
    into due_people, ontime_people, cohort, resolved
    from (
      select s.person::text as person,
        pg_catalog.bool_and(s.resolved_on is not null and s.resolved_on <= s.intake_on + 60) as on_time
      from pg_catalog.jsonb_to_recordset(scope) as s(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date)
      where s.trusted and s.intake_on + 60 >= week_start and s.intake_on + 60 < week_start + 7
      group by s.person
    ) m;
    if cohort = 0 then safe := true; else safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(due_people, ontime_people), 'resolution-rate:' || week_start::text); end if;
    figure := pg_catalog.jsonb_build_object('weekStart', week_start,
      'state', case when not safe then 'withheld' when cohort = 0 then 'no_eligible_records' else 'ready' end,
      'cohort', case when safe and cohort > 0 then cohort end,
      'resolved', case when safe and cohort > 0 then resolved end,
      'percentage', case when safe and cohort > 0 then pg_catalog.round(100.0 * resolved / cohort, 1) end);
    -- Stored for this reader the first time it is served, under the floor in
    -- force; the first committed read wins, and every later read under that
    -- floor serves the stored week.
      insert into private.pulse_casework_frozen_weeks (organization_id, chapter_id, reader_id, chart, week_starts_on, anonymity_floor, state, figure)
      values (org, chapter, (select auth.uid()), 'resolution-rate', week_start, floor_value, figure ->> 'state', figure)
      on conflict on constraint pulse_casework_frozen_weeks_pkey do nothing;
      figure := coalesce((select f.figure from private.pulse_casework_frozen_weeks f
      where f.organization_id = org and f.chapter_id = chapter and f.reader_id = (select auth.uid())
        and f.chart = 'resolution-rate' and f.week_starts_on = week_start and f.anonymity_floor = floor_value), figure);
    end if;
    weeks := weeks || pg_catalog.jsonb_build_array(figure);
  end loop;
  return pg_catalog.jsonb_build_object('state','ready','counts','members','days',60,'weeks',weeks);
end;
end;
$function$;

-- public.get_pulse_open_overdue
create or replace function public.get_pulse_open_overdue(p_chapter_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid := private.current_member_organization();
  chapter text := p_chapter_id;
  month_start date := pg_catalog.date_trunc('month', private.report_day(org, chapter, pg_catalog.now())::timestamp)::date;
  open_people jsonb; overdue_people jsonb; resolved_people jsonb;
  safe boolean;
begin
  if not private.mfa_satisfied() or not private.pulse_casework_allowed(org, chapter) then return pg_catalog.jsonb_build_object('state','unavailable'); end if;
  if not private.pulse_casework_procedure(org, chapter) then
    return pg_catalog.jsonb_build_object('state','unavailable','reason','no_grievance_procedure');
  end if;
  -- One set of distinct owners per figure; each figure is its set's size.
  select coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.is_open), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.is_open and r.overdue), '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(distinct r.person::text) filter (where r.trusted and r.resolved_on >= month_start), '[]'::jsonb)
  into open_people, overdue_people, resolved_people
  from private.pulse_casework_rows(org, chapter) r;
  safe := private.pulse_release_safe(org, pg_catalog.jsonb_build_array(open_people, overdue_people, resolved_people),
    'open-overdue:' || pg_catalog.date_trunc('week', private.report_day(org, chapter, pg_catalog.now())::timestamp)::date::text);
  return pg_catalog.jsonb_build_object(
    'state', case when not safe then 'withheld'
      when pg_catalog.jsonb_array_length(open_people) = 0 and pg_catalog.jsonb_array_length(resolved_people) = 0 then 'no_eligible_records' else 'ready' end,
    'counts', 'members',
    'open', case when safe then pg_catalog.jsonb_array_length(open_people) end,
    'overdue', case when safe then pg_catalog.jsonb_array_length(overdue_people) end,
    'resolvedThisMonth', case when safe then pg_catalog.jsonb_array_length(resolved_people) end,
    'monthStart', month_start,
    'inReview', pg_catalog.jsonb_build_object('state','unavailable','reason','no_review_stage_mapping'));
end;
end;
$function$;

-- private.pulse_casework_rows
create or replace function private.pulse_casework_rows(p_org uuid, p_chapter text)
 RETURNS TABLE(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date, case_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with facts(person, is_open, overdue, trusted, intake_on, resolved_on, case_id) as (
  select c.user_id,
    c.status = 'active',
    c.status = 'active' and (
      exists(select 1 from public.casework_deadlines d where d.case_id = c.id
        and d.status in ('active','extended','missed') and (d.due_at < pg_catalog.now() or d.status = 'missed'))
      or (c.deadline is not null
        and not exists(select 1 from public.casework_deadlines d where d.case_id = c.id)
        and c.deadline < private.local_day(c.time_zone))),
    intake.recorded_at is not null,
    private.report_day(p_org, p_chapter, intake.recorded_at),
    case when intake.recorded_at is not null then private.report_day(p_org, p_chapter, resolution.resolved_at) end,
    c.id
  from public.member_cases c
  left join lateral (
    select v.at as recorded_at from private.casework_record_versions v
    where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'INSERT'
      and v.new_row->>'status' = 'active'
    order by v.id limit 1
  ) intake on true
  left join lateral (
    select pg_catalog.min(v.at) as resolved_at from private.casework_record_versions v
    where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'UPDATE'
      and v.old_row->>'status' = 'active' and v.new_row->>'status' = 'resolved'
  ) resolution on true
  where c.organization_id = p_org and c.chapter_id = p_chapter
    and c.learning_undone_at is null
    and c.user_id is distinct from (select auth.uid())
  ), buckets as (
    select person, is_open, overdue, trusted, intake_on, resolved_on,
      pg_catalog.array_agg(case_id) as ids
    from facts
    group by person, is_open, overdue, trusted, intake_on, resolved_on
  )
  select b.person, b.is_open, b.overdue, b.trusted, b.intake_on, b.resolved_on, readable.id
  from buckets b
  cross join lateral (
    -- The checks sit in a correlated scalar subquery's select list, which
    -- the planner never turns into a join. It runs once per candidate on
    -- that candidate's row only, and LIMIT 1 stops at the first readable
    -- one under any plan. A join here let a hash plan push the checks into
    -- a scan of every case in the database (CI run 50231030913).
    select candidate.id
    from pg_catalog.unnest(b.ids) candidate(id)
    where (
      select case when private.casework_resolve_procedure(c.organization_id, c.chapter_id, c.case_type) is not null
        then private.chapter_case_readable(c) else false end
      from public.member_cases c
      where c.id = candidate.id
    )
    limit 1
  ) readable;
$function$;

-- private.pulse_days_to_resolve_owners
create or replace function private.pulse_days_to_resolve_owners(p_org uuid, p_chapter text, p_weeks date[])
returns table(week_starts_on date, band integer, person uuid)
language sql stable security definer set search_path = '' as $function$
  with resolved as materialized (
    select c as case_row, c.user_id as person, w.week_starts_on,
      case when r.resolved_on - r.intake_on < 30 then 1
        when r.resolved_on - r.intake_on <= 60 then 2 else 3 end as band
    from public.member_cases c
    left join lateral (
      select v.at as recorded_at from private.casework_record_versions v
      where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'INSERT'
        and v.new_row->>'status' = 'active'
      order by v.id limit 1
    ) intake on true
    left join lateral (
      select pg_catalog.min(v.at) as resolved_at from private.casework_record_versions v
      where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'UPDATE'
        and v.old_row->>'status' = 'active' and v.new_row->>'status' = 'resolved'
    ) resolution on true
    cross join lateral (
      select private.report_day(p_org, p_chapter, intake.recorded_at) as intake_on,
        private.report_day(p_org, p_chapter, resolution.resolved_at) as resolved_on
    ) r
    join pg_catalog.unnest(p_weeks) as w(week_starts_on)
      on r.resolved_on >= w.week_starts_on and r.resolved_on < w.week_starts_on + 7
    where c.organization_id = p_org and c.chapter_id = p_chapter
      and c.learning_undone_at is null
      and c.user_id is distinct from (select auth.uid())
      and c.status <> 'active'
      and intake.recorded_at is not null
  )
  select k.week_starts_on, k.band, k.person
  from (select distinct x.week_starts_on, x.band, x.person from resolved x) k
  cross join lateral (
    -- LIMIT 1 keeps this a per-owner probe that stops at the first readable case.
    select 1 from resolved x
    where x.week_starts_on = k.week_starts_on and x.band = k.band and x.person = k.person
      and private.casework_resolve_procedure((x.case_row).organization_id, (x.case_row).chapter_id, (x.case_row).case_type) is not null
      and private.chapter_case_readable(x.case_row)
    limit 1
  ) readable;
$function$;

-- public.get_pulse_history
create or replace function public.get_pulse_history(p_hat text, p_week_count integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  week_limit integer := greatest(12, least(coalesce(p_week_count, 12), 53));
  org uuid; chapter text; local_level boolean; meetings_visible boolean; weeks date[]; first_week date; series jsonb; current_floor integer; open_month date;
  no_region boolean := false;
begin
  perform private.lock_case_graph_read();
  if not private.mfa_satisfied() then raise exception 'authentication required' using errcode = '42501'; end if;
  -- #15091 (r4o1): a Regional rep with no region reads no figures (R7.5A), and
  -- its weekly history is the empty one, not the refusal. That message is the
  -- context's last check, raised only for a staff-verified Regional rep; every
  -- other refusal is raised again unchanged.
  begin
    org := private.pulse_chart_context(p_hat);
  exception when insufficient_privilege then
    if p_hat is distinct from 'regional_rep'
      or sqlerrm is distinct from 'Pulse for a Regional rep needs an assigned region. An Advisor or Admin assigns one.' then
      raise;
    end if;
    org := private.current_mobile_staff_organization();
    no_region := true;
  end;
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('locked',true,'weeks','[]'::jsonb,'series','[]'::jsonb,'canLoadOlder',false);
  end if;
  current_floor := greatest(10,coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
  -- fixed-zone: weekly snapshots and whole-month publication use the same stored Eastern reporting calendar.
  open_month := pg_catalog.date_trunc('month', private.report_day(org, null, pg_catalog.now())::timestamp)::date;
  chapter := private.current_member_chapter();
  -- #14987 (R7.5A): the weekly history has no region row; a Regional rep keeps
  -- member-level reach here (its own chapter when it is a member of it).
  local_level := p_hat not in ('member','regional_rep') and private.has_organization_role(org,array[p_hat]);
  -- #14987 (r1o2), #15091 (r3o1, r4o1): a Regional rep with no region or no
  -- chapter of its own has no member-level history to show. It gets the empty
  -- history in the shape every client reads (locked, privacyFloor), not a
  -- refusal. (r4o2, a member chapter outside the staff organization, does not
  -- arise: with a profile chapter, current_mobile_staff_organization() is that
  -- chapter's own organization or null, which the context refuses first.)
  if p_hat = 'regional_rep' and (no_region or chapter is null) then
    return pg_catalog.jsonb_build_object('locked',false,'privacyFloor',current_floor,'canLoadOlder',false,
      'since',null,'complete',false,'weeks','[]'::jsonb,'series','[]'::jsonb);
  end if;
  if chapter is null or not exists (select 1 from public.chapters c where c.id = chapter and c.organization_id = org)
    or not (local_level or exists (select 1 from public.member_chapter_memberships m
      where m.user_id = auth.uid() and m.chapter_id = chapter and m.status = 'active')) then
    raise exception 'history unavailable' using errcode = '42501';
  end if;
  meetings_visible := coalesce(private.member_can_access_event_scope(chapter, false, false), false);
  select pg_catalog.array_agg(w.week_start order by w.week_start) into weeks from (
    select distinct s.week_start from private.pulse_weekly_snapshots s where s.organization_id = org
    order by s.week_start desc limit week_limit) w;
  select pg_catalog.min(s.week_start) into first_week from private.pulse_weekly_snapshots s where s.organization_id = org;
  with levels as (
    select chapter as chapter_id, 'chapter'::text as level
    union all select null::text, 'local' where local_level
  ), shown as (
    -- The organization row stands for the cube: a withheld week is withheld
    -- for every chapter of that organization and measure.
    select m.measure, w.week, not exists (
      select 1 from pg_catalog.generate_series(
          pg_catalog.date_trunc('month', w.week::timestamp), pg_catalog.date_trunc('month', (w.week + 6)::timestamp), interval '1 month') month(start)
      where month.start::date >= open_month or exists (
        select 1 from pg_catalog.generate_series(pg_catalog.date_trunc('week', month.start),
            month.start + interval '1 month' - interval '1 day', interval '7 days') touching(start)
        where not exists (select 1 from private.pulse_weekly_snapshots t where t.organization_id = org and t.chapter_id is null
          and t.measure = m.measure and t.week_start = touching.start::date and not t.withheld and t.privacy_floor >= current_floor))) as ready
    from pg_catalog.unnest(array['meeting_checkins']) m(measure) cross join pg_catalog.unnest(weeks) w(week)
  ), points as (
    select l.level, m.measure, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'week',pg_catalog.to_char(w.week,'YYYY-MM-DD'),
        'value',case when r.ready and s.privacy_floor >= current_floor then s.value end,
        'withheld',coalesce(s.withheld or s.privacy_floor < current_floor,false),
        'pending',s.week_start is not null and not s.withheld and s.privacy_floor >= current_floor and not r.ready,
        'recorded',s.week_start is not null) order by w.week) as points
    from levels l cross join pg_catalog.unnest(array['meeting_checkins']) m(measure) cross join pg_catalog.unnest(weeks) w(week)
    join shown r on r.measure = m.measure and r.week = w.week
    left join private.pulse_weekly_snapshots s on s.organization_id = org and s.chapter_id is not distinct from l.chapter_id
      and s.week_start = w.week and s.measure = m.measure
    where m.measure <> 'meeting_checkins' or (l.level = 'chapter' and meetings_visible)
    group by l.level, m.measure
  )
  -- Direction compares the last two shown weeks only when they are adjacent.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('level',p.level,'measure',p.measure,'points',p.points,
      'direction',(select case when pg_catalog.count(*) < 2 or pg_catalog.max(x.week) - pg_catalog.min(x.week) <> 7 then null
          when pg_catalog.max(x.value) filter (where x.n = 1) > pg_catalog.max(x.value) filter (where x.n = 2) then 'up'
          when pg_catalog.max(x.value) filter (where x.n = 1) < pg_catalog.max(x.value) filter (where x.n = 2) then 'down' else 'flat' end
        from (select (e->>'week')::date as week, (e->>'value')::integer as value,
            pg_catalog.row_number() over (order by e->>'week' desc) as n
          from pg_catalog.jsonb_array_elements(p.points) e where pg_catalog.jsonb_typeof(e->'value') = 'number') x where x.n <= 2))
      order by p.level, p.measure),'[]'::jsonb)
  into series from points p;
  return pg_catalog.jsonb_build_object('locked',false,
    'privacyFloor',current_floor,
    'canLoadOlder',meetings_visible and week_limit < 53 and coalesce(first_week < weeks[1], false),
    'since',pg_catalog.to_char(first_week,'YYYY-MM-DD'),'complete',coalesce(pg_catalog.array_length(weeks,1),0) >= 12,
    'weeks',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_char(w,'YYYY-MM-DD') order by w) from pg_catalog.unnest(weeks) w),'[]'::jsonb),
    'series',series);
end;
$function$;

-- private.take_pulse_weekly_snapshots
create or replace function private.take_pulse_weekly_snapshots(p_now timestamptz default pg_catalog.now())
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  org uuid; org_floor integer; week_from timestamptz; week_to timestamptz; week date; written integer; added integer;
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  written := 0;
  -- The daily run also writes ahead any clock change, before a week is counted on it.
  perform private.record_report_clocks(p_now);
  for org in select o.id from public.organizations o where private.organization_is_union(o.id) order by o.id loop
    week := (pg_catalog.date_trunc('week', private.report_day(org, null, p_now)::timestamp) - interval '7 days')::date;
    week_from := private.report_day_start(org, null, week);
    week_to := private.report_day_start(org, null, week + 7);
    continue when exists (select 1 from private.pulse_weekly_snapshots done where done.organization_id = org and done.week_start = week)
      or exists (select 1 from public.member_events open_meeting join public.chapters c on c.id = open_meeting.chapter_id and c.organization_id = org
        where open_meeting.event_kind = 'meeting' and open_meeting.cancelled_at is null
          and open_meeting.starts_at >= week_from and open_meeting.starts_at < week_to and open_meeting.starts_at + interval '4 hours' >= p_now);
    org_floor := greatest(10, coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
    with source as materialized (
      select 'meeting_checkins'::text as measure, e.chapter_id as chapter, e.id::text as item, ch.user_id,
        pg_catalog.date_trunc('month', private.report_day(org, null, e.starts_at)::timestamp) as part
      from public.member_event_checkins ch join public.member_events e on e.id = ch.event_id
      join public.chapters c on c.id = e.chapter_id and c.organization_id = org
      where e.event_kind = 'meeting' and e.cancelled_at is null and e.starts_at >= week_from and e.starts_at < week_to
    ), cells as (
      select measure, chapter, grouping(chapter) = 1 as total, grouping(part) = 1 as whole_week, grouping(item) = 0 as single,
        pg_catalog.count(*)::integer as value, pg_catalog.count(distinct user_id) as people
      from source group by grouping sets ((measure, chapter, part), (measure, part), (measure, item, part), (measure, chapter), (measure))
    ), safety as (
      select m.measure, coalesce(pg_catalog.bool_and(cells.people >= org_floor), true) as safe
      from (values ('meeting_checkins')) m(measure)
      left join cells on cells.measure = m.measure
      group by m.measure
    ), targets as (
      select c.id as chapter from public.chapters c where c.organization_id = org
      union all select null::text
    )
    insert into private.pulse_weekly_snapshots(organization_id,chapter_id,week_start,measure,value,withheld,privacy_floor)
    select org, t.chapter, week, s.measure, case when s.safe then coalesce(x.value, 0) end, not s.safe, org_floor
    from targets t cross join safety s
    left join cells x on x.measure = s.measure and x.whole_week and not x.single and x.total = (t.chapter is null) and (t.chapter is null or x.chapter = t.chapter)
    on conflict on constraint pulse_weekly_snapshots_cell do nothing;
    get diagnostics added = row_count;
    written := written + added;
  end loop;
  return written;
end;
$function$;

-- private.pulse_chart_values
create or replace function private.pulse_chart_values(p_spec jsonb, p_hat text, p_chapter text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid; spec jsonb; measure text; privacy_floor integer; rows jsonb; safe boolean;
  first_month timestamptz; selected_month timestamptz; explanation text; local_level boolean;
  scope text; this_month timestamp; from_month timestamp;
  region_level boolean; region_chapters text[] := array[]::text[];
begin
  perform private.lock_case_graph_read();
  org := private.pulse_chart_context(p_hat);
  spec := private.pulse_chart_spec(p_spec, p_hat, p_chapter);
  measure := spec->>'measure';
  local_level := coalesce(spec->>'level','chapter') = 'local';
  -- #14987 (R7.5A): the Regional rep's region level counts the chapters its
  -- assigned region covers; every cell keeps the same privacy floor.
  region_level := coalesce(spec->>'level','chapter') = 'region';
  if region_level then
    region_chapters := coalesce(array(select c.id from public.chapters c
      where c.organization_id = org and private.regional_chapter_covers(org, c.id)), array[]::text[]);
  end if;
  if measure <> 'my_actions' and private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('locked',true,'rows','[]'::jsonb,'countedFrom','Complete the quarterly survey to see aggregate figures.','privacyFloor',10);
  end if;
  privacy_floor := greatest(10, coalesce(private.organization_limit(org,'limits.analytics.anonymity_floor'),25));
  -- Months on the group's report clock (#9446): the chapter's, or the local's for a chart over several chapters.
  scope := case when local_level or region_level then null else p_chapter end;
  this_month := pg_catalog.date_trunc('month', private.report_day(org, scope, pg_catalog.now())::timestamp);
  first_month := private.report_day_start(org, scope, (this_month - interval '11 months')::date);
  from_month := this_month - case spec->>'period' when '3m' then interval '2 months' when '6m' then interval '5 months' else interval '11 months' end;
  selected_month := private.report_day_start(org, scope, from_month::date);
  explanation := case measure
    when 'my_actions' then 'Your recorded collective-action sign-ups, grouped by ' ||
      case when coalesce((select change.time_zone from private.report_clock_changes change
          where change.organization_id = org and change.starts_at <= pg_catalog.now() and (change.chapter_id is null or change.chapter_id = scope)
          order by change.chapter_id nulls last, change.starts_at desc limit 1), 'America/New_York') = 'America/New_York' then 'Eastern calendar month' else 'calendar month on your group''s clock' end -- fixed-zone: names New York's clock only while the group's figures are on it
      || '. Other people and product analytics are excluded.'
    when 'published_actions' then 'Recorded sign-ups to published collective actions for this chapter. Private drafts, cancelled actions and product analytics are excluded.'
    when 'meeting_turnout' then 'Recorded check-ins at non-cancelled chapter meetings that have started. RSVPs and unrecorded attendance are excluded.'
    else 'Recorded cases in this chapter that your current staff role may read. Restricted or hidden cases outside that scope are excluded. Counts describe filings, not outcomes.' end;
  if local_level then explanation := pg_catalog.replace(explanation,'this chapter','your local');
    explanation := pg_catalog.replace(explanation,'chapter meetings','authorized meetings in your local'); end if;
  if region_level then explanation := pg_catalog.replace(explanation,'this chapter','the chapters your region covers');
    explanation := pg_catalog.replace(explanation,'chapter meetings','meetings you may see in the chapters your region covers'); end if;
  if spec ? 'unitID' then explanation := 'Unit: ' || (select u.name || ' · ' || c.name
    from private.chapter_units u join public.chapters c on c.id = u.chapter_id and c.organization_id = org
    where u.organization_id = org and u.id = (spec->>'unitID')::uuid) || '. ' || explanation; end if;
  if spec ? 'caseType' then explanation := 'Case type: ' || (spec->>'caseType') || '. ' || explanation; end if;
  if spec ? 'unitID' or spec->>'breakdown' = 'unit' then
    explanation := explanation || ' Units use current workplace details shared with administrators; private or unmatched details remain unassigned.';
  end if;
  with source as materialized (
    select p.user_id, p.joined_at as at, ''::text as meeting, ''::text as meeting_label, ''::text as kind, a.chapter_id as chapter
    from public.digital_action_participants p join public.digital_actions a on a.id = p.action_id and a.organization_id = p.organization_id
    where measure in ('my_actions','published_actions') and p.organization_id = org and p.joined_at >= first_month and p.joined_at <= pg_catalog.now()
      and (case when measure = 'my_actions' then p.user_id = auth.uid()
        else (case when region_level then a.chapter_id = any(region_chapters) else (a.chapter_id = p_chapter or local_level) end) and a.status in ('published','closed') end)
    union all
    select ch.user_id, e.starts_at, e.id,
      pg_catalog.to_char(e.starts_at at time zone private.record_time_zone(org, e.chapter_id, null),'YYYY-MM-DD HH24:MI') || ' · ' || e.title, ''::text, e.chapter_id
    from public.member_event_checkins ch join public.member_events e on e.id = ch.event_id
    join public.chapters event_chapter on event_chapter.id = e.chapter_id
    where measure = 'meeting_turnout' and event_chapter.organization_id = org and (case when region_level then e.chapter_id = any(region_chapters) else (e.chapter_id = p_chapter or local_level) end)
      and e.event_kind = 'meeting' and e.cancelled_at is null and e.starts_at >= first_month and e.starts_at <= pg_catalog.now()
      and private.member_can_access_event_scope(e.chapter_id,e.is_public,e.is_public_across_agencies)
    union all
    select c.user_id, c.created_at, ''::text, ''::text, case when c.case_type in ('Discipline','Scheduling','Telework','Safety','Pay') then c.case_type else 'Other' end, c.chapter_id
    from public.member_cases c
    where measure = 'visible_cases' and c.organization_id = org and (case when region_level then c.chapter_id = any(region_chapters) else (c.chapter_id = p_chapter or local_level) end)
      and c.created_at >= first_month and c.created_at <= pg_catalog.now() and private.casework_staff_can_access(c.id)
      and (p_hat <> 'steward' or c.user_id in (select private.staff_visible_member_ids('steward')))
  ), attributed as materialized (
    select s.*, pg_catalog.date_trunc('month',private.report_day(org, scope, s.at)::timestamp) as month,
      coalesce(u.id::text,'unassigned') as unit,
      coalesce(u.name,'Unassigned unit') || case when local_level or region_level then ' · ' || coalesce(chapter.name,'Organization-wide') else '' end as unit_name
    from source s
    left join public.member_profile_details d on d.user_id = s.user_id and d.details_visibility = 'admins' and p_hat = 'admin'
    left join private.chapter_units u on u.organization_id = org and u.chapter_id = s.chapter and u.name = d.worksite
    left join public.chapters chapter on chapter.id = s.chapter and chapter.organization_id = org
  ), cells as (
    select month, meeting, kind, unit, chapter, pg_catalog.count(distinct user_id) as people
    from attributed group by month, meeting, kind, unit, chapter
  ), selected as (
    select case spec->>'breakdown' when 'unit' then a.unit_name when 'meeting' then a.meeting_label else pg_catalog.to_char(a.month,'YYYY-MM') end as label,
      pg_catalog.count(*)::integer as value
    from attributed a where a.at >= selected_month
      and (not (spec ? 'unitID') or a.unit = spec->>'unitID') and (not (spec ? 'caseType') or a.kind = spec->>'caseType')
    group by 1, case when spec->>'breakdown' = 'meeting' then a.meeting end
  ), plotted as (
    select label,value from selected where spec->>'breakdown' <> 'month'
    union all
    select pg_catalog.to_char(m.month,'YYYY-MM'),coalesce(s.value,0)
    from pg_catalog.generate_series(
      from_month, this_month, interval '1 month') m(month)
    left join selected s on s.label = pg_catalog.to_char(m.month,'YYYY-MM')
    where spec->>'breakdown' = 'month'
  )
  select coalesce((select pg_catalog.bool_and(people >= privacy_floor) from cells),true),
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',label,'value',value) order by label) from plotted),'[]'::jsonb)
    into safe, rows;
  return pg_catalog.jsonb_build_object('rows',case when safe or measure = 'my_actions' then rows else '[]'::jsonb end,
    'withheld',not safe and measure <> 'my_actions','privacyFloor',privacy_floor,'person',measure = 'my_actions',
    'countedFrom',explanation,'period',spec->>'period','form',spec->>'form');
end;
$function$;

-- public.get_chapter_standing
create or replace function public.get_chapter_standing()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  k constant integer := 25;
  q_end timestamptz;
  q_start timestamptz;
  period_label text;
  quarter date;
  caller_org uuid;
  cohort integer;
  my_total bigint;
  ahead integer;
  pct numeric;
  standing text;
  cohort_band text;
begin
  if caller is null or not (select private.mfa_satisfied()) then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select chapter_id into caller_chapter
  from public.member_profiles
  where id = caller;

  -- The last completed quarter on the chapter's report clock (#9446).
  caller_org := (select c.organization_id from public.chapters c where c.id = caller_chapter);
  quarter := pg_catalog.date_trunc('quarter', private.report_day(caller_org, caller_chapter, now())::timestamp)::date;
  q_end := private.report_day_start(caller_org, caller_chapter, quarter);
  quarter := (quarter - interval '3 months')::date;
  q_start := private.report_day_start(caller_org, caller_chapter, quarter);
  period_label := pg_catalog.to_char(quarter, 'YYYY "Q"Q');

  -- Quarterly "give to view": a locked member gets no chapter standing.
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'reason', 'quarterly_survey_gate', 'locked', true,
      'minCohort', k, 'period', period_label, 'generatedAt', now());
  end if;

  if caller_chapter is null then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'minCohort', k, 'period', period_label, 'generatedAt', now());
  end if;

  -- MATERIALIZED is load-bearing: each aggregate below reads the compact
  -- per-member result, while the event table and profile join execute once.
  with member_totals as materialized (
    select e.user_id, pg_catalog.sum(e.points)::bigint as total
    from public.member_point_events e
    join public.member_profiles p on p.id = e.user_id
    where p.chapter_id = caller_chapter
      and e.occurred_at >= q_start
      and e.occurred_at < q_end
    group by e.user_id
  ), ranked as (
    select total,
      coalesce(
        pg_catalog.max(total) filter (where user_id = caller) over (),
        0::bigint
      ) as caller_total
    from member_totals
  )
  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.max(caller_total), 0)::bigint,
    pg_catalog.count(*) filter (where total > caller_total)::integer
  into cohort, my_total, ahead
  from ranked;

  if cohort < k then
    return pg_catalog.jsonb_build_object(
      'enoughData', false, 'minCohort', k, 'period', period_label, 'generatedAt', now());
  end if;

  pct := ahead::numeric / cohort;
  standing := case
    when my_total = 0 then 'active'
    when pct < 0.10 then 'top10'
    when pct < 0.25 then 'top25'
    when pct < 0.50 then 'topHalf'
    else 'active'
  end;
  cohort_band := case
    when cohort >= 100 then '100+'
    when cohort >= 50 then '50-99'
    else '25-49'
  end;

  return pg_catalog.jsonb_build_object(
    'enoughData', true,
    'period', period_label,
    'cohortBand', cohort_band,
    'standingBand', standing,
    'generatedAt', now());
end;
$$;

-- private.chapter_connection_previous_quarter: takes the chapter; the form on New York's calendar goes
drop function private.chapter_connection_previous_quarter();
create function private.chapter_connection_previous_quarter(p_organization_id uuid, p_chapter_id text)
returns table (period_key text, starts_at timestamptz, ends_at timestamptz)
language sql
stable
set search_path = ''
as $function$
  -- #8876, #9446: on a quarter's last evening on the chapter's own clock the
  -- quarter still running is not yet the previous one.
  select pg_catalog.to_char(q.first_day, 'YYYY"Q"Q'),
    private.report_day_start(p_organization_id, p_chapter_id, q.first_day),
    private.report_day_start(p_organization_id, p_chapter_id, q.next_day)
  from (
    select pg_catalog.date_trunc('quarter', d.today::timestamp)::date as next_day,
      (pg_catalog.date_trunc('quarter', d.today::timestamp) - interval '3 months')::date as first_day
    from (select private.report_day(p_organization_id, p_chapter_id, pg_catalog.now()) as today) d
  ) q;
$function$;
revoke all on function private.chapter_connection_previous_quarter(uuid, text) from public, anon, authenticated, service_role;

-- public.freeze_chapter_connection_issue_aggregates
create or replace function public.freeze_chapter_connection_issue_aggregates(p_selected_hat text, p_chapter_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  chapter text;
  quarter record;
  already boolean;
  topic_count integer;
  frozen_at timestamptz;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
org := private.mi1_require_selected_organization();
  chapter := private.chapter_connection_require_chapter(org, p_chapter_id);
  perform private.chapter_connection_require_hat(org, p_selected_hat, chapter, array['advisor', 'admin', 'vp']);

  select * into quarter from private.chapter_connection_previous_quarter(org, chapter);

  select r.frozen_at, r.published_topic_count into frozen_at, topic_count
  from private.chapter_connection_aggregate_runs r
  where r.chapter_id = chapter and r.period_key = quarter.period_key
  for update;
  already := found;

  if not already then
    frozen_at := pg_catalog.now();
    insert into private.chapter_connection_aggregate_runs
      (chapter_id, organization_id, period_key, period_starts_at, period_ends_at, frozen_at, published_topic_count)
    values (chapter, org, quarter.period_key, quarter.starts_at, quarter.ends_at, frozen_at, 0);

    insert into private.chapter_connection_issue_aggregates (chapter_id, period_key, topic_key, band)
    select
      chapter,
      quarter.period_key,
      per_topic.topic_key,
      -- Band by share of the window's contributors: at most a third, at most
      -- two thirds, or more. Integer arithmetic, so a boundary share lands on
      -- the same band the client-side preview assigns it.
      case
        when per_topic.contributors * 3 <= total.contributors then 'some'
        when per_topic.contributors * 3 <= total.contributors * 2 then 'many'
        else 'most'
      end
    from (
      select t.topic_key, pg_catalog.count(distinct t.contributor_user_id) as contributors
      from private.chapter_connection_source_tags t
      where t.chapter_id = chapter
        and t.organization_id = org
        and t.status = 'confirmed'
        and t.topic_key is not null
        and t.source_occurred_at >= quarter.starts_at
        and t.source_occurred_at < quarter.ends_at
      group by t.topic_key
    ) per_topic
    cross join (
      select pg_catalog.count(distinct t.contributor_user_id) as contributors
      from private.chapter_connection_source_tags t
      where t.chapter_id = chapter
        and t.organization_id = org
        and t.status = 'confirmed'
        and t.source_occurred_at >= quarter.starts_at
        and t.source_occurred_at < quarter.ends_at
    ) total
    where per_topic.contributors >= private.organization_limit(org, 'limits.intelligence.connection_issue_floor')
      and total.contributors - per_topic.contributors >= private.organization_limit(org, 'limits.intelligence.connection_issue_floor');
    get diagnostics topic_count = row_count;

    update private.chapter_connection_aggregate_runs r
    set published_topic_count = topic_count
    where r.chapter_id = chapter and r.period_key = quarter.period_key;

    if exists (
      select 1 from private.chapter_connection_profiles p
      where p.chapter_id = chapter
        and p.publication_status = 'published'
        and p.share_analyzed_issues
    ) then
      perform private.chapter_connection_bump_epoch();
    end if;

    perform private.chapter_connection_audit(org, chapter, 'chapter_connection_aggregates_frozen',
      pg_catalog.jsonb_build_object(
        'entityType', 'aggregate_period',
        'entityId', quarter.period_key,
        'operation', 'freeze',
        'count', topic_count
      ));
  end if;

  return pg_catalog.jsonb_build_object(
    'chapterId', chapter,
    'periodKey', quarter.period_key,
    'periodStartsAt', quarter.starts_at,
    'periodEndsAt', quarter.ends_at,
    'frozenAt', frozen_at,
    'alreadyFrozen', already,
    'topics', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', a.topic_key, 'band', a.band) order by a.topic_key)
      from private.chapter_connection_issue_aggregates a
      where a.chapter_id = chapter and a.period_key = quarter.period_key
    ), '[]'::jsonb)
  );
end;
$function$;

-- private.chapter_connection_workspace
create or replace function private.chapter_connection_workspace(
  p_organization_id uuid,
  p_chapter_id text,
  p_can_publish boolean
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  row_data private.chapter_connection_profiles%rowtype;
  chapter_name text;
  has_row boolean;
  quarter record;
  latest_period text;
  latest_frozen_at timestamptz;
  profile jsonb;
  draft jsonb;
  analysis jsonb;
begin
  select c.name into chapter_name from public.chapters c where c.id = p_chapter_id;
  select * into row_data
  from private.chapter_connection_profiles p
  where p.chapter_id = p_chapter_id and p.organization_id = p_organization_id;
  has_row := found;

  profile := case
    when has_row
      and row_data.publication_status = 'published'
      and row_data.expires_at > pg_catalog.now()
    then private.chapter_connection_profile_projection(row_data, chapter_name)
    else null
  end;

  draft := case when has_row then pg_catalog.jsonb_build_object(
    'kind', row_data.kind,
    'location', pg_catalog.jsonb_build_object(
      'country', row_data.location_country,
      'state', row_data.location_state,
      'metro', row_data.location_metro
    ),
    'sectorKeys', pg_catalog.to_jsonb(row_data.sector_keys),
    'expertiseOffered', pg_catalog.to_jsonb(row_data.expertise_offered),
    'declaredIssueKeys', pg_catalog.to_jsonb(row_data.declared_issue_keys),
    'declaredLocalKey', row_data.declared_local_key,
    'declaredUnionFamilyKey', row_data.declared_union_family_key,
    'shareAnalyzedIssues', row_data.share_analyzed_issues,
    'profileRevision', row_data.profile_revision,
    'publication', pg_catalog.jsonb_build_object(
      'status', row_data.publication_status,
      'version', row_data.publication_version,
      'publishedAt', row_data.published_at,
      'expiresAt', row_data.expires_at,
      'withdrawnAt', row_data.withdrawn_at,
      'expired', row_data.publication_status = 'published' and row_data.expires_at <= pg_catalog.now()
    ),
    'consent', pg_catalog.jsonb_build_object(
      'version', row_data.consent_version,
      'recordedAt', row_data.consent_recorded_at,
      'hat', row_data.consent_hat
    ),
    'updatedAt', row_data.updated_at
  ) else null end;

  select * into quarter from private.chapter_connection_previous_quarter(p_organization_id, p_chapter_id);
  select r.period_key, r.frozen_at into latest_period, latest_frozen_at
  from private.chapter_connection_aggregate_runs r
  where r.chapter_id = p_chapter_id
  order by r.period_key desc
  limit 1;
  analysis := pg_catalog.jsonb_build_object(
    'nextPeriodKey', quarter.period_key,
    'nextPeriodFrozen', exists (
      select 1 from private.chapter_connection_aggregate_runs r
      where r.chapter_id = p_chapter_id and r.period_key = quarter.period_key
    ),
    'latest', case when latest_period is null then null else pg_catalog.jsonb_build_object(
      'periodKey', latest_period,
      'frozenAt', latest_frozen_at,
      'topics', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key', a.topic_key, 'band', a.band) order by a.topic_key)
        from private.chapter_connection_issue_aggregates a
        where a.chapter_id = p_chapter_id and a.period_key = latest_period
      ), '[]'::jsonb)
    ) end
  );

  return pg_catalog.jsonb_build_object(
    'organizationId', p_organization_id,
    'chapterId', p_chapter_id,
    'chapterName', chapter_name,
    'profile', profile,
    'draft', draft,
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', c.name) order by c.order_index, c.name, c.id)
      from public.chapters c
      where c.organization_id = p_organization_id
    ), '[]'::jsonb),
    'canPublish', coalesce(p_can_publish, false),
    'canRequestHandshake', coalesce(
      p_chapter_id = private.current_member_chapter()
      and private.member_has_chapter_staff_grant(p_chapter_id, array['admin']),
      false
    ),
    'hiddenChapterIds', coalesce((
      select pg_catalog.jsonb_agg(h.hidden_chapter_id order by h.hidden_chapter_id)
      from private.chapter_connection_hides h
      where h.chapter_id = p_chapter_id
    ), '[]'::jsonb),
    'analysis', analysis,
    'taxonomy', pg_catalog.jsonb_build_object(
      'issueKeys', pg_catalog.to_jsonb(private.chapter_connection_issue_keys()),
      'sectorKeys', pg_catalog.to_jsonb(private.chapter_connection_sector_keys()),
      'expertiseKeys', pg_catalog.to_jsonb(private.chapter_connection_expertise_keys()),
      'bands', pg_catalog.jsonb_build_array('some', 'many', 'most'),
      'consentVersion', private.chapter_connection_consent_version(),
      'publicationDays', private.chapter_connection_publication_days()
    )
  );
end;
$function$;

-- public.set_chapter_connection_source_tags
create or replace function public.set_chapter_connection_source_tags(
  p_selected_hat text,
  p_chapter_id text,
  p_source_kind text,
  p_source_id uuid,
  p_topic_keys text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  chapter text;
  kind text;
  topics text[];
  contributor uuid;
  occurred_at timestamptz;
  source_chapter text;
  source_status text;
  confirmed integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  org := private.mi1_require_selected_organization();
  chapter := private.chapter_connection_require_chapter(org, p_chapter_id);
  perform private.chapter_connection_require_hat(org, p_selected_hat, chapter, array['advisor', 'admin', 'vp']);

  kind := pg_catalog.lower(pg_catalog.btrim(coalesce(p_source_kind, '')));
  if kind not in ('grievance', 'survey', 'feedback') then
    raise exception 'source kind invalid' using errcode = '22023';
  end if;
  if p_source_id is null then
    raise exception 'source record unavailable' using errcode = '22023';
  end if;
  topics := coalesce(array(
    select pg_catalog.lower(pg_catalog.btrim(key))
    from pg_catalog.unnest(coalesce(p_topic_keys, array[]::text[])) as key
  ), array[]::text[]);
  if pg_catalog.array_position(coalesce(p_topic_keys, array[]::text[]), null) is not null
     or not private.chapter_connection_keys_valid(topics, private.chapter_connection_issue_keys(), 10) then
    raise exception 'topic keys invalid' using errcode = '22023';
  end if;

  if kind = 'grievance' then
    select c.user_id, c.updated_at, c.status into contributor, occurred_at, source_status
    from public.member_cases c
    where c.id = p_source_id
      and c.organization_id = org
      and c.chapter_id = chapter;
    if not found
       or source_status <> 'resolved'
       or not private.casework_can_read(p_source_id)
       or not private.member_case_visible_to_caller(p_source_id) then
      raise exception 'source record unavailable' using errcode = '22023';
    end if;
  elsif kind = 'survey' then
    perform private.engagement_require_staff(org);
    select s.respondent_user_id, s.submitted_at, s.status, v.chapter_id
      into contributor, occurred_at, source_status, source_chapter
    from public.organization_survey_sessions s
    join public.organization_surveys v on v.id = s.survey_id
    where s.id = p_source_id
      and s.organization_id = org;
    if not found
       or source_status <> 'submitted'
       or occurred_at is null
       or not coalesce((
         source_chapter = chapter
         or (source_chapter is null and exists (
           select 1 from public.member_chapter_memberships m
           where m.user_id = contributor and m.chapter_id = chapter and m.status = 'active'
         ))
       ), false) then
      raise exception 'source record unavailable' using errcode = '22023';
    end if;
  else
    perform private.engagement_require_staff(org);
    select e.user_id, e.responded_at, e.state, pr.chapter_id
      into contributor, occurred_at, source_status, source_chapter
    from public.organization_pulse_events e
    join public.organization_pulse_prompts pr on pr.id = e.prompt_id
    where e.id = p_source_id
      and e.organization_id = org;
    if not found
       or source_status <> 'responded'
       or occurred_at is null
       or not coalesce((
         source_chapter = chapter
         or (source_chapter is null and exists (
           select 1 from public.member_chapter_memberships m
           where m.user_id = contributor and m.chapter_id = chapter and m.status = 'active'
         ))
       ), false) then
      raise exception 'source record unavailable' using errcode = '22023';
    end if;
  end if;

  update private.chapter_connection_source_tags t
  set status = 'removed', updated_at = pg_catalog.now()
  where t.source_kind = kind
    and t.source_id = p_source_id
    and t.status = 'confirmed'
    and t.topic_key <> all (topics);

  insert into private.chapter_connection_source_tags as t (
    organization_id, chapter_id, source_kind, case_id, survey_session_id, pulse_event_id,
    topic_key, contributor_user_id, source_occurred_at, status
  )
  select
    org, chapter, kind,
    case when kind = 'grievance' then p_source_id end,
    case when kind = 'survey' then p_source_id end,
    case when kind = 'feedback' then p_source_id end,
    key, contributor, occurred_at, 'confirmed'
  from pg_catalog.unnest(pg_catalog.array_prepend(null::text, topics)) as key
  on conflict (source_kind, source_id, topic_key) do update
    set status = 'confirmed',
        chapter_id = excluded.chapter_id,
        contributor_user_id = excluded.contributor_user_id,
        source_occurred_at = excluded.source_occurred_at,
        updated_at = pg_catalog.now();

  select pg_catalog.count(*)::integer into confirmed
  from private.chapter_connection_source_tags t
  where t.source_kind = kind and t.source_id = p_source_id and t.status = 'confirmed' and t.topic_key is not null;

  perform private.chapter_connection_audit(org, chapter, 'chapter_connection_source_tags_changed',
    pg_catalog.jsonb_build_object(
      'entityType', kind,
      'operation', 'set',
      'count', confirmed
    ));

  return pg_catalog.jsonb_build_object(
    'chapterId', chapter,
    'sourceKind', kind,
    'sourceId', p_source_id,
    'topicKeys', pg_catalog.to_jsonb(topics),
    'occurredAt', occurred_at,
    'periodKey', pg_catalog.to_char(private.report_day(org, chapter, occurred_at), 'YYYY"Q"Q')
  );
end;
$function$;

-- public.get_member_union_statistics
create or replace function public.get_member_union_statistics()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  privacy_floor integer;
  generated timestamptz := pg_catalog.now();
  first_month timestamp;
  window_start timestamptz;
  months jsonb;
  wins_ok boolean;
  actions_ok boolean;
  outcomes jsonb;
  outcomes_ok boolean;
  chapters jsonb;
  open_ok boolean;
begin
  perform private.lock_case_graph_read();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if private.quarterly_survey_gate_locks_caller() then
    return pg_catalog.jsonb_build_object('available', false, 'locked', true, 'reason', 'quarterly_survey_gate');
  end if;
  org := private.current_member_organization();
  if org is null or not private.is_organization_member(org) or not private.organization_is_union(org) then
    return pg_catalog.jsonb_build_object('available', false);
  end if;
  privacy_floor := greatest(coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25), 10);
  first_month := pg_catalog.date_trunc('month', private.report_day(org, null, generated)::timestamp) - interval '11 months';
  window_start := private.report_day_start(org, null, first_month::date);

  with month_list as (
    select pg_catalog.generate_series(first_month, first_month + interval '11 months', interval '1 month') as month
  ), wins as (
    select pg_catalog.date_trunc('month', private.report_day(org, null, o.recorded_at)::timestamp) as month,
      pg_catalog.count(*)::integer as value,
      pg_catalog.count(distinct o.user_id)::integer as people
    from public.member_case_outcomes o
    join public.member_cases c on c.id = o.case_id and c.learning_undone_at is null
    where c.organization_id = org
      and c.status = 'resolved'
      and o.outcome in ('upheld', 'settled')
      and o.recorded_at >= window_start
    group by 1
  ), actions as (
    select pg_catalog.date_trunc('month', private.report_day(org, null, p.joined_at)::timestamp) as month,
      pg_catalog.count(*)::integer as value,
      pg_catalog.count(distinct p.user_id)::integer as people
    from public.digital_action_participants p
    where p.organization_id = org
      and p.joined_at >= window_start
    group by 1
  )
  select
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'month', pg_catalog.to_char(l.month, 'YYYY-MM'),
      'wins', coalesce(w.value, 0),
      'actions', coalesce(a.value, 0)
    ) order by l.month),
    pg_catalog.bool_and(coalesce(w.people, 0) = 0 or w.people >= privacy_floor),
    pg_catalog.bool_and(coalesce(a.people, 0) = 0 or a.people >= privacy_floor)
  into months, wins_ok, actions_ok
  from month_list l
  left join wins w on w.month = l.month
  left join actions a on a.month = l.month;

  with kinds(outcome, position) as (
    values ('upheld', 1), ('settled', 2), ('withdrawn', 3), ('denied', 4), ('other', 5)
  ), counted as (
    select o.outcome,
      pg_catalog.count(*)::integer as value,
      pg_catalog.count(distinct o.user_id)::integer as people
    from public.member_case_outcomes o
    join public.member_cases c on c.id = o.case_id and c.learning_undone_at is null
    where c.organization_id = org
      and c.status = 'resolved'
      and o.recorded_at >= window_start
    group by o.outcome
  )
  select
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('outcome', k.outcome, 'count', coalesce(n.value, 0)) order by k.position),
    pg_catalog.bool_and(coalesce(n.people, 0) = 0 or n.people >= privacy_floor)
  into outcomes, outcomes_ok
  from kinds k
  left join counted n on n.outcome = k.outcome;

  with chapter_rows as (
    select ch.id, ch.name, ch.order_index,
      (select pg_catalog.count(distinct cm.user_id)::integer
         from public.member_chapter_memberships cm
        where cm.chapter_id = ch.id and cm.status = 'active') as members,
      (select pg_catalog.count(*)::integer from public.member_cases c
        where c.organization_id = org and c.chapter_id = ch.id and c.status = 'active' and c.learning_undone_at is null) as open_cases,
      (select pg_catalog.count(distinct c.user_id)::integer from public.member_cases c
        where c.organization_id = org and c.chapter_id = ch.id and c.status = 'active' and c.learning_undone_at is null) as open_people
    from public.chapters ch
    where ch.organization_id = org
  )
  select
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id,
      'name', r.name,
      'members', case when r.members >= privacy_floor then r.members else null end,
      'openCases', r.open_cases
    ) order by r.order_index, r.name, r.id),
    coalesce(pg_catalog.bool_and(r.open_people = 0 or r.open_people >= privacy_floor), true)
  into chapters, open_ok
  from chapter_rows r;

  -- A withheld column leaves the chapter rows without it.
  chapters := coalesce((
    select pg_catalog.jsonb_agg(
      case when open_ok then row.value else row.value - 'openCases' end
      order by row.ordinality)
    from pg_catalog.jsonb_array_elements(coalesce(chapters, '[]'::jsonb)) with ordinality as row(value, ordinality)
  ), '[]'::jsonb);

  return pg_catalog.jsonb_build_object(
    'available', true,
    'generatedAt', generated,
    'privacyFloor', privacy_floor,
    'windowStart', pg_catalog.to_char(first_month, 'YYYY-MM'),
    'wins', case when wins_ok
      then pg_catalog.jsonb_build_object('withheld', false, 'months', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('month', m.value ->> 'month', 'count', (m.value ->> 'wins')::integer)) from pg_catalog.jsonb_array_elements(months) m))
      else pg_catalog.jsonb_build_object('withheld', true) end,
    'actions', case when actions_ok
      then pg_catalog.jsonb_build_object('withheld', false, 'months', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('month', m.value ->> 'month', 'count', (m.value ->> 'actions')::integer)) from pg_catalog.jsonb_array_elements(months) m))
      else pg_catalog.jsonb_build_object('withheld', true) end,
    'outcomes', case when outcomes_ok
      then pg_catalog.jsonb_build_object('withheld', false, 'rows', outcomes)
      else pg_catalog.jsonb_build_object('withheld', true) end,
    'chapters', pg_catalog.jsonb_build_object(
      'rows', chapters,
      'openCasesWithheld', not open_ok
    )
  );
end;
$function$;

-- public.get_member_engagement_snapshot
create or replace function public.get_member_engagement_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  current_period text := pg_catalog.to_char((select private.report_day(org, null, pg_catalog.now())), 'YYYY')
    || '-Q' || pg_catalog.date_part('quarter', (select private.report_day(org, null, pg_catalog.now())))::integer;
begin
  if actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if org is null then
    return pg_catalog.jsonb_build_object(
      'quarterlyGate', pg_catalog.jsonb_build_object(
        'periodKey', current_period,
        'surveyId', null,
        'required', false,
        'completed', false,
        'unlocked', true
      ),
      'surveys', '[]'::jsonb,
      'pulsePrompts', '[]'::jsonb,
      'livePolls', '[]'::jsonb,
      'workspace', pg_catalog.jsonb_build_object(
        'moduleOrder', '["inbox","surveys","tasks","cases"]'::jsonb,
        'hiddenModules', '[]'::jsonb
      ),
      'actions', '[]'::jsonb,
      'briefings', '[]'::jsonb
    );
  end if;
  if not private.is_organization_member(org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  return private.engagement_member_snapshot_scoped();
end;
$function$;

-- private.quarterly_survey_gate_state
create or replace function private.quarterly_survey_gate_state(p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := p_organization_id;
  actor uuid := (select auth.uid());
  actor_chapter text := private.current_member_chapter();
  current_period text := pg_catalog.to_char((select private.report_day(org, null, pg_catalog.now())), 'YYYY')
    || '-Q' || pg_catalog.date_part('quarter', (select private.report_day(org, null, pg_catalog.now())))::integer;
  gate_enabled boolean;
  is_admin boolean;
  survey public.organization_surveys%rowtype;
  answerable boolean;
  session_status text;
  completed boolean;
  gate_reason text;
begin
  gate_enabled := private.organization_feature_enabled(org, 'features.engagement_voice.quarterly_survey_gate');
  is_admin := private.has_organization_role(org, array['admin']);

  select * into survey
  from public.organization_surveys s
  where s.organization_id = org
    and s.cadence = 'quarterly'
    and s.period_key = current_period
    and s.status in ('open', 'closed')
  order by case when s.status = 'open' then 0 else 1 end, s.updated_at desc
  limit 1;

  if not found then
    return pg_catalog.jsonb_build_object(
      'periodKey', current_period, 'surveyId', null, 'required', false,
      'completed', false, 'unlocked', true,
      'reason', case when is_admin then 'admin' when not gate_enabled then 'disabled' else 'no_survey' end,
      'gateEnabled', gate_enabled
    );
  end if;

  answerable := survey.status = 'open'
    and (survey.chapter_id is null or survey.chapter_id = actor_chapter)
    and (survey.opens_at is null or survey.opens_at <= pg_catalog.now())
    and (survey.closes_at is null or survey.closes_at > pg_catalog.now());

  select session.status into session_status
  from public.organization_survey_sessions session
  where session.organization_id = org
    and session.survey_id = survey.id
    and session.respondent_user_id = actor;
  completed := coalesce(session_status = 'submitted', false);

  gate_reason := case
    when is_admin then 'admin'
    when not gate_enabled then 'disabled'
    when completed then 'completed'
    when not answerable then 'unavailable'
    else 'incomplete'
  end;

  return pg_catalog.jsonb_build_object(
    'periodKey', current_period,
    'surveyId', survey.id,
    'title', survey.title,
    'required', answerable,
    'completed', completed,
    'unlocked', gate_reason <> 'incomplete',
    'reason', gate_reason,
    'gateEnabled', gate_enabled,
    'status', coalesce(session_status, 'not_started'),
    'closesAt', survey.closes_at
  );
end;
$function$;

-- private.issue_digest_completed_week: the organization's completed week on its report clock; the form on New York's zone goes.
drop function private.issue_digest_completed_week(timestamp with time zone);
create function private.issue_digest_completed_week(p_organization_id uuid, p_now timestamptz)
returns table(window_start date, window_end date, prior_starts_at timestamptz, starts_at timestamptz, ends_at timestamptz)
language sql stable set search_path = '' as $function$
  select monday.day - 7, monday.day - 1,
    private.report_day_start(p_organization_id, null, monday.day - 14),
    private.report_day_start(p_organization_id, null, monday.day - 7),
    private.report_day_start(p_organization_id, null, monday.day)
  from (select pg_catalog.date_trunc('week', private.report_day(p_organization_id, null, coalesce(p_now, pg_catalog.now()))::timestamp)::date as day) monday
$function$;
revoke all on function private.issue_digest_completed_week(uuid, timestamptz) from public, anon, authenticated, service_role;

-- private.issue_intelligence_family_signal: the weekly digest gives the start of its week and of the week before.
drop function private.issue_intelligence_family_signal(uuid, text, timestamptz, integer);
create function private.issue_intelligence_family_signal(
  p_organization_id uuid,
  p_family text,
  p_as_of timestamptz default pg_catalog.now(),
  p_window_days integer default 30,
  p_starts_at timestamptz default null,
  p_prior_starts_at timestamptz default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  window_end timestamptz := coalesce(p_as_of, pg_catalog.now());
  window_days integer := coalesce(p_window_days, 30);
  window_start timestamptz;
  prior_start timestamptz;
  retaliation boolean;
  qa_count integer := 0; qa_prior integer := 0;
  message_count integer := 0; message_senders integer := 0; message_prior integer := 0;
  case_count integer := 0; case_prior integer := 0;
  poll_count integer := 0; poll_prior integer := 0;
  report_count integer := 0; report_prior integer := 0;
  checklist_count integer := 0; checklist_prior integer := 0;
  reviewed_theme boolean := false;
  people_by_evidence jsonb := '{}'::jsonb;
  families text[] := array[]::text[];
  direct boolean := false;
  contributors integer := 0;
  confidence text := null;
  active boolean := false;
  current_total integer;
  prior_total integer;
  trend text;
begin
  if p_organization_id is null or p_family not in ('contract_rights_confusion', 'retaliation_protected_activity_pressure') then
    raise exception 'invalid issue intelligence family' using errcode = '22023';
  end if;
  if window_days not between 1 and 90 then
    raise exception 'invalid issue intelligence window' using errcode = '22023';
  end if;
  -- The old engine looked back 30 days (load-evidence.ts:7); the old weekly
  -- digest used the completed week. Trend compares the same-length window
  -- immediately before.
  -- A caller whose window is a week on a clock names the two instants instead.
  window_start := coalesce(p_starts_at, window_end - pg_catalog.make_interval(days => window_days));
  prior_start := coalesce(p_prior_starts_at, window_end - pg_catalog.make_interval(days => window_days * 2));
  retaliation := p_family = 'retaliation_protected_activity_pressure';

  -- Every evidence row is (evidence, person, occurred_at) inside this tenant,
  -- over the current and the prior window (for the trend).
  with evidence(evidence, person, occurred_at) as (
    -- Q&A: the organization's own forum questions (titles and bodies are
    -- already readable by every member of the organization).
    select 'qa', q.author_user_id, q.created_at
    from public.member_qa_questions q
    where q.organization_id = p_organization_id
      and q.deleted_at is null
      and q.created_at >= prior_start and q.created_at <= window_end
      and case when retaliation
        then private.issue_signal_retaliation_text(q.title || ' ' || q.body)
        else private.issue_signal_contract_rights_text(q.title || ' ' || q.body) end
    union all
    -- Messages: inbound member messages and their conversation title, stamped
    -- with the conversation's organization when it was created. Redacted
    -- rows have no text and are skipped.
    select 'messages', m.user_id, m.created_at
    from public.member_messages m
    join public.member_conversations c on c.id = m.conversation_id
      and c.organization_id = p_organization_id and m.learning_removal_held_at is null
    join public.organization_memberships om
      on om.organization_id = p_organization_id and om.user_id = c.user_id and om.status = 'active'
    where m.sender_kind = 'member'
      and m.redacted_at is null
      and m.created_at >= prior_start and m.created_at <= window_end
      and case when retaliation
        then private.issue_signal_retaliation_text(c.title || ' ' || m.body)
        else private.issue_signal_contract_rights_text(c.title || ' ' || m.body) end
    union all
    -- Cases: category and cited contract articles only; never titles or
    -- narratives; restricted cases never count.
    select 'cases', mc.user_id, mc.created_at
    from public.member_cases mc
    where mc.organization_id = p_organization_id
      and not mc.is_restricted and mc.learning_undone_at is null
      and mc.created_at >= prior_start and mc.created_at <= window_end
      and case when retaliation
        then private.issue_signal_retaliation_text(mc.case_type)
        else private.issue_signal_contract_rights_text(mc.case_type)
          or pg_catalog.btrim(coalesce(mc.articles, '')) <> '' end
    union all
    -- Polls (contract rights): member weekly-question submissions ...
    select 'polls', w.user_id, w.created_at
    from public.member_weekly_questions w
    join public.chapters ch on ch.id = w.chapter_id and ch.organization_id = p_organization_id
    where not retaliation
      and w.created_at >= prior_start and w.created_at <= window_end
      and private.issue_signal_contract_rights_text(w.body)
    union all
    -- ... and contextual pulse responses to a staff-written contract prompt.
    select 'polls', e.user_id, e.responded_at
    from public.organization_pulse_events e
    join public.organization_pulse_prompts pr on pr.id = e.prompt_id and pr.organization_id = p_organization_id
    where not retaliation
      and e.organization_id = p_organization_id
      and e.state = 'responded'
      and e.responded_at >= prior_start and e.responded_at <= window_end
      and private.issue_signal_contract_rights_text(pr.question)
    union all
    -- Retaliation reports (old retaliation_flags): submitted, not withdrawn.
    select 'retaliation_reports', r.reporter_user_id, r.created_at
    from public.casework_retaliation_reports r
    where retaliation
      and r.organization_id = p_organization_id
      and r.status <> 'withdrawn'
      and r.created_at >= prior_start and r.created_at <= window_end
    union all
    -- Know-your-rights emergency checklists (old kyr family) for discipline
    -- scenarios, the current equivalent of the old harassment checklist.
    select 'kyr', k.member_user_id, k.updated_at
    from public.member_emergency_checklists k
    where retaliation
      and k.organization_id = p_organization_id
      and k.scenario in ('disciplinary_meeting', 'pre_discipline_response')
      and k.updated_at >= prior_start and k.updated_at <= window_end
  )
  select
    pg_catalog.count(*) filter (where e.evidence = 'qa' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'qa' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'messages' and e.occurred_at >= window_start),
    pg_catalog.count(distinct e.person) filter (where e.evidence = 'messages' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'messages' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'cases' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'cases' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'polls' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'polls' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'retaliation_reports' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'retaliation_reports' and e.occurred_at < window_start),
    pg_catalog.count(*) filter (where e.evidence = 'kyr' and e.occurred_at >= window_start),
    pg_catalog.count(*) filter (where e.evidence = 'kyr' and e.occurred_at < window_start),
    -- People per evidence family in the current window, used only to apply
    -- the privacy floor below; never returned to any caller.
    pg_catalog.jsonb_build_object(
      'qa', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'qa' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'messages', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'messages' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'cases', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'cases' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'polls', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'polls' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'retaliation_reports', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'retaliation_reports' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb),
      'kyr', coalesce(pg_catalog.jsonb_agg(distinct e.person) filter (where e.evidence = 'kyr' and e.occurred_at >= window_start and e.person is not null), '[]'::jsonb)
    )
  into qa_count, qa_prior, message_count, message_senders, message_prior, case_count, case_prior,
    poll_count, poll_prior, report_count, report_prior, checklist_count, checklist_prior, people_by_evidence
  from evidence e;

  -- Reviewed issue themes: the organization's own frozen, privacy-banded
  -- connection aggregates from roughly the last two quarters. They carry no
  -- people and never count toward the privacy floor.
  select exists (
    select 1
    from private.chapter_connection_issue_aggregates a
    join private.chapter_connection_aggregate_runs run
      on run.chapter_id = a.chapter_id and run.period_key = a.period_key
    where run.organization_id = p_organization_id
      and run.period_ends_at >= window_end - interval '200 days'
      and run.period_ends_at <= window_end
      and a.band in ('many', 'most')
      and a.topic_key = any (case when retaliation
        then array['discrimination']
        else array['contract-enforcement', 'discipline'] end)
  ) into reviewed_theme;

  if retaliation then
    if report_count >= 1 then families := families || 'retaliation_reports'::text; direct := true; end if;
    if checklist_count >= 1 then families := families || 'kyr'::text; direct := true; end if;
    if message_count >= 2 and message_senders >= 1 then families := families || 'messages'::text; end if;
    if case_count >= 1 then families := families || 'cases'::text; end if;
    if qa_count >= 1 then families := families || 'qa'::text; end if;
    if reviewed_theme then families := families || 'reviewed_themes'::text; end if;
    active := direct and pg_catalog.cardinality(families) >= 2;
  else
    if qa_count >= 2 then families := families || 'qa'::text; end if;
    if message_count >= 3 and message_senders >= 2 then families := families || 'messages'::text; end if;
    if case_count >= 1 then families := families || 'cases'::text; end if;
    if poll_count >= 1 then families := families || 'polls'::text; end if;
    if reviewed_theme then families := families || 'reviewed_themes'::text; end if;
    active := pg_catalog.cardinality(families) >= 2;
  end if;

  if active then
    confidence := case
      when pg_catalog.cardinality(families) >= 4 then 'strong'
      when pg_catalog.cardinality(families) >= 3 then 'active'
      else 'emerging' end;
  end if;

  -- Distinct people behind the evidence families that made this one active.
  select pg_catalog.count(distinct person.value)
  into contributors
  from pg_catalog.jsonb_each(people_by_evidence) by_family
  cross join lateral pg_catalog.jsonb_array_elements_text(by_family.value) person
  where by_family.key = any (families);

  current_total := qa_count + message_count + case_count + poll_count + report_count + checklist_count;
  prior_total := qa_prior + message_prior + case_prior + poll_prior + report_prior + checklist_prior;
  trend := case
    when current_total >= prior_total + 2 and current_total * 4 >= prior_total * 5 then 'rising'
    when prior_total >= current_total + 2 and current_total * 4 <= prior_total * 3 then 'declining'
    else 'stable' end;

  return pg_catalog.jsonb_build_object(
    'family', p_family,
    'threadKey', case when retaliation then 'retaliation-protected-activity-pressure' else 'contract-rights-confusion' end,
    'active', active,
    'confidence', confidence,
    'evidenceFamilies', pg_catalog.to_jsonb(families),
    'trend', trend,
    'contributors', contributors,
    'windowStart', window_start,
    'windowEnd', window_end,
    'windowDays', window_days,
    'evidence', pg_catalog.jsonb_build_object(
      'qa', qa_count, 'messages', message_count, 'messageSenders', message_senders,
      'cases', case_count, 'polls', poll_count, 'retaliationReports', report_count,
      'kyr', checklist_count, 'reviewedThemes', reviewed_theme
    )
  );
end;
$function$;
revoke all on function private.issue_intelligence_family_signal(uuid, text, timestamptz, integer, timestamptz, timestamptz) from public, anon, authenticated, service_role;

-- private.generate_issue_intelligence_weekly_digests
CREATE OR REPLACE FUNCTION private.generate_issue_intelligence_weekly_digests(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 200, p_force boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- The day before the UTC day is never later than any zone's day.
  prune_day date := (coalesce(p_now, pg_catalog.now()) at time zone 'UTC')::date - 1; -- utc-day: a zone-independent floor for the visit clean-up
  week record;
  org record;
  family text;
  signal jsonb;
  floor_size integer;
  inserted integer := 0;
  added integer;
begin
  -- Each organization's own Monday 9 AM and completed week are worked out
  -- where it is chosen, below.
  delete from private.issue_intelligence_weekly_digests d
  where not exists (select 1 from public.organizations o where o.id = d.organization_id);
  -- A visit mark goes 63 days before the Monday of that day: never sooner
  -- than 56 days before New York's completed week, as before, or any
  -- organization's own.
  delete from private.issue_intelligence_digest_visits v
  where v.window_start < prune_day - (pg_catalog.date_part('isodow', prune_day)::integer - 1) - 63
     or not exists (select 1 from public.organizations o where o.id = v.organization_id);

  for org in
    select o.id
    from public.organizations o
    cross join lateral (select private.record_time_zone(o.id, null, null) as zone) z
    cross join lateral (select coalesce(p_now, pg_catalog.now()) at time zone z.zone as local_now) l
    cross join lateral private.issue_digest_completed_week(o.id, p_now) w
    where o.status = 'active' and o.kind = 'union'
      -- From Monday 9 AM to midnight on the organization's own clock, before
      -- the batch limit. After a far move east its last week on the old clock
      -- ends on that Tuesday, so the run has at least the 24 hours after it.
      and (coalesce(p_force, false)
        or (l.local_now >= (w.window_end + 1) + time '09:00'
          and coalesce(p_now, pg_catalog.now()) < greatest(private.local_day_start(z.zone, w.window_end + 2), w.ends_at + interval '24 hours')))
      and private.organization_feature_enabled(o.id, 'features.intelligence.issue_signals')
      and private.organization_feature_enabled(o.id, 'features.intelligence.weekly_digest')
      and not exists (
        select 1 from private.issue_intelligence_digest_visits v
        where v.organization_id = o.id and v.window_start = w.window_start
      )
    order by o.id
    limit greatest(1, least(coalesce(p_limit, 200), 1000))
  loop
    -- This organization's completed week, a published figure on its report clock.
    select * into week from private.issue_digest_completed_week(org.id, p_now);
    insert into private.issue_intelligence_digest_visits (organization_id, window_start)
    values (org.id, week.window_start)
    on conflict on constraint issue_intelligence_digest_visits_pkey do nothing;
    floor_size := greatest(15, coalesce(private.organization_limit(org.id, 'limits.intelligence.issue_signal_min_segment'), 15));
    foreach family in array array['retaliation_protected_activity_pressure', 'contract_rights_confusion'] loop
      if family = 'retaliation_protected_activity_pressure'
         and not private.organization_feature_enabled(org.id, 'features.intelligence.issue_signals_retaliation_family') then
        continue;
      end if;
      if family = 'contract_rights_confusion'
         and not private.organization_feature_enabled(org.id, 'features.intelligence.issue_signals_contract_rights_family') then
        continue;
      end if;
      -- The old digest used the completed week as its window (weekly-digest-store.ts:259-276).
      signal := private.issue_intelligence_family_signal(org.id, family, week.ends_at, 7, week.starts_at, week.prior_starts_at);
      if not (signal ->> 'active')::boolean or (signal ->> 'contributors')::integer < floor_size then
        continue;
      end if;
      insert into private.issue_intelligence_weekly_digests (
        organization_id, window_start, window_end, thread_family, confidence_label, trend, evidence, recommendations, ai_status
      ) values (
        org.id, week.window_start, week.window_end, family,
        case signal ->> 'confidence' when 'strong' then 'high' when 'active' then 'medium' else 'low' end,
        signal ->> 'trend',
        pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'evidenceFamilies', signal -> 'evidenceFamilies',
          'qa', private.issue_digest_band((signal #>> '{evidence,qa}')::integer),
          'messages', private.issue_digest_band((signal #>> '{evidence,messages}')::integer),
          'cases', private.issue_digest_band((signal #>> '{evidence,cases}')::integer),
          'polls', private.issue_digest_band((signal #>> '{evidence,polls}')::integer),
          'retaliationReports', private.issue_digest_band((signal #>> '{evidence,retaliationReports}')::integer),
          'kyr', private.issue_digest_band((signal #>> '{evidence,kyr}')::integer),
          'reviewedThemes', case when (signal #>> '{evidence,reviewedThemes}')::boolean then true end
        )),
        private.issue_digest_recommendations(signal, private.organization_limit(org.id, 'limits.intelligence.digest_max_recommendations')),
        case when private.organization_feature_enabled(org.id, 'features.intelligence.weekly_digest_ai')
          then 'available' else 'not_requested' end
      )
      on conflict on constraint issue_intelligence_weekly_digests_one_per_week do nothing;
      get diagnostics added = row_count;
      inserted := inserted + added;
    end loop;
  end loop;
  return inserted;
end;
$function$;

-- private.usage_digest_windows: takes the organization's report day; the form on New York's zone goes.
drop function private.usage_digest_windows(text, timestamp with time zone);
CREATE FUNCTION private.usage_digest_windows(p_period text, p_today date)
 RETURNS TABLE(bucket_start date, bucket_end date)
 LANGUAGE sql
 IMMUTABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select w.bucket_start, w.bucket_end
  from (
    select
      case when p_period = 'weekly'
        then (pg_catalog.date_trunc('week', p_today::timestamp)::date - (offsets.n * 7))
        else (private.usage_digest_block_start(p_today) - (offsets.n * 28))
      end as bucket_start,
      case when p_period = 'weekly'
        then (pg_catalog.date_trunc('week', p_today::timestamp)::date - ((offsets.n - 1) * 7) - 1)
        else (private.usage_digest_block_start(p_today) - ((offsets.n - 1) * 28) - 1)
      end as bucket_end
    from pg_catalog.generate_series(case when p_period = 'weekly' then 4 else 2 end, 1, -1) as offsets(n)
    where p_period in ('weekly', 'monthly')
  ) w
$function$;
revoke all on function private.usage_digest_windows(text, date) from public, anon, authenticated, service_role;

-- private.usage_digest_bucket
CREATE OR REPLACE FUNCTION private.usage_digest_bucket(p_organization_id uuid, p_start date, p_end date, p_floor integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  floor_size integer := greatest(25, coalesce(p_floor, 25));
  actors bigint;
  checkins bigint;
  checkin_people bigint;
  -- A stored week keeps its bounds whatever the clock becomes (private.report_day_start).
  starts_at timestamptz := private.report_day_start(p_organization_id, null, p_start);
  ends_at timestamptz := private.report_day_start(p_organization_id, null, p_end + 1);
begin
  select pg_catalog.count(distinct e.user_id) into actors
  from public.organization_engagement_events e
  where e.organization_id = p_organization_id and e.event_type = 'page_view'
    and e.occurred_at >= starts_at and e.occurred_at < ends_at;

  select pg_catalog.count(*), pg_catalog.count(distinct e.user_id) into checkins, checkin_people
  from public.organization_engagement_events e
  where e.organization_id = p_organization_id and e.event_type = 'meeting_check_in'
    and e.occurred_at >= starts_at and e.occurred_at < ends_at;

  if actors < floor_size then
    return private.usage_digest_withheld_bucket(p_start, p_end, floor_size);
  end if;

  return pg_catalog.jsonb_build_object(
    'start', p_start, 'end', p_end, 'suppressed', false, 'minCohort', floor_size,
    'actors', private.usage_digest_floored(actors),
    'checkins', case when checkin_people >= floor_size then private.usage_digest_floored(checkins) end
  );
end;
$function$;

-- private.usage_digest_window_publishable
CREATE OR REPLACE FUNCTION private.usage_digest_window_publishable(p_organization_id uuid, p_start date, p_end date, p_floor integer, p_event_type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with weeks as (
    select (p_start + (span.n * 7)) as week_start, (p_start + (span.n * 7) + 6) as week_end,
      private.report_day_start(p_organization_id, null, p_start + (span.n * 7)) as starts_at,
      private.report_day_start(p_organization_id, null, p_start + (span.n * 7) + 7) as ends_at
    from pg_catalog.generate_series(0, ((p_end - p_start + 1) / 7) - 1) as span(n)
  ), counted as (
    select weeks.*, (
      select pg_catalog.count(distinct e.user_id)
      from public.organization_engagement_events e
      where e.organization_id = p_organization_id and e.event_type = p_event_type
        and e.occurred_at >= weeks.starts_at and e.occurred_at < weeks.ends_at
    ) as people, exists (
      select 1
      from private.analytics_usage_digests d
      cross join lateral pg_catalog.jsonb_array_elements(d.buckets) b
      where d.organization_id = p_organization_id
        and (b.value ->> 'start')::date = weeks.week_start
        and (b.value ->> 'end')::date = weeks.week_end
        and (b.value ->> 'suppressed')::boolean is false
    ) as stored
    from weeks
  ), publishable_weeks as (
    select counted.week_start, counted.week_end, counted.starts_at, counted.ends_at, counted.stored
    from counted
    where (counted.people >= 25 or counted.stored)
      and not (counted.week_start = p_start and counted.week_end = p_end)
  )
  -- Remove people, not just their events: someone in a publishable week is
  -- already in that week's figure.
  select p_event_type in ('page_view', 'meeting_check_in') and (
    select pg_catalog.count(distinct e.user_id)
    from public.organization_engagement_events e
    where e.organization_id = p_organization_id and e.event_type = p_event_type
      and e.occurred_at >= (select private.report_day_start(p_organization_id, null, p_start))
      and e.occurred_at < (select private.report_day_start(p_organization_id, null, p_end + 1))
      and not exists (
        select 1
        from public.organization_engagement_events p
        join publishable_weeks w
          on (p.occurred_at >= w.starts_at and p.occurred_at < w.ends_at)
          -- legacy-utc-bounds: a stored week may have been published before
          -- #8876 on UTC bounds. Its people are removed on those bounds too, so
          -- a month that mixes the two never counts a published person toward
          -- its remainder. This only removes
          -- people, so it can withhold a figure and never publishes more.
          or (w.stored
              and p.occurred_at >= (w.week_start::timestamp at time zone 'UTC')
              and p.occurred_at < ((w.week_end + 1)::timestamp at time zone 'UTC'))
        where p.organization_id = p_organization_id and p.event_type = p_event_type
          and p.user_id = e.user_id
      )
  ) >= greatest(25, coalesce(p_floor, 25))
$function$;

-- private.generate_analytics_usage_digests
CREATE OR REPLACE FUNCTION private.generate_analytics_usage_digests(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 200, p_force boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org record;
  period text;
  window_row record;
  first_start date;
  last_end date;
  buckets jsonb;
  deltas jsonb;
  bucket jsonb;
  floor_size integer;
  inserted integer := 0;
  added integer;
  org_inserted integer;
  has_data boolean;
begin
  -- Each organization's own 9 AM is checked where it is chosen, below.
  delete from private.analytics_usage_digests d
  where not exists (select 1 from public.organizations o where o.id = d.organization_id);
  -- A visit mark goes 113 days before the UTC day: never sooner than 112 days
  -- before New York's day, as before, or before any organization's own day.
  delete from private.analytics_usage_digest_visits v
  where v.window_start < ((coalesce(p_now, pg_catalog.now()) at time zone 'UTC')::date - 113) -- utc-day: a floor a day earlier than any zone's day, so no mark goes sooner than before
     or not exists (select 1 from public.organizations o where o.id = v.organization_id);

  for org in
    select o.id, d.today
    from public.organizations o
    cross join lateral (select coalesce(p_now, pg_catalog.now()) at time zone private.record_time_zone(o.id, null, null) as local_now) l
    -- Its weeks and four-week blocks are published figures, on its report clock.
    cross join lateral (select private.report_day(o.id, null, coalesce(p_now, pg_catalog.now())) as today) d
    where o.status = 'active' and o.kind = 'union'
      -- From 9 AM on the organization's own clock, before the batch limit.
      and (coalesce(p_force, false) or pg_catalog.date_part('hour', l.local_now) >= 9)
      and private.organization_feature_enabled(o.id, 'features.analytics.ai_usage_digest')
      and not exists (
        select 1 from private.analytics_usage_digest_visits v
        where v.organization_id = o.id
          and v.period = 'weekly'
          and v.window_start = (select min(w.bucket_start) from private.usage_digest_windows('weekly', d.today) w)
      )
    order by o.id
    limit greatest(1, least(coalesce(p_limit, 200), 1000))
  loop
    begin
    org_inserted := 0;
    floor_size := greatest(25, coalesce(private.organization_limit(org.id, 'limits.analytics.ai_usage_digest_min_cohort'), 25),
      coalesce(private.organization_limit(org.id, 'limits.analytics.anonymity_floor'), 25));
    foreach period in array array['weekly', 'monthly'] loop
      buckets := '[]'::jsonb;
      deltas := '[]'::jsonb;
      first_start := null;
      last_end := null;
      for window_row in select w.bucket_start, w.bucket_end from private.usage_digest_windows(period, org.today) w order by w.bucket_start loop
        -- An interval stored by an earlier release keeps its first figures
        -- and suppression decision: a recount after account deletion or a
        -- floor change would differ from the published one by exactly what
        -- left the interval, and the difference would be subtractable.
        select b.value into bucket
        from private.analytics_usage_digests d
        cross join lateral pg_catalog.jsonb_array_elements(d.buckets) b
        where d.organization_id = org.id
          and (b.value ->> 'start')::date = window_row.bucket_start
          and (b.value ->> 'end')::date = window_row.bucket_end
        order by d.generated_at, d.id
        limit 1;
        -- Stored under a lower floor than today's: keep it dark rather than
        -- recount it.
        if bucket is not null and coalesce((bucket ->> 'minCohort')::integer, 0) < floor_size then
          bucket := private.usage_digest_withheld_bucket(window_row.bucket_start, window_row.bucket_end, floor_size);
        end if;
        if bucket is null then
          bucket := private.usage_digest_bucket(org.id, window_row.bucket_start, window_row.bucket_end, floor_size);
          -- A bucket that passed its own floors still withholds a figure when
          -- the people it adds beyond its separately publishable inner weeks
          -- are under the floor (owner decision Q40 = A; F1 for check-ins).
          if (bucket ->> 'suppressed')::boolean is false
            and not private.usage_digest_window_publishable(org.id, window_row.bucket_start, window_row.bucket_end, floor_size, 'page_view') then
            bucket := private.usage_digest_withheld_bucket(window_row.bucket_start, window_row.bucket_end, floor_size);
          elsif bucket ->> 'checkins' is not null
            and not private.usage_digest_window_publishable(org.id, window_row.bucket_start, window_row.bucket_end, floor_size, 'meeting_check_in') then
            bucket := bucket || pg_catalog.jsonb_build_object('checkins', null);
          end if;
        end if;
        buckets := buckets || pg_catalog.jsonb_build_array(bucket);
        first_start := coalesce(first_start, window_row.bucket_start);
        last_end := window_row.bucket_end;
      end loop;
      insert into private.analytics_usage_digest_visits (organization_id, period, window_start)
      values (org.id, period, first_start)
      on conflict on constraint analytics_usage_digest_visits_pkey do nothing;
      -- The last two buckets are the comparison the old digest reported
      -- (de7df4b57c^:lib/analytics/usage-digest.ts deltas). A withheld figure
      -- on either side reports direction 'unknown' and no figures.
      if pg_catalog.jsonb_array_length(buckets) >= 2 then
        deltas := (
          select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'metric', metric.name,
            'current', current_bucket.value -> metric.name,
            'previous', previous_bucket.value -> metric.name,
            'direction', private.usage_digest_direction(
              (current_bucket.value ->> metric.name)::integer,
              (previous_bucket.value ->> metric.name)::integer)
          ) order by metric.ordinality), '[]'::jsonb)
          from pg_catalog.unnest(array['actors', 'checkins']) with ordinality as metric(name, ordinality)
          cross join lateral (select buckets -> (pg_catalog.jsonb_array_length(buckets) - 1) as value) current_bucket
          cross join lateral (select buckets -> (pg_catalog.jsonb_array_length(buckets) - 2) as value) previous_bucket
        );
      end if;
      has_data := exists (
        select 1 from pg_catalog.jsonb_array_elements(buckets) element
        where (element.value ->> 'suppressed')::boolean is false
          and (element.value ->> 'actors')::integer > 0
      );
      insert into private.analytics_usage_digests (
        organization_id, period, window_start, window_end, buckets, deltas, has_data, ai_status
      ) values (
        org.id, period, first_start, last_end, buckets, deltas,
        has_data,
        case when has_data and private.organization_feature_enabled(org.id, 'features.analytics.ai_usage_digest_wording')
          then 'available' else 'not_requested' end
      )
      on conflict on constraint analytics_usage_digests_one_per_window do nothing;
      get diagnostics added = row_count;
      org_inserted := org_inserted + added;
    end loop;
    inserted := inserted + org_inserted;
    exception when others then
      -- Do not expose SQL error details or hold later organizations behind a
      -- repeatedly failing first row. Retry this organization next window.
      insert into private.analytics_usage_digest_visits (organization_id, period, window_start)
      select org.id, 'weekly', min(w.bucket_start) from private.usage_digest_windows('weekly', org.today) w
      on conflict on constraint analytics_usage_digest_visits_pkey do nothing;
      raise warning 'usage digest organization skipped (SQLSTATE %)', sqlstate;
    end;
  end loop;
  return inserted;
end;
$function$;


-- ===== Stored zones and personal reminders =====

create function private.fill_stored_time_zone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.time_zone = '' then
    -- A flag is dated on its case's clock, as private.set_stored_record_time_zone has it.
    if tg_table_name = 'casework_retaliation_flags' then
      new.time_zone := coalesce((select nullif(c.time_zone, '') from public.member_cases c where c.id = new.case_id), '');
    end if;
    if new.time_zone = '' then
      new.time_zone := private.record_time_zone(new.organization_id, new.chapter_id, null);
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function private.fill_stored_time_zone() from public, anon, authenticated, service_role;

-- The nth repeat's instant. The step is taken from the anchor, so a skipped
-- hour or a short month moves one repeat and not the ones after it.
create function private.personal_reminder_due(p_anchor timestamp, p_rule text, p_step integer, p_zone text)
returns timestamptz language sql stable set search_path = '' as $function$
  select (p_anchor + case p_rule
    when 'daily' then pg_catalog.make_interval(days => p_step)
    when 'weekly' then pg_catalog.make_interval(days => 7 * p_step)
    when 'monthly' then pg_catalog.make_interval(months => p_step)
    else interval '0' end) at time zone p_zone
$function$;
revoke all on function private.personal_reminder_due(timestamp, text, integer, text) from public, anon, authenticated, service_role;

-- What follows a repeating reminder that has just been delivered.
create function private.personal_reminder_successor(
  p_owner uuid, p_at timestamptz, p_rule text, p_zone text, p_anchor timestamp, p_step integer,
  out due_at timestamptz, out zone text, out anchor timestamp, out step integer
) language plpgsql stable security definer set search_path = '' as $function$
declare
  org uuid;
begin
  select c.organization_id into org from public.member_profiles p join public.chapters c on c.id = p.chapter_id
    join public.member_chapter_memberships m on m.user_id = p.id and m.chapter_id = c.id and m.status = 'active'
    join public.organization_memberships o on o.user_id = p.id and o.organization_id = c.organization_id and o.status = 'active'
   where p.id = p_owner;
  if org is null or not private.group_time_zones_released(org) then
    -- Held, or a person in no group: step from the last instant, as before.
    due_at := private.next_personal_reminder_at(p_at, p_rule, p_zone);
    zone := p_zone;
    return;
  end if;
  zone := private.person_time_zone(p_owner);
  anchor := coalesce(p_anchor, p_at at time zone zone);
  step := coalesce(p_step, 0) + 1;
  due_at := private.personal_reminder_due(anchor, p_rule, step, zone);
  -- A move far east can put the next clock time before the one just delivered.
  while due_at <= p_at loop
    step := step + 1;
    due_at := private.personal_reminder_due(anchor, p_rule, step, zone);
  end loop;
end;
$function$;
revoke all on function private.personal_reminder_successor(uuid, timestamptz, text, text, timestamp, integer) from public, anon, authenticated, service_role;

-- Pending reminders follow their owner's group clock. A clock moves an
-- instant by at most 26 hours, so each minute's run looks at what is due
-- within 27; the first run of each hour looks at all of them. The reminder of
-- a person who has left their home group keeps its instant.
create function private.follow_personal_reminder_clocks()
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  moved integer;
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  with clocks as materialized (
    select r.owner_id, private.person_time_zone(r.owner_id) as zone
      from (select distinct p.owner_id from public.member_message_reminders p
             where p.source_kind = 'personal' and p.status = 'scheduled' and p.local_anchor is not null
               and (pg_catalog.date_part('minute', pg_catalog.now()) = 0 or p.remind_at < pg_catalog.now() + interval '27 hours')) r
     where exists (select 1 from public.member_profiles home join public.chapters c on c.id = home.chapter_id
             join public.member_chapter_memberships m on m.user_id = home.id and m.chapter_id = c.id and m.status = 'active'
             join public.organization_memberships o on o.user_id = home.id and o.organization_id = c.organization_id and o.status = 'active'
            where home.id = r.owner_id)
  ), projected as (
    select r.id, clocks.zone, private.personal_reminder_due(r.local_anchor, r.repeat_rule, r.occurrence, clocks.zone) as due_at
      from public.member_message_reminders r join clocks on clocks.owner_id = r.owner_id
     where r.source_kind = 'personal' and r.status = 'scheduled' and r.local_anchor is not null
       and r.time_zone is distinct from clocks.zone and r.remind_at > pg_catalog.now()
  )
  update public.member_message_reminders r
     set remind_at = projected.due_at, time_zone = projected.zone, updated_at = pg_catalog.now()
    from projected
   where r.id = projected.id and projected.due_at > pg_catalog.now();
  get diagnostics moved = row_count;
  return moved;
end;
$function$;
revoke all on function private.follow_personal_reminder_clocks() from public, anon, authenticated, service_role;

update private.account_lifecycle_manifest
   set export_columns = export_columns || array['local_anchor', 'occurrence']
 where schema_name = 'public' and table_name = 'member_message_reminders' and user_column = 'owner_id';

-- Every body below restates the one Main holds; refuse any other.
do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.account_lifecycle_export_member_message_reminders(uuid)'::pg_catalog.regprocedure) is distinct from '88aafef65c5e9b7337701e9317a07342' then
    raise exception 'unreviewed predecessor: private.account_lifecycle_export_member_message_reminders(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.dispatch_due_workflow_reminders(integer)'::pg_catalog.regprocedure) is distinct from 'fab51d1d015a2de2e5c1cf5dacc2ffa5' then
    raise exception 'unreviewed predecessor: private.dispatch_due_workflow_reminders(integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.learning_undo_message_reminder(text,jsonb)'::pg_catalog.regprocedure) is distinct from 'f86d3b1c301b5d15d5fe3abd6f0787b9' then
    raise exception 'unreviewed predecessor: private.learning_undo_message_reminder(text,jsonb)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.save_personal_reminder(uuid,text,text,timestamptz,text,text)'::pg_catalog.regprocedure) is distinct from '10e804bbd88683146db9e8164014113a' then
    raise exception 'unreviewed predecessor: public.save_personal_reminder(uuid,text,text,timestamptz,text,text)' using errcode = '55000';
  end if;
end;
$preflight$;

-- public.save_personal_reminder
create or replace function public.save_personal_reminder(
  p_id uuid, p_title text, p_note text, p_remind_at timestamptz, p_repeat text, p_time_zone text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  clean_title text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_note text := pg_catalog.btrim(coalesce(p_note, ''));
  rule text := coalesce(nullif(p_repeat, ''), 'none');
  saved public.member_message_reminders%rowtype;
  before_state jsonb;
  anchor timestamp;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_title) not between 1 and 160 or clean_title ~ '[[:cntrl:]]' then
    raise exception 'title must be 1 to 160 characters' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_note) > 500 then
    raise exception 'note is too long' using errcode = '22023';
  end if;
  if rule not in ('none', 'daily', 'weekly', 'monthly') then
    raise exception 'invalid repeat' using errcode = '22023';
  end if;
  if p_time_zone is null
     or not exists (select 1 from private.iana_timezone_names zone where zone.name = p_time_zone) then
    raise exception 'invalid time zone' using errcode = '22023';
  end if;
  if p_remind_at is null or p_remind_at <= pg_catalog.now()
     or p_remind_at > pg_catalog.now() + interval '1 year' then
    raise exception 'invalid reminder time' using errcode = '22023';
  end if;
  -- The clock time as typed, kept only when it was typed on the person's own
  -- released group clock. An older client, or a reminder made while group
  -- clocks are held, keeps its instant.
  if private.group_time_zones_released(private.current_member_organization())
     and p_time_zone = private.person_time_zone(caller) then
    anchor := p_remind_at at time zone p_time_zone;
  end if;
  if p_id is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('personal-reminders:' || caller::text, 0));
    -- The persisted reminder UUID identifies this create operation. A restarted
    -- client has only the normalized payload, so resolve it under the same
    -- per-owner lock as the insert. No extra copy of private text or device
    -- state. Cancelled, fired or edited-away drafts do not reserve the key.
    select r.* into saved from public.member_message_reminders r
    where r.owner_id = caller and r.source_kind = 'personal' and r.status = 'scheduled'
      and r.remind_at = p_remind_at and r.title = clean_title and r.note = clean_note
      and r.repeat_rule = rule and r.time_zone = p_time_zone
    order by r.id limit 1 for update;
    if not found then
      if (select pg_catalog.count(*) from public.member_message_reminders r
          where r.owner_id = caller and r.source_kind = 'personal' and r.status = 'scheduled') >= 200 then
        raise exception 'personal reminder limit reached' using errcode = '54000';
      end if;
      insert into public.member_message_reminders
        (owner_id, source_kind, title, note, remind_at, status, repeat_rule, audience, time_zone, local_anchor, occurrence)
      values (caller, 'personal', clean_title, clean_note, p_remind_at, 'scheduled', rule, 'me', p_time_zone, anchor, case when anchor is not null then 0 end)
      returning * into saved;
      perform private.learning_reminder_journal('message_reminder_set', saved.id, null);
    end if;
  else
    perform 1 from public.member_message_reminders r where r.id = p_id and r.owner_id = caller for update;
    before_state := private.learning_message_reminder_state(p_id);
    update public.member_message_reminders r
    set title = clean_title, note = clean_note, remind_at = p_remind_at, repeat_rule = rule,
        time_zone = p_time_zone, updated_at = pg_catalog.now(),
        -- A change of words alone keeps the series it belongs to.
        local_anchor = case when r.remind_at = p_remind_at and r.repeat_rule = rule and r.time_zone = p_time_zone then r.local_anchor else anchor end,
        occurrence = case when r.remind_at = p_remind_at and r.repeat_rule = rule and r.time_zone = p_time_zone then r.occurrence
          when anchor is not null then 0 end
    where r.id = p_id and r.owner_id = caller and r.source_kind = 'personal' and r.status = 'scheduled'
    returning * into saved;
    if not found then raise exception 'reminder not found' using errcode = 'P0002'; end if;
    perform private.learning_reminder_journal('message_reminder_change', saved.id, before_state);
  end if;
  return pg_catalog.jsonb_build_object(
    'id', saved.id, 'title', saved.title, 'note', saved.note, 'remindAt', saved.remind_at,
    'repeat', saved.repeat_rule, 'status', saved.status);
end;
end;
$function$;

-- private.dispatch_due_workflow_reminders
create or replace function private.dispatch_due_workflow_reminders(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  reminder record;
  src jsonb;
  recipient_lang text;
  notice_key text;
  copy_row private.notification_copy%rowtype;
  delivered_count integer := 0;
  failed_count integer := 0;
  delivery_error boolean := false;
  successor record;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid dispatch limit' using errcode = '22023';
  end if;
  begin
    perform private.follow_personal_reminder_clocks();
  exception when others then
    raise warning 'personal reminder clocks not followed (%)', sqlstate;
  end;
  begin
    for reminder in
      select pending.*
      from public.member_message_reminders pending
      where pending.status = 'scheduled'
        and pending.source_kind in ('task_item', 'event', 'personal')
        and pending.remind_at <= pg_catalog.now()
      order by pending.remind_at, pending.id
      limit p_limit
      for update skip locked
    loop
      begin
        select case when exists (
          select 1 from public.member_profiles p where p.id = reminder.owner_id and p.language = 'es'
        ) then 'es' else 'en' end into recipient_lang;
        -- REQ-UNIONGROUND-CALENDAR-REMINDERS-APPOINTMENTS-WORKLOAD-20261030:
        -- a personal reminder has no source to resolve. It is delivered in
        -- the app with its own title and note; a repeating one schedules its
        -- next occurrence as a new row (one notification per reminder row).
        if reminder.source_kind = 'personal' then
          select c.* into strict copy_row from private.notification_copy c
          where c.key = 'workflow.reminder.personal' and c.lang = recipient_lang;
          insert into public.member_notifications (user_id, title, body, kind, message_reminder_id, copy_key)
          values (reminder.owner_id, reminder.title,
                  case when nullif(pg_catalog.btrim(reminder.note), '') is null then copy_row.body else reminder.note end,
                  'general', reminder.id, copy_row.key)
          on conflict (message_reminder_id) do nothing;
          update public.member_message_reminders
          set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          if reminder.repeat_rule in ('daily', 'weekly', 'monthly') then
            select * into strict successor from private.personal_reminder_successor(
              reminder.owner_id, reminder.remind_at, reminder.repeat_rule, reminder.time_zone, reminder.local_anchor, reminder.occurrence);
            insert into public.member_message_reminders
              (owner_id, source_kind, title, note, remind_at, status, repeat_rule, audience, time_zone, local_anchor, occurrence)
            values (reminder.owner_id, 'personal', reminder.title, reminder.note, successor.due_at,
                    'scheduled', reminder.repeat_rule, 'me', successor.zone, successor.anchor, successor.step);
          end if;
          delivered_count := delivered_count + 1;
          continue;
        end if;
        src := private.cw_resolve_source(
          reminder.owner_id, private.cw_reminder_api_kind(reminder.source_kind), reminder.source_ref);
        if not coalesce((src ->> 'ok')::boolean, false) or src ->> 'state' in ('cancelled', 'removed') then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          failed_count := failed_count + 1;
          continue;
        end if;
        notice_key := case reminder.source_kind when 'task_item' then 'workflow.reminder.task' else 'workflow.reminder.event' end;
        select c.* into strict copy_row from private.notification_copy c
        where c.key = notice_key and c.lang = recipient_lang;
        insert into public.member_notifications (user_id, title, body, kind, message_reminder_id, copy_key)
        values (reminder.owner_id, copy_row.title,
                pg_catalog.replace(copy_row.body, '{title}', src ->> 'title'),
                'general', reminder.id, copy_row.key)
        on conflict (message_reminder_id) do nothing;
        update public.member_message_reminders
        set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = reminder.id;
        delivered_count := delivered_count + 1;
      exception when others then
        -- Roll back only this reminder, preserving earlier successes and allowing
        -- later rows to run. Do not put source or notification content in logs.
        failed_count := failed_count + 1;
        delivery_error := true;
        raise warning 'workflow reminder delivery failed (%)', sqlstate;
        begin
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
        exception when others then
          -- A broken status write must not undo another reminder's delivery.
          null;
        end;
      end;
    end loop;
  exception when others then
    -- A delivery fault must never abort the surrounding cron transaction.
    raise warning 'workflow reminder dispatch failed (%)', sqlstate;
    return pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0, 'error', true);
  end;
  return pg_catalog.jsonb_build_object('delivered', delivered_count, 'failed', failed_count, 'error', delivery_error);
end;
end;
$function$;

-- private.learning_undo_message_reminder
create or replace function private.learning_undo_message_reminder(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  image jsonb := p_entry -> 'before_image';
  reminder public.member_message_reminders%rowtype;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_message_reminders r where r.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_message_reminder_state(target);
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'message_reminder_set' then return null; end if;
    return image;
  elsif p_mode = 'check' then
    select r.* into reminder from public.member_message_reminders r where r.id = target and r.owner_id = caller;
    if reminder.id is null then
      raise exception 'this reminder is no longer yours to change' using errcode = '42501';
    end if;
    -- Removing your own reminder remains yours. Putting a channel-staff
    -- send back in the queue needs create_channel_here_reminder's current
    -- staff, channel, organization and feature authority, not ownership alone.
    if p_entry ->> 'action_kind' = 'message_reminder_change'
       and image ->> 'audience' = 'here' and image ->> 'status' in ('pending', 'scheduled')
       -- A validated older creation in this exact chain cancels the
       -- reminder before commit. No send is requeued by that net undo.
       -- Standalone change undo has no such creation in its chain.
       and not exists (
         select 1 from private.learning_action_journal j
         where j.id::text in (select value from pg_catalog.jsonb_array_elements_text(
             coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)))
           and j.action_kind = 'message_reminder_set' and j.state = 'active'
           and j.target_table = p_entry ->> 'target_table' and j.target_id = target::text
           and j.actor_user_id = caller and j.organization_id = (p_entry ->> 'organization_id')::uuid
           and (j.created_at, j.id) < ((p_entry ->> 'created_at')::timestamptz, (p_entry ->> 'id')::uuid))
       and not exists (
         select 1 from public.chapter_spaces space
         join public.chapters chapter on chapter.id = space.chapter_id
         where space.id::text = reminder.source_ref and reminder.source_kind = 'space'
           and space.archived_at is null and private.can_read_chapter_space(space)
           and chapter.organization_id = private.current_member_organization()
           and private.organization_feature_enabled(chapter.organization_id, 'features.messaging.remind_here')
           and private.remind_here_staff_reads_space(caller, space.id)) then
      raise exception 'channel staff reminder authority required' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  if p_entry ->> 'action_kind' = 'message_reminder_set' then
    update public.member_message_reminders r
    set status = 'cancelled', updated_at = pg_catalog.now()
    where r.id = target and r.owner_id = caller and r.status in ('pending', 'scheduled');
  else
    update public.member_message_reminders r
    set status = image ->> 'status', remind_at = (image ->> 'remind_at')::timestamptz, note = image ->> 'note',
        title = image ->> 'title', repeat_rule = image ->> 'repeat_rule', time_zone = image ->> 'time_zone',
        audience = image ->> 'audience', snooze_count = (image ->> 'snooze_count')::smallint,
        completed_at = (image ->> 'completed_at')::timestamptz, delivered_at = (image ->> 'delivered_at')::timestamptz,
        -- The restored instant stands; a later repeat takes its clock time from it.
        local_anchor = null, occurrence = null,
        updated_at = pg_catalog.now()
    where r.id = target and r.owner_id = caller;
  end if;
  return null;
end;
end;
$function$;


-- ===== The locks, last =====
-- Everything above only makes or restates functions and jobs, and makes one new
-- table. From here the pages that read cases, deadlines, dues and reminders wait
-- until the commit, so nothing slow but the one check follows.

-- Each sorts after the ordinary zone trigger, which sees the row first and leaves no marker.
create trigger member_cases_time_zone_fill before insert or update of time_zone on public.member_cases
for each row execute function private.fill_stored_time_zone();
alter table public.member_cases enable always trigger member_cases_time_zone_fill;
alter table public.member_cases alter column time_zone set default '';
create trigger casework_deadlines_time_zone_fill before insert or update of time_zone on public.casework_deadlines
for each row execute function private.fill_stored_time_zone();
alter table public.casework_deadlines enable always trigger casework_deadlines_time_zone_fill;
alter table public.casework_deadlines alter column time_zone set default '';
create trigger m20_retaliation_flag_time_zone_fill before insert or update of time_zone on public.casework_retaliation_flags
for each row execute function private.fill_stored_time_zone();
alter table public.casework_retaliation_flags enable always trigger m20_retaliation_flag_time_zone_fill;
alter table public.casework_retaliation_flags alter column time_zone set default '';
create trigger m20_dues_obligation_time_zone_fill before insert or update of time_zone on public.dues_obligations
for each row execute function private.fill_stored_time_zone();
alter table public.dues_obligations enable always trigger m20_dues_obligation_time_zone_fill;
alter table public.dues_obligations alter column time_zone set default '';

alter table public.member_message_reminders
  add column local_anchor timestamp without time zone,
  add column occurrence integer,
  add constraint member_message_reminders_personal_anchor check (
    case when local_anchor is null then occurrence is null
      else source_kind = 'personal' and occurrence is not null and occurrence >= 0 end);
comment on column public.member_message_reminders.local_anchor is
  'The clock time a personal reminder''s series was set for, on the owner''s group clock (#9446); null when only the instant is known.';
comment on column public.member_message_reminders.occurrence is 'Which repeat of local_anchor this row is; 0 is the first.';

-- private.account_lifecycle_export_member_message_reminders
create or replace function private.account_lifecycle_export_member_message_reminders(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', t.id, 'owner_id', t.owner_id, 'source_kind', t.source_kind,
    'private_message_id', t.private_message_id, 'channel_post_id', t.channel_post_id,
    'task_message_id', t.task_message_id, 'source_ref', t.source_ref, 'audience', t.audience,
    'note', t.note, 'title', t.title, 'repeat_rule', t.repeat_rule, 'time_zone', t.time_zone, 'remind_at', t.remind_at, 'status', t.status, 'snooze_count', t.snooze_count,
    'completed_at', t.completed_at, 'created_at', t.created_at,
    'delivered_at', t.delivered_at, 'updated_at', t.updated_at,
    'local_anchor', t.local_anchor, 'occurrence', t.occurrence) order by t.created_at, t.id), '[]'::jsonb)
  from public.member_message_reminders t where t.owner_id = p_caller;
$function$;

-- Reviewed call-graph change, once for the whole file, because reading the call
-- graph is its slowest step: the restated functions keep their lifecycle
-- receipts, the new forms, the ledger and the four triggers take theirs, and a
-- form that is gone leaves none.
with surface as materialized (
  select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
    from private.account_lifecycle_trigger_surface() s
), gone as (
  delete from private.account_lifecycle_trigger_review r
   where ((r.kind = 'trigger' and r.object_name in ('member_cases_time_zone_fill', 'casework_deadlines_time_zone_fill', 'm20_retaliation_flag_time_zone_fill', 'm20_dues_obligation_time_zone_fill'))
      or (r.schema_name = 'private' and (r.table_name = 'report_clock_changes' or (r.kind = 'function'
        and pg_catalog.split_part(r.object_name, '(', 1) in ('chapter_connection_previous_quarter', 'fill_stored_time_zone', 'follow_personal_reminder_clocks', 'issue_digest_completed_week', 'issue_intelligence_family_signal', 'personal_reminder_due', 'personal_reminder_successor', 'record_report_clocks', 'report_day', 'report_day_start', 'usage_digest_windows')))))
     and not exists (select 1 from surface s
       where s.kind = r.kind and s.schema_name = r.schema_name and s.table_name = r.table_name and s.object_name = r.object_name)
)
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from surface s
 where (s.kind = 'trigger' and s.schema_name = 'public' and s.object_name in ('member_cases_time_zone_fill', 'casework_deadlines_time_zone_fill', 'm20_retaliation_flag_time_zone_fill', 'm20_dues_obligation_time_zone_fill'))
    or (s.schema_name in ('public', 'private') and (s.table_name = 'report_clock_changes' or (s.kind = 'function'
      and pg_catalog.split_part(s.object_name, '(', 1) in ('account_lifecycle_export_member_message_reminders', 'award_steward_interaction', 'boost_weekly_question', 'case_deadline_notice_sweep', 'chapter_connection_previous_quarter', 'chapter_connection_workspace', 'dispatch_due_workflow_reminders', 'enqueue_notification_deliveries', 'evaluate_contextual_pulse_in_context', 'fill_stored_time_zone', 'follow_personal_reminder_clocks', 'freeze_chapter_connection_issue_aggregates', 'generate_analytics_usage_digests', 'generate_issue_intelligence_weekly_digests', 'get_chapter_standing', 'get_member_engagement_snapshot', 'get_member_referral_summary', 'get_member_rewards_summary', 'get_member_union_statistics', 'get_pulse_casework', 'get_pulse_days_to_resolve', 'get_pulse_history', 'get_pulse_open_overdue', 'get_pulse_resolution_rate', 'issue_digest_completed_week', 'issue_intelligence_family_signal', 'learning_undo_message_reminder', 'list_weekly_questions', 'pay_waiting_member_referrals', 'personal_reminder_due', 'personal_reminder_successor', 'promote_weekly_question', 'pulse_casework_rows', 'pulse_chart_values', 'pulse_days_to_resolve_owners', 'quarterly_survey_gate_state', 'record_report_clocks', 'report_day', 'report_day_start', 'save_personal_reminder', 'set_chapter_connection_source_tags', 'staff_deadline_notice_sweep', 'submit_weekly_poll_question', 'submit_weekly_question', 'take_pulse_weekly_snapshots', 'usage_digest_bucket', 'usage_digest_window_publishable', 'usage_digest_windows'))))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
