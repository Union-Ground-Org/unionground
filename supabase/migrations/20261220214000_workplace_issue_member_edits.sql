-- #15225: member edits on the held workplace tracker (#15117, 20261220203000).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.workplace_issue_member_named(uuid,text,uuid)'::regprocedure)) is distinct from '9886c41ecc49fa7e391507bf44588cfa' then
    raise exception 'unreviewed predecessor: private.workplace_issue_member_named(uuid,text,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.workplace_issue_json(private.chapter_workplace_issues,boolean)'::regprocedure)) is distinct from '7803fe920cf2f905518987f1b34cb69c' then
    raise exception 'unreviewed predecessor: private.workplace_issue_json(private.chapter_workplace_issues,boolean)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.workplace_issue_set_members(private.chapter_workplace_issues,uuid[])'::regprocedure)) is distinct from '2bbbac3ba3d11151c4b6696efe108b81' then
    raise exception 'unreviewed predecessor: private.workplace_issue_set_members(private.chapter_workplace_issues,uuid[])' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.save_chapter_workplace_issue(uuid,jsonb,uuid[],integer,uuid)'::regprocedure)) is distinct from '5ee80bdba34f404ce19e30b9d5fe0090' then
    raise exception 'unreviewed predecessor: public.save_chapter_workplace_issue(uuid,jsonb,uuid[],integer,uuid)' using errcode = '55000';
  end if;
end;
$predecessor$;

-- Before 20261220203000, tracking and manual entry wrote identical logged
-- events. ON DELETE SET NULL erased the only distinction. While the switch
-- is still held, prove no ambiguous row exists on each target. If there is
-- one, require a provenance review before proceeding; never guess from the
-- worksite, membership or free text, or hide a manually logged issue.
do $report_origin$
begin
  if exists (select 1 from private.chapter_workplace_issues
      where source_intake_report_id is null and not details_from_report) then
    raise exception 'review unmarked workplace issue origins before release' using errcode = '55000';
  end if;
end;
$report_origin$;

create or replace function private.workplace_issue_member_named(p_org uuid, p_chapter text, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null and p_org is not null and p_chapter is not null and p_member is not null
    and coalesce(private.mfa_satisfied(), false)
    and exists (select 1 from public.organization_memberships om
      where om.user_id = p_member and om.organization_id = p_org and om.status = 'active')
    and coalesce(private.workplace_issue_staff_reach(p_chapter)
      or private.chapter_organization_role_allowed(p_chapter, array['steward'])
      or private.organization_steward_scope_allows((select auth.uid()), p_chapter, p_member)
      or exists (select 1 from private.group_anchor_chapters((select auth.uid())) anchor
        where anchor.organization_id = p_org and anchor.chapter_id = p_chapter
          and private.group_anchor_covers((select auth.uid()), 'steward', anchor.chapter_id, p_member))
      or private.member_has_chapter_role(p_chapter, array['steward'])
      or exists (select 1 from private.steward_assignment_scopes((select auth.uid()), null) scope
        where not scope.legacy_chapter_coverage and scope.user_id = (select auth.uid())
          and scope.role = 'steward' and scope.chapter_id = p_chapter
          and private.chapter_scoped_role_allows(scope.chapter_id, 'steward', p_member, false)), false);
$function$;
revoke all on function private.workplace_issue_member_named(uuid, text, uuid) from public, anon, authenticated, service_role;

create or replace function private.workplace_issue_json(p_issue private.chapter_workplace_issues, p_detail boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  linked public.member_cases%rowtype;
  readable boolean;
  result jsonb;
begin
  select c.* into linked from public.member_cases c where c.id = p_issue.case_id;
  result := pg_catalog.jsonb_build_object(
    'id', p_issue.id, 'chapterId', p_issue.chapter_id, 'title', p_issue.title,
    'worksiteUnitId', p_issue.worksite_unit_id,
    'worksiteName', (select u.name from private.chapter_units u
      where u.id = p_issue.worksite_unit_id and u.chapter_id = p_issue.chapter_id),
    'worksiteOther', p_issue.worksite_other, 'raisedOn', p_issue.raised_on, 'status', p_issue.status,
    'closingNote', p_issue.closing_note, 'closedAt', p_issue.closed_at,
    'loggedByName', (select m.full_name from public.member_profiles m where m.id = p_issue.logged_by),
    'loggedByFormer', p_issue.logged_by is null, 'loggedByYou', p_issue.logged_by = caller,
    'membersCount', (select pg_catalog.count(*) from private.chapter_workplace_issue_members im
      join public.organization_memberships om on om.user_id = im.user_id
        and om.organization_id = p_issue.organization_id and om.status = 'active'
      where im.issue_id = p_issue.id),
    'members', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', im.user_id, 'name', p.full_name)
        order by p.full_name, im.user_id)
      from private.chapter_workplace_issue_members im
      left join public.member_profiles p on p.id = im.user_id
      where im.issue_id = p_issue.id
        and private.workplace_issue_member_named(p_issue.organization_id, p_issue.chapter_id, im.user_id)), '[]'::jsonb),
    'caseLinked', p_issue.case_id is not null,
    'caseId', case when linked.id is not null and coalesce(private.chapter_case_readable(linked), false) then linked.id end,
    'caseReference', case when linked.id is not null and coalesce(private.chapter_case_readable(linked), false) then linked.reference end,
    'taskId', (select t.id from public.chapter_tasks t where t.id = p_issue.task_id and t.deleted_at is null),
    'taskTitle', (select t.title from public.chapter_tasks t where t.id = p_issue.task_id and t.deleted_at is null),
    'sourceIntakeReportId', p_issue.source_intake_report_id,
    'revision', p_issue.revision, 'createdAt', p_issue.created_at, 'updatedAt', p_issue.updated_at);
  if p_detail then
    readable := coalesce(private.workplace_issue_details_readable(p_issue), false);
    result := result || pg_catalog.jsonb_build_object(
      'description', case when readable then p_issue.description end,
      'descriptionWithReport', not readable,
      'history', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'kind', e.kind, 'fromStatus', e.from_status, 'toStatus', e.to_status, 'note', e.note, 'at', e.at,
          'actorName', (select m.full_name from public.member_profiles m where m.id = e.actor_id),
          'actorFormer', e.actor_id is null, 'byYou', e.actor_id = caller,
          'memberName', case when e.member_id is not null
            and private.workplace_issue_member_named(p_issue.organization_id, p_issue.chapter_id, e.member_id)
            then (select m.full_name from public.member_profiles m where m.id = e.member_id) end,
          'memberFormer', e.kind in ('member_added', 'member_removed') and not exists (
            select 1 from public.organization_memberships om where om.user_id = e.member_id
              and om.organization_id = p_issue.organization_id and om.status = 'active')) order by e.at, e.id)
        from private.chapter_workplace_issue_events e where e.issue_id = p_issue.id), '[]'::jsonb));
  end if;
  return result;
end;
$function$;
revoke all on function private.workplace_issue_json(private.chapter_workplace_issues, boolean) from public, anon, authenticated, service_role;

create or replace function private.workplace_issue_set_members(p_issue private.chapter_workplace_issues, p_members uuid[])
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- Re-entrant: the calling tracker function already holds it.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  wanted uuid[];
  kept uuid[];
  removed integer;
  added integer;
begin
  wanted := coalesce((select pg_catalog.array_agg(distinct m) from pg_catalog.unnest(p_members) m where m is not null), array[]::uuid[]);
  kept := coalesce((select pg_catalog.array_agg(im.user_id) from private.chapter_workplace_issue_members im
    where im.issue_id = p_issue.id and not (im.user_id = any(wanted))
      and not private.workplace_issue_member_named(p_issue.organization_id, p_issue.chapter_id, im.user_id)), array[]::uuid[]);
  -- wanted and kept are disjoint. Preserve departed members' links for
  -- history and export without counting them, just like membersCount (7A).
  if (select pg_catalog.count(*) from pg_catalog.unnest(wanted || kept) m(user_id)
      join public.organization_memberships om on om.user_id = m.user_id
        and om.organization_id = p_issue.organization_id and om.status = 'active') > 20 then
    raise exception 'at most 20 members on an issue' using errcode = '22023', hint = 'members_limit';
  end if;
  if exists (select 1 from pg_catalog.unnest(wanted) w(user_id)
      where not exists (select 1 from private.chapter_workplace_issue_members im
          where im.issue_id = p_issue.id and im.user_id = w.user_id)
        and not exists (select 1 from public.member_chapter_memberships cm
          join public.organization_memberships om on om.user_id = cm.user_id
            and om.organization_id = p_issue.organization_id and om.status = 'active'
        where cm.user_id = w.user_id and cm.chapter_id = p_issue.chapter_id and cm.status = 'active')) then
    raise exception 'member outside the chapter' using errcode = '22023', hint = 'member_outside_chapter';
  end if;
  with gone as (
    delete from private.chapter_workplace_issue_members im
      where im.issue_id = p_issue.id and not (im.user_id = any(wanted)) and not (im.user_id = any(kept))
      returning im.user_id)
  insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, member_id)
    select p_issue.id, caller, 'member_removed', g.user_id from gone g order by g.user_id;
  get diagnostics removed = row_count;
  with joined as (
    insert into private.chapter_workplace_issue_members(issue_id, user_id, added_by)
      select p_issue.id, w.user_id, caller from pg_catalog.unnest(wanted) w(user_id)
      on conflict (issue_id, user_id) do nothing
      returning user_id)
  insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, member_id)
    select p_issue.id, caller, 'member_added', j.user_id from joined j order by j.user_id;
  get diagnostics added = row_count;
  return removed + added > 0;
end;
end;
$function$;
revoke all on function private.workplace_issue_set_members(private.chapter_workplace_issues, uuid[]) from public, anon, authenticated, service_role;

create or replace function public.save_chapter_workplace_issue(
  p_issue_id uuid default null, p_fields jsonb default null, p_members uuid[] default null,
  p_expected_revision integer default null, p_idempotency_key uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  issue private.chapter_workplace_issues%rowtype;
  chapter text;
  org uuid;
  clean_title text;
  clean_description text;
  unit uuid;
  other text;
  raised date;
  today date;
  edited boolean;
  members_changed boolean;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  members_changed := false;
  if p_issue_id is not null then
    select i.* into issue from private.chapter_workplace_issues i where i.id = p_issue_id for update;
    perform private.workplace_issue_gate(issue.organization_id, issue.chapter_id);
  end if;
  if p_fields is null or pg_catalog.jsonb_typeof(p_fields) <> 'object'
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_fields) k(name) where not (k.name = any(array[
       'chapterId', 'title', 'description', 'worksiteUnitId', 'worksiteOther', 'raisedOn', 'membersShown']::text[]))) then
    raise exception 'invalid workplace issue fields' using errcode = '22023';
  end if;
  if p_issue_id is null then
    chapter := coalesce(nullif(pg_catalog.btrim(p_fields ->> 'chapterId'), ''), private.current_member_chapter());
    org := (select c.organization_id from public.chapters c where c.id = chapter);
    perform private.workplace_issue_gate(org, chapter);
  else
    if p_fields ? 'chapterId' and p_fields ->> 'chapterId' is distinct from issue.chapter_id then
      raise exception 'an issue stays in its chapter' using errcode = '22023';
    end if;
    chapter := issue.chapter_id;
    org := issue.organization_id;
  end if;
  if p_issue_id is null and p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  clean_title := pg_catalog.btrim(coalesce(p_fields ->> 'title', ''));
  if p_issue_id is not null and not (p_fields ? 'description') then
    clean_description := issue.description;
  elsif p_issue_id is not null and not coalesce(private.workplace_issue_details_readable(issue), false) then
    raise exception 'the details stay with the member''s report' using errcode = '22023', hint = 'description_with_report';
  else
    clean_description := pg_catalog.btrim(coalesce(p_fields ->> 'description', ''));
  end if;
  other := nullif(pg_catalog.btrim(coalesce(p_fields ->> 'worksiteOther', '')), '');
  begin
    unit := nullif(p_fields ->> 'worksiteUnitId', '')::uuid;
    raised := (p_fields ->> 'raisedOn')::date;
  exception when others then
    raise exception 'invalid workplace issue fields' using errcode = '22023';
  end;
  today := private.local_day(private.group_time_zone(org, chapter, null), pg_catalog.now());
  if pg_catalog.char_length(clean_title) not between 1 and 160 or clean_title ~ '[[:cntrl:]]' then
    raise exception 'workplace issue title invalid' using errcode = '22023', hint = 'title';
  end if;
  if pg_catalog.char_length(clean_description) not between 1 and 10000 then
    raise exception 'workplace issue description invalid' using errcode = '22023', hint = 'description';
  end if;
  if pg_catalog.num_nonnulls(unit, other) <> 1
     or (other is not null and (pg_catalog.char_length(other) > 120 or other ~ '[[:cntrl:]]'))
     or (unit is not null and not exists (select 1 from private.chapter_units u
       where u.id = unit and u.chapter_id = chapter and u.organization_id = org)) then
    raise exception 'workplace issue worksite invalid' using errcode = '22023', hint = 'worksite';
  end if;
  if raised is null or raised > today or raised < today - 3650 then
    raise exception 'workplace issue date invalid' using errcode = '22023', hint = 'raised_on';
  end if;

  if p_issue_id is null then
    select i.* into issue from private.chapter_workplace_issues i
      where i.logged_by = caller and i.request_key = p_idempotency_key;
    if found then
      if issue.chapter_id <> chapter or issue.title <> clean_title then
        raise exception 'idempotency key already used' using errcode = '22023';
      end if;
      return private.workplace_issue_json(issue, true);
    end if;
    insert into private.chapter_workplace_issues(organization_id, chapter_id, title, description,
        worksite_unit_id, worksite_other, raised_on, logged_by, request_key)
      values (org, chapter, clean_title, clean_description, unit, other, raised, caller, p_idempotency_key)
      returning * into issue;
    insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind, to_status, request_key)
      values (issue.id, caller, 'logged', issue.status, p_idempotency_key);
    perform private.workplace_issue_set_members(issue, p_members);
    return private.workplace_issue_json(issue, true);
  end if;

  if p_expected_revision is distinct from issue.revision then
    raise exception 'workplace issue changed' using errcode = 'PT409';
  end if;
  edited := (issue.title, issue.description, issue.worksite_unit_id, issue.worksite_other, issue.raised_on)
    is distinct from (clean_title, clean_description, unit, other, raised);
  if p_members is not null then
    -- Only a name shown at this revision AND still covered can be removed.
    -- Keep every other link even if coverage grew while the form was open.
    -- The setter still checks current coverage, so this is not a grant.
    if pg_catalog.jsonb_typeof(p_fields -> 'membersShown') is distinct from 'array' then
      raise exception 'workplace issue changed' using errcode = 'PT409';
    end if;
    members_changed := private.workplace_issue_set_members(issue, p_members || array(
      select im.user_id from private.chapter_workplace_issue_members im
      where im.issue_id = issue.id and not ((p_fields -> 'membersShown') ? im.user_id::text)));
  end if;
  if edited or members_changed then
    update private.chapter_workplace_issues set title = clean_title, description = clean_description,
        worksite_unit_id = unit, worksite_other = other, raised_on = raised,
        revision = revision + 1, updated_at = pg_catalog.now()
      where id = issue.id returning * into issue;
  end if;
  if edited then
    insert into private.chapter_workplace_issue_events(issue_id, actor_id, kind) values (issue.id, caller, 'edited');
  end if;
  return private.workplace_issue_json(issue, true);
end;
$function$;

notify pgrst, 'reload schema';
commit;
