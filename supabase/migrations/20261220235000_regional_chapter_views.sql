-- #14677 project decision: 1A author-only visits, 2A Chapter health.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.regional_chapter_visits (
  author_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  chapter_id text not null references public.chapters(id) on update cascade on delete cascade,
  id uuid not null,
  visited_on date not null check (isfinite(visited_on)),
  note text not null check (char_length(btrim(note)) between 1 and 2000),
  follow_ups text not null check (char_length(follow_ups) <= 1000),
  primary key (author_id, organization_id, id)
);
create index regional_chapter_visits_log on private.regional_chapter_visits
  (organization_id, chapter_id, author_id, visited_on desc, id desc);
create index regional_chapter_visits_chapter on private.regional_chapter_visits(chapter_id);
alter table private.regional_chapter_visits enable row level security;
alter table private.regional_chapter_visits force row level security;
revoke all on private.regional_chapter_visits from public, anon, authenticated, service_role;

create trigger a00_case_graph_lock before insert or update or delete on private.regional_chapter_visits
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.regional_chapter_visits
for each row execute function private.lock_case_graph_row_keys('{author_id}', '');

-- One checked request for an overview page, a chapter or a saved visit and its
-- refreshed first page. Neither other hats nor the profile chapter give reach.
create function public.regional_chapter_views(
  p_organization_id uuid, p_chapter_id text default null, p_page integer default 0,
  p_visit_id uuid default null, p_visited_on date default null,
  p_note text default null, p_follow_ups text default null
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
  cohort_floor integer;
  page_start bigint;
  result jsonb;
  log_page jsonb;
  today date;
  existing private.regional_chapter_visits%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  caller := auth.uid();
  org := private.current_mobile_staff_organization();
  if caller is null or (select auth.jwt()->>'role') is distinct from 'authenticated'
    or (select auth.jwt()->>'aal') is distinct from 'aal2' or private.mfa_satisfied() is not true
    or org is null or org is distinct from p_organization_id
    or private.has_organization_role(org, array['regional_rep']) is not true
    or not exists (select 1 from public.organizations o where o.id = org and o.kind = 'union' and o.status = 'active')
  then raise exception 'Verified regional access required' using errcode = '42501'; end if;

  page_start := coalesce(p_page, 0)::bigint * 20;
  if page_start < 0 then raise exception 'Invalid page' using errcode = '22023'; end if;
  if p_chapter_id is not null then
    if private.regional_chapter_covers(org, p_chapter_id) is not true
      or not exists (select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = org)
    then raise exception 'Chapter outside regional coverage' using errcode = '42501'; end if;
    today := private.chapter_local_day(p_chapter_id);
  end if;

  if p_visit_id is not null then
    if private.is_shared_demo_persona_user(caller) or private.user_is_demo_persona(caller)
    then raise exception 'Demo visits cannot be saved' using errcode = '42501', hint = 'shared-demo-account'; end if;
    if p_chapter_id is null or today is null or p_visited_on is null or not pg_catalog.isfinite(p_visited_on)
      or p_visited_on > today or p_visited_on < date '0001-01-01'
      or p_note is null or p_note !~ '[^[:space:]]' or pg_catalog.char_length(p_note) > 2000
      or pg_catalog.char_length(p_follow_ups) > 1000
    then raise exception 'Invalid chapter visit' using errcode = '22023'; end if;

    insert into private.regional_chapter_visits
      (author_id, organization_id, chapter_id, id, visited_on, note, follow_ups)
    values (caller, org, p_chapter_id, p_visit_id, p_visited_on, p_note, coalesce(p_follow_ups, ''))
    on conflict (author_id, organization_id, id) do nothing;
    if not found then
      select * into existing from private.regional_chapter_visits v
      where v.author_id = caller and v.organization_id = org and v.id = p_visit_id;
      if not found or (existing.chapter_id, existing.visited_on, existing.note, existing.follow_ups)
        is distinct from (p_chapter_id, p_visited_on, p_note, coalesce(p_follow_ups, ''))
      then raise exception 'Visit key already used' using errcode = '22023'; end if;
    end if;
    page_start := 0;
  end if;

  if p_chapter_id is not null then
    select pg_catalog.jsonb_build_object(
      'visits', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', v.id, 'date', v.visited_on, 'note', v.note, 'followUps', v.follow_ups
      ) order by v.visited_on desc, v.id desc) filter (where v.n <= page_start + 20), '[]'::jsonb),
      'more', count(*) > 20, 'today', today, 'saved', p_visit_id,
      'canSave', not (private.is_shared_demo_persona_user(caller) or private.user_is_demo_persona(caller))
    ) into log_page
    from (
      select l.*, row_number() over (order by l.visited_on desc, l.id desc) as n
      from private.regional_chapter_visits l
      where l.author_id = caller and l.organization_id = org and l.chapter_id = p_chapter_id
      order by l.visited_on desc, l.id desc limit 21 offset page_start
    ) v;
  end if;

  -- Evaluate the entire covered set before paging. Never roll up partial
  -- data, return a suppressed value via drilldown, or sum chapter scores.
  cohort_floor := greatest(25, private.organization_limit(org, 'limits.analytics.chapter_health_cohort_floor'),
    private.organization_limit(org, 'limits.analytics.anonymity_floor'));
  with covered as materialized (
    select c.id, c.name, h.measured_on, h.member_count, h.case_timeliness, h.participation,
      row_number() over (order by c.name, c.id) as n
    from public.chapters c
    left join lateral (
      select s.measured_on, s.member_count, s.case_timeliness, s.participation
      from public.chapter_health_snapshots s
      where s.chapter_id = c.id order by s.measured_on desc limit 1
    ) h on true
    where c.organization_id = org and private.regional_chapter_covers(org, c.id)
      and (p_chapter_id is null or c.id = p_chapter_id)
  ), summary as (
    select count(*) as chapters,
      case when bool_or(member_count < cohort_floor) then 'hidden'
        when count(*) = 0 or count(member_count) < count(*) then 'missing'
        else 'ready' end as state,
      sum(member_count) as memberships, round(avg(case_timeliness), 1) as cases,
      round(avg(participation), 1) as participation
    from covered
  )
  select pg_catalog.jsonb_build_object(
    'count', s.chapters, 'state', s.state, 'more', s.chapters > page_start + 20,
    'totals', case when s.state = 'ready' then pg_catalog.jsonb_build_object(
      'memberships', s.memberships, 'caseTimeliness', s.cases, 'participation', s.participation) end,
    'chapters', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', c.id, 'name', c.name, 'measuredOn', c.measured_on,
      'figures', case when s.state = 'ready' then pg_catalog.jsonb_build_object(
        'memberships', c.member_count, 'caseTimeliness', c.case_timeliness, 'participation', c.participation) end
    ) order by c.n) from covered c
    where p_chapter_id is not null or c.n between page_start + 1 and page_start + 20), '[]'::jsonb)
  ) into result from summary s;
  return result || coalesce(log_page, '{}'::jsonb);
end;
$function$;
revoke all on function public.regional_chapter_views(uuid, text, integer, uuid, date, text, text) from public, anon, authenticated, service_role;
grant execute on function public.regional_chapter_views(uuid, text, integer, uuid, date, text, text) to authenticated;

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values ('private', 'regional_chapter_visits', 'author_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'Private staff visit notes are available only with current regional coverage. A member export must not bypass that boundary.',
  'Deleting the author removes all visits. No reader inherits access.');
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.schema_name = 'private' and s.table_name = 'regional_chapter_visits'
  and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys');
do $guard$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'Account lifecycle review incomplete after regional visits' using errcode = '55000';
  end if;
end;
$guard$;
notify pgrst, 'reload schema';
commit;
