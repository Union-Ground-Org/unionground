-- UX-UNIONGROUND-PRESIDENT-DESK-MONTHLY-COUNT-OF-DELETED-ACCOUNTS-20261223
-- (#15611): "Members who left" on the President desk (get_vp_desk_trends,
-- #14680) reads History unavailable for every period since a deleted account
-- joined, because nothing in the organization says when an account was deleted.
--
-- From the moment counting starts, deleting an account adds one to a number
-- kept for each chapter the person was still a member of, for that calendar
-- month in the chapter's time zone. The row holds the chapter, the month and the
-- number: no person, account id, code made from one, day, time or reason.
--   * Under the organization's small-group floor (never under 25 active members)
--     the number is not kept. The month is marked as not countable instead, and
--     it stays so.
--   * Someone removed from the chapter before deleting their account is not in
--     the number: the removal's audit row outlives the account without the
--     person, and the read counts that row. Where the audit rows would not add
--     up to that one departure (a directory sync removed them, a practice
--     removal was undone, or they left twice in one calendar year), the months
--     concerned are marked as not countable.
-- The number is never shown on its own, only inside the period's total, which
-- keeps the floor and the release guard of every desk figure. A period still
-- not proved reads History unavailable, never 0. Weeks in a month with a
-- deletion stay unavailable, because only the month is kept.
--
-- Counting is OFF after this migration. The retention schedule must name the
-- count before the first one is stored, so private.start_deleted_account_counting
-- refuses until the schedule has a later version than the one installed here,
-- and the operator, having read it, passes that version. A privacy-only release
-- does not open it. The sentence is declared in content/legal/pending in the same
-- change, so every release cut from then on carries it; the database cannot read
-- the text itself, which is why the operator names the version. Until it runs,
-- nothing is stored and the desk reads as before. Periods that began before it
-- stay as they were.
--
-- Two small-review findings on the same read are settled here too:
--   * a practice removal or grant that was undone counts as neither left nor
--     joined;
--   * a chapter created before October 31, 2026 did not make its creator a
--     member, so that record no longer counts as a lost member.
--   Residual, accepted by name: a month that reads History unavailable says that
-- some account of the chapter was deleted in it, as #14680 already accepts. It
-- names nobody and gives no count.
--   Residual, not repairable: a person placed by the August 21, 2026 backfill
-- whose account was deleted before counting started left no record at all.
--
-- No trigger, column or key of auth.users changes, so sign-in is not held up: an
-- existing delete trigger there already calls
-- private.coordinator_people_minimize_deleted_subject, which keeps nameless
-- totals of a deleted account. That function now makes this count too.
--
-- Locks: SHARE ROW EXCLUSIVE on public.chapters for the new foreign key (brief,
-- the new table is empty). Reads and sign-in go on.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.get_vp_desk_trends(text,integer)'))) is distinct from '4f224eed53c519feefa7a34d3a458490' then
    raise exception 'unreviewed predecessor: public.get_vp_desk_trends(text,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('private.coordinator_people_minimize_deleted_subject()'))) is distinct from 'e24d4ed8c436ba10ce51f6b09a5d9d50' then
    raise exception 'unreviewed predecessor: private.coordinator_people_minimize_deleted_subject()' using errcode = '55000';
  end if;
end;
$predecessors$;

-- One row, written here and by private.start_deleted_account_counting only.
create table private.deleted_account_counting (
  only_row boolean primary key default true check (only_row),
  started_at timestamptz,
  -- The published retention schedule's version when this was installed. That
  -- version does not name the count.
  retention_version_at_install text not null
);
alter table private.deleted_account_counting enable row level security;
alter table private.deleted_account_counting force row level security;
revoke all on private.deleted_account_counting from public, anon, authenticated, service_role;
create policy mfa_assurance on private.deleted_account_counting as restrictive for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
comment on policy mfa_assurance on private.deleted_account_counting is
  'Restrictive two-step defence only: no permissive policy and no grant exists, so no role reads or writes this table.';
comment on table private.deleted_account_counting is
  '#15611: when the monthly count of deleted accounts started; empty started_at means off. No organization or person.';

-- The retention schedule's version in the legal pack this database verifies
-- acceptances against, which only a legal release changes.
create function private.published_retention_version()
returns text
language sql
stable
set search_path = ''
as $function$
  select pg_catalog.substring(p.prosrc, '"retention-schedule":"([0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5})"')
  from pg_catalog.pg_proc p
  where p.oid = pg_catalog.to_regprocedure('private.legal_acceptance_versions(jsonb)');
$function$;
revoke all on function private.published_retention_version() from public, anon, authenticated, service_role;
comment on function private.published_retention_version() is
  '#15611: the retention schedule''s version in this database''s current legal pack; null when it cannot be read.';

insert into private.deleted_account_counting(retention_version_at_install)
select private.published_retention_version();

create table private.chapter_deleted_account_months (
  organization_id uuid not null,
  chapter_id text not null,
  month date not null check (month = pg_catalog.date_trunc('month', month::timestamp)::date),
  -- Null: this month cannot be counted.
  accounts integer check (accounts > 0),
  -- Made up when the row is. The read derives one stand-in id per account from it.
  seed uuid not null default extensions.gen_random_uuid(),
  primary key (organization_id, chapter_id, month),
  foreign key (organization_id, chapter_id) references public.chapters(organization_id, id)
    on update cascade on delete cascade
);
alter table private.chapter_deleted_account_months enable row level security;
alter table private.chapter_deleted_account_months force row level security;
revoke all on private.chapter_deleted_account_months from public, anon, authenticated, service_role;
create policy mfa_assurance on private.chapter_deleted_account_months as restrictive for all to authenticated
  using ((select private.mfa_satisfied())) with check ((select private.mfa_satisfied()));
comment on policy mfa_assurance on private.chapter_deleted_account_months is
  'Restrictive two-step defence only: no permissive policy and no grant exists, so no role reads or writes this table.';
create trigger a00_case_graph_lock before insert or update or delete on private.chapter_deleted_account_months
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_deleted_account_months
for each row execute function private.lock_case_graph_row_keys('', '');
comment on table private.chapter_deleted_account_months is
  '#15611: for each chapter and month, how many members'' accounts were deleted. No person, account id, day or reason. Kept only while the chapter had at least the small-group floor (never under 25) of active members; otherwise accounts is null and the month reads History unavailable. No role reads it; only public.get_vp_desk_trends uses it, inside a total. Removed with the chapter or organization.';

-- Every record of a person entering or leaving one chapter: a person's rows are
-- their real moves only, in the order they happened. A null person is an
-- account deleted since; those rows come back as they are.
create function private.chapter_membership_records(p_org uuid, p_chapter text, p_person uuid default null)
returns table(person uuid, at timestamptz, inside boolean, audit_id uuid, practice boolean)
language sql
stable
set search_path = ''
as $function$
  with records as (
    select m.user_id as person, m.joined_at as at, true as inside, null::uuid as audit_id, false as practice
    from public.member_chapter_memberships m
    where m.chapter_id = p_chapter and (p_person is null or m.user_id = p_person)
    union all
    select m.user_id, m.revoked_at, false, null, false
    from public.member_chapter_memberships m
    where m.chapter_id = p_chapter and m.revoked_at is not null and (p_person is null or m.user_id = p_person)
    union all
    select i.auth_user_id, i.accepted_at, true, null, false
    from public.member_invitations i
    where i.chapter_id = p_chapter and i.status = 'accepted' and (p_person is null or i.auth_user_id = p_person)
    union all
    select a.target_user, a.created_at, a.action = 'grant_chapter_membership', a.id,
      coalesce(a.detail ->> 'learningUndo' = 'true', false)
    from public.member_admin_audit a
    where a.action in ('grant_chapter_membership', 'revoke_chapter_membership')
      and a.detail ->> 'chapterId' = p_chapter and (p_person is null or a.target_user = p_person)
    union all
    -- An organization's directory sync removes a person from every chapter
    -- they are in; one who was not in this chapter then is already out here.
    select l.entity_id::uuid, l.occurred_at, false, null, false
    from public.organization_audit_ledger l
    where l.organization_id = p_org and l.event_type = 'membership.scim_deprovisioned'
      and (p_person is null or l.entity_id = p_person::text)
    union all
    -- Creating a chapter (since October 31, 2026) or an organization makes its
    -- creator a member with no invitation or grant.
    select a.actor, a.created_at, true, null, false
    from public.member_admin_audit a
    where a.action = 'create_chapter' and a.detail ->> 'chapterId' = p_chapter and a.actor is null
      and a.detail ->> 'creatorMembership' = 'true' and p_person is null
    union all
    select l.actor_user_id, l.occurred_at, true, null, false
    from public.organization_audit_ledger l
    where l.organization_id = p_org and l.event_type = 'organization_self_created'
      and l.metadata ->> 'chapterId' = p_chapter and l.actor_user_id is null and p_person is null
  ),
  ordered as (
    select r.*, pg_catalog.lag(r.inside) over (partition by r.person order by r.at, r.inside desc, r.audit_id) as was_inside
    from records r
    where r.person is not null
  ),
  changes as (
    select o.*, pg_catalog.lead(o.practice) over (partition by o.person order by o.at, o.inside desc, o.audit_id) as undone
    from ordered o
    where o.inside is distinct from coalesce(o.was_inside, false)
  )
  -- Undoing a practice change takes back the change before it: neither counts.
  select c.person, c.at, c.inside, c.audit_id, false
  from changes c
  where not c.practice and c.undone is not true
  union all
  select r.person, r.at, r.inside, r.audit_id, r.practice
  from records r
  where r.person is null;
$function$;
revoke all on function private.chapter_membership_records(uuid, text, uuid) from public, anon, authenticated, service_role;
comment on function private.chapter_membership_records(uuid, text, uuid) is
  '#15611: one chapter''s records of people entering and leaving, for public.get_vp_desk_trends and the deleted-account count. A person''s rows are real moves only (repeated grants and undone practice changes left out); a null person is a deleted account.';

create function private.count_deleted_account_departure(p_account uuid, p_app_meta jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[p_account], array[]::uuid[]);
declare
  started timestamptz := (select c.started_at from private.deleted_account_counting c);
  spot record;
  zone text;
  this_month date;
  countable boolean;
begin
  if started is null then
    return;
  end if;
  -- An account still being set up for an invitation is removed when that fails.
  -- Nobody joined, so nobody left.
  if coalesce(p_app_meta ->> 'union_ground_provisioning', '') = 'pending'
    and not exists (select 1 from public.member_invitations i where i.auth_user_id = p_account and i.status = 'accepted') then
    return;
  end if;
  for spot in
    select m.chapter_id, c.organization_id, m.status = 'active' as is_member
    from public.member_chapter_memberships m
    join public.chapters c on c.id = m.chapter_id
    where m.user_id = p_account and c.organization_id is not null
    order by m.chapter_id
  loop
    zone := private.group_time_zone(spot.organization_id, spot.chapter_id);
    this_month := pg_catalog.date_trunc('month', private.local_day(zone, pg_catalog.now())::timestamp)::date;
    countable := (select pg_catalog.count(*) from public.member_chapter_memberships m
        where m.chapter_id = spot.chapter_id and m.status = 'active')
      >= greatest(25, private.organization_limit(spot.organization_id, 'limits.analytics.anonymity_floor'));
    insert into private.chapter_deleted_account_months(organization_id, chapter_id, month, accounts)
    with left_by_record as (
      select r.audit_id, r.at from private.chapter_membership_records(spot.organization_id, spot.chapter_id, p_account) r
      where not r.inside and r.at >= started
    ), kept_rows as (
      -- What the read will count once the person is gone from these rows.
      select a.id as audit_id, a.created_at as at from public.member_admin_audit a
      where a.target_user = p_account and a.action = 'revoke_chapter_membership'
        and a.detail ->> 'chapterId' = spot.chapter_id
        and a.detail ->> 'learningUndo' is distinct from 'true' and a.created_at >= started
    ), events as (
      select pg_catalog.date_trunc('month', private.local_day(zone, e.at)::timestamp)::date as month, e.kind, e.audit_id
      from (select 'left' as kind, l.audit_id, l.at from left_by_record l
        union all select 'kept', k.audit_id, k.at from kept_rows k) e
      union all
      select this_month, 'deleted', null where spot.is_member
    ), years as (
      select pg_catalog.date_trunc('year', e.month::timestamp) as year,
        pg_catalog.count(*) filter (where e.kind = 'deleted') as deleted,
        pg_catalog.count(*) filter (where e.kind = 'left') as departures,
        pg_catalog.count(*) filter (where e.kind = 'kept') as kept,
        pg_catalog.count(distinct e.audit_id) as audit_rows,
        pg_catalog.count(e.audit_id) as audited
      from events e group by 1
    )
    select distinct spot.organization_id, spot.chapter_id, e.month,
      case when y.deleted = 1 and y.departures = 0 and y.kept = 0 and countable then 1 end
    from events e
    join years y on y.year = pg_catalog.date_trunc('year', e.month::timestamp)
    -- One removal whose own audit row stays needs nothing here.
    where not (y.deleted = 0 and y.departures = 1 and y.kept = 1 and y.audit_rows = 1 and y.audited = 2)
    on conflict (organization_id, chapter_id, month) do update
      set accounts = chapter_deleted_account_months.accounts + excluded.accounts;
  end loop;
end;
end;
$function$;
revoke all on function private.count_deleted_account_departure(uuid, jsonb) from public, anon, authenticated, service_role;
comment on function private.count_deleted_account_departure(uuid, jsonb) is
  '#15611: called just before an account is deleted (private.coordinator_people_minimize_deleted_subject). Adds one to the month''s number for each chapter the person was still a member of, or marks the months that cannot be counted. Does nothing until counting has started.';

create or replace function private.coordinator_people_minimize_deleted_subject()
returns trigger language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[old.id],array[]::uuid[]);
  -- Auth deletion already enters the lifecycle-before-graph admission gate.
  -- Collapse non-identifying facts BEFORE the member's personal FK cascades.
  insert into private.coordinator_people_minimized_totals(organization_id,contact_events,next_step_changes)
    select l.organization_id,count(*) filter(where h.event_kind='contact'),count(*) filter(where h.event_kind='next_step')
    from private.coordinator_people_history h join private.coordinator_people_lists l on l.id=h.list_id
    where h.member_id=old.id group by l.organization_id
    on conflict(organization_id) do update set
      contact_events=private.coordinator_people_minimized_totals.contact_events+excluded.contact_events,
      next_step_changes=private.coordinator_people_minimized_totals.next_step_changes+excluded.next_step_changes;
  -- #15611: the same moment, one more nameless total.
  perform private.count_deleted_account_departure(old.id, old.raw_app_meta_data);
  return old;
end;
$function$;
revoke all on function private.coordinator_people_minimize_deleted_subject() from public, anon, authenticated, service_role;

create function private.start_deleted_account_counting(p_retention_version text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Waits for deletions under way, so none falls between.
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
declare
  state private.deleted_account_counting;
  published text := private.published_retention_version();
begin
  select c.* into state from private.deleted_account_counting c for update;
  if state.started_at is not null then
    return state.started_at;
  end if;
  -- Two conditions: the schedule itself has a later version than the one that
  -- lacks this count, and the operator names that version, having read it.
  if published is null
    or pg_catalog.string_to_array(published, '.')::integer[] <= pg_catalog.string_to_array(state.retention_version_at_install, '.')::integer[] then
    raise exception 'the published retention schedule is still the one that does not name this count' using errcode = '55000',
      hint = 'Apply the legal release that publishes "Monthly totals of deleted accounts" first.';
  end if;
  if p_retention_version is distinct from published then
    raise exception 'name the published retention schedule version that names this count' using errcode = '55000',
      hint = 'Read /legal/retention: it must list "Monthly totals of deleted accounts". Then pass its version.';
  end if;
  update private.deleted_account_counting set started_at = pg_catalog.clock_timestamp() returning started_at into state.started_at;
  return state.started_at;
end;
end;
$function$;
revoke all on function private.start_deleted_account_counting(text) from public, anon, authenticated, service_role;
comment on function private.start_deleted_account_counting(text) is
  '#15611: the operator''s one-time start of the monthly count of deleted accounts. Takes the version of the published retention schedule that names the count. Refuses (55000) while the schedule is the one installed with the migration, and any version but the published one. A second call returns the first start.';

create or replace function public.get_vp_desk_trends(p_unit text default 'month', p_periods integer default 12)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  history_start constant timestamptz := timestamptz '2026-08-22 00:00:00+00';
  -- Deleted accounts are counted from here on; none while it is empty.
  counted_from timestamptz := (select c.started_at from private.deleted_account_counting c);
  zone text;
  floor_size integer;
  caller_has_scopes boolean := false;
  case_ids uuid[];
  scope text;
  at_keys text[];
  unit_keys text[];
  periods jsonb;
  open_set jsonb; resolved_set jsonb; vote_set jsonb; joined_set jsonb; left_set jsonb;
begin
  if caller is null or not public.member_has_role(array['vp']) then
    raise exception 'president role required' using errcode = '42501';
  end if;
  if org is null or caller_chapter is null or not exists (
    select 1 from public.chapters chapter where chapter.id = caller_chapter and chapter.organization_id = org
  ) then
    raise exception 'organization and chapter required' using errcode = '42501';
  end if;
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  -- get_vp_overview's leadership gate for a President. There a closed gate
  -- counts nothing; here it refuses, so a hidden desk never reads as a trend.
  if not (private.mfa_satisfied()
    and not private.member_pin_session_restricted()
    and (not private.staff_mfa_required(org) or private.has_second_factor(caller))
    and (private.member_has_chapter_role(caller_chapter, array['vp'])
      or private.has_organization_role(org, array['vp']))) then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  if p_unit is null or p_unit not in ('week', 'month', 'year') then
    raise exception 'unit must be week, month or year' using errcode = '22023';
  end if;
  zone := private.group_time_zone(org, caller_chapter);
  floor_size := private.organization_limit(org, 'limits.analytics.anonymity_floor');

  -- The overview's open-case filter, unchanged but for its status.
  caller_has_scopes := exists (
    select 1 from (select * from private.steward_assignment_scopes(caller,null) where not legacy_chapter_coverage) scope_row
    where scope_row.user_id = caller
  );
  select coalesce(pg_catalog.array_agg(c.id), array[]::uuid[]) into case_ids
  from public.member_cases c
  where c.learning_undone_at is null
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
    and c.organization_id = org
    and c.chapter_id = caller_chapter;

  with periods as materialized (
    select p.* from private.staff_desk_trend_periods(zone, p_unit, p_periods, pg_catalog.now()) p
  ),
  -- A ballot closed when an officer closed it or at its closing time,
  -- whichever came first. One closed with no recorded time was closed before
  -- closing was recorded (August 12, 2026), so in none of these periods.
  closed_ballots as materialized (
    select b.id, case when b.campaign_state = 'open' or b.closed_at is not null
      then least(b.closes_at, b.closed_at) end as closed_at
    from public.member_ballots b
    where b.campaign_state <> 'draft'
      and b.organization_id = org
      and (b.chapter_id is null or b.chapter_id = caller_chapter)
  ),
  -- The people's real moves, and every record that lost its person because the
  -- account was deleted since.
  records as materialized (
    select r.* from private.chapter_membership_records(org, caller_chapter) r
  ),
  moves as materialized (
    select r.* from records r where r.person is not null
  ),
  -- Accounts deleted while the person was still a member, by month. One
  -- made-up id stands for each, because the release guard compares sets.
  deleted as materialized (
    select k.month, k.accounts, k.seed from private.chapter_deleted_account_months k
    where k.organization_id = org and k.chapter_id = caller_chapter
  ),
  sets as materialized (
    select p.ordinal, p.start_day, p.end_day, p.is_current,
      case when p.start_at >= history_start then
        (select coalesce(pg_catalog.jsonb_agg(choice.id), '[]'::jsonb)
         from closed_ballots b
         join public.member_ballot_choices choice on choice.ballot_id = b.id and choice.counts_for_turnout
         where b.closed_at >= p.start_at and b.closed_at < p.end_at) end as vote_ids,
      case when p.start_at >= history_start and not exists (
          select 1 from records lost
          where lost.person is null and lost.inside and lost.at >= p.start_at and (p.is_current or lost.at < p.end_at)) then
        (select coalesce(pg_catalog.jsonb_agg(distinct m.person), '[]'::jsonb)
         from moves m
         where m.inside
           and m.at >= p.start_at and (p.is_current or m.at < p.end_at)) end as joined_ids,
      case when p.start_at >= history_start and case
          -- Every deletion since the period began was counted. A month marked as
          -- not countable leaves its periods unproved, and so does a week in a
          -- month with a deletion, because only the month is kept.
          when p.start_at >= counted_from then not exists (
            select 1 from deleted d
            where d.month <= p.end_day and d.month + interval '1 month' > p.start_day
              and (d.accounts is null or p_unit = 'week'))
          -- Before that, nothing says when an account was deleted.
          else not exists (
              select 1 from records lost where lost.person is null and (p.is_current or lost.at < p.end_at))
            and not exists (
              select 1 from deleted d where d.month <= p.end_day and d.month + interval '1 month' > p.start_day)
        end then
        (select coalesce(pg_catalog.jsonb_agg(gone.id), '[]'::jsonb)
         from (
           -- One id for each person, their first departure in the period, so
           -- leaving twice changes nothing. A counted period uses the removal's
           -- audit row, whose id outlives the account: a total already shown
           -- does not change then. An earlier period keeps the person's id, the
           -- one the release guard may already have seen for it.
           (select distinct on (m.person)
              case when p.start_at >= counted_from then coalesce(m.audit_id, m.person) else m.person end as id
            from moves m
            where not m.inside and m.at >= p.start_at and (p.is_current or m.at < p.end_at)
            order by m.person, m.at)
           union all
           select lost.audit_id from records lost
           where lost.person is null and not lost.inside and not lost.practice
             and lost.at >= p.start_at and (p.is_current or lost.at < p.end_at)
           union all
           select pg_catalog.md5(d.seed::text || ':' || n)::uuid
           from deleted d cross join pg_catalog.generate_series(1, d.accounts) n
           where d.month between p.start_day and p.end_day
         ) gone) end as left_ids
    from periods p
  )
  select pg_catalog.array_agg(case when s.is_current
      then 'now:' || pg_catalog.date_trunc('week', private.local_day(zone, pg_catalog.now())::timestamp)::date::text
      else 'at:' || s.end_day::text end order by s.ordinal),
    pg_catalog.array_agg(p_unit || ':' || s.start_day::text order by s.ordinal),
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('start', s.start_day, 'end', s.end_day) order by s.ordinal),
    pg_catalog.jsonb_agg(case when f.snapshot_unavailable then null else pg_catalog.to_jsonb(f.open_ids) end order by s.ordinal),
    pg_catalog.jsonb_agg(case when f.period_unavailable then null else pg_catalog.to_jsonb(f.resolved_ids) end order by s.ordinal),
    pg_catalog.jsonb_agg(s.vote_ids order by s.ordinal),
    pg_catalog.jsonb_agg(s.joined_ids order by s.ordinal),
    pg_catalog.jsonb_agg(s.left_ids order by s.ordinal)
  into at_keys, unit_keys, periods, open_set, resolved_set, vote_set, joined_set, left_set
  from sets s
  join private.staff_desk_case_trends(case_ids, zone, p_unit, p_periods, pg_catalog.now()) f on f.ordinal = s.ordinal;

  scope := 'desk-vp-%s-';
  return pg_catalog.jsonb_build_object(
    'unit', p_unit,
    'timeZone', zone,
    'floor', floor_size,
    'periods', periods,
    'figures', pg_catalog.jsonb_build_object(
      'openCases', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'openCases'), 'count', 'down', at_keys, open_set, floor_size),
      'resolvedCases', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'resolvedCases'), 'count', 'up', unit_keys, resolved_set, floor_size),
      'votesCast', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'votesCast'), 'count', 'up', unit_keys, vote_set, floor_size),
      'membersJoined', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'membersJoined'), 'count', 'up', unit_keys, joined_set, floor_size),
      'membersLeft', private.staff_desk_trend_figure(org, pg_catalog.format(scope, 'membersLeft'), 'count', 'down', unit_keys, left_set, floor_size)));
end;
end;
$function$;

revoke all on function public.get_vp_desk_trends(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_vp_desk_trends(text, integer) to authenticated;
comment on function public.get_vp_desk_trends(text, integer) is
  'REQ-UNIONGROUND-PRESIDENT-TRENDS-CHAPTER-HISTORY-PHONE-RESOURCES-20261218 (#14680): the President desk''s openCases, resolvedCases, votesCast (votes counted in ballots that closed in the period), membersJoined and membersLeft per week, month or year in the chapter''s zone, for the selected chapter. A value under the organization''s small-group floor, or one the partition guard refuses, is null with reason small_group; a period the records cannot prove is null with reason history_unavailable. #15611: once counting has started, membersLeft includes accounts deleted in the month. President role, full two-step session, an organization and its chapter required (42501); other units 22023.';

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'chapter_deleted_account_months')
  or (s.kind = 'function' and s.schema_name = 'private'
    and (s.object_name like 'count\_deleted\_account\_departure(%' or s.object_name like 'chapter\_membership\_records(%'
      or s.object_name = 'coordinator_people_minimize_deleted_subject()'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;
