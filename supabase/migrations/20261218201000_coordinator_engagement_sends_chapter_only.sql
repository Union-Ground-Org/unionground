-- Coordinator engagement sends chapter only.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
begin
  if pg_catalog.to_regprocedure('private.has_organization_role(uuid,text[])') is null
    or pg_catalog.to_regprocedure('private.engagement_selected_organization()') is null
    or pg_catalog.to_regprocedure('private.engagement_require_staff(uuid)') is null
    or pg_catalog.to_regprocedure('private.engagement_user_in_organization(uuid,uuid)') is null
    or pg_catalog.to_regprocedure('public.set_organization_live_poll_roster(uuid,uuid[])') is null then
    raise exception 'missing predecessor for the coordinator chapter-only sends' using errcode = '55000';
  end if;
  if pg_catalog.to_regclass('public.organization_surveys') is null
    or pg_catalog.to_regclass('public.organization_survey_deliveries') is null
    or pg_catalog.to_regclass('public.engagement_delivery_outbox') is null
    or pg_catalog.to_regclass('public.organization_live_polls') is null
    or pg_catalog.to_regclass('public.organization_live_poll_attendance') is null then
    raise exception 'missing engagement table' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.engagement_coordinator_only(uuid)') is not null then
    raise exception 'private.engagement_coordinator_only already exists' using errcode = '55000';
  end if;
end;
$predecessors$;

create function private.engagement_coordinator_only(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null
    and p_organization_id is not null
    and private.has_organization_role(p_organization_id, array['coordinator'])
    and not private.has_organization_role(p_organization_id, array['steward', 'advisor', 'admin', 'vp'])
$function$;

revoke all on function private.engagement_coordinator_only(uuid) from public, anon, authenticated, service_role;

create function private.guard_coordinator_survey_audience()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.chapter_id is null
     and new.status <> 'closed'
     and (tg_op = 'INSERT' or old.chapter_id is not null or new.status is distinct from old.status
       or new.opens_at is distinct from old.opens_at or new.closes_at is distinct from old.closes_at)
     and private.engagement_coordinator_only(new.organization_id) then
    raise exception 'grievance coordinators send surveys to one chapter only'
      using errcode = '42501', hint = 'coordinator-chapter-only';
  end if;
  return new;
end;
$function$;

revoke all on function private.guard_coordinator_survey_audience() from public, anon, authenticated, service_role;

create trigger organization_surveys_coordinator_chapter_only
  before insert or update of chapter_id, status, opens_at, closes_at on public.organization_surveys
  for each row execute function private.guard_coordinator_survey_audience();

create function private.guard_coordinator_survey_delivery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_survey uuid;
begin
  if tg_table_name = 'engagement_delivery_outbox' then
    if new.source_kind <> 'survey' then return new; end if;
    -- source_id carries the survey id as text; a value that is not a uuid
    -- names no survey. The cast keeps the lookup on the primary key.
    if new.source_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return new; end if;
    select survey.id into target_survey
    from public.organization_surveys survey
    where survey.id = new.source_id::uuid and survey.chapter_id is null;
  else
    select survey.id into target_survey
    from public.organization_surveys survey
    where survey.id = new.survey_id and survey.chapter_id is null;
  end if;
  if target_survey is not null and private.engagement_coordinator_only(new.organization_id) then
    raise exception 'grievance coordinators send surveys to one chapter only'
      using errcode = '42501', hint = 'coordinator-chapter-only';
  end if;
  return new;
end;
$function$;

revoke all on function private.guard_coordinator_survey_delivery() from public, anon, authenticated, service_role;

create trigger organization_survey_deliveries_coordinator_chapter_only
  before insert on public.organization_survey_deliveries
  for each row execute function private.guard_coordinator_survey_delivery();

create trigger engagement_delivery_outbox_coordinator_chapter_only
  before insert on public.engagement_delivery_outbox
  for each row execute function private.guard_coordinator_survey_delivery();

create function private.guard_coordinator_live_poll_audience()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (new.eligibility <> 'chapter' or new.chapter_id is null)
     and new.state not in ('closed', 'cancelled')
     and (tg_op = 'INSERT' or old.eligibility is distinct from new.eligibility
       or old.chapter_id is distinct from new.chapter_id or new.state is distinct from old.state
       or new.scheduled_at is distinct from old.scheduled_at or new.opens_at is distinct from old.opens_at
       or new.closes_at is distinct from old.closes_at)
     and private.engagement_coordinator_only(new.organization_id) then
    raise exception 'grievance coordinators run live polls for one chapter only'
      using errcode = '42501', hint = 'coordinator-chapter-only';
  end if;
  return new;
end;
$function$;

revoke all on function private.guard_coordinator_live_poll_audience() from public, anon, authenticated, service_role;

create trigger organization_live_polls_coordinator_chapter_only
  before insert or update of eligibility, chapter_id, state, scheduled_at, opens_at, closes_at on public.organization_live_polls
  for each row execute function private.guard_coordinator_live_poll_audience();

-- A staff check-in of another member writes eligible = true too
-- (public.check_in_organization_live_poll); a member's own RSVP and check-in
-- never raise it. Hold that grant to the roster rule.
create function private.guard_coordinator_live_poll_eligibility()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target public.organization_live_polls%rowtype;
begin
  if not new.eligible
     or (tg_op = 'UPDATE' and old.eligible)
     or new.user_id = (select auth.uid()) then
    return new;
  end if;
  select * into target from public.organization_live_polls poll where poll.id = new.poll_id;
  if found and target.eligibility <> 'organization'
     and (target.eligibility <> 'chapter' or target.chapter_id is null or not exists (
       select 1 from public.member_profiles profile
       where profile.id = new.user_id and profile.chapter_id = target.chapter_id))
     and private.engagement_coordinator_only(new.organization_id) then
    raise exception 'grievance coordinators run live polls for one chapter only'
      using errcode = '42501', hint = 'coordinator-chapter-only';
  end if;
  return new;
end;
$function$;

revoke all on function private.guard_coordinator_live_poll_eligibility() from public, anon, authenticated, service_role;

create trigger organization_live_poll_attendance_coordinator_chapter_only
  before insert or update of eligible on public.organization_live_poll_attendance
  for each row execute function private.guard_coordinator_live_poll_eligibility();

-- public.set_organization_live_poll_roster: from
-- 20260924020500_live_poll_roster_eligibility_staff_only.sql; only the
-- coordinator-only check after the poll lookup is new.
create or replace function public.set_organization_live_poll_roster(
  p_poll_id uuid,
  p_user_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.engagement_selected_organization();
  added integer;
  target public.organization_live_polls%rowtype;
begin
  perform private.engagement_require_staff(org);
  select * into target from public.organization_live_polls p
  where p.id = p_poll_id and p.organization_id = org and p.state in ('draft', 'scheduled', 'open');
  if not found then raise exception 'not found' using errcode = 'P0002'; end if;
  if private.engagement_coordinator_only(org) and (
    target.eligibility <> 'chapter' or target.chapter_id is null or exists (
      select 1 from pg_catalog.unnest(coalesce(p_user_ids, '{}'::uuid[])) actor(user_id)
      where not exists (
        select 1 from public.member_profiles profile
        where profile.id = actor.user_id and profile.chapter_id = target.chapter_id
      )
    )
  ) then
    raise exception 'grievance coordinators run live polls for one chapter only'
      using errcode = '42501', hint = 'coordinator-chapter-only';
  end if;
  if exists (
    select 1 from pg_catalog.unnest(coalesce(p_user_ids, '{}'::uuid[])) actor(user_id)
    where not private.engagement_user_in_organization(org, actor.user_id)
  ) then raise exception 'roster contains a non-member' using errcode = '42501'; end if;
  insert into public.organization_live_poll_attendance (
    organization_id, poll_id, user_id, eligible
  )
  select org, p_poll_id, actor.user_id, true
  from pg_catalog.unnest(coalesce(p_user_ids, '{}'::uuid[])) actor(user_id)
  on conflict (poll_id, user_id) do update set eligible = true, updated_at = pg_catalog.now();
  get diagnostics added = row_count;
  return pg_catalog.jsonb_build_object('pollId', p_poll_id, 'rosterCount', added);
end;
end;
$function$;

-- What the engagement studio may offer: chapterOnly is true for a
-- coordinator-only caller, whose survey and poll audience pickers then list
-- chapters only. It reads only the caller's own grants.
create function public.get_engagement_audience_scope()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.engagement_selected_organization();
begin
  perform private.engagement_require_staff(org);
  return pg_catalog.jsonb_build_object('chapterOnly', private.engagement_coordinator_only(org));
end;
$function$;

revoke all on function public.get_engagement_audience_scope() from public, anon, authenticated, service_role;
grant execute on function public.get_engagement_audience_scope() to authenticated;

-- The five tables reference auth.users, so the new triggers and their
-- functions join the account-lifecycle trigger review; an unreviewed
-- dependency blocks account deletion.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and schema_name = 'public' and (table_name, object_name) in (
        ('organization_surveys', 'organization_surveys_coordinator_chapter_only'),
        ('organization_survey_deliveries', 'organization_survey_deliveries_coordinator_chapter_only'),
        ('engagement_delivery_outbox', 'engagement_delivery_outbox_coordinator_chapter_only'),
        ('organization_live_polls', 'organization_live_polls_coordinator_chapter_only'),
        ('organization_live_poll_attendance', 'organization_live_poll_attendance_coordinator_chapter_only')))
   or (kind = 'function' and schema_name = 'private' and object_name in (
        'engagement_coordinator_only(p_organization_id uuid)',
        'guard_coordinator_survey_audience()',
        'guard_coordinator_survey_delivery()',
        'guard_coordinator_live_poll_audience()',
        'guard_coordinator_live_poll_eligibility()'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_coordinator_chapter_only_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the coordinator chapter-only guards: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_coordinator_chapter_only_lifecycle$;

notify pgrst, 'reload schema';
commit;
