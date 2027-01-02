-- REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201 (#11243).
--
-- Owner audit of the bid tool (Dec 1, 2026): a member saw only their own
-- seniority date and their own bids, so a lost bid had no visible reason and
-- nothing showed that seniority decided it. Owner decisions of that day:
--   1. members see the chapter's seniority list; the organization's
--      administrator chooses how names show to members, seniority always
--      shows; stewards and coordinators see everything as before;
--   2. the administrator chooses whether members see other members' bids
--      while a round is open or only after it closes;
--   3. passing over a more senior bidder is allowed with a written reason
--      that members can see.
--
-- 1. Two organization settings (casework): limits.casework.seniority_member_names
--    (full, last_name, initials, none; default full) and
--    limits.casework.bid_results_shown (after_close, while_open; default
--    after_close).
-- 2. private.chapter_bid_entries gains award_reason, posted_award and
--    award_corrected_at; private.chapter_bid_windows gains posted_at. Rounds
--    already awarded are posted as they stand. The three bid columns join the
--    bidder's own export.
-- 3. "More senior" is a strictly earlier seniority date; a bidder with no
--    entry on the list is junior to every listed bidder; the same date is a
--    tie, which the contract's tie-break rule decides, so it never counts as
--    a pass-over. private.chapter_bid_passed_over_count(bid, award) counts the
--    more senior bidders in the round who asked for that award and did not
--    get what they asked for.
-- 4. public.award_chapter_bid(bid, award, reason) replaces the two-argument
--    routine: an award that passes over a more senior bidder needs a reason,
--    and so does any change once the round is posted (a correction, kept
--    beside what was posted).
-- 5. public.save_chapter_bid_window: marking a round awarded posts it (posted_at,
--    and each bid's posted_award); a posted round is never edited, reopened or
--    cancelled again.
-- 6. public.record_chapter_bid clears the award reason with the award when a
--    choice changes. The staff bid readers return each award's reason, posted
--    award, correction time and pass-over count, and each round's posted time.
-- 7. Member readers: public.list_member_chapter_seniority and
--    public.list_member_chapter_bid_windows, for an active member of the
--    chapter in their current organization, with names in the chosen style
--    and no user ids, tie-break notes or questions. Other members' awards
--    show once the round is posted. public.get_my_seniority adds the caller's
--    chapters that have a list or a bid round.
--
-- Hosted application: SAMPLE first, then production.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog;
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.award_chapter_bid(uuid, text)'))) is distinct from '707be6b88aa7a445a1dd41f69eab8c86' then
    raise exception 'unreviewed predecessor: public.award_chapter_bid' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.save_chapter_bid_window(uuid, text, text, timestamp with time zone, timestamp with time zone, text)'))) is distinct from '5afd058efdf314f7ddd4036613b7f54a' then
    raise exception 'unreviewed predecessor: public.save_chapter_bid_window' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.record_chapter_bid(uuid, uuid, text)'))) is distinct from '4276a0a4caac86452ab1b2a67058cc2a' then
    raise exception 'unreviewed predecessor: public.record_chapter_bid' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.list_chapter_bid_windows(text, integer, integer)'))) is distinct from '247ab5c85d76611fa12f9b3cac875696' then
    raise exception 'unreviewed predecessor: public.list_chapter_bid_windows' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.list_chapter_bid_window_bids(uuid, integer, integer)'))) is distinct from '28fe981077f305902264ae17a444320d' then
    raise exception 'unreviewed predecessor: public.list_chapter_bid_window_bids' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.get_my_seniority()'))) is distinct from '44f087bf512d94d357b5b6d6904fa539' then
    raise exception 'unreviewed predecessor: public.get_my_seniority' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.account_lifecycle_export_chapter_bid_entries(uuid)'))) is distinct from '99ba32cad6adca297723ff526c8f4d9c' then
    raise exception 'unreviewed predecessor: private.account_lifecycle_export_chapter_bid_entries' using errcode = '55000';
  end if;
end;
$predecessors$;

-- ---------------------------------------------------------------------------
-- 1. Two organization settings
insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible)
values
  ('limits.casework.seniority_member_names', 'text', 'Names members see on the seniority list',
   'How other members'' names show to members on the seniority list and in bid results. Members always see their own place and date; stewards and coordinators always see full names.',
   '"full"', null, null, array['full', 'last_name', 'initials', 'none'], 1420, 'casework', false),
  ('limits.casework.bid_results_shown', 'text', 'When members see other members'' bids',
   'Whether members see every bid in a round as soon as it opens or only after it closes. Awards show to members once a steward marks the round awarded.',
   '"after_close"', null, null, array['after_close', 'while_open'], 1421, 'casework', false);

-- ---------------------------------------------------------------------------
-- 2. Columns
alter table private.chapter_bid_entries
  add column award_reason text
    constraint chapter_bid_entries_award_reason_check
    check (award_reason is null or pg_catalog.char_length(award_reason) between 1 and 1000),
  add column posted_award text
    constraint chapter_bid_entries_posted_award_check
    check (posted_award is null or pg_catalog.char_length(posted_award) between 1 and 200),
  add column award_corrected_at timestamptz;

alter table private.chapter_bid_windows
  add column posted_at timestamptz;

comment on column private.chapter_bid_entries.award_reason is
  'REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201: the steward''s reason for this award, required when it passes over a more senior bidder or corrects a posted award. Members see it.';
comment on column private.chapter_bid_entries.posted_award is
  'The award as it stood when the round was marked awarded (posted). A later correction leaves it, so members see what was posted beside what it is now.';
comment on column private.chapter_bid_entries.award_corrected_at is
  'When a posted award was last corrected (with a reason). Null when it was never changed after posting.';
comment on column private.chapter_bid_windows.posted_at is
  'When the round was marked awarded (its results posted to members). Rounds awarded before 20261201164936 take their last change time.';

-- Rounds already awarded are posted as they stand.
update private.chapter_bid_windows w
set posted_at = w.updated_at
where w.status = 'awarded' and w.posted_at is null;

update private.chapter_bid_entries b
set posted_award = b.award
from private.chapter_bid_windows w
where w.id = b.window_id and w.status = 'awarded' and b.award is not null and b.posted_award is null;

-- ---------------------------------------------------------------------------
-- 3. Seniority comparison and pass-over count
create function private.chapter_bid_passed_over_count(p_bid_id uuid, p_award text)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  -- The more senior bidders of this bid's round who asked for p_award and did
  -- not get what they asked for. A strictly earlier seniority date is more
  -- senior; a listed bidder is more senior than an unlisted one; the same date
  -- is a tie and never counts.
  select pg_catalog.count(*)::integer
  from private.chapter_bid_entries mine
  join private.chapter_bid_windows w on w.id = mine.window_id
  left join private.chapter_seniority_entries my_entry
    on my_entry.chapter_id = w.chapter_id and my_entry.user_id = mine.user_id
  join private.chapter_bid_entries other
    on other.window_id = mine.window_id and other.id <> mine.id
  join private.chapter_seniority_entries their_entry
    on their_entry.chapter_id = w.chapter_id and their_entry.user_id = other.user_id
  where mine.id = p_bid_id
    and nullif(pg_catalog.btrim(coalesce(p_award, '')), '') is not null
    and pg_catalog.lower(pg_catalog.btrim(other.choice)) = pg_catalog.lower(pg_catalog.btrim(p_award))
    and (my_entry.id is null or their_entry.seniority_date < my_entry.seniority_date)
    and (other.award is null
      or pg_catalog.lower(pg_catalog.btrim(other.award)) <> pg_catalog.lower(pg_catalog.btrim(other.choice)))
$function$;

revoke all on function private.chapter_bid_passed_over_count(uuid, text) from public, anon, authenticated, service_role;

comment on function private.chapter_bid_passed_over_count(uuid, text) is
  'REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201: how many more senior bidders of the round asked for this award and did not get what they asked for. A tie on seniority date never counts. Read by the award routine and every bid reader.';

-- Awards in a round that pass over a more senior bidder with no reason on
-- record. Posting refuses a round with any; a correction may not add one.
create function private.chapter_bid_unexplained_pass_overs(p_window_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.count(*)::integer
  from private.chapter_bid_entries b
  where b.window_id = p_window_id
    and b.award is not null
    and b.award_reason is null
    and private.chapter_bid_passed_over_count(b.id, b.award) > 0
$function$;

revoke all on function private.chapter_bid_unexplained_pass_overs(uuid) from public, anon, authenticated, service_role;

-- A name as members see it: the organization's chosen style.
create function private.seniority_member_display_name(p_full_name text, p_style text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when parts.words is null or pg_catalog.cardinality(parts.words) = 0 then null
    when p_style = 'full' then pg_catalog.array_to_string(parts.words, ' ')
    when p_style = 'last_name' then parts.words[pg_catalog.cardinality(parts.words)]
    when p_style = 'initials' then case
      when pg_catalog.cardinality(parts.words) = 1 then pg_catalog.upper(pg_catalog."left"(parts.words[1], 1)) || '.'
      else pg_catalog.upper(pg_catalog."left"(parts.words[1], 1)) || '. '
        || pg_catalog.upper(pg_catalog."left"(parts.words[pg_catalog.cardinality(parts.words)], 1)) || '.'
      end
    else null
  end
  from (
    select pg_catalog.array_remove(
      pg_catalog.regexp_split_to_array(pg_catalog.btrim(coalesce(p_full_name, '')), '\s+'), '') as words
  ) parts
$function$;

revoke all on function private.seniority_member_display_name(text, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Marking a round awarded posts it; a posted round is final
create or replace function public.save_chapter_bid_window(
  p_id uuid,
  p_chapter_id text,
  p_subject text,
  p_opens_at timestamptz,
  p_closes_at timestamptz,
  p_status text default 'open'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Posting writes every bid of the round, so their bidders join the lock.
  perform private.lock_case_graph(
    array[auth.uid()] || coalesce((select pg_catalog.array_agg(b.user_id) from private.chapter_bid_entries b where b.window_id = p_id), array[]::uuid[]),
    array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  window_id uuid;
  clean_subject text := pg_catalog.btrim(coalesce(p_subject, ''));
  current_window private.chapter_bid_windows%rowtype;
  unexplained integer;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_subject) not between 3 and 200
     or p_opens_at is null or p_closes_at is null or p_closes_at <= p_opens_at
     or coalesce(p_status, '') not in ('open', 'awarded', 'cancelled') then
    raise exception 'invalid bid window' using errcode = '22023', detail = 'bid_window_invalid';
  end if;

  if p_id is null then
    insert into private.chapter_bid_windows (organization_id, chapter_id, subject, opens_at, closes_at, status, posted_at)
    select chapter.organization_id, chapter.id, clean_subject, p_opens_at, p_closes_at, p_status,
      case when p_status = 'awarded' then pg_catalog.now() end
    from public.chapters chapter where chapter.id = p_chapter_id
    returning id into window_id;
  else
    select * into current_window from private.chapter_bid_windows w
    where w.id = p_id and w.chapter_id = p_chapter_id
    for update;
    if not found then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    -- REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201:
    -- posted results are final. An award still changes as a correction with
    -- a reason (public.award_chapter_bid); the round itself never does.
    if current_window.status = 'awarded' then
      raise exception 'a posted bid round cannot be changed' using errcode = '22023', detail = 'bid_window_posted';
    end if;
    -- Gate round 1 (r1s1, r1g1): an award's reason is checked when it is
    -- saved, but a later change to another bid (a cleared senior award, a
    -- changed choice) can leave an earlier award passing over a senior bidder
    -- with no reason. Posting checks the whole round.
    if p_status = 'awarded' then
      unexplained := private.chapter_bid_unexplained_pass_overs(current_window.id);
      if unexplained > 0 then
        raise exception 'every award that passes over a more senior bidder needs a reason before posting'
          using errcode = '22023', detail = 'bid_window_unexplained_pass_over', hint = unexplained::text;
      end if;
    end if;
    update private.chapter_bid_windows w
    set subject = clean_subject, opens_at = p_opens_at, closes_at = p_closes_at, status = p_status,
        posted_at = case when p_status = 'awarded' then pg_catalog.now() end,
        updated_at = pg_catalog.now()
    where w.id = current_window.id
    returning w.id into window_id;
    if p_status = 'awarded' then
      update private.chapter_bid_entries b
      set posted_award = b.award
      where b.window_id = current_window.id;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('id', window_id);
end;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Staff writers and readers (the newest definitions, extended)
drop function public.award_chapter_bid(uuid, text);

CREATE FUNCTION public.award_chapter_bid(p_bid_id uuid, p_award text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid(), (select b.user_id from private.chapter_bid_entries b where b.id = p_bid_id)], array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  bid private.chapter_bid_entries%rowtype;
  target private.chapter_bid_windows%rowtype;
  clean text := nullif(pg_catalog.btrim(coalesce(p_award, '')), '');
  reason text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  correcting boolean;
  passed integer;
  unexplained_before integer;
begin
  select * into bid from private.chapter_bid_entries b where b.id = p_bid_id;
  if found then
    select * into target from private.chapter_bid_windows w where w.id = bid.window_id;
  end if;
  -- project decision: broad staff may only clear an existing
  -- inactive subject's award. Scoped staff retain the member restriction;
  -- assigning or changing an award still requires an active member.
  if bid.id is null or target.id is null or not private.seniority_staff_can_manage(target.chapter_id)
    or not (
      private.chapter_seniority_member_allowed(target.chapter_id, bid.user_id)
      or (
        clean is null and bid.award is not null
        and not private.seniority_chapter_member(target.chapter_id, bid.user_id)
        and (
          private.member_has_chapter_role(target.chapter_id, array['steward','coordinator'])
          or private.has_organization_role(
            (select private.current_mobile_staff_organization()), array['steward','coordinator'])
        )
      )
    ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if target.status = 'cancelled' then
    raise exception 'bid window is cancelled' using errcode = '22023', detail = 'bid_window_closed';
  end if;
  if clean is not null and pg_catalog.char_length(clean) > 200 then
    raise exception 'award must be at most 200 characters' using errcode = '22023';
  end if;
  if reason is not null and pg_catalog.char_length(reason) > 1000 then
    raise exception 'reason must be at most 1000 characters' using errcode = '22023', detail = 'bid_award_reason_too_long';
  end if;
  -- REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201
  -- (#11243). A posted round (status awarded) changes only as a correction
  -- with a reason, kept beside what was posted. Giving a choice to this bidder
  -- while a more senior bidder who asked for the same choice did not get it
  -- needs a reason too. Members see both.
  correcting := target.status = 'awarded';
  passed := private.chapter_bid_passed_over_count(bid.id, clean);
  if correcting and reason is null then
    raise exception 'a posted award changes only with a reason' using errcode = '22023',
      detail = 'bid_award_correction_reason_required', hint = passed::text;
  end if;
  if passed > 0 and reason is null then
    raise exception 'a more senior bidder asked for this; give a reason' using errcode = '22023',
      detail = 'bid_award_reason_required', hint = passed::text;
  end if;
  if correcting then
    unexplained_before := private.chapter_bid_unexplained_pass_overs(target.id);
  end if;
  update private.chapter_bid_entries b
  set award = clean,
      awarded_at = case
        when clean is null then null
        when clean is not distinct from b.award then b.awarded_at
        else pg_catalog.now() end,
      award_reason = case when clean is null and not correcting then null else reason end,
      award_corrected_at = case when correcting then pg_catalog.now() else b.award_corrected_at end
  where b.id = bid.id;
  -- Gate round 1 (r1s1, r1g1): a correction to a posted round, such as
  -- clearing a senior bidder's award, may not leave another award passing
  -- over that bidder with no reason. Correct that award first.
  if correcting and private.chapter_bid_unexplained_pass_overs(target.id) > unexplained_before then
    raise exception 'this correction would leave another award passing over a more senior bidder with no reason'
      using errcode = '22023', detail = 'bid_award_creates_unexplained_pass_over';
  end if;
  return pg_catalog.jsonb_build_object('id', bid.id, 'award', clean);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_chapter_bid(p_window_id uuid, p_user_id uuid, p_choice text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid(), p_user_id], array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  target private.chapter_bid_windows%rowtype;
  clean text := pg_catalog.btrim(coalesce(p_choice, ''));
  bid_id uuid;
  prior private.chapter_bid_entries%rowtype;
  cleared boolean := false;
begin
  select * into target from private.chapter_bid_windows w where w.id = p_window_id;
  if not found or not private.seniority_staff_can_manage(target.chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- Open by status and by the clock: no bid before the window opens or
  -- after it closes, even if nobody has marked it awarded yet.
  if target.status <> 'open' or pg_catalog.now() < target.opens_at or pg_catalog.now() >= target.closes_at then
    raise exception 'bid window is not open' using errcode = '22023', detail = 'bid_window_closed';
  end if;
  if not (private.chapter_seniority_member_allowed(target.chapter_id, p_user_id)
    or private.member_has_chapter_role(target.chapter_id, array['steward','coordinator'])
    or private.chapter_organization_role_allowed(target.chapter_id,array['steward','coordinator'])) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id is null or not private.seniority_chapter_member(target.chapter_id, p_user_id) then
    raise exception 'member of this chapter required' using errcode = '22023', detail = 'seniority_member_required';
  end if;
  if pg_catalog.char_length(clean) not between 1 and 200 then
    raise exception 'choice must be between 1 and 200 characters' using errcode = '22023';
  end if;

  -- The bid as it stands, locked: an award made for another choice no longer
  -- describes this bid.
  select * into prior from private.chapter_bid_entries b
  where b.window_id = target.id and b.user_id = p_user_id
  for update;
  cleared := prior.id is not null and prior.award is not null and prior.choice is distinct from clean;

  insert into private.chapter_bid_entries as b (window_id, user_id, choice)
  values (target.id, p_user_id, clean)
  on conflict (window_id, user_id) do update set
    choice = excluded.choice,
    recorded_at = pg_catalog.now(),
    award = case when b.choice is distinct from excluded.choice then null else b.award end,
    awarded_at = case when b.choice is distinct from excluded.choice then null else b.awarded_at end,
    award_reason = case when b.choice is distinct from excluded.choice then null else b.award_reason end
  returning b.id into bid_id;
  return pg_catalog.jsonb_build_object('id', bid_id, 'awardCleared', cleared);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_chapter_bid_windows(p_chapter_id text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  cap integer := greatest(1, least(coalesce(p_limit, 20), 50));
  skip integer := greatest(0, least(coalesce(p_offset, 0), 10000));
  total integer;
  result jsonb;
  permitted_member_ids uuid[];
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select coalesce(pg_catalog.array_agg(member.user_id),'{}'::uuid[]) into permitted_member_ids
  from (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
) member;

  select pg_catalog.count(*)::integer into total from private.chapter_bid_windows w where w.chapter_id = p_chapter_id;

  select pg_catalog.jsonb_build_object(
    'total', total,
    'nextOffset', case when skip + cap < total then skip + cap end,
    'windows', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', w.id,
      'subject', w.subject,
      'opensAt', w.opens_at,
      'closesAt', w.closes_at,
      'status', w.status,
      'postedAt', w.posted_at,
      'bidCount', (select pg_catalog.count(*)::integer from private.chapter_bid_entries counted where counted.window_id = w.id and counted.user_id = any(permitted_member_ids)),
      -- The 500 most senior bids beside each bidder's place on the seniority
      -- list (a bidder with no entry sorts last); bidCount says how many there are.
      'bids', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', b.id,
          'userId', b.user_id,
          'name', coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member'),
          'choice', b.choice,
          'award', b.award,
          'awardedAt', b.awarded_at,
          'seniorityDate', b.seniority_date,
          'classification', b.classification,
          'awardReason', b.award_reason,
          'postedAward', b.posted_award,
          'correctedAt', b.award_corrected_at,
          'passedOver', private.chapter_bid_passed_over_count(b.id, b.award)
        ) order by b.seniority_date nulls last, b.entry_id nulls last, b.recorded_at, b.id)
        from (
          select x.*, entry.seniority_date, entry.classification, entry.id as entry_id
          from private.chapter_bid_entries x
          left join private.chapter_seniority_entries entry on entry.chapter_id = w.chapter_id and entry.user_id = x.user_id
          where x.window_id = w.id and x.user_id = any(permitted_member_ids)
          order by entry.seniority_date nulls last, entry.id nulls last, x.recorded_at, x.id
          limit 500
        ) b
        left join public.member_profiles profile on profile.id = b.user_id
      ), '[]'::jsonb)
    ) order by w.closes_at desc, w.id), '[]'::jsonb)
  ) into result
  from (
    select * from private.chapter_bid_windows page
    where page.chapter_id = p_chapter_id
    order by page.closes_at desc, page.id
    limit cap offset skip
  ) w;
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_chapter_bid_window_bids(p_window_id uuid, p_offset integer DEFAULT 0, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  target private.chapter_bid_windows%rowtype;
  cap integer := greatest(1, least(coalesce(p_limit, 100), 500));
  -- No upper bound on the offset: every bid of a window stays reachable
  -- (gate r2s3). nextOffset is computed only below the total, so it cannot
  -- overflow.
  skip integer := greatest(0, coalesce(p_offset, 0));
  total integer;
  page jsonb;
  permitted_member_ids uuid[];
begin
  select * into target from private.chapter_bid_windows w where w.id = p_window_id;
  if not found or not private.seniority_staff_can_manage(target.chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select coalesce(pg_catalog.array_agg(member.user_id),'{}'::uuid[]) into permitted_member_ids
  from (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = target.chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(target.chapter_id)
      and (
        private.member_has_chapter_role(target.chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(target.chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),target.chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(target.chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(target.chapter_id, array['coordinator'])
) member;

  select pg_catalog.count(*)::integer into total from private.chapter_bid_entries counted where counted.window_id = target.id and counted.user_id = any(permitted_member_ids);

  -- The order and fields of list_chapter_bid_windows' first 500, so page
  -- offset 500 continues exactly where that list stops.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', b.id,
      'userId', b.user_id,
      'name', coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member'),
      'choice', b.choice,
      'award', b.award,
      'awardedAt', b.awarded_at,
      'seniorityDate', b.seniority_date,
      'classification', b.classification,
      'awardReason', b.award_reason,
      'postedAward', b.posted_award,
      'correctedAt', b.award_corrected_at,
      'passedOver', private.chapter_bid_passed_over_count(b.id, b.award)
    ) order by b.seniority_date nulls last, b.entry_id nulls last, b.recorded_at, b.id), '[]'::jsonb)
  into page
  from (
    select x.*, entry.seniority_date, entry.classification, entry.id as entry_id
    from private.chapter_bid_entries x
    left join private.chapter_seniority_entries entry on entry.chapter_id = target.chapter_id and entry.user_id = x.user_id
    where x.window_id = target.id and x.user_id = any(permitted_member_ids)
    order by entry.seniority_date nulls last, entry.id nulls last, x.recorded_at, x.id
    limit cap offset skip
  ) b
  left join public.member_profiles profile on profile.id = b.user_id;

  return pg_catalog.jsonb_build_object(
    'windowId', target.id,
    'total', total,
    'nextOffset', case when skip::bigint + cap < total then skip + cap end,
    'bids', page
  );
end;
end;
$function$;


-- ---------------------------------------------------------------------------
-- 7. Members: the chapter's seniority list and its bid rounds
--
-- One projection of a round's bids for members, in the staff order, so the
-- round list and the page reader agree row for row.
create function private.member_chapter_bid_rows(
  p_window_id uuid, p_caller uuid, p_style text, p_posted boolean, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with target as (
    select w.chapter_id from private.chapter_bid_windows w where w.id = p_window_id
  ), ranked as materialized (
    select e.id, e.user_id, e.seniority_date,
      (pg_catalog.rank() over (order by e.seniority_date))::integer as place,
      (pg_catalog.count(*) over (partition by e.seniority_date))::integer as same_date
    from private.chapter_seniority_entries e
    join target on target.chapter_id = e.chapter_id
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'key', x.id,
    'isMe', x.user_id = p_caller,
    'name', case when x.user_id = p_caller
      then coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member')
      else private.seniority_member_display_name(profile.full_name, p_style) end,
    'place', x.place,
    'tied', x.same_date > 1,
    'choice', x.choice,
    'award', case when p_posted then x.award end,
    'awardReason', case when p_posted then x.award_reason end,
    'postedAward', case when p_posted then x.posted_award end,
    'correctedAt', case when p_posted then x.award_corrected_at end,
    'passedOver', case when p_posted then private.chapter_bid_passed_over_count(x.id, x.award) else 0 end
  ) order by x.seniority_date nulls last, x.entry_id nulls last, x.recorded_at, x.id), '[]'::jsonb)
  from (
    select b.*, r.seniority_date, r.place, r.same_date, r.id as entry_id
    from private.chapter_bid_entries b
    left join ranked r on r.user_id = b.user_id
    where b.window_id = p_window_id
    order by r.seniority_date nulls last, r.id nulls last, b.recorded_at, b.id
    offset greatest(0, coalesce(p_offset, 0))
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  ) x
  left join public.member_profiles profile on profile.id = x.user_id
$function$;

revoke all on function private.member_chapter_bid_rows(uuid, uuid, text, boolean, integer, integer) from public, anon, authenticated, service_role;
create function public.list_member_chapter_seniority(
  p_chapter_id text,
  p_after_date date default null,
  p_after_id uuid default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  cap integer := greatest(1, least(coalesce(p_limit, 100), 200));
  chapter_row public.chapters%rowtype;
  style text;
  result jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into chapter_row from public.chapters c
  where c.id = p_chapter_id and c.organization_id = private.current_member_organization();
  if not found or not private.seniority_chapter_member(p_chapter_id, caller) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if (p_after_date is null) <> (p_after_id is null) then
    raise exception 'invalid cursor' using errcode = '22023';
  end if;
  style := coalesce(private.organization_setting_text(chapter_row.organization_id, 'limits.casework.seniority_member_names'), 'full');

  -- A place is one more than the members with a strictly earlier date, so the
  -- same date shares a place and reads as a tie.
  with ranked as materialized (
    select e.id, e.user_id, e.seniority_date, e.classification,
      (pg_catalog.rank() over (order by e.seniority_date))::integer as place,
      (pg_catalog.count(*) over (partition by e.seniority_date))::integer as same_date
    from private.chapter_seniority_entries e
    where e.chapter_id = p_chapter_id
  ), page as materialized (
    select r.* from ranked r
    where p_after_date is null or (r.seniority_date, r.id) > (p_after_date, p_after_id)
    order by r.seniority_date, r.id
    limit cap + 1
  )
  select pg_catalog.jsonb_build_object(
    'chapterId', chapter_row.id,
    'chapterName', chapter_row.name,
    'nameStyle', style,
    'total', (select pg_catalog.count(*)::integer from ranked),
    'me', (select pg_catalog.jsonb_build_object('place', r.place, 'tied', r.same_date > 1,
        'seniorityDate', r.seniority_date, 'classification', r.classification)
      from ranked r where r.user_id = caller),
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'key', p.id,
        'isMe', p.user_id = caller,
        'name', case when p.user_id = caller
          then coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member')
          else private.seniority_member_display_name(profile.full_name, style) end,
        'place', p.place,
        'tied', p.same_date > 1,
        'seniorityDate', p.seniority_date,
        'classification', p.classification
      ) order by p.seniority_date, p.id)
      from (select * from page order by seniority_date, id limit cap) p
      left join public.member_profiles profile on profile.id = p.user_id
    ), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
      select pg_catalog.jsonb_build_object('afterDate', last_row.seniority_date, 'afterId', last_row.id)
      from (select seniority_date, id from page order by seniority_date, id offset cap - 1 limit 1) last_row
    ) end
  ) into result;
  return result;
end;
end;
$function$;

create function public.list_member_chapter_bid_windows(
  p_chapter_id text,
  p_limit integer default 10,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  cap integer := greatest(1, least(coalesce(p_limit, 10), 20));
  skip integer := greatest(0, coalesce(p_offset, 0));
  chapter_row public.chapters%rowtype;
  style text;
  shown text;
  total integer;
  result jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into chapter_row from public.chapters c
  where c.id = p_chapter_id and c.organization_id = private.current_member_organization();
  if not found or not private.seniority_chapter_member(p_chapter_id, caller) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  style := coalesce(private.organization_setting_text(chapter_row.organization_id, 'limits.casework.seniority_member_names'), 'full');
  shown := coalesce(private.organization_setting_text(chapter_row.organization_id, 'limits.casework.bid_results_shown'), 'after_close');
  select pg_catalog.count(*)::integer into total from private.chapter_bid_windows w where w.chapter_id = p_chapter_id;

  -- Bids show while the round is open only when the organization chose so,
  -- and always once it closes; a cancelled round shows none. Awards, their
  -- reasons and corrections show once the round is posted (marked awarded).
  with ranked as materialized (
    select e.id, e.user_id, e.seniority_date,
      (pg_catalog.rank() over (order by e.seniority_date))::integer as place,
      (pg_catalog.count(*) over (partition by e.seniority_date))::integer as same_date
    from private.chapter_seniority_entries e
    where e.chapter_id = p_chapter_id
  ), page as materialized (
    select w.*,
      (w.status <> 'cancelled' and (w.status = 'awarded' or pg_catalog.now() >= w.closes_at
        or (shown = 'while_open' and pg_catalog.now() >= w.opens_at))) as bids_visible,
      w.status = 'awarded' as posted
    from private.chapter_bid_windows w
    where w.chapter_id = p_chapter_id
    order by w.closes_at desc, w.id
    limit cap offset skip
  )
  select pg_catalog.jsonb_build_object(
    'nameStyle', style,
    'resultsShown', shown,
    'total', total,
    'nextOffset', case when skip::bigint + cap < total then skip + cap end,
    'windows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', w.id,
        'subject', w.subject,
        'opensAt', w.opens_at,
        'closesAt', w.closes_at,
        'status', w.status,
        'postedAt', case when w.posted then coalesce(w.posted_at, w.updated_at) end,
        'bidsVisible', w.bids_visible,
        'bidCount', (select pg_catalog.count(*)::integer from private.chapter_bid_entries counted where counted.window_id = w.id),
        'mine', (
          select pg_catalog.jsonb_build_object(
            'choice', b.choice,
            'place', r.place,
            'tied', r.same_date > 1,
            'award', case when w.posted then b.award end,
            'awardReason', case when w.posted then b.award_reason end,
            'postedAward', case when w.posted then b.posted_award end,
            'correctedAt', case when w.posted then b.award_corrected_at end,
            -- Who was given what this member asked for, by place on the list.
            'choiceWentTo', case when w.posted then coalesce((
              select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'isMe', winner.user_id = caller,
                'name', case when winner.user_id = caller
                  then coalesce(nullif(pg_catalog.btrim(coalesce(winner_profile.full_name, '')), ''), 'Member')
                  else private.seniority_member_display_name(winner_profile.full_name, style) end,
                'place', winner_rank.place,
                'tied', winner_rank.same_date > 1,
                'awardReason', winner.award_reason
              ) order by winner_rank.seniority_date nulls last, winner_rank.id nulls last, winner.id)
              from (
                -- Gate round 1 (r2g3): at most 20 named, the ones lower on the
                -- list than the member first (those are the ones that need a
                -- reason), then by seniority; choiceWentToCount says how many.
                select o.* from private.chapter_bid_entries o
                left join ranked o_rank on o_rank.user_id = o.user_id
                where o.window_id = w.id and o.award is not null
                  and pg_catalog.lower(pg_catalog.btrim(o.award)) = pg_catalog.lower(pg_catalog.btrim(b.choice))
                order by case when r.seniority_date is not null
                    and (o_rank.seniority_date is null or o_rank.seniority_date > r.seniority_date) then 0 else 1 end,
                  o_rank.seniority_date nulls last, o_rank.id nulls last, o.id
                limit 20
              ) winner
              left join ranked winner_rank on winner_rank.user_id = winner.user_id
              left join public.member_profiles winner_profile on winner_profile.id = winner.user_id
            ), '[]'::jsonb) end,
            'choiceWentToCount', case when w.posted then (
              select pg_catalog.count(*)::integer from private.chapter_bid_entries o
              where o.window_id = w.id and o.award is not null
                and pg_catalog.lower(pg_catalog.btrim(o.award)) = pg_catalog.lower(pg_catalog.btrim(b.choice))
            ) end,
            -- How many of them are strictly higher on the list than the
            -- member (a tie, or two members off the list, is neither).
            'choiceWentToAboveCount', case when w.posted then (
              select pg_catalog.count(*)::integer from private.chapter_bid_entries o
              join ranked o_rank on o_rank.user_id = o.user_id
              where o.window_id = w.id and o.award is not null
                and pg_catalog.lower(pg_catalog.btrim(o.award)) = pg_catalog.lower(pg_catalog.btrim(b.choice))
                and (r.seniority_date is null or o_rank.seniority_date < r.seniority_date)
            ) end
          )
          from private.chapter_bid_entries b
          left join ranked r on r.user_id = b.user_id
          where b.window_id = w.id and b.user_id = caller
        ),
        -- The 500 most senior bids, in the staff order; bidCount says how many there are.
        'bids', case when w.bids_visible then private.member_chapter_bid_rows(w.id, caller, style, w.posted, 0, 500) else '[]'::jsonb end
      ) order by w.closes_at desc, w.id)
      from page w
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
end;
$function$;

-- Gate round 1 (r1s2): a round's bids past the first 500 the round list
-- carries, in the same order and fields, under the same visibility.
create function public.list_member_chapter_bid_window_bids(
  p_window_id uuid,
  p_offset integer default 0,
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  cap integer := greatest(1, least(coalesce(p_limit, 100), 500));
  skip integer := greatest(0, coalesce(p_offset, 0));
  target private.chapter_bid_windows%rowtype;
  style text;
  shown text;
  visible boolean;
  total integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into target from private.chapter_bid_windows w
  where w.id = p_window_id and w.organization_id = private.current_member_organization();
  if not found or not private.seniority_chapter_member(target.chapter_id, caller) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  style := coalesce(private.organization_setting_text(target.organization_id, 'limits.casework.seniority_member_names'), 'full');
  shown := coalesce(private.organization_setting_text(target.organization_id, 'limits.casework.bid_results_shown'), 'after_close');
  visible := target.status <> 'cancelled' and (target.status = 'awarded' or pg_catalog.now() >= target.closes_at
    or (shown = 'while_open' and pg_catalog.now() >= target.opens_at));
  select pg_catalog.count(*)::integer into total from private.chapter_bid_entries counted where counted.window_id = target.id;
  return pg_catalog.jsonb_build_object(
    'windowId', target.id,
    'total', total,
    'nextOffset', case when visible and skip::bigint + cap < total then skip + cap end,
    'bids', case when visible then private.member_chapter_bid_rows(target.id, caller, style, target.status = 'awarded', skip, cap) else '[]'::jsonb end
  );
end;
end;
$function$;

-- The member's own entries and bids, as before, and now the chapters whose
-- list and bid rounds they can open.
create or replace function public.get_my_seniority()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  if caller is null or not private.mfa_satisfied() or org is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'entries', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', e.id,
        'chapterId', e.chapter_id,
        'chapterName', chapter.name,
        'seniorityDate', e.seniority_date,
        'classification', e.classification,
        'tieBreakNote', e.tie_break_note,
        'question', case when e.question_status is null then null else pg_catalog.jsonb_build_object(
          'status', e.question_status, 'note', e.question_note, 'askedAt', e.questioned_at,
          'answer', e.answer_note, 'answeredAt', e.answered_at) end
      ) order by chapter.name, e.id)
      from private.chapter_seniority_entries e
      join public.chapters chapter on chapter.id = e.chapter_id
      where e.user_id = caller and e.organization_id = org
    ), '[]'::jsonb),
    'bids', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', b.id,
        'chapterId', w.chapter_id,
        'subject', w.subject,
        'closesAt', w.closes_at,
        'status', w.status,
        'choice', b.choice,
        'award', b.award
      ) order by w.closes_at desc, b.id)
      from (select * from private.chapter_bid_entries mine where mine.user_id = caller order by mine.recorded_at desc limit 50) b
      join private.chapter_bid_windows w on w.id = b.window_id and w.organization_id = org
    ), '[]'::jsonb),
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'chapterId', chapter.id,
        'chapterName', chapter.name
      ) order by chapter.name, chapter.id)
      from public.member_chapter_memberships membership
      join public.chapters chapter on chapter.id = membership.chapter_id
      where membership.user_id = caller
        and membership.status = 'active'
        and chapter.organization_id = org
        and private.seniority_chapter_member(chapter.id, caller)
        and (exists (select 1 from private.chapter_seniority_entries e where e.chapter_id = chapter.id)
          or exists (select 1 from private.chapter_bid_windows w where w.chapter_id = chapter.id))
    ), '[]'::jsonb)
  );
end;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 8. The bidder's own export carries the award's reason and posting
update private.account_lifecycle_manifest
set export_columns = export_columns || array['award_reason', 'posted_award', 'award_corrected_at']::text[],
    note = note || ' The award''s reason, the award as posted and the correction time are the bidder''s own (#11243).',
    reviewed_at = date '2026-12-01'
where schema_name = 'private' and table_name = 'chapter_bid_entries' and user_column = 'user_id';

create or replace function private.account_lifecycle_export_chapter_bid_entries(p_caller uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', t.id, 'window_id', t.window_id, 'user_id', t.user_id, 'choice', t.choice, 'award', t.award,
    'recorded_at', t.recorded_at, 'awarded_at', t.awarded_at,
    'award_reason', t.award_reason, 'posted_award', t.posted_award, 'award_corrected_at', t.award_corrected_at
  ) order by t.recorded_at, t.id), '[]'::jsonb)
  from private.chapter_bid_entries t where t.user_id = p_caller;
$$;

revoke all on function private.account_lifecycle_export_chapter_bid_entries(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Grants and notes
revoke all on function public.award_chapter_bid(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.save_chapter_bid_window(uuid, text, text, timestamptz, timestamptz, text) from public, anon, authenticated, service_role;
revoke all on function public.record_chapter_bid(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.list_chapter_bid_windows(text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.list_chapter_bid_window_bids(uuid, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_my_seniority() from public, anon, authenticated, service_role;
revoke all on function public.list_member_chapter_seniority(text, date, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.list_member_chapter_bid_windows(text, integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.list_member_chapter_bid_window_bids(uuid, integer, integer) from public, anon, authenticated, service_role;

grant execute on function public.award_chapter_bid(uuid, text, text) to authenticated;
grant execute on function public.save_chapter_bid_window(uuid, text, text, timestamptz, timestamptz, text) to authenticated;
grant execute on function public.record_chapter_bid(uuid, uuid, text) to authenticated;
grant execute on function public.list_chapter_bid_windows(text, integer, integer) to authenticated;
grant execute on function public.list_chapter_bid_window_bids(uuid, integer, integer) to authenticated;
grant execute on function public.get_my_seniority() to authenticated;
grant execute on function public.list_member_chapter_seniority(text, date, uuid, integer) to authenticated;
grant execute on function public.list_member_chapter_bid_windows(text, integer, integer) to authenticated;
grant execute on function public.list_member_chapter_bid_window_bids(uuid, integer, integer) to authenticated;

comment on function public.award_chapter_bid(uuid, text, text) is
  'REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201: records (or clears) a bid''s award. A reason is required when the award passes over a more senior bidder who asked for it, and for any change once the round is posted (a correction). Members see the reason.';
comment on function public.list_member_chapter_seniority(text, date, uuid, integer) is
  'REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201: an active member''s view of their chapter''s seniority list: place (ties share one), name in the organization''s chosen style, seniority date and classification, and the caller''s own place. No user ids, tie-break notes or questions.';
comment on function public.list_member_chapter_bid_window_bids(uuid, integer, integer) is
  'REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201: an active member''s page of one round''s bids past the first 500, in the order and fields of list_member_chapter_bid_windows and under the same visibility. No user ids.';
comment on function public.list_member_chapter_bid_windows(text, integer, integer) is
  'REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201: an active member''s view of their chapter''s bid rounds: every bid in seniority order under the organization''s timing, and once a round is posted each award with its reason, what was posted and any correction. No user ids.';

-- ---------------------------------------------------------------------------
-- 10. Account lifecycle review of the changed routines
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
join (values
    ('private', 'account_lifecycle_export_chapter_bid_entries'),
    ('private', 'chapter_bid_passed_over_count'),
    ('private', 'chapter_bid_unexplained_pass_overs'),
    ('private', 'member_chapter_bid_rows'),
    ('private', 'seniority_member_display_name'),
    ('public', 'award_chapter_bid'),
    ('public', 'get_my_seniority'),
    ('public', 'list_chapter_bid_window_bids'),
    ('public', 'list_chapter_bid_windows'),
    ('public', 'list_member_chapter_bid_window_bids'),
    ('public', 'list_member_chapter_bid_windows'),
    ('public', 'list_member_chapter_seniority'),
    ('public', 'record_chapter_bid'),
    ('public', 'save_chapter_bid_window')
) changed(schema_name, function_name)
  on changed.schema_name = surface.schema_name
 and changed.function_name = pg_catalog.split_part(surface.object_name, '(', 1)
where surface.kind = 'function'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

-- Stale review rows of the dropped two-argument award routine.
delete from private.account_lifecycle_trigger_review r
where r.kind = 'function' and r.schema_name = 'public' and r.object_name = 'award_chapter_bid(uuid, text)';

do $assert_bid_results$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after bid results' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_unmanaged_export_fks()) then
    raise exception 'account lifecycle export ownership inventory is incomplete after bid results' using errcode = '55000';
  end if;
  if private.seniority_member_display_name('Jordan Avery Rivera', 'initials') <> 'J. R.'
     or private.seniority_member_display_name('Jordan Avery Rivera', 'last_name') <> 'Rivera'
     or private.seniority_member_display_name('  Jordan   Rivera ', 'full') <> 'Jordan Rivera'
     or private.seniority_member_display_name('Jordan Rivera', 'none') is not null then
    raise exception 'seniority member display name is not as reviewed' using errcode = '55000';
  end if;
end;
$assert_bid_results$;

notify pgrst, 'reload schema';

commit;
