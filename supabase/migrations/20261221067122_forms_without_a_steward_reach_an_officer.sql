-- BUG-UNIONGROUND-A-FORM-NOBODY-IS-ASSIGNED-TO-READ-REACHES-AN-OFFICER-20261224 (#16151)
--
-- A submitted form that no Steward can read is no longer unseen: the officers
-- who can appoint a Steward for its chapter are told, whether the Steward was
-- missing when the form was sent or was lost afterwards.
--
-- 1. What waits (private.form_steward_gap): a form with status submitted or in
--    review whose member is active in the form's own union (#15944) and whom no
--    Steward there covers. A Steward who has another union open just now still
--    covers. A grievance form without a case also needs a Steward who may read
--    grievances, as its read rule does.
-- 2. Who is told (private.steward_appointers): the chapter's Admins and
--    Advisors, whom public.set_member_access_role lets appoint a Steward there;
--    when none of them can act, the union-wide Admins and Advisors as well.
--    Never the sender, never anybody of another union.
-- 3. When: a sweep in the minute dispatcher, in its own block, so a notice that
--    fails or is slow never stops a form or a change of roles, and every way to
--    lose a Steward is caught. New forms are looked at first, every open form at
--    least every ten minutes, and again in the minute in which its officers are
--    to be told, so no notice rests on an older answer. A failure shows as a
--    failed task.
-- 4. How often: one form brings at most one notice a day of its chapter: at
--    once, the next morning from 9 AM, then every seven days. A form that was
--    already more than a day old when the sweep first saw it waits for 9 AM, so
--    the first run after this file sends no wave at night. Whoever still has
--    today's notice for that chapter unread gets no second one. No deadline
--    alert overlaps: those exist for cases, and a form gets its case only after
--    a Steward has approved it.
-- 5. It ends when no form waits in the chapter any more: the notice goes, with
--    the emails and pushes not yet sent.
-- 6. The notice names the chapter and nothing about the form or its sender. It
--    says that a form waits only when at least five other members there have no
--    Steward either; otherwise it says that some members have none.
--
-- No read rule changes: nobody can open a form who could not before. One new
-- private table without a foreign key, so no table in use is locked; the sweep
-- clears what belongs to a deleted form. One function is replaced,
-- private.run_minute_cron_task. Runs after 20261221067050 (#15944).
-- Rollback: supabase/rollback/20261221067122_forms_without_a_steward_reach_an_officer.sql
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('private.run_minute_cron_task(text)', 'e03fbb73a4e77ba61eee3deb052b8a6f'),
    ('private.item_union(uuid,uuid,timestamptz)', '1e04194df301b38a08f81d091e2ac97a'),
    ('private.member_chapter_in_union(uuid,uuid)', '9060b1764b2dd0cf76b8000ac88f437c'),
    ('private.member_steward_reader_exists(uuid,uuid)', '0b776da881d75f4d7039356689f009cc'),
    ('private.steward_reader_covers_member(uuid,uuid)', 'fcc56eeda59e0ec40d11d37be7c06a17'),
    ('private.steward_covers_member_away(uuid,uuid,uuid,boolean,boolean)', 'b2d547c475fd16c726d93428efe8bcad'),
    ('private.case_note_mention_role_covers_member(uuid,text,text,uuid,boolean)', '446df05ed75906b6336b7e604734084b'),
    ('private.advisor_reaches_chapter(text)', 'd37c2ce66d18154372c1b391365710d9')
  ) v(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

insert into private.notification_copy (key, lang, title, body) values
  ('form.steward.missing', 'en', 'A form is waiting and no Steward can read it', 'This is in {chapter}. The form may have a deadline. Assign a Steward so that somebody can read it.'),
  ('form.steward.missing', 'es', 'Hay un formulario en espera y nadie puede leerlo', 'Es en {chapter}. El formulario puede tener un plazo. Asigna a alguien como Delegado/a para que pueda leerlo.'),
  ('form.steward.members', 'en', 'Some members have no Steward for their forms', 'This is in {chapter}. Nobody can read what they send, not even a form with a deadline. Assign a Steward for them.'),
  ('form.steward.members', 'es', 'Algunos miembros no tienen Delegado/a para sus formularios', 'Es en {chapter}. Nadie puede leer lo que envían, ni siquiera un formulario con plazo. Asigna a alguien como su Delegado/a.')
on conflict (key, lang) do update set title = excluded.title, body = excluded.body;

create table private.form_reader_checks (
  form_id uuid primary key,
  organization_id uuid,
  chapter_id text,
  checked_at timestamptz not null default pg_catalog.now(),
  judged_at timestamptz,
  waiting_since timestamptz,
  at_once boolean not null default true,
  among_five boolean not null default false,
  told_on date,
  told_count smallint not null default 0,
  told_chapter text,
  constraint form_reader_checks_waiting_place check (waiting_since is null or (organization_id is not null and chapter_id is not null))
);
create index form_reader_checks_waiting_idx on private.form_reader_checks (chapter_id) where waiting_since is not null;
create index form_reader_checks_told_idx on private.form_reader_checks (told_chapter) where told_chapter is not null;
alter table private.form_reader_checks enable row level security;
alter table private.form_reader_checks force row level security;
revoke all on table private.form_reader_checks from public, anon, authenticated, service_role;
comment on table private.form_reader_checks is
  'One row per open form the sweep has looked at (#16151): whether a Steward can read it, and on which day of its chapter the officers were last told. It holds no member and no content, nobody may read it, and the row of a closed or deleted form goes once that day is over.';
comment on column private.form_reader_checks.judged_at is
  'When the answer in this row was given. Older than checked_at when the last look failed. Officers are told only of an answer given in the same run.';
comment on column private.form_reader_checks.at_once is
  'The first notice goes out at any hour. False for a form that was more than a day old when it was first looked at: it waits for 9 AM of its chapter.';
comment on column private.form_reader_checks.among_five is
  'At least five other members of the chapter have no Steward either, so a notice that says a form waits does not point to its sender.';
comment on column private.form_reader_checks.told_chapter is
  'The chapter whose officers have the current notice about this form. It is taken back when no form waits there any more.';

create function private.account_can_open_session(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  -- As in private.chapter_steward_reader_exists.
  select not exists (select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = p_user)
    and exists (select 1 from auth.users account where account.id = p_user and account.deleted_at is null
      and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now());
$function$;
revoke all on function private.account_can_open_session(uuid) from public, anon, authenticated, service_role;
comment on function private.account_can_open_session(uuid) is
  'True when this account exists, is not blocked and is not waiting for its second sign-in step to be recovered (#16151). Internal.';

create function private.possible_stewards(p_member uuid, p_organization uuid)
returns setof uuid language sql stable security definer set search_path = '' as $function$
  -- Nobody outside this list can cover the member: a Steward of the whole
  -- union or of a group, or one of a chapter the member belongs to whose role
  -- is for the chapter, for a committee or for a unit the member is in. The
  -- rules themselves are asked of the few people left (private.member_has_steward).
  select g.user_id from public.organization_role_grants g where g.organization_id = p_organization and g.role = 'steward'
  union
  select a.user_id from private.organization_steward_unit_assignments a where a.organization_id = p_organization
  union
  select s.user_id from private.organization_group_steward_roots s where s.organization_id = p_organization and s.role = 'steward'
  union
  select r.user_id from public.member_chapter_memberships m
  join public.chapters c on c.id = m.chapter_id and c.organization_id = p_organization
  join public.member_role_chapters r on r.chapter_id = m.chapter_id and r.role = 'steward'
  left join private.chapter_role_scopes s on s.user_id = r.user_id and s.chapter_id = r.chapter_id and s.role = r.role
  where m.user_id = p_member and m.status = 'active'
    and (s.unit_id is null or s.legacy_chapter_coverage
      or exists (select 1 from private.chapter_units u where u.id = s.unit_id and u.is_default)
      or exists (select 1 from private.chapter_unit_members placed where placed.unit_id = s.unit_id and placed.user_id = p_member));
$function$;
revoke all on function private.possible_stewards(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.possible_stewards(uuid, uuid) is
  'The people who could be this member''s Steward in one union, by their role rows alone; every one of them is then judged by the read rules (#16151). Internal.';

create function private.member_has_steward(p_member uuid, p_organization uuid, p_chapter text, p_grievance boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $function$
declare
  union_open boolean := p_organization is not distinct from (select c.organization_id
    from public.member_profiles p join public.chapters c on c.id = p.chapter_id where p.id = p_member);
begin
  return exists (
    select 1 from private.possible_stewards(p_member, p_organization) candidate(id)
    where candidate.id <> p_member and private.account_can_open_session(candidate.id)
      -- Whoever holds the role in the member's chapter, whichever union that
      -- person has open at the moment, or whom the read rule admits, as
      -- private.member_steward_reader_exists asks it. A grievance form is read
      -- only in the chapter that stands for its member.
      and (private.case_note_mention_role_covers_member(candidate.id, p_chapter, 'steward', p_member, p_grievance)
        or (not p_grievance and case when union_open then private.steward_reader_covers_member(candidate.id, p_member)
          else private.steward_covers_member_away(candidate.id, p_member, p_organization, true, true) end)));
end;
$function$;
revoke all on function private.member_has_steward(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
comment on function private.member_has_steward(uuid, uuid, text, boolean) is
  'True when some other person is this member''s Steward in one union and can sign in; with p_grievance, one who may read grievances. Wider than private.member_steward_reader_exists only for a Steward who has another union open just now (#16151). Internal.';

create function private.form_steward_gap(p_form uuid)
returns table(organization_id uuid, chapter_id text, member_id uuid, grievance boolean, waits boolean)
language plpgsql stable security definer set search_path = '' as $function$
begin
  select private.item_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at)), f.user_id,
      f.case_id is null and f.template_key in ('grievance', 'alliance_grievance')
    into form_steward_gap.organization_id, form_steward_gap.member_id, form_steward_gap.grievance
  from public.member_forms f where f.id = p_form and f.status in ('submitted', 'in_review');
  if form_steward_gap.organization_id is null then return; end if;
  form_steward_gap.chapter_id := private.member_chapter_in_union(form_steward_gap.member_id, form_steward_gap.organization_id);
  -- Somebody who left the union or has no chapter in it: a new Steward could
  -- not read the form either.
  if not exists (
    select 1 from public.member_chapter_memberships m
    join public.chapters c on c.id = m.chapter_id and c.organization_id = form_steward_gap.organization_id
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    join public.organization_memberships om on om.organization_id = c.organization_id and om.user_id = m.user_id and om.status = 'active'
    where m.user_id = form_steward_gap.member_id and m.chapter_id = form_steward_gap.chapter_id and m.status = 'active'
  ) then
    return;
  end if;
  form_steward_gap.waits := not private.member_has_steward(form_steward_gap.member_id, form_steward_gap.organization_id,
    form_steward_gap.chapter_id, form_steward_gap.grievance);
  return next;
end;
$function$;
revoke all on function private.form_steward_gap(uuid) from public, anon, authenticated, service_role;
comment on function private.form_steward_gap(uuid) is
  'For one open form: its union, the chapter that stands for its member there, and whether it waits because no Steward can read it. No row for a form that is closed, whose union cannot be shown or whose member is not active there (#16151). Internal.';

create function private.five_others_without_steward(p_member uuid, p_organization uuid, p_chapter text, p_grievance boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $function$
declare
  units uuid[];
  other uuid;
  found_others integer := 0;
begin
  select coalesce(pg_catalog.array_agg(m.unit_id), '{}') into units
  from private.chapter_unit_members m where m.user_id = p_member and m.chapter_id = p_chapter;
  -- People of the same unit most likely share the gap, so they are asked first;
  -- 25 questions at most, and a doubt counts as a small place.
  for other in
    select m.user_id from public.member_chapter_memberships m
    join public.organization_memberships om on om.user_id = m.user_id and om.organization_id = p_organization and om.status = 'active'
    where m.chapter_id = p_chapter and m.status = 'active' and m.user_id <> p_member
    order by case when pg_catalog.cardinality(units) = 0
        then exists (select 1 from private.chapter_unit_members placed where placed.user_id = m.user_id and placed.chapter_id = p_chapter)
        else not exists (select 1 from private.chapter_unit_members placed
          where placed.user_id = m.user_id and placed.chapter_id = p_chapter and placed.unit_id = any(units)) end,
      m.user_id
    limit 25
  loop
    if not private.member_has_steward(other, p_organization, p_chapter, p_grievance) then
      found_others := found_others + 1;
      if found_others = 5 then return true; end if;
    end if;
  end loop;
  return false;
end;
$function$;
revoke all on function private.five_others_without_steward(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
comment on function private.five_others_without_steward(uuid, uuid, text, boolean) is
  'True when at least five other members of the chapter have no Steward either, so that saying a form waits does not point to its sender (#16151). Internal.';

create function private.steward_appointers(p_organization uuid, p_chapter text, p_sender uuid)
returns setof uuid language sql stable security definer set search_path = '' as $function$
  -- The people public.set_member_access_role lets appoint a Steward in this
  -- chapter: its own Admins and Advisors (a role limited to a unit or committee
  -- does not reach the chapter), and those of the whole union.
  with holder as (
    select r.user_id, true as own_chapter from public.member_role_chapters r
    join public.chapters c on c.id = r.chapter_id and c.organization_id = p_organization
    join public.member_chapter_memberships m on m.user_id = r.user_id and m.chapter_id = r.chapter_id and m.status = 'active'
    where r.chapter_id = p_chapter and r.role in ('admin', 'advisor')
      and not exists (select 1 from private.chapter_role_scopes s
        where s.user_id = r.user_id and s.chapter_id = r.chapter_id and s.role = r.role and not s.legacy_chapter_coverage)
    union
    select g.user_id, false from public.organization_role_grants g
    where g.organization_id = p_organization and g.role in ('admin', 'advisor')
  ), officer as (
    select h.user_id, h.own_chapter, private.steward_reader_second_factor(h.user_id, p_organization) as can_act
    from holder h
    join public.organization_memberships om on om.organization_id = p_organization and om.user_id = h.user_id and om.status = 'active'
    where h.user_id is distinct from p_sender and private.account_can_open_session(h.user_id)
  )
  select distinct o.user_id from officer o
  where o.own_chapter or not exists (select 1 from officer near where near.own_chapter and near.can_act);
$function$;
revoke all on function private.steward_appointers(uuid, text, uuid) from public, anon, authenticated, service_role;
comment on function private.steward_appointers(uuid, text, uuid) is
  'Whom to tell that a form waits in this chapter: its Admins and Advisors and, when none of them can act, the union-wide ones as well. Never the form''s sender (#16151). Internal.';

create function private.form_notice_due(p_check private.form_reader_checks, p_at timestamptz)
returns boolean language sql stable security definer set search_path = '' as $function$
  -- Once a day at most: at once, the next morning, then every seven days.
  select p_check.waiting_since is not null and case
    when p_check.told_on is null then p_check.at_once or place.hour >= 9
    else p_check.told_on < place.day and place.hour >= 9 and (p_check.told_count <= 1 or p_check.told_on <= place.day - 7) end
  from (select private.local_day(zone.name, p_at) as day, extract(hour from p_at at time zone zone.name) as hour
    from (select private.record_time_zone(p_check.organization_id, p_check.chapter_id) as name) zone) place;
$function$;
revoke all on function private.form_notice_due(private.form_reader_checks, timestamptz) from public, anon, authenticated, service_role;
comment on function private.form_notice_due(private.form_reader_checks, timestamptz) is
  'Whether the officers are to be told of this waiting form now, on the clock of its chapter (#16151). Internal.';

create function private.check_forms_for_steward(p_limit integer default 200, p_every interval default '10 minutes', p_budget interval default '2 seconds',
  out due boolean, out failed integer)
language plpgsql volatile security definer set search_path = '' as $function$
declare
  started timestamptz := pg_catalog.clock_timestamp();
  open_form record;
  known private.form_reader_checks%rowtype;
  gap record;
  five boolean;
begin
  due := false;
  failed := 0;
  -- Reads, and writes to its own table only, so that the shared case lock is
  -- not held through them. One sweep at a time.
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('form-reader-checks', 509)) then return; end if;
  update private.form_reader_checks c set waiting_since = null
  where c.waiting_since is not null and not exists (
    select 1 from public.member_forms f where f.id = c.form_id and f.status in ('submitted', 'in_review'));
  -- The day a form was told on stays until it is over: sent back and sent again
  -- on the same day, it brings no second notice.
  delete from private.form_reader_checks c
  where c.told_chapter is null
    and not exists (select 1 from public.member_forms f where f.id = c.form_id and f.status in ('submitted', 'in_review'))
    and (c.told_on is null or c.told_on < private.local_day(private.record_time_zone(c.organization_id, c.chapter_id), pg_catalog.now()));
  for open_form in
    select open.id, open.sent_at from (
      select f.id, coalesce(f.submitted_at, f.created_at) as sent_at, c.form_id is null as is_new, c.checked_at,
        -- About to be told: asked again now, whenever it was looked at last. One
        -- whose last look failed waits for its turn like the others.
        case when c.waiting_since is not null and c.judged_at = c.checked_at then private.form_notice_due(c, pg_catalog.now()) else false end as to_tell
      from public.member_forms f left join private.form_reader_checks c on c.form_id = f.id
      where f.status in ('submitted', 'in_review')) open
    where open.is_new or open.checked_at <= pg_catalog.now() - p_every or (open.to_tell and open.checked_at < pg_catalog.now())
    order by open.is_new desc, open.to_tell desc, open.checked_at, open.sent_at, open.id
    limit p_limit
  loop
    exit when pg_catalog.clock_timestamp() - started > p_budget;
    -- A form that cannot be judged is left for its next turn and counted; the
    -- others are still looked at.
    begin
      select c.* into known from private.form_reader_checks c where c.form_id = open_form.id;
      select g.* into gap from private.form_steward_gap(open_form.id) g;
      five := false;
      if gap.waits then
        -- Asked when somebody is about to be told; in between the answer stands.
        if known.waiting_since is null or known.chapter_id <> gap.chapter_id or known.told_chapter is distinct from gap.chapter_id
          or private.form_notice_due(known, pg_catalog.now()) then
          five := private.five_others_without_steward(gap.member_id, gap.organization_id, gap.chapter_id, gap.grievance);
        else
          five := known.among_five;
        end if;
      end if;
      insert into private.form_reader_checks as c (form_id, organization_id, chapter_id, judged_at, waiting_since, at_once, among_five)
      values (open_form.id, gap.organization_id, gap.chapter_id, pg_catalog.now(), case when gap.waits then pg_catalog.now() end,
        open_form.sent_at > pg_catalog.now() - interval '1 day', five)
      on conflict (form_id) do update set organization_id = coalesce(excluded.organization_id, c.organization_id),
        chapter_id = coalesce(excluded.chapter_id, c.chapter_id), checked_at = excluded.checked_at, judged_at = excluded.judged_at, among_five = excluded.among_five,
        waiting_since = case when excluded.waiting_since is null then null
          when c.chapter_id = excluded.chapter_id then coalesce(c.waiting_since, excluded.waiting_since) else excluded.waiting_since end,
        -- A Steward was lost after the first look: that is told at any hour.
        at_once = c.at_once or c.waiting_since is null;
    exception when others then
      failed := failed + 1;
      raise warning 'A form could not be checked for a Steward [%]', sqlstate;
      insert into private.form_reader_checks as c (form_id) values (open_form.id)
      on conflict (form_id) do update set checked_at = excluded.checked_at;
    end;
  end loop;
  due := exists (select 1 from private.form_reader_checks c
      where c.told_chapter is not null and (c.waiting_since is null or c.chapter_id <> c.told_chapter))
    or exists (select 1 from private.form_reader_checks c
      where c.waiting_since is not null and c.judged_at = pg_catalog.now() and private.form_notice_due(c, pg_catalog.now()));
end;
$function$;
revoke all on function private.check_forms_for_steward(integer, interval, interval) from public, anon, authenticated, service_role;
comment on function private.check_forms_for_steward(integer, interval, interval) is
  'Looks at open forms, new ones first, then the ones not looked at longest, and notes which no Steward can read. due: somebody is to be told or a notice is to be taken back. failed: forms that could not be judged; they stop no other form (#16151). Internal.';

create function private.tell_of_forms_without_steward(p_limit integer default 50, p_at timestamptz default pg_catalog.now(),
  out told integer, out failed integer)
language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  place record;
  zone text;
  today date;
  day_start timestamptz;
  officer uuid;
  reached boolean;
  sent integer;
begin
  told := 0;
  failed := 0;
  -- Ended: no form waits in that chapter any more.
  for place in
    select distinct c.told_chapter as chapter_id, home.organization_id from private.form_reader_checks c
    left join public.chapters home on home.id = c.told_chapter
    where c.told_chapter is not null and (c.waiting_since is null or c.chapter_id <> c.told_chapter)
  loop
    -- A chapter that fails here or below is tried again the next minute and
    -- counted; the others are still served.
    begin
      if not exists (select 1 from private.form_reader_checks c where c.chapter_id = place.chapter_id and c.waiting_since is not null) then
        delete from public.member_notifications n
        where n.organization_id = place.organization_id and n.created_at > p_at - interval '30 days'
          and n.source_chapter_id = place.chapter_id and n.copy_key in ('form.steward.missing', 'form.steward.members');
      else
        -- The notice now stands for the forms that still wait there, told or
        -- not, and goes with the last of them.
        update private.form_reader_checks c set told_chapter = place.chapter_id
        where c.chapter_id = place.chapter_id and c.waiting_since is not null and c.told_chapter is distinct from place.chapter_id;
      end if;
      update private.form_reader_checks c set told_chapter = null, told_count = 0
      where c.told_chapter = place.chapter_id and (c.waiting_since is null or c.chapter_id <> c.told_chapter);
    exception
      when lock_not_available then raise;
      when others then
        failed := failed + 1;
        raise warning 'The notice of a chapter could not be taken back [%]', sqlstate;
    end;
  end loop;

  -- Only forms judged in this very run, here and below: a Steward may have come,
  -- or the others may have got one, since an older answer. The rest follow in
  -- the next minute.
  for place in
    select c.organization_id, c.chapter_id, home.name as chapter_name, pg_catalog.bool_or(c.among_five) as among_five
    from private.form_reader_checks c join public.chapters home on home.id = c.chapter_id
    where c.waiting_since is not null and c.judged_at = pg_catalog.now() and private.form_notice_due(c, p_at)
    group by c.organization_id, c.chapter_id, home.name
    order by pg_catalog.min(c.waiting_since), c.chapter_id
  loop
    exit when told >= p_limit;
    begin
      zone := private.record_time_zone(place.organization_id, place.chapter_id);
      today := private.local_day(zone, p_at);
      day_start := today::timestamp at time zone zone;
      reached := false;
      sent := 0;
      -- One notice stands for the chapter: today's takes the place of an older one.
      delete from public.member_notifications n
      where n.organization_id = place.organization_id and n.created_at > p_at - interval '30 days' and n.created_at < day_start
        and n.source_chapter_id = place.chapter_id and n.copy_key in ('form.steward.missing', 'form.steward.members');
      for officer in
        select distinct person.id from private.form_reader_checks c
        join public.member_forms f on f.id = c.form_id
        cross join lateral private.steward_appointers(place.organization_id, place.chapter_id, f.user_id) person(id)
        where c.chapter_id = place.chapter_id and c.waiting_since is not null and c.judged_at = pg_catalog.now() and private.form_notice_due(c, p_at)
        order by person.id
      loop
        reached := true;
        continue when exists (select 1 from private.member_stress_ledger l where l.user_id = officer)
          or exists (select 1 from public.member_notifications n
            where n.user_id = officer and n.created_at >= day_start and n.read_at is null
              and n.source_chapter_id = place.chapter_id and n.copy_key in ('form.steward.missing', 'form.steward.members'));
        insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id, organization_id, created_at)
        select officer, copy.title, pg_catalog.replace(copy.body, '{chapter}', place.chapter_name), 'forms', copy.key,
          place.chapter_id, place.organization_id, p_at
        from private.notification_copy copy
        left join public.member_profiles p on p.id = officer
        where copy.key = case when place.among_five then 'form.steward.missing' else 'form.steward.members' end
          and copy.lang = case when p.language = 'es' then 'es' else 'en' end;
        sent := sent + 1;
      end loop;
      -- With nobody to tell in the whole union, it is tried again the next day.
      update private.form_reader_checks c set told_on = today,
        told_count = least(c.told_count + case when reached then 1 else 0 end, 1000),
        told_chapter = case when reached then c.chapter_id else c.told_chapter end
      where c.chapter_id = place.chapter_id and c.judged_at = pg_catalog.now() and private.form_notice_due(c, p_at);
      told := told + sent;
    exception
      when lock_not_available then raise;
      when others then
        failed := failed + 1;
        raise warning 'The officers of a chapter could not be told of a waiting form [%]', sqlstate;
    end;
  end loop;
end;
end;
$function$;
revoke all on function private.tell_of_forms_without_steward(integer, timestamptz) from public, anon, authenticated, service_role;
comment on function private.tell_of_forms_without_steward(integer, timestamptz) is
  'Tells the officers who can appoint a Steward that a form waits in their chapter, and takes the notice back once none does. A chapter that fails stops no other one and is counted. The notice names the chapter, never a member, a form or a number (#16151). Internal.';

create function private.may_appoint_steward(p_chapter text)
returns boolean language sql stable security definer set search_path = '' as $function$
  -- The check of public.set_member_access_role for somebody who is not a Steward yet.
  select (private.chapter_access_leadership(p_chapter)
      and (private.has_organization_role(private.current_member_organization(), array['admin'])
        or (p_chapter = private.current_member_chapter() and private.member_has_chapter_role(p_chapter, array['admin']))))
    or private.advisor_reaches_chapter(p_chapter);
$function$;
revoke all on function private.may_appoint_steward(text) from public, anon, authenticated, service_role;
comment on function private.may_appoint_steward(text) is
  'True when the caller can give somebody the Steward role in this chapter now (#16151). Internal.';

create function private.units_without_steward(p_chapter text)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  org uuid := (select c.organization_id from public.chapters c where c.id = p_chapter);
begin
  -- Every unit with members and no Steward, whether or not a form waits there,
  -- so that the list does not point to a sender.
  if exists (
    select 1 from (
      select r.user_id from public.member_role_chapters r
      left join private.chapter_role_scopes s on s.user_id = r.user_id and s.chapter_id = r.chapter_id and s.role = r.role
      where r.chapter_id = p_chapter and r.role = 'steward' and (s.unit_id is null or s.legacy_chapter_coverage)
      union
      select g.user_id from public.organization_role_grants g where g.organization_id = org and g.role = 'steward') holder
    where private.case_note_mention_role_covers_member(holder.user_id, p_chapter, 'steward', null, false)
      and private.account_can_open_session(holder.user_id)
  ) then
    return '[]'::jsonb;
  end if;
  return (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', gap.id, 'name', gap.name) order by gap.name, gap.id), '[]'::jsonb)
    from (select u.id, u.name from private.chapter_units u
      where u.chapter_id = p_chapter and exists (select 1 from private.chapter_unit_member_ids(u.id, p_chapter))
        and not exists (select 1 from (
            select s.user_id from private.effective_chapter_scopes s
            join public.member_chapter_memberships m on m.user_id = s.user_id and m.chapter_id = s.chapter_id and m.status = 'active'
            where s.chapter_id = p_chapter and s.role = 'steward' and s.unit_id = u.id
            union
            select s.user_id from private.organization_steward_unit_assignments s where s.chapter_id = p_chapter and s.unit_id = u.id) holder
          join public.organization_memberships om on om.user_id = holder.user_id and om.organization_id = org and om.status = 'active'
          where private.account_can_open_session(holder.user_id) and private.steward_reader_second_factor(holder.user_id, org))
      order by u.name, u.id limit 100) gap);
end;
$function$;
revoke all on function private.units_without_steward(text) from public, anon, authenticated, service_role;
comment on function private.units_without_steward(text) is
  'The units of a chapter that have members and no Steward; empty while somebody is the Steward of the whole chapter (#16151). Internal.';

create function public.get_forms_without_steward(p_chapter text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  if org is null then return '[]'::jsonb; end if;
  return (
    with place as materialized (
      select c.id, c.name from public.chapters c
      where c.organization_id = org and (p_chapter is null or c.id = p_chapter)
        and exists (select 1 from private.form_reader_checks w where w.chapter_id = c.id and w.waiting_since is not null)
        and private.may_appoint_steward(c.id)
    ), noted as materialized (
      select w.form_id, w.chapter_id, f.user_id from place
      join private.form_reader_checks w on w.chapter_id = place.id and w.waiting_since is not null
      join public.member_forms f on f.id = w.form_id and f.status in ('submitted', 'in_review')
    ), waiting as (
      -- Asked again now, so that the line goes the moment a Steward is there.
      -- Above 60 forms the sweep's word of the last minutes counts.
      select noted.* from noted
      where (select pg_catalog.count(*) from noted) > 60
        or exists (select 1 from private.form_steward_gap(noted.form_id) g where g.waits and g.chapter_id = noted.chapter_id)
    )
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('chapterId', place.id, 'chapterName', place.name,
        -- A number only when five other people's forms wait; otherwise "at least
        -- one", and in a small place only that some members have no Steward. That
        -- is asked now too: the others may have got a Steward since the last look.
        'shows', case when total.senders >= 5 then 'number'
          when exists (select 1 from waiting cross join lateral private.form_steward_gap(waiting.form_id) g
            where waiting.chapter_id = place.id and g.waits
              and private.five_others_without_steward(g.member_id, g.organization_id, g.chapter_id, g.grievance)) then 'some'
          else 'members' end,
        'forms', case when total.senders >= 5 then total.forms end,
        'units', private.units_without_steward(place.id)) order by place.name, place.id), '[]'::jsonb)
    from place join (
      select waiting.chapter_id, pg_catalog.count(*) as forms,
        pg_catalog.count(distinct waiting.user_id) filter (where waiting.user_id <> caller) as senders
      from waiting group by waiting.chapter_id) total on total.chapter_id = place.id
  );
end;
$function$;
revoke all on function public.get_forms_without_steward(text) from public, anon, authenticated, service_role;
grant execute on function public.get_forms_without_steward(text) to authenticated;
comment on function public.get_forms_without_steward(text) is
  'For whoever can appoint a Steward: the chapters of the open union where forms wait that no Steward can read, the number of forms where it points to nobody, and the units without a Steward. Never a member, a form or a date. Anybody else gets an empty list (#16151).';

CREATE OR REPLACE FUNCTION private.run_minute_cron_task(p_job_name text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  started_at timestamptz := pg_catalog.clock_timestamp();
  run_id text := 'minute:' || extensions.gen_random_uuid()::text;
  outcome text := 'completed';
  failure text;
  forms_due boolean := false;
  forms_failed integer := 0;
  notices_failed integer := 0;
begin
  if p_job_name not in (
    'member-messaging-dispatch', 'casework-alert-escalation-tick',
    'casework-reminder-delivery-tick', 'live-poll-schedule-tick',
    'casework-deadline-reminder-tick', 'mi1-job-health-sync'
  ) or p_job_name is null then
    raise exception 'unknown minute task' using errcode = '22023';
  end if;
  begin
    case p_job_name
      when 'member-messaging-dispatch' then
        perform private.dispatch_due_member_messaging();
        perform private.dispatch_due_workflow_reminders(200);
        perform private.run_welcome_automation(50);
        perform private.dispatch_due_here_reminders(200);
        -- #13573: drafts expire 30 days after their last change. A failed or
        -- timed-out purge never undoes the sends above (OTHERS does not cover
        -- query_canceled, so it is named); it is tried again next minute.
        begin
          perform private.purge_expired_member_message_drafts(200);
        exception when query_canceled or others then
          raise warning 'Expired draft purge failed [%]', sqlstate;
        end;
      when 'casework-alert-escalation-tick' then
        -- #16151: a form no Steward can read reaches the officers who can
        -- appoint one. Its own block, before the escalations: a failure there
        -- never undoes or stops them, and the task then counts as failed.
        begin
          select looked.due, looked.failed into forms_due, forms_failed from private.check_forms_for_steward() looked;
          if forms_due then
            select sent.failed into notices_failed from private.tell_of_forms_without_steward() sent;
          end if;
        exception
          when lock_not_available then null;
          when query_canceled or others then
            forms_failed := 1;
            raise warning 'Forms without a Steward failed [%]', sqlstate;
        end;
        perform private.casework_escalate_due_alerts(200);
      when 'casework-reminder-delivery-tick' then
        perform private.casework_fire_due_reminders(200);
      when 'live-poll-schedule-tick' then
        perform private.run_due_live_poll_transitions(200);
      when 'casework-deadline-reminder-tick' then
        -- #14376: seed statutory wage/retaliation filing deadlines for orgs where
        -- features.cases.wage_claim_deadlines is released and enabled, then let
        -- private.casework_sweep_deadline_reminders deliver generic reminders.
        begin
          perform private.casework_sync_wage_filing_deadlines_sweep(200);
        exception when query_canceled or others then
          raise warning 'Wage filing deadline sync failed [%]', sqlstate;
        end;
        perform private.casework_sweep_deadline_reminders(200);
      when 'mi1-job-health-sync' then
        perform private.sync_organization_job_runs_from_cron_history();
    end case;
    if forms_failed + notices_failed > 0 then
      outcome := 'failed'; failure := 'cron_failed';
    end if;
  exception
    -- A lock the task needs is held past its 3 s lock_timeout, most often by
    -- a planned migration apply or rehearsal (ledger 1141). The task did no
    -- work and is due again next minute: a deferral, not a failure, so it
    -- raises no failure alert. A block that outlasts the job's stale
    -- threshold still raises the overdue alert, because the monitor does not
    -- count a skipped run as the job having run.
    when lock_not_available then
      outcome := 'skipped'; failure := 'lock_busy';
    when query_canceled then
      outcome := 'failed'; failure := 'cron_timeout';
    when others then
      outcome := 'failed'; failure := 'cron_failed';
  end;
  -- Log after the task so reads still precede the lifecycle gate. Raw errors,
  -- payloads and return messages must never enter the member-visible mirror.
  begin
    perform private.record_minute_cron_task(p_job_name, run_id, started_at, outcome, failure);
  exception when query_canceled or others then
    -- A broken health writer must not prevent later tasks from being tried.
    -- No success is invented: the missing task run becomes stale as before.
    raise warning 'Minute task health write failed for % [%]', p_job_name, sqlstate;
  end;
end;
$function$;

notify pgrst, 'reload schema';
commit;
