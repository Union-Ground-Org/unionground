-- #13551: two of the ready-made Chapter Pulse charts that can be built from what
-- the product records today. Definitions: C and G of
-- project decision (nine answers).
--
--   03 Steward coverage  public.get_pulse_steward_coverage
--   09 Engagement score  public.get_pulse_engagement_score
--
-- #15725: the Engagement score, and the website's average engagement
-- (public.get_organization_analytics_snapshot), in whole points.
--
-- Not here, although the file's name still says so: Engagement mix (13) and At
-- a glance (10). Their exact weekly and monthly counts beside an average over
-- the same records would give away the size of a week or month that is hidden,
-- rounded or not. They need another design first.
--
-- Privacy. Floors alone do not stop one released number being subtracted from
-- another, so the score has a release layer, private.pulse_answers:
--
-- 1. One answer per chapter, figure and finished period, ever. The first
--    authorized read works it out and stores it; every later read, by anyone
--    who may open the chart, gets the stored answer. There is no second
--    version of a number to compare with the first, and no reader-specific
--    one: a reader who may not see every active member of the chapter gets no
--    figure at all.
-- 2. Every answer rests on at least the organization's floor of different
--    people. Zero is an answer; one to one less than the floor is withheld,
--    and a withheld period stays withheld.
-- 3. Answers that do overlap are compared before release, from salted
--    witnesses of who and what each one counted:
--      * two months' scores: the people whose own contribution differs must be
--        nobody or at least the floor;
--      * the score and each of its six parts, and any single week or month of
--        the 180 days: the active members outside it must be nobody or at
--        least the floor. The score averages today's members over 180 days;
--        counts elsewhere keep people who have left, whole months, and no
--        cancelled event. So where one week or month holds all of the score,
--        the people behind records only that count holds must be nobody or at
--        least the floor;
--      * the score and each part, and every meeting, survey, ballot and poll
--        with the floor of people (Meeting turnout, the calendar, survey
--        reports and results count them exactly): the members with anything
--        outside all of those together must be nobody or at least the floor.
--        When there is nobody, no smaller item may exist, and the people
--        whose counted record the whole score leaves out must be nobody or
--        at least the floor (as far as the week and the month in which the
--        180 days begin; older answers are not looked for).
--    What this last check does not do: the four roles that may open the score
--    read the exact number of people at a meeting, survey, ballot or poll of
--    ANY size on their own screens (public.get_admin_events,
--    get_channel_poll_tally, get_staff_engagement_snapshot, get_ballot_tally,
--    get_organization_survey_report). For them no such item is hidden, and
--    they could also take the small ones away. What is left is then only
--    questions, replies and contacts, perhaps of fewer people than the floor.
--    The same readers read those one by one, and the website's live average
--    gives them the same total for any day with no check at all. So the check
--    keeps the score from being a new way to a small group by the counts the
--    Pulse shows; it does not hide anything these roles cannot read already.
--    A chapter under 67 members gets no score: the fewer members, the fewer
--    records one point stands for.
-- 4. Whole points on the phone and on the website, made from the tenth that was
--    sent before: a small chapter's tenth told how many records are behind it.
--    A whole point made from the tenth never tells more than the tenth, in one
--    look or in many. The website's average is live and has no check like
--    those above; it is shown in every chapter that has the floor of members,
--    as before.
--
-- Raising the floor hides a stored answer whose smallest group is now too
-- small; lowering it never releases a withheld one. A person's later account
-- deletion, withdrawal or corrected record leaves a stored score as it was: it
-- names nobody, and a second version would be the disclosure.
--
-- Steward coverage is about worksites, not people, and is live. A worksite is
-- listed only while its member group meets the floor, so a change of the
-- headline is always a change for at least that many members. A worksite's
-- number of stewards is shown only when private.pulse_release_safe accepts the
-- steward and member groups behind it (the set C1048 repaired); otherwise the
-- worksite reads covered or not covered, with the number hidden.
--
-- Locks: every read takes the shared read admission first, as every Pulse read
-- does (#12895). The two new tables carry the usual case-graph gates, and both
-- gates admit an admitted read's INSERT into them, as they do for the other
-- frozen Pulse periods: the rows hold no account or case id. Two first reads
-- of one chapter are serialized by its key row.
--
-- Rollback: supabase/rollback/20261221067139_pulse_coverage_score_mix_glance.sql.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  pin record;
begin
  for pin in select * from (values
    ('private.pulse_layout_options(text,text)', 'fa8bbfd5502840fc4f76c1b530b1f7ca'),
    ('private.pulse_release_safe(uuid,jsonb)', '3851715860dc33b0fd5135b3e93ec922'),
    ('public.get_organization_analytics_snapshot()', '08f7c2a3dc751a462c4a51ea3f8ae005'),
    ('private.lock_case_graph_statement()', 'b791f9fb1a5f490b66ebef8181297c6b'),
    ('private.lock_case_graph_row_keys()', '547f3aa053a37b6d2d061d238643384a')
  ) as checked(signature, hash) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(pin.signature))
      is distinct from pin.hash then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

create table private.pulse_answer_keys (
  organization_id uuid not null,
  chapter_id text not null,
  secret bytea not null default extensions.gen_random_bytes(32) check (pg_catalog.octet_length(secret) = 32),
  primary key (organization_id, chapter_id),
  constraint pulse_answer_keys_organization_id_chapter_id_fkey
    foreign key (organization_id, chapter_id)
    references public.chapters(organization_id, id) on update cascade on delete cascade
);
alter table private.pulse_answer_keys enable row level security;
alter table private.pulse_answer_keys force row level security;
revoke all on table private.pulse_answer_keys from public, anon, authenticated, service_role;
comment on table private.pulse_answer_keys is
  '#13551: RPC-only. One secret per chapter that salts the witnesses in private.pulse_answers; its row also serializes the first read of a period. Never returned, never rotated while answers exist.';

create table private.pulse_answers (
  organization_id uuid not null,
  chapter_id text not null,
  chart text not null,
  measure text not null,
  period date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  time_zone text not null,
  state text not null constraint pulse_answers_state
    check (state in ('ready', 'withheld', 'no_eligible_records')),
  figure numeric,
  smallest_group integer,
  witnesses text[] not null default '{}'::text[],
  answered_at timestamptz not null default pg_catalog.now(),
  constraint pulse_answers_pkey primary key (organization_id, chapter_id, chart, measure, period),
  constraint pulse_answers_period check (ends_at > starts_at),
  constraint pulse_answers_figure check (
    case state when 'ready' then figure is not null and figure >= 0 and smallest_group > 0 and pg_catalog.cardinality(witnesses) > 0
      else figure is null and smallest_group is null and pg_catalog.cardinality(witnesses) = 0 end),
  constraint pulse_answers_measure check (
    chart = 'engagement-score' and measure in ('score','meeting_check_in','qa_contribution','poll_vote','survey_response','event_rsvp','authorized_contact')),
  constraint pulse_answers_organization_id_chapter_id_fkey
    foreign key (organization_id, chapter_id)
    references private.pulse_answer_keys(organization_id, chapter_id) on update cascade on delete cascade
);
alter table private.pulse_answers enable row level security;
alter table private.pulse_answers force row level security;
revoke all on table private.pulse_answers from public, anon, authenticated, service_role;
comment on table private.pulse_answers is
  '#13551: RPC-only. The one answer of a Pulse figure for a chapter and a finished period, stored at its first read and served unchanged. Witnesses are salted, truncated person:record digests used only to compare overlapping answers before release; they name nobody and are never returned. Never prune or recompute a row: a second version of an answer could be subtracted from the first.';

-- The two case-graph gates, each its latest definition with the two new tables
-- added to the frozen Pulse periods an admitted read may insert.
CREATE OR REPLACE FUNCTION private.lock_case_graph_statement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' and tg_table_schema = 'public'
     and tg_table_name in ('organization_audit_events', 'organization_network_access_events')
     and private.lifecycle_read_admitted() then
    return null;
  end if;
  -- #12895: an admitted Pulse read keeps its privacy partition and its frozen
  -- month and week rows without upgrading to the exclusive graph lock.
  if tg_table_schema = 'private' and (
      (tg_op in ('INSERT', 'UPDATE') and tg_table_name = 'pulse_release_partitions')
      or (tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks', 'pulse_casework_frozen_weeks', 'workload_report_periods', 'pulse_answer_keys', 'pulse_answers')))
     and private.lifecycle_read_admitted() then
    return null;
  end if;
  if tg_table_schema='public' and (
      (tg_op='INSERT' and tg_table_name in ('organization_engagement_events','organization_page_views','organization_failed_login_attempts'))
      or (tg_op='UPDATE' and tg_table_name='organization_page_views'))
      and private.lifecycle_telemetry_admitted() then
    return null;
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  return null;
end;
$function$
;
CREATE OR REPLACE FUNCTION private.lock_case_graph_row_keys()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare auth_ids uuid[]; case_ids uuid[]; row_data jsonb; column_name text; key_count integer; locks_taken text;
begin
  if tg_op = 'INSERT' and tg_table_schema = 'public'
     and tg_table_name in ('organization_audit_events', 'organization_network_access_events')
     and private.lifecycle_read_admitted() then
    return new;
  end if;
  -- #12895: an admitted Pulse read keeps its privacy partition and its frozen
  -- month and week rows without upgrading to the exclusive graph lock.
  if tg_table_schema = 'private' and (
      (tg_op in ('INSERT', 'UPDATE') and tg_table_name = 'pulse_release_partitions')
      or (tg_op = 'INSERT' and tg_table_name in ('pulse_member_action_months', 'pulse_activity_weeks', 'workload_report_periods', 'pulse_answer_keys', 'pulse_answers')))
     and private.lifecycle_read_admitted() then
    return new;
  end if;
  -- #12684: an admitted Casework read freezes a completed week for its own
  -- reader only; the row's one account key is the caller, whom the admitted
  -- read already holds against deletion.
  if tg_table_schema = 'private' and tg_op = 'INSERT' and tg_table_name = 'pulse_casework_frozen_weeks'
     and (pg_catalog.to_jsonb(new) ->> 'reader_id') = auth.uid()::text
     and private.lifecycle_read_admitted() then
    return new;
  end if;
  if tg_table_schema='public' and tg_op in ('INSERT','UPDATE')
      and tg_table_name in ('organization_engagement_events','organization_page_views','organization_failed_login_attempts')
      and private.lifecycle_telemetry_admitted() then
    row_data := pg_catalog.to_jsonb(new);
    if tg_op='INSERT' and tg_table_name='organization_engagement_events'
        and row_data->>'event_type'='page_view' and row_data->>'user_id'=auth.uid()::text
        and (row_data->>'occurred_at')::timestamptz=pg_catalog.now() then
      return new;
    elsif tg_op='INSERT' and tg_table_name='organization_failed_login_attempts'
        and (select auth.role())='service_role' and row_data->>'member_user_id' is not null
        and row_data->>'status'='open' and row_data->>'reviewed_by' is null
        and row_data->>'reviewed_at' is null and row_data->>'disposition_note' is null
        and (row_data->>'occurred_at')::timestamptz=pg_catalog.now() then
      return new;
    elsif tg_table_name='organization_page_views' and auth.uid() is not null then
      if tg_op='INSERT' and (row_data->>'view_count')::bigint=1 then return new; end if;
      if tg_op='UPDATE' and (row_data-'view_count') is not distinct from (pg_catalog.to_jsonb(old)-'view_count')
          and (row_data->>'view_count')::bigint=(pg_catalog.to_jsonb(old)->>'view_count')::bigint+1 then return new; end if;
    end if;
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  auth_ids := array[]::uuid[];
  case_ids := array[]::uuid[];
  for row_data in select value from pg_catalog.jsonb_array_elements(
    pg_catalog.jsonb_build_array(case when tg_op <> 'INSERT' then pg_catalog.to_jsonb(old) end,
      case when tg_op <> 'DELETE' then pg_catalog.to_jsonb(new) end)) loop
    -- An argument lists bare columns ('user_id') or catalogue foreign-key
    -- column lists ('{created_by},{case_id,organization_id,chapter_id}'). A
    -- braced list names the column that references the parent's id first.
    for column_name in select coalesce(m[1], m[2]) from pg_catalog.regexp_matches(
        coalesce(tg_argv[0], ''), '\{([^,{}]+)[^{}]*\}|([^,{}]+)', 'g') m loop
      auth_ids := pg_catalog.array_append(auth_ids, (row_data ->> column_name)::uuid);
    end loop;
    for column_name in select coalesce(m[1], m[2]) from pg_catalog.regexp_matches(
        coalesce(tg_argv[1], ''), '\{([^,{}]+)[^{}]*\}|([^,{}]+)', 'g') m loop
      case_ids := pg_catalog.array_append(case_ids, (row_data ->> column_name)::uuid);
    end loop;
  end loop;
  auth_ids := array(select distinct id from pg_catalog.unnest(auth_ids) id where id is not null);
  case_ids := array(select distinct id from pg_catalog.unnest(case_ids) id where id is not null);
  key_count := pg_catalog.cardinality(auth_ids) + pg_catalog.cardinality(case_ids);
  -- At most 256 row-key acquisitions per transaction. Every key is taken under
  -- the exclusive (509, 700) graph lock held above until commit, so past the
  -- budget a bulk statement stays serialized and only stops adding lock-table
  -- entries. A malformed or negative counter spends the budget.
  locks_taken := coalesce(pg_catalog.current_setting('private.case_graph_row_key_locks', true), '');
  if locks_taken = '' then locks_taken := '0'; end if;
  if key_count > 0 and locks_taken ~ '^[0-9]{1,6}$' and locks_taken::integer + key_count <= 256 then
    perform private.lock_case_graph(auth_ids, case_ids);
    perform pg_catalog.set_config('private.case_graph_row_key_locks', (locks_taken::integer + key_count)::text, true);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$function$
;

create trigger a00_case_graph_lock before insert or update or delete on private.pulse_answer_keys
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.pulse_answer_keys
for each row execute function private.lock_case_graph_row_keys('', '');
create trigger a00_case_graph_lock before insert or update or delete on private.pulse_answers
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.pulse_answers
for each row execute function private.lock_case_graph_row_keys('', '');

-- Who may open the engagement figures: the organization-wide staff roles of the
-- website's Analytics (private.has_organization_role), for a union
-- organization, in a full session. A Steward is limited to a unit and a
-- chapter-only officer has no Analytics right, so neither is offered them.
create function private.pulse_engagement_allowed(p_org uuid, p_hat text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select coalesce(p_org is not null and p_hat in ('coordinator','advisor','vp','admin')
    and private.organization_is_union(p_org)
    and not private.member_pin_session_restricted()
    and private.has_organization_role(p_org, array[p_hat]), false);
$function$;
revoke all on function private.pulse_engagement_allowed(uuid,text) from public,anon,authenticated,service_role;

-- True when this hat can see every active member of the chapter. A figure is
-- never worked out over part of a chapter.
create function private.pulse_chapter_visible(p_org uuid, p_chapter text, p_hat text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select not exists (
    select 1 from public.member_chapter_memberships c
    join public.organization_memberships o on o.user_id = c.user_id and o.organization_id = p_org and o.status = 'active'
    where c.chapter_id = p_chapter and c.status = 'active'
      and c.user_id not in (select private.staff_visible_member_ids(p_hat)));
$function$;
revoke all on function private.pulse_chapter_visible(uuid,text,text) from public,anon,authenticated,service_role;

create function private.pulse_answer_people(p_witnesses text[])
returns integer language sql immutable set search_path = '' as $function$
  select pg_catalog.count(distinct pg_catalog.split_part(w, ':', 1))::integer from pg_catalog.unnest(p_witnesses) w;
$function$;
revoke all on function private.pulse_answer_people(text[]) from public,anon,authenticated,service_role;

-- The people behind what is in the first list and not in the second.
create function private.pulse_answer_rest(p_from text[], p_less text[])
returns integer language sql immutable set search_path = '' as $function$
  select private.pulse_answer_people(array(
    select pg_catalog.unnest(p_from) except select pg_catalog.unnest(p_less)));
$function$;
revoke all on function private.pulse_answer_rest(text[],text[]) from public,anon,authenticated,service_role;

-- Stored answer as a reader may see it now, or null when none is stored.
create function private.pulse_answer(p_org uuid, p_chapter text, p_chart text, p_measure text, p_period date, p_floor integer)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select case when a.state = 'ready' and a.smallest_group < p_floor then pg_catalog.jsonb_build_object('state', 'withheld')
    when a.state = 'ready' then pg_catalog.jsonb_build_object('state', 'ready', 'value', a.figure)
    else pg_catalog.jsonb_build_object('state', a.state) end
  from private.pulse_answers a
  where a.organization_id = p_org and a.chapter_id = p_chapter and a.chart = p_chart
    and a.measure = p_measure and a.period = p_period;
$function$;
revoke all on function private.pulse_answer(uuid,text,text,text,date,integer) from public,anon,authenticated,service_role;

-- Salt the records an answer counts. Each input is <person uuid>|<record>.
create function private.pulse_answer_witnesses(p_secret bytea, p_records text[])
returns text[] language sql immutable set search_path = '' as $function$
  select coalesce(pg_catalog.array_agg(distinct
    pg_catalog.left(pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(pg_catalog.split_part(r, '|', 1), 'UTF8'), p_secret, 'sha256'), 'hex'), 16)
    || ':' || pg_catalog.left(pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(r, 'UTF8'), p_secret, 'sha256'), 'hex'), 16)), '{}'::text[])
  from pg_catalog.unnest(p_records) r;
$function$;
revoke all on function private.pulse_answer_witnesses(bytea,text[]) from public,anon,authenticated,service_role;

-- The smallest group a release of this score or part would describe, or null
-- when a group between one person and the floor would show. The caller holds
-- the chapter's key row.
create function private.pulse_answer_smallest(p_org uuid, p_chapter text, p_measure text, p_witnesses text[], p_figure numeric, p_floor integer)
returns integer language plpgsql stable security definer set search_path = '' as $function$
declare
  groups integer[] := array[private.pulse_answer_people(p_witnesses)];
  other record;
begin
  if p_floor is null or p_floor < 1 then return null; end if;
  for other in select a.witnesses from private.pulse_answers a
    where a.organization_id = p_org and a.chapter_id = p_chapter and a.chart = 'engagement-score' and a.measure = p_measure
      and a.state = 'ready' and a.figure is distinct from p_figure
  loop
    groups := groups || private.pulse_answer_rest(p_witnesses, other.witnesses)
      || private.pulse_answer_rest(other.witnesses, p_witnesses);
  end loop;
  if exists (select 1 from pg_catalog.unnest(groups) g where g > 0 and g < p_floor) then return null; end if;
  return coalesce((select pg_catalog.min(g) from pg_catalog.unnest(groups) g where g > 0), p_floor);
end;
$function$;
revoke all on function private.pulse_answer_smallest(uuid,text,text,text[],numeric,integer) from public,anon,authenticated,service_role;

-- Store one answer. A null group withholds it for good.
create function private.pulse_answer_store(p_org uuid, p_chapter text, p_chart text, p_measure text, p_period date,
  p_starts timestamptz, p_ends timestamptz, p_zone text, p_witnesses text[], p_figure numeric, p_smallest integer)
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
  insert into private.pulse_answers (organization_id, chapter_id, chart, measure, period, starts_at, ends_at, time_zone, state, figure, smallest_group, witnesses)
  select p_org, p_chapter, p_chart, p_measure, p_period, p_starts, p_ends, p_zone, s.state,
    case when s.state = 'ready' then p_figure end, case when s.state = 'ready' then p_smallest end,
    case when s.state = 'ready' then p_witnesses else '{}'::text[] end
  from (select case when p_smallest is null then 'withheld' when pg_catalog.cardinality(p_witnesses) = 0 then 'no_eligible_records' else 'ready' end as state) s
  on conflict on constraint pulse_answers_pkey do nothing;
end;
$function$;
revoke all on function private.pulse_answer_store(uuid,text,text,text,date,timestamptz,timestamptz,text,text[],numeric,integer) from public,anon,authenticated,service_role;

-- The leaders who may open Steward coverage: those who run the chapter's
-- roles, units and committees (the President wears the vp hat).
create function private.pulse_coverage_allowed(p_chapter text, p_hat text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select coalesce(p_hat in ('vp','admin') and private.chapter_access_leadership(p_chapter), false);
$function$;
revoke all on function private.pulse_coverage_allowed(text,text) from public,anon,authenticated,service_role;

-- For a score over a long window, the groups that taking other counts of
-- single records away from it would describe. A null kind takes all six
-- together. Null when one of the groups is between one person and the floor.
-- The score holds what today's members did in the window. Counts elsewhere hold
-- whole meetings, weeks and months, people who have left, and an event's
-- check-ins and RSVPs on the event's day, but nothing of an event since
-- cancelled or deleted.
--   * Members with anything the score holds outside a single week, or a single
--     month.
--   * People with a record in the counts and not in the score. They show when
--     one week or month holds all of the score.
--   * Members with anything outside ALL the items with the floor of people: a
--     meeting, survey, ballot or poll, which the Pulse and other screens count
--     exactly. (The roles that open the score read the smaller ones as well;
--     the head of the migration says what that means.) When there is nobody,
--     no smaller item may exist (only people who have left were in it), and
--     for the six together the people whose counted record the score leaves
--     out or caps are such a group too. One kind alone does not tell that
--     number: a point stands for many records, and nobody knows that there is
--     one to look for. For one kind alone, the smaller items must not all
--     have one person, or all one less than the floor: their sum would give
--     each. An item nobody of today's members was in is among them.
-- Null, too, in a chapter under 67 members: the fewer members, the fewer
-- records one point stands for.
create function private.pulse_outside_smallest(p_org uuid, p_chapter text, p_type text, p_starts timestamptz, p_ends timestamptz, p_zone text, p_floor integer)
returns integer language sql stable security definer set search_path = '' as $function$
  with roster as materialized (
    select c.user_id from public.member_chapter_memberships c
    join public.organization_memberships o on o.user_id = c.user_id and o.organization_id = p_org and o.status = 'active'
    where c.chapter_id = p_chapter and c.status = 'active'
  ), opens as materialized (
    -- The week and the month the window begins in, from their first day.
    select least(pg_catalog.date_trunc('week', p_starts at time zone p_zone), pg_catalog.date_trunc('month', p_starts at time zone p_zone)) at time zone p_zone as at
  ), events as materialized (
    select private.engagement_source_key('event:' || m.id) as source_id, m.starts_at from public.member_events m
    where m.chapter_id = p_chapter and m.cancelled_at is null
  ), ledger as materialized (
    -- A hashed lookup: a join on the roster was planned as a loop over it.
    select e.user_id, e.event_type, e.occurred_at >= p_starts and e.occurred_at < p_ends and e.user_id in (select r.user_id from roster r) as scored,
      case when e.event_type in ('meeting_check_in', 'event_rsvp') and pg_catalog.starts_with(e.source_id, 'event:') then m.starts_at else e.occurred_at end as at,
      -- People who answered the same survey, ballot, poll or meeting share its
      -- key; a question, a reply or a contact is one person's by nature. A
      -- cancelled meeting is counted nowhere.
      case when e.event_type in ('qa_contribution', 'authorized_contact') then null
        when e.event_type in ('meeting_check_in', 'event_rsvp') and pg_catalog.starts_with(e.source_id, 'event:') then m.source_id else e.source_id end as item
    from public.organization_engagement_events e
    left join events m on m.source_id = e.source_id
    where e.organization_id = p_org and e.chapter_id = p_chapter and e.event_type <> 'page_view'
      and (p_type is null or e.event_type = p_type)
  ), kept as materialized (
    select * from ledger where scored or (at >= (select opens.at from opens) and at < p_ends)
  ), items as materialized (
    -- The ledger holds a person once for each item.
    select event_type, item, pg_catalog.count(*) as people, pg_catalog.count(*) filter (where scored) as scored
    from kept where item is not null group by event_type, item
  ), beside as materialized (
    -- Each record, and whether the item it belongs to is shown.
    select k.user_id, k.event_type, k.scored, k.item is not null as itemized, coalesce(i.people >= p_floor, false) as shown
    from kept k left join items i on i.event_type = k.event_type and i.item = k.item
  ), rest as materialized (
    select pg_catalog.count(*) as people, coalesce(pg_catalog.sum(person.other_records), 0) as other_records from (
      select pg_catalog.count(*) filter (where not itemized) as other_records from beside where scored and not shown group by user_id) person
  ), left_out as materialized (
    -- Read only when nobody is left: the score leaves a shown record out, or
    -- caps the kind it is of.
    select user_id from beside where shown and not scored
    union
    select user_id from beside where scored group by user_id, event_type
      having pg_catalog.count(*) > case event_type when 'meeting_check_in' then 10 when 'qa_contribution' then 15 when 'event_rsvp' then 8
        when 'survey_response' then 3 else 5 end
  ), seen as materialized (
    -- A record that no count holds has no week and no month.
    select distinct user_id, scored, at is not null as counted,
      coalesce(pg_catalog.date_trunc('week', at at time zone p_zone), 'infinity'::timestamp) as week,
      coalesce(pg_catalog.date_trunc('month', at at time zone p_zone), 'infinity'::timestamp) as month
    from kept
  ), active as materialized (
    select user_id, pg_catalog.count(distinct week) as weeks, pg_catalog.min(week) as week,
      pg_catalog.count(distinct month) as months, pg_catalog.min(month) as month
    from seen where scored group by user_id
  ), single as materialized (
    select 'week' as length, week as period, (select pg_catalog.count(*) from active) - pg_catalog.count(*) as outside
      from active where weeks = 1 and week < 'infinity' group by week
    union all
    select 'month', month, (select pg_catalog.count(*) from active) - pg_catalog.count(*)
      from active where months = 1 and month < 'infinity' group by month
  ), described as (
    select outside as people from single
    union all
    select (select pg_catalog.count(distinct s.user_id) from seen s where s.counted and not s.scored
      and case single.length when 'week' then s.week else s.month end = single.period)
    from single where outside = 0
    union all
    select case when rest.people > 0 then rest.people when p_type is null then (select pg_catalog.count(*) from left_out) else 0 end from rest
  )
  select case when (select pg_catalog.count(*) from roster) < 67
      or exists (select 1 from described where people > 0 and people < p_floor)
      or ((select rest.people from rest) = 0 and exists (select 1 from items where people < p_floor))
      or (p_type is not null and (select other_records from rest) = 0
        and (select pg_catalog.min(scored) = pg_catalog.max(scored) and pg_catalog.min(scored) in (1, p_floor - 1)
          from items where people < p_floor)) then null
    else coalesce((select pg_catalog.min(people) from described where people > 0), p_floor)::integer end;
$function$;
revoke all on function private.pulse_outside_smallest(uuid,text,text,timestamptz,timestamptz,text,integer) from public,anon,authenticated,service_role;

-- 09. Engagement score (rule G): the website Analytics formula unchanged
-- (get_organization_analytics_snapshot, engagementMean: six capped, weighted
-- kinds over 180 days, averaged over the chapter's active members), over the
-- 180 days that end with the last completed month. In whole points, here and
-- on the website, each made from the tenth: so a score never tells more than
-- the tenth did, and the parts can add up to a point or two more or less.
create function public.get_pulse_engagement_score(p_chapter_id text, p_hat text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  chart constant text := 'engagement-score';
  kinds constant text[] := array['meeting_check_in','qa_contribution','event_rsvp','poll_vote','survey_response','authorized_contact'];
  org uuid; zone text; month_start date; month_end date; first_day date; from_instant timestamptz; to_instant timestamptz;
  floor_value integer; salt bytea; answer jsonb; parts jsonb; item record; seen text[]; smallest integer; outside integer; members integer;
  scores jsonb; part_figures numeric[] := '{}'::numeric[]; part_groups integer[] := '{}'::integer[]; part_safe boolean := true;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id, p_hat);
  if not private.pulse_engagement_allowed(org, p_hat) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  if private.quarterly_survey_gate_locks_caller() then return pg_catalog.jsonb_build_object('state', 'locked'); end if;
  if not private.organization_feature_enabled(org, 'features.analytics.engagement_event_producers') then
    return pg_catalog.jsonb_build_object('state', 'unavailable');
  end if;
  if not private.pulse_chapter_visible(org, p_chapter_id, p_hat) then return pg_catalog.jsonb_build_object('state', 'withheld'); end if;
  zone := private.group_time_zone(org, p_chapter_id);
  month_end := pg_catalog.date_trunc('month', private.local_day(zone)::timestamp)::date;
  month_start := (month_end - interval '1 month')::date;
  first_day := month_end - 180;
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  answer := private.pulse_answer(org, p_chapter_id, chart, 'score', month_start, floor_value);
  if answer is null then
    insert into private.pulse_answer_keys (organization_id, chapter_id) values (org, p_chapter_id) on conflict do nothing;
    select k.secret into salt from private.pulse_answer_keys k where k.organization_id = org and k.chapter_id = p_chapter_id for update;
    answer := private.pulse_answer(org, p_chapter_id, chart, 'score', month_start, floor_value);
  end if;
  if answer is null then
    from_instant := private.local_day_start(zone, first_day);
    to_instant := private.local_day_start(zone, month_end);
    if from_instant is null or to_instant is null then return pg_catalog.jsonb_build_object('state', 'unavailable'); end if;
    -- One row per active member and kind, with the capped count that enters
    -- the formula. A person's witness changes exactly when it changes.
    with roster as materialized (
      select c.user_id from public.member_chapter_memberships c
      join public.organization_memberships o on o.user_id = c.user_id and o.organization_id = org and o.status = 'active'
      where c.chapter_id = p_chapter_id and c.status = 'active'
    ), weights(kind, cap, weight) as (values
      ('meeting_check_in', 10, 30), ('qa_contribution', 15, 25), ('poll_vote', 5, 10),
      ('survey_response', 3, 10), ('event_rsvp', 8, 15), ('authorized_contact', 5, 10)
    ), counted as materialized (
      select r.user_id, w.kind, least(pg_catalog.count(e.user_id), w.cap) as capped, w.cap, w.weight
      from roster r cross join weights w
      left join public.organization_engagement_events e on e.organization_id = org and e.chapter_id = p_chapter_id
        and e.user_id = r.user_id and e.event_type = w.kind and e.occurred_at >= from_instant and e.occurred_at < to_instant
      group by r.user_id, w.kind, w.cap, w.weight
    ), people as (
      select user_id, pg_catalog.string_agg(kind || '=' || capped::text, ',' order by kind) as vector,
        pg_catalog.sum(capped::numeric / cap * weight) as score
      from counted group by user_id
    )
    select (select pg_catalog.count(*) from roster)::integer, pg_catalog.jsonb_build_object(
      'score', (select pg_catalog.jsonb_build_object('figure', pg_catalog.round(pg_catalog.round(pg_catalog.avg(p.score), 1)),
        'records', coalesce(pg_catalog.jsonb_agg(p.user_id::text || '|score|' || p.vector), '[]'::jsonb),
        'active', pg_catalog.count(*) filter (where p.score > 0)) from people p),
      'parts', (select pg_catalog.jsonb_agg(part.value order by pg_catalog.array_position(kinds, part.kind)) from (
        select c.kind, pg_catalog.jsonb_build_object('kind', c.kind,
          'figure', pg_catalog.round(pg_catalog.round(pg_catalog.sum(c.capped::numeric / c.cap * c.weight) / pg_catalog.count(*), 1)),
          'records', coalesce(pg_catalog.jsonb_agg(c.user_id::text || '|' || c.kind || '|' || c.capped::text) filter (where c.capped > 0), '[]'::jsonb)) as value
        from counted c group by c.kind) part))
    into members, scores;
    if members = 0 or (scores->'score'->>'active')::integer = 0 then
      -- Nobody took part: say so, and store nothing to compare with.
      perform private.pulse_answer_store(org, p_chapter_id, chart, 'score', month_start, from_instant, to_instant, zone, '{}'::text[], 0, floor_value);
    else
      seen := private.pulse_answer_witnesses(salt, array(select pg_catalog.jsonb_array_elements_text(scores->'score'->'records')));
      smallest := private.pulse_answer_smallest(org, p_chapter_id, 'score', seen, (scores->'score'->>'figure')::numeric, floor_value);
      -- The people with any activity are the ones the score describes.
      if (scores->'score'->>'active')::integer < floor_value then smallest := null;
      elsif smallest is not null then
        outside := private.pulse_outside_smallest(org, p_chapter_id, null, from_instant, to_instant, zone, floor_value);
        smallest := case when outside is null then null else least(smallest, outside, (scores->'score'->>'active')::integer) end;
      end if;
      perform private.pulse_answer_store(org, p_chapter_id, chart, 'score', month_start, from_instant, to_instant, zone, seen, (scores->'score'->>'figure')::numeric, smallest);
      -- The parts add up to the score, so they are released together or not at
      -- all: a missing one could be worked out from the others.
      for item in select p.value->>'kind' as kind, (p.value->>'figure')::numeric as figure,
          private.pulse_answer_witnesses(salt, array(select pg_catalog.jsonb_array_elements_text(p.value->'records'))) as records
        from pg_catalog.jsonb_array_elements(scores->'parts') with ordinality p(value, n) order by p.n
      loop
        outside := private.pulse_outside_smallest(org, p_chapter_id, item.kind, from_instant, to_instant, zone, floor_value);
        part_figures := part_figures || item.figure;
        part_groups := part_groups || case when outside is null then null
          else private.pulse_answer_smallest(org, p_chapter_id, item.kind, item.records, item.figure, floor_value) end;
      end loop;
      part_safe := smallest is not null and pg_catalog.array_position(part_groups, null) is null;
      for item in select p.value->>'kind' as kind, p.n::integer as n,
          private.pulse_answer_witnesses(salt, array(select pg_catalog.jsonb_array_elements_text(p.value->'records'))) as records
        from pg_catalog.jsonb_array_elements(scores->'parts') with ordinality p(value, n) order by p.n
      loop
        perform private.pulse_answer_store(org, p_chapter_id, chart, item.kind, month_start, from_instant, to_instant, zone, item.records,
          part_figures[item.n], case when part_safe then part_groups[item.n] end);
      end loop;
    end if;
    answer := private.pulse_answer(org, p_chapter_id, chart, 'score', month_start, floor_value);
  end if;
  if answer->>'state' <> 'ready' then return answer; end if;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind', w.kind, 'most', w.weight,
      'points', case a->>'state' when 'ready' then a->'value' when 'no_eligible_records' then pg_catalog.to_jsonb(0) end) order by w.n)
    into parts
  from (values (1, 'meeting_check_in', 30), (2, 'qa_contribution', 25), (3, 'event_rsvp', 15),
    (4, 'poll_vote', 10), (5, 'survey_response', 10), (6, 'authorized_contact', 10)) w(n, kind, weight)
  cross join lateral private.pulse_answer(org, p_chapter_id, chart, w.kind, month_start, floor_value) a;
  if parts is null or pg_catalog.jsonb_array_length(parts) <> 6
    or exists (select 1 from pg_catalog.jsonb_array_elements(parts) p where p->'points' = 'null'::jsonb) then parts := null; end if;
  return pg_catalog.jsonb_build_object('state', 'ready', 'chapterId', p_chapter_id, 'days', 180,
    'firstDay', first_day, 'lastDay', month_end - 1, 'score', answer->'value', 'parts', parts);
end;
end;
$function$;
revoke all on function public.get_pulse_engagement_score(text,text) from public,anon,authenticated,service_role;
grant execute on function public.get_pulse_engagement_score(text,text) to authenticated;
comment on function public.get_pulse_engagement_score(text,text) is
  '#13551, rule G: the website Analytics engagement formula (six capped and weighted activity kinds over 180 days, averaged over active members, in whole points) for the 180 days that end with the last completed month on the chapter clock. The score, and separately its six parts together, are released once, and only when the people whose contribution differs from any earlier released month are nobody or at least the floor.';

-- 03. Steward coverage (rule C): registered worksites with an explicit, live
-- steward assignment. An acting steward with a worksite counts; chapter-wide
-- carry-over coverage, committees and ordinary units do not.
create function public.get_pulse_steward_coverage(p_chapter_id text, p_hat text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph_read();
declare
  org uuid; floor_value integer; registered bigint; listed bigint; covered bigint; assignments bigint;
  numbers boolean; sites jsonb; groups jsonb;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id, p_hat);
  if not private.pulse_coverage_allowed(p_chapter_id, p_hat) then
    raise exception 'chart unavailable' using errcode = '42501';
  end if;
  if private.quarterly_survey_gate_locks_caller() then return pg_catalog.jsonb_build_object('state', 'locked'); end if;
  if not private.pulse_chapter_visible(org, p_chapter_id, p_hat) then return pg_catalog.jsonb_build_object('state', 'withheld'); end if;
  floor_value := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  with roster as materialized (
    select c.user_id from public.member_chapter_memberships c
    join public.organization_memberships o on o.user_id = c.user_id and o.organization_id = org and o.status = 'active'
    where c.chapter_id = p_chapter_id and c.status = 'active'
  ), worksites as materialized (
    select u.id, u.name from private.chapter_units u
    where u.organization_id = org and u.chapter_id = p_chapter_id and u.kind = 'worksite'
  ), placed as materialized (
    select w.id, r.user_id from worksites w
    cross join lateral private.chapter_unit_member_ids(w.id, p_chapter_id) m(user_id)
    join roster r on r.user_id = m.user_id
  ), assigned as materialized (
    -- A chapter grant needs an active chapter membership. An organization
    -- grant can cover a worksite of a chapter its holder does not belong to.
    select s.unit_id as id, s.user_id
    from private.effective_chapter_scopes s
    join private.effective_chapter_roles g on g.user_id = s.user_id and g.chapter_id = s.chapter_id and g.role = s.role
    join roster r on r.user_id = s.user_id
    where s.chapter_id = p_chapter_id and s.role = 'steward' and s.unit_id is not null and not s.legacy_chapter_coverage
    union
    select s.unit_id, s.user_id
    from private.organization_steward_unit_assignments s
    join public.organization_role_grants g on g.user_id = s.user_id and g.organization_id = org and g.role = s.role
    join public.organization_memberships o on o.user_id = s.user_id and o.organization_id = org and o.status = 'active'
    where s.organization_id = org and s.chapter_id = p_chapter_id and s.role = 'steward' and not s.legacy_chapter_coverage
  ), sites as materialized (
    -- A worksite whose member group is under the floor is left out: naming it
    -- with or without a steward would describe those few people.
    select w.id, w.name,
      (select pg_catalog.count(*) from assigned a where a.id = w.id) as stewards,
      (select pg_catalog.jsonb_agg(a.user_id order by a.user_id) from assigned a where a.id = w.id) as steward_ids,
      (select pg_catalog.jsonb_agg(p.user_id order by p.user_id) from placed p where p.id = w.id) as member_ids
    from worksites w
    where (select pg_catalog.count(*) from placed p where p.id = w.id) >= floor_value
  )
  select (select pg_catalog.count(*) from worksites), pg_catalog.count(*), pg_catalog.count(*) filter (where s.stewards > 0),
    coalesce(pg_catalog.sum(s.stewards), 0), pg_catalog.count(*) filter (where s.stewards between 1 and floor_value - 1) = 0,
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('worksite', s.name, 'covered', s.stewards > 0, 'stewards', s.stewards) order by pg_catalog.lower(s.name), s.id),
    -- What the numbers could be compared with: each worksite's stewards and
    -- members, the whole chapter, and its stewards as the Advisor desk counts
    -- them (C1048).
    coalesce(pg_catalog.jsonb_agg(s.steward_ids) filter (where s.stewards > 0), '[]'::jsonb)
      || coalesce(pg_catalog.jsonb_agg(s.member_ids), '[]'::jsonb)
      || pg_catalog.jsonb_build_array(
        (select coalesce(pg_catalog.jsonb_agg(r.user_id), '[]'::jsonb) from roster r),
        (select coalesce(pg_catalog.jsonb_agg(r.user_id), '[]'::jsonb) from roster r
          where exists (select 1 from private.effective_chapter_roles g where g.user_id = r.user_id and g.chapter_id = p_chapter_id and g.role = 'steward')
            or exists (select 1 from public.organization_role_grants g where g.user_id = r.user_id and g.organization_id = org and g.role = 'steward')))
  into registered, listed, covered, assignments, numbers, sites, groups
  from sites s;
  if registered = 0 then return pg_catalog.jsonb_build_object('state', 'no_eligible_records'); end if;
  if listed = 0 or listed > 200 then return pg_catalog.jsonb_build_object('state', 'withheld'); end if;
  -- With no assignment at all every number is a safe zero.
  if assignments > 0 and not (numbers and private.pulse_release_safe(org, groups)) then
    select pg_catalog.jsonb_agg(case when (s.value->>'covered')::boolean then s.value - 'stewards' else s.value end order by s.n)
      into sites from pg_catalog.jsonb_array_elements(sites) with ordinality s(value, n);
  end if;
  return pg_catalog.jsonb_build_object('state', 'ready', 'chapterId', p_chapter_id, 'covered', covered, 'total', listed, 'rows', sites);
end;
end;
$function$;
revoke all on function public.get_pulse_steward_coverage(text,text) from public,anon,authenticated,service_role;
grant execute on function public.get_pulse_steward_coverage(text,text) to authenticated;
comment on function public.get_pulse_steward_coverage(text,text) is
  '#13551, rule C: the selected chapter''s registered worksites that have a live, explicit steward assignment. Worksites whose member group is under the organization''s floor are left out; a number of stewards is sent only when the shared release guard accepts the steward and member groups behind every number.';

-- public.get_organization_analytics_snapshot(): from 20261218175000;
-- engagementMean in whole points too (#15725), made from the tenth it sent
-- before. Every other line is unchanged.
create or replace function public.get_organization_analytics_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
  if not private.organization_is_union(private.mi1_require_staff_organization()) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
declare
  org uuid := private.mi1_require_staff_organization();
  generated timestamptz := pg_catalog.now();
  period_end timestamptz := pg_catalog.date_trunc('month', generated);
  period_start timestamptz := pg_catalog.date_trunc('month', generated) - interval '6 months';
  privacy_threshold integer := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  attendance_start timestamptz := generated - interval '180 days';
  result jsonb;
  snapshot_id uuid := extensions.gen_random_uuid();
  published_rows integer;
  withheld_rows integer;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- The caller's readable cases in the window, read once (#9556). The four
  -- case reads below keep their own filters over this set.
  with readable as materialized (
    select r.* from private.organization_analytics_readable_cases(org, period_start, period_end) r
  )
  select pg_catalog.jsonb_build_object(
    'organizationId', org,
    'generatedAt', generated,
    'privacyThreshold', privacy_threshold,
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'label', c.name,
        'memberCount', case when member_totals.value >= privacy_threshold
          then (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer else null end,
        'memberCountSuppressed', member_totals.value < privacy_threshold,
        -- #10095: stewards are named officers whom members and staff
        -- already read on rosters, so their count carries no floor of its own
        -- and is exact. The other active members stay behind the floor, judged
        -- on the member total rounded down to 5 (the figure memberCount
        -- publishes), never the exact one: the count is published only when
        -- that rounded total less the stewards is at least privacy_threshold.
        -- So every member total in the published bucket leaves at least the
        -- floor of other members, and one member joining or leaving inside a
        -- bucket never changes whether the count shows.
        'stewardCount', case when (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer - steward_totals.value >= privacy_threshold
          then steward_totals.value::integer else null end,
        'stewardCountSuppressed', (pg_catalog.floor(member_totals.value / 5.0) * 5)::integer - steward_totals.value < privacy_threshold
      ) order by c.name, c.id)
      from public.chapters c
      cross join lateral (
        select pg_catalog.count(*) as value from public.member_chapter_memberships m
        where m.chapter_id = c.id and m.status = 'active'
      ) member_totals
      cross join lateral (
        select pg_catalog.count(distinct rc.user_id) as value
        from public.member_role_chapters rc
        join public.member_chapter_memberships m
          on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
        where rc.chapter_id = c.id and rc.role = 'steward'
      ) steward_totals
      where c.organization_id = org
    ), '[]'::jsonb),
    'cases', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'chapterId', counted.chapter_id, 'status', counted.status,
        'step', counted.step_bucket, 'workplaceKey', counted.case_type,
        'count', (pg_catalog.floor(counted.person_count / 5.0) * 5)::integer
      ) order by counted.chapter_id, counted.status, counted.case_type, counted.step_bucket)
      from (
        select cs.chapter_id, cs.status,
          case when cs.step in ('Intake', 'intake') then 0 else 2 end as step_bucket,
          cs.case_type, pg_catalog.count(distinct cs.user_id) as person_count
        from readable cs
        where cs.organization_id = org and cs.chapter_id is not null
          and cs.created_at >= period_start and cs.created_at < period_end
        group by cs.chapter_id, cs.status, step_bucket, cs.case_type
        having pg_catalog.count(distinct cs.user_id) >= privacy_threshold
      ) counted
    ), '[]'::jsonb),
    -- OPS-UG-ANALYTICS-READ-SIDE-SHIPPED-BUT-NOTHING-IN-PRODUCTION-WRITES-ORGANIZATION-ENGAGEMENT-EVENTS-20260921
    -- (owner ruling 2026-09-25, AUTHENTICATED PAGE-VIEW PRODUCER):
    -- public.record_workspace_page_view fills organization_page_views and
    -- writes one page_view engagement event per (person, path, minute). A
    -- (path, hat, day) total is published, rounded down to 5, only when it is
    -- itself at least privacy_threshold and at least privacy_threshold
    -- distinct people viewed that path that day (the page_view events carry
    -- the path before '|'), so a request total never stands in for a small
    -- person cohort.
    'usageViews', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'path', v.path, 'hat', v.hat, 'day', v.day,
        'count', (pg_catalog.floor(v.view_count / 5.0) * 5)::integer
      ) order by v.day, v.path, v.hat)
      from public.organization_page_views v
      where v.organization_id = org
        and v.day > ((generated - interval '30 days') at time zone 'UTC')::date
        and v.day <= (generated at time zone 'UTC')::date
        and v.view_count >= privacy_threshold
        and (
          select pg_catalog.count(distinct e.user_id)
          from public.organization_engagement_events e
          where e.organization_id = org and e.event_type = 'page_view'
            and e.occurred_at >= (v.day::timestamp at time zone 'UTC')
            and e.occurred_at < ((v.day + 1)::timestamp at time zone 'UTC')
            and pg_catalog.split_part(e.source_id, '|', 1) = v.path
        ) >= privacy_threshold
    ), '[]'::jsonb),
    'usageWindows', (
      select pg_catalog.jsonb_build_object(
        'organizationId', org,
        -- Distinct people with any engagement event (page views included) in
        -- the last day / 7 days / 30 days, rounded down to 5. Nested windows
        -- permit complement differencing, so an outer window is published only
        -- when the people it adds over the nearest published inner window also
        -- clear the floor.
        'dau', case when windows.dau_ok then (pg_catalog.floor(windows.dau / 5.0) * 5)::integer else null end,
        'wau', case when windows.wau_ok then (pg_catalog.floor(windows.wau / 5.0) * 5)::integer else null end,
        'mau', case when windows.mau_ok then (pg_catalog.floor(windows.mau / 5.0) * 5)::integer else null end,
        'suppressed', pg_catalog.jsonb_build_object(
          'dau', not windows.dau_ok,
          'wau', not windows.wau_ok,
          'mau', not windows.mau_ok
        )
      ) from (
        select gated.dau, gated.wau, gated.mau, gated.dau_ok, gated.wau_ok,
          gated.mau >= privacy_threshold
            and case
              when gated.wau_ok then gated.mau - gated.wau >= privacy_threshold
              when gated.dau_ok then gated.mau - gated.dau >= privacy_threshold
              else true
            end as mau_ok
        from (
          select counted.dau, counted.wau, counted.mau,
            counted.dau >= privacy_threshold as dau_ok,
            counted.wau >= privacy_threshold
              and (counted.dau < privacy_threshold or counted.wau - counted.dau >= privacy_threshold) as wau_ok
          from (
            select
              pg_catalog.count(distinct user_id) filter (where occurred_at >= generated - interval '1 day') as dau,
              pg_catalog.count(distinct user_id) filter (where occurred_at >= generated - interval '7 days') as wau,
              pg_catalog.count(distinct user_id) filter (where occurred_at >= generated - interval '30 days') as mau
            from public.organization_engagement_events where organization_id = org
          ) counted
        ) gated
      ) windows
    ),
    'series', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'chapterId', c.id,
        'openCases', case when case_totals.value >= privacy_threshold and case_totals.minimum_cell >= privacy_threshold
          then (pg_catalog.floor(case_totals.value / 5.0) * 5)::integer else null end,
        'openCasesSuppressed', case_totals.value < privacy_threshold or case_totals.minimum_cell < privacy_threshold,
        -- Share of recorded roster slots marked present over 180 days; guests
        -- are not on the roster. Published only when both the attending and
        -- the non-attending cohorts clear the person floor, so the rate cannot
        -- disclose a small absent cohort by complement.
        'attendanceRate', case when attendance_totals.present_people >= privacy_threshold
          and attendance_totals.missed_people >= privacy_threshold
          and attendance_totals.roster_rows > 0
          then pg_catalog.round(100.0 * attendance_totals.present_rows / attendance_totals.roster_rows, 0)
          else null end,
        -- Mean per-member engagement score (the client taxonomy's caps and
        -- weights, 180 days) over the chapter's active members.
        'engagementMean', case when engagement_totals.members >= privacy_threshold
          then pg_catalog.round(pg_catalog.round(engagement_totals.mean_score, 1)) else null end,
        -- Page-view totals are not person-level, so chapter portal use is the
        -- rounded 30-day distinct-person cohort of active members seen online.
        'usageViews', case when usage_totals.value >= privacy_threshold
          then (pg_catalog.floor(usage_totals.value / 5.0) * 5)::integer else null end
      ) order by c.id)
      from public.chapters c
      cross join lateral (
        select totals.value, minima.minimum_cell
        from (
          select pg_catalog.count(distinct cs.user_id) as value
          from readable cs
          where cs.organization_id = org and cs.chapter_id = c.id and cs.status = 'active'
            and cs.created_at >= period_start and cs.created_at < period_end
        ) totals
        cross join (
          select coalesce(pg_catalog.min(cell.cell_people), 0) as minimum_cell
          from (
            select pg_catalog.count(distinct cs.user_id) as cell_people
            from readable cs
            where cs.organization_id = org and cs.chapter_id = c.id and cs.status = 'active'
              and cs.created_at >= period_start and cs.created_at < period_end
            group by cs.case_type, case when cs.step in ('Intake', 'intake') then 0 else 2 end
          ) cell
        ) minima
      ) case_totals
      cross join lateral (
        select
          pg_catalog.count(distinct ma.user_id) filter (where ma.attendance_status = 'present') as present_people,
          pg_catalog.count(distinct ma.user_id) filter (where ma.attendance_status <> 'present') as missed_people,
          pg_catalog.count(*) as roster_rows,
          pg_catalog.count(*) filter (where ma.attendance_status = 'present') as present_rows
        from public.meeting_attendance ma
        join public.chapter_records r on r.id = ma.record_id and r.chapter_id = ma.chapter_id
        where ma.chapter_id = c.id
          and ma.attendance_status in ('present', 'absent', 'excused')
          and r.lifecycle_status <> 'archived'
          and r.occurred_at >= attendance_start and r.occurred_at <= generated
      ) attendance_totals
      cross join lateral (
        select pg_catalog.count(*) as members,
          coalesce(pg_catalog.avg(coalesce(scored.score, 0)), 0) as mean_score
        from public.member_chapter_memberships m
        left join (
          select per_type.user_id,
            least(100, pg_catalog.sum(least(per_type.event_count::numeric / weights.cap, 1) * weights.weight)) as score
          from (
            select e.user_id, e.event_type, pg_catalog.count(*) as event_count
            from public.organization_engagement_events e
            where e.organization_id = org and e.chapter_id = c.id
              and e.occurred_at >= generated - interval '180 days'
            group by e.user_id, e.event_type
          ) per_type
          join (values
            ('meeting_check_in', 10, 30),
            ('qa_contribution', 15, 25),
            ('poll_vote', 5, 10),
            ('survey_response', 3, 10),
            ('event_rsvp', 8, 15),
            ('authorized_contact', 5, 10)
          ) as weights(event_type, cap, weight) on weights.event_type = per_type.event_type
          group by per_type.user_id
        ) scored on scored.user_id = m.user_id
        where m.chapter_id = c.id and m.status = 'active'
      ) engagement_totals
      cross join lateral (
        select pg_catalog.count(distinct p.user_id) as value
        from public.member_presence p
        join public.member_chapter_memberships m
          on m.user_id = p.user_id and m.chapter_id = c.id and m.status = 'active'
        where p.organization_id = org and p.last_seen_at >= generated - interval '30 days'
      ) usage_totals
      where c.organization_id = org
    ), '[]'::jsonb),
    'heatmapPoints', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'kind', 'grievance', 'rowKey', counted.chapter_id,
        'colKey', counted.case_type,
        'count', (pg_catalog.floor(counted.person_count / 5.0) * 5)::integer
      ) order by counted.chapter_id, counted.case_type)
      from (
        with scoped as (
          select cs.user_id, cs.chapter_id, cs.case_type, cs.status,
            case when cs.step in ('Intake', 'intake') then 0 else 2 end as step_bucket
          from readable cs
          where cs.organization_id = org and cs.chapter_id is not null
            and cs.created_at >= period_start and cs.created_at < period_end
        ), totals as (
          select scoped.chapter_id, scoped.case_type,
            pg_catalog.count(distinct scoped.user_id) as person_count
          from scoped group by scoped.chapter_id, scoped.case_type
        ), minima as (
          select cells.chapter_id, cells.case_type, pg_catalog.min(cells.cell_people) as minimum_cell
          from (
            select scoped.chapter_id, scoped.case_type, scoped.status, scoped.step_bucket,
              pg_catalog.count(distinct scoped.user_id) as cell_people
            from scoped
            group by scoped.chapter_id, scoped.case_type, scoped.status, scoped.step_bucket
          ) cells
          group by cells.chapter_id, cells.case_type
        )
        select totals.chapter_id, totals.case_type, totals.person_count
        from totals join minima using (chapter_id, case_type)
        where totals.person_count >= privacy_threshold and minima.minimum_cell >= privacy_threshold
      ) counted
    ), '[]'::jsonb),
    'engagementCounts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'chapterId', counted.chapter_id,
        'eventType', counted.event_type,
        'count', (pg_catalog.floor(counted.person_count / 5.0) * 5)::integer
      ) order by counted.chapter_id, counted.event_type)
      from (
        select e.chapter_id, e.event_type, pg_catalog.count(distinct e.user_id) as person_count
        from public.organization_engagement_events e
        where e.organization_id = org
          and e.event_type <> 'page_view'
          and e.occurred_at >= generated - interval '180 days'
        group by e.chapter_id, e.event_type
        having pg_catalog.count(distinct e.user_id) >= privacy_threshold
      ) counted
    ), '[]'::jsonb),
    'engagementHistogram', pg_catalog.jsonb_build_object(
      'organizationId', org, 'privacyThreshold', privacy_threshold
    ),
    -- One row per recorded meeting in the last 180 days (newest 200). Counts
    -- are distinct people (one attendance row per record and member), rounded
    -- down to 5 and withheld below the person floor. The roster (rsvpGoing) is
    -- published only when the non-attending cohort also clears the floor, so
    -- rsvpGoing minus checkIns cannot disclose a small absent cohort.
    'attendanceEvents', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org, 'id', counted.record_id, 'chapterId', counted.chapter_id,
        'startsAt', counted.occurred_at,
        'checkIns', case when counted.present_people >= privacy_threshold
          then (pg_catalog.floor(counted.present_people / 5.0) * 5)::integer else null end,
        'rsvpGoing', case when counted.present_people >= privacy_threshold
          and counted.roster_people - counted.present_people >= privacy_threshold
          then (pg_catalog.floor(counted.roster_people / 5.0) * 5)::integer else null end
      ) order by counted.occurred_at desc, counted.record_id)
      from (
        select r.id as record_id, r.chapter_id, r.occurred_at,
          pg_catalog.count(*) filter (where ma.attendance_status = 'present') as present_people,
          pg_catalog.count(*) filter (where ma.attendance_status in ('present', 'absent', 'excused')) as roster_people
        from public.chapter_records r
        join public.chapters c on c.id = r.chapter_id and c.organization_id = org
        join public.meeting_attendance ma on ma.record_id = r.id and ma.chapter_id = r.chapter_id
        where r.lifecycle_status <> 'archived'
          and r.occurred_at >= attendance_start and r.occurred_at <= generated
        group by r.id, r.chapter_id, r.occurred_at
        order by r.occurred_at desc, r.id
        limit 200
      ) counted
    ), '[]'::jsonb),
    'attendanceCohorts', pg_catalog.jsonb_build_object(
      'organizationId', org, 'firstTime', null, 'repeat', null, 'suppressed', true
    )
  ) into result;
  -- Server-derived export counts for this issued snapshot: every published
  -- row, and the rows that carry at least one withheld (null) measure.
  select pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where exists (
      select 1 from pg_catalog.jsonb_each(published.value) field
      where field.value = 'null'::jsonb
    )))::integer
  into published_rows, withheld_rows
  from pg_catalog.jsonb_array_elements(
    (result -> 'chapters') || (result -> 'cases') || (result -> 'series')
      || (result -> 'heatmapPoints') || (result -> 'engagementCounts')
      || (result -> 'attendanceEvents')
  ) published;
  result := result || pg_catalog.jsonb_build_object('snapshotId', snapshot_id);
  perform private.mi1_write_tenant_audit(org, 'analytics_snapshot_read', pg_catalog.jsonb_build_object(
    'organizationId', org, 'surface', 'organization_analytics_snapshot',
    'entityId', snapshot_id, 'rowCount', published_rows, 'suppressedCount', withheld_rows
  ));
  return result;
end;
end;
$function$;

-- private.pulse_layout_options(text,text): from 20261206001000; the two new
-- keys are added after Meeting turnout, every other line is unchanged.
create or replace function private.pulse_layout_options(p_chapter_id text,p_hat text)
returns text[] language plpgsql volatile security definer set search_path = '' as $function$
declare org uuid; chart record; ready_key text; keys text[] := array['fixed:actions','fixed:outcomes','fixed:poll'];
begin
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  if p_hat = 'member' then
    keys := keys || array['fixed:week','fixed:meetings'];
  elsif p_hat in ('vp','president') then
    keys := keys || array['fixed:membership','fixed:meetings','fixed:turnout','fixed:reach'];
  elsif p_hat = 'advisor' then keys := keys || array['fixed:health'];
  elsif p_hat = 'coordinator' then keys := keys || array['fixed:workload','fixed:flow','fixed:unassigned'];
  elsif p_hat = 'admin' then keys := keys || array['fixed:access','fixed:attention','fixed:events','fixed:forms'];
  elsif p_hat = 'steward' then
    keys := keys || array['fixed:caseload','fixed:requests','fixed:forms','fixed:unassigned','fixed:workload','fixed:ulp','fixed:quorum'];
  end if;
  -- The existing history read exposes this chapter series only to an active
  -- chapter member or an organization-wide hat, and has no local series.
  if private.member_can_access_event_scope(p_chapter_id,false,false) then
    keys := keys || array['fixed:history-chapter-meeting_checkins'];
  end if;
  -- #8927 slice 3: the Casework ready charts follow the same server gate as
  -- their reads (chapter case staff, selected chapter, union organization).
  if p_hat <> 'member' and private.pulse_casework_allowed(org,p_chapter_id) then
    keys := keys || array['ready:open-overdue','ready:resolution-rate','ready:days-to-resolve','ready:casework'];
  end if;
  -- Reuse the existing caller-scoped registry. Layout context above has
  -- already validated the selected chapter and hat; the registry returns
  -- identifiers only and never runs either chart's figures read.
  for ready_key in
    select option.value->>'key'
    from pg_catalog.jsonb_array_elements(public.pulse_ready_chart_options()) as option(value)
    where option.value->>'key' in ('ready:notice-reach','ready:meeting-night-poll')
  loop
    keys := pg_catalog.array_append(keys,ready_key);
  end loop;
  if private.pulse_member_actions_hat(p_hat) then
    keys := pg_catalog.array_append(keys,'ready:member-actions');
  end if;
  if exists(select 1 from private.pulse_activity_channels(p_chapter_id)) then
    keys := pg_catalog.array_append(keys,'ready:weekly-activity');
  end if;
  -- Meeting turnout uses the same hat and chapter event-scope gate as its read.
  if p_hat in ('president','vp','admin') and private.member_can_access_event_scope(p_chapter_id,false,false) then
    keys := pg_catalog.array_append(keys,'ready:meeting-turnout');
  end if;
  -- #13551: the same gates as the two reads.
  if private.pulse_coverage_allowed(p_chapter_id,p_hat) then
    keys := pg_catalog.array_append(keys,'ready:steward-coverage');
  end if;
  if private.pulse_engagement_allowed(org,p_hat) then
    keys := pg_catalog.array_append(keys,'ready:engagement-score');
  end if;
  for chart in select c.id,c.spec from private.pulse_saved_charts c
    where c.owner_id = auth.uid() and c.organization_id = org and c.chapter_id = p_chapter_id
      and c.deleted_at is null order by c.id limit 30 loop
    begin
      perform private.pulse_chart_spec(chart.spec,p_hat,p_chapter_id);
      keys := pg_catalog.array_append(keys,'saved:' || chart.id::text);
    exception when insufficient_privilege or invalid_parameter_value then
      -- Revoked roles, removed units and unavailable specs withdraw the key.
      null;
    end;
  end loop;
  return keys;
end;
$function$;

-- Review the new gates and refresh the reviewed hashes of the two changed ones.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name in ('pulse_answer_keys', 'pulse_answers')
    and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
  or (s.kind = 'function' and s.schema_name = 'private' and s.table_name = ''
    and pg_catalog.split_part(s.object_name, '(', 1) in ('lock_case_graph_statement', 'lock_case_graph_row_keys'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review' using errcode = '55000';
  end if;
end;
$inventory$;

commit;
