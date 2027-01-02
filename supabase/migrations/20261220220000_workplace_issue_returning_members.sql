-- #15253: keep workplace issues editable when linked members return.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.workplace_issue_set_members(private.chapter_workplace_issues,uuid[])'::regprocedure)) is distinct from '83eed518dea09efc36dd5ced23b2a9c9' then
    raise exception 'unreviewed predecessor: private.workplace_issue_set_members(private.chapter_workplace_issues,uuid[])' using errcode = '55000';
  end if;
end;
$predecessor$;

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
  -- Reinstatement can put an existing issue over 20. Allow edits that
  -- keep or reduce that count, never an increase above 20.
  if (select pg_catalog.count(*) from pg_catalog.unnest(wanted || kept) m(user_id)
      join public.organization_memberships om on om.user_id = m.user_id
        and om.organization_id = p_issue.organization_id and om.status = 'active') > greatest(20, (
      select pg_catalog.count(*) from private.chapter_workplace_issue_members im
      join public.organization_memberships om on om.user_id = im.user_id
        and om.organization_id = p_issue.organization_id and om.status = 'active'
      where im.issue_id = p_issue.id)) then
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

notify pgrst, 'reload schema';
commit;
