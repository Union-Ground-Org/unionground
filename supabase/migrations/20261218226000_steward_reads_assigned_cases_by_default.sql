-- Steward reads assigned cases by default.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
declare
  previous record;
begin
  -- The body digest (prosrc) for chapter_case_readable: its whole definition
  -- prints its member_cases argument by this path, so prosrc is the stable pin.
  for previous in select * from (values
    ('private.chapter_case_readable(public.member_cases)', 'source', '5f491c8b502ff6bd3c7e3256fc61538b'),
    ('private.chapter_grievance_steward_scope(text,uuid)', 'definition', '9bad4054f8743d77fd0e105d437dc6d8'),
    ('public.get_chapter_access_workspace(text,integer,integer,integer,text)', 'definition', '3d71d4839aaac68577d9c583594c56e3')
  ) as checked(signature, kind, hash) loop
    if (select pg_catalog.md5(case previous.kind when 'source' then p.prosrc else pg_catalog.pg_get_functiondef(p.oid) end)
          from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(previous.signature))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessor$;

do $policies$
declare
  observed record;
begin
  for observed in select * from (values
    ('member_conversations', 'member_conversations_select', '2797039997ce456164846101cf039acf'),
    ('member_messages', 'member_messages_select', '44a77e79fe705eef31939e4db772e385')
  ) as checked(tbl, polname, hash) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_expr(p.polqual, p.polrelid))
          from pg_catalog.pg_policy p
         where p.polrelid = pg_catalog.to_regclass('public.' || observed.tbl) and p.polname = observed.polname)
        is distinct from observed.hash then
      raise exception 'unreviewed predecessor policy: %.% (%)', observed.tbl, observed.polname,
        (select pg_catalog.md5(pg_catalog.pg_get_expr(p.polqual, p.polrelid)) from pg_catalog.pg_policy p
          where p.polrelid = pg_catalog.to_regclass('public.' || observed.tbl) and p.polname = observed.polname)
        using errcode = '55000';
    end if;
  end loop;
end;
$policies$;

-- 1 and 2: the default is off, and every existing chapter carries its choice.
alter table private.chapter_access_policies alter column steward_grievances set default false;
comment on column private.chapter_access_policies.steward_grievances is
  '#14648 (project decision): true opens steward reading to every unrestricted case in the chapter; false (the default) leaves a steward the cases assigned to them. Set by the chapter''s Admin through public.set_chapter_access_policy.';

insert into private.chapter_access_policies (chapter_id, steward_grievances, steward_breadth)
select chapter.id, true, 'chapter'
  from public.chapters chapter
on conflict (chapter_id) do nothing;

create function private.create_chapter_access_policy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  -- #14648: a new chapter starts with steward reading off (the column
  -- default); its Admin may open it under Grievance visibility.
  insert into private.chapter_access_policies (chapter_id)
  values (new.id)
  on conflict (chapter_id) do nothing;
  return null;
end;
$function$;
revoke all on function private.create_chapter_access_policy() from public, anon, authenticated, service_role;

create trigger chapter_gets_access_policy after insert on public.chapters
  for each row execute function private.create_chapter_access_policy();

create or replace function private.chapter_case_readable(p_case public.member_cases)
returns boolean language sql stable security definer set search_path = '' as $function$
  select private.mfa_satisfied() and private.member_case_row_visible(p_case)
    and (p_case.user_id=(select auth.uid())
      or (p_case.steward_user_id=(select auth.uid()) and public.member_has_role(array['steward']))
      or public.staff_can_see_user(p_case.user_id,'coordinator')
      or (not p_case.is_restricted
        and coalesce((select policy.steward_grievances from private.chapter_access_policies policy where policy.chapter_id=p_case.chapter_id),false)
        and private.chapter_grievance_steward_scope(p_case.chapter_id,p_case.user_id)));
$function$;

CREATE OR REPLACE FUNCTION private.chapter_grievance_steward_scope(p_chapter text, p_target uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select (select auth.uid()) is not null and private.mfa_satisfied()
    and exists(select 1 from public.chapters c
      join public.organization_memberships om on om.organization_id=c.organization_id and om.user_id=p_target and om.status='active'
      join public.member_chapter_memberships cm on cm.chapter_id=c.id and cm.user_id=p_target and cm.status='active'
      where c.id=p_chapter and c.organization_id=private.current_member_organization()
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))
        and (private.chapter_organization_role_allowed(p_chapter,array['steward'])
          or private.member_has_chapter_role(p_chapter,array['steward'])
          or private.actor_role_covers_member((select auth.uid()),p_chapter,'steward',p_target,true)
          or exists(select 1 from public.member_role_chapters r
            join public.chapters source on source.id=r.chapter_id and source.organization_id=c.organization_id
            join public.member_chapter_memberships m on m.chapter_id=r.chapter_id and m.user_id=r.user_id and m.status='active'
            join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
            -- #14648: a local breadth never reaches a chapter that has not
            -- opened steward reading itself.
            join private.chapter_access_policies target_policy on target_policy.chapter_id=c.id and target_policy.steward_grievances
            where r.user_id=(select auth.uid()) and r.role='steward'
              and private.member_has_chapter_role(r.chapter_id,array['steward']))))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_chapter_access_workspace(p_chapter text, p_member_page integer DEFAULT 0, p_unit_page integer DEFAULT 0, p_committee_page integer DEFAULT 0, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.mfa_satisfied() or not private.chapter_access_leadership(p_chapter) then raise exception 'chapter leadership required' using errcode='42501'; end if;
  if p_member_page is null or p_unit_page is null or p_committee_page is null
    or p_member_page not between 0 and 10000 or p_unit_page not between 0 and 10000 or p_committee_page not between 0 and 10000
    or pg_catalog.char_length(coalesce(p_query,''))>120 then raise exception 'invalid access page' using errcode='22023'; end if;
  return (with members as materialized (
    select m.user_id,p.full_name from public.member_chapter_memberships m join public.member_profiles p on p.id=m.user_id
    join public.organization_memberships om on om.user_id=m.user_id and om.organization_id=private.current_member_organization() and om.status='active'
    where m.chapter_id=p_chapter and m.status='active' and p.full_name ilike '%'||coalesce(p_query,'')||'%'
    order by m.user_id limit 31 offset p_member_page*30
  ), visible_members as materialized (select * from members order by user_id limit 30),
  units as materialized (select * from private.chapter_units where chapter_id=p_chapter order by id limit 31 offset p_unit_page*30),
  committees as materialized (select * from private.chapter_committees where chapter_id=p_chapter order by id limit 31 offset p_committee_page*30),
  organization_stewards as materialized (select s.*,profile.full_name from private.organization_steward_unit_assignments s join public.member_profiles profile on profile.id=s.user_id where s.chapter_id=p_chapter and s.organization_id=private.current_member_organization() and profile.full_name ilike '%'||coalesce(p_query,'')||'%' order by s.user_id limit 31 offset p_member_page*30)
  select pg_catalog.jsonb_build_object(
    'chapterId',p_chapter,'memberPage',p_member_page,'unitPage',p_unit_page,'committeePage',p_committee_page,
    'grantableRoles',(select pg_catalog.jsonb_agg(role order by role) from (
      select distinct role from private.chapter_role_capabilities where role not in ('steward','coordinator','advisor','admin','vp')
      union select value from pg_catalog.unnest(case when private.member_has_chapter_role(p_chapter,array['admin']) or private.has_organization_role(private.current_member_organization(),array['admin']) then array['steward','coordinator','advisor','admin','vp'] else array[]::text[] end) value) allowed),
    'hasMoreMembers',((select pg_catalog.count(*)>30 from members) or (select pg_catalog.count(*)>30 from organization_stewards)),
    'hasMoreUnits',(select pg_catalog.count(*)>30 from units),
    'hasMoreCommittees',(select pg_catalog.count(*)>30 from committees),
    'policy',coalesce((select pg_catalog.to_jsonb(p) from private.chapter_access_policies p where chapter_id=p_chapter),pg_catalog.jsonb_build_object('steward_grievances',false,'steward_breadth','chapter')),
    'roles',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role',role,'capability',capability) order by role,capability) from private.chapter_role_capabilities where role not in ('steward','coordinator','advisor','admin','vp')),
    'settings',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s)) from private.chapter_role_settings s where s.chapter_id=p_chapter),'[]'::jsonb),
    'members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',m.user_id,'name',m.full_name) order by m.user_id) from visible_members m),'[]'::jsonb),
    'grants',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId',r.user_id,'role',r.role,'unitId',s.unit_id,'committeeId',s.committee_id,'legacyChapterCoverage',coalesce(s.legacy_chapter_coverage,false),
      'scopeName',coalesce((select name from private.chapter_units u where u.id=s.unit_id),(select name from private.chapter_committees c where c.id=s.committee_id))))
      from public.member_role_chapters r join visible_members m on m.user_id=r.user_id
      left join private.chapter_role_scopes s on s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role where r.chapter_id=p_chapter),'[]'::jsonb) || coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId',s.user_id,'name',s.full_name,'role','steward','unitId',s.unit_id,'committeeId',null,
      'legacyChapterCoverage',s.legacy_chapter_coverage,'organizationGrantBacked',true,
      'scopeName',(select name from private.chapter_units unit where unit.id=s.unit_id)) order by s.user_id)
      from (select * from organization_stewards order by user_id limit 30) s),'[]'::jsonb),
    'units',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',u.id,'name',u.name,'isDefault',u.is_default,
      'members',coalesce((select pg_catalog.jsonb_agg(m.user_id) from private.chapter_unit_member_ids(u.id,p_chapter) m(user_id) join visible_members v on v.user_id=m.user_id),'[]'::jsonb)) order by u.id)
      from (select * from units order by id limit 30) u),'[]'::jsonb),
    'committees',coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c)||pg_catalog.jsonb_build_object('members',coalesce((select pg_catalog.jsonb_agg(m.user_id) from private.chapter_committee_members m join visible_members v on v.user_id=m.user_id where m.committee_id=c.id),'[]'::jsonb)) order by c.id)
      from (select * from committees order by id limit 30) c),'[]'::jsonb)
  ));
end;
$function$;

-- 4: a thread addressed to one particular steward follows the case-reading
-- rule; the general Chapter steward thread keeps every covering steward. The
-- members whose addressed threads a steward reads are computed once per statement
-- (an uncorrelated subquery, as staff_visible_member_ids is): the members of
-- the steward's assigned cases, and the active members of every chapter of
-- the steward's organization that has opened steward reading and where the
-- steward holds a steward grant (organization-wide, in that chapter, or in a
-- whole-local chapter of the organization).
create function private.steward_conversation_member_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $function$
  with caller as (
    select (select auth.uid()) as id, private.current_member_organization() as organization_id
  ),
  -- The policy's staff_visible_member_ids('steward') holds the steward's
  -- authority, second factor, session and unit coverage; this set only names
  -- the chapters whose opened reading reaches the steward, from the grant
  -- rows themselves so a tenant of many chapters costs no per-chapter calls.
  opened as (
    select policy.chapter_id
      from private.chapter_access_policies policy
      join public.chapters chapter on chapter.id = policy.chapter_id
      join caller on chapter.organization_id = caller.organization_id
     where policy.steward_grievances
       and (exists (
             select 1 from public.organization_role_grants grant_row
              where grant_row.organization_id = caller.organization_id
                and grant_row.user_id = caller.id and grant_row.role = 'steward')
         or exists (
             select 1 from public.member_role_chapters r
              where r.user_id = caller.id and r.role = 'steward' and r.chapter_id = policy.chapter_id)
         or exists (
             select 1 from public.member_role_chapters r
               join public.chapters source on source.id = r.chapter_id and source.organization_id = caller.organization_id
               join private.chapter_access_policies source_policy
                 on source_policy.chapter_id = r.chapter_id and source_policy.steward_breadth = 'local' and source_policy.steward_grievances
              where r.user_id = caller.id and r.role = 'steward'))
  )
  select assigned.user_id
    from public.member_cases assigned
    join caller on assigned.steward_user_id = caller.id
   where assigned.learning_undone_at is null
  union
  select membership.user_id
    from public.member_chapter_memberships membership
   where membership.status = 'active'
     and membership.chapter_id in (select opened.chapter_id from opened);
$function$;
revoke all on function private.steward_conversation_member_ids() from public, anon, authenticated, service_role;
grant execute on function private.steward_conversation_member_ids() to authenticated;

-- The same rule as conversation ids, for member_messages_select: read here
-- without re-entering member_conversations' own policy, so the message read
-- evaluates the steward visibility set once, as before, and limited to the
-- members of the caller's organization so it never scans other tenants.
create function private.steward_conversation_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select conversation.id
    from public.member_conversations conversation
   where conversation.user_id in (
           select membership.user_id
             from public.organization_memberships membership
            where membership.organization_id = private.current_member_organization()
              and membership.status = 'active')
     and (conversation.steward_user_id is null
       or conversation.steward_user_id = (select auth.uid())
       or conversation.user_id in (select private.steward_conversation_member_ids()));
$function$;
revoke all on function private.steward_conversation_ids() from public, anon, authenticated, service_role;
grant execute on function private.steward_conversation_ids() to authenticated;

drop policy member_conversations_select on public.member_conversations;
create policy member_conversations_select on public.member_conversations for select to authenticated using (
  ((( select auth.uid() as uid) = user_id))
  or ((user_id in ( select private.staff_visible_member_ids('steward'::text) as staff_visible_member_ids))
    and ((steward_user_id is null)
      or (steward_user_id = ( select auth.uid() as uid))
      or (user_id in ( select private.steward_conversation_member_ids() as steward_conversation_member_ids))))
);
comment on policy member_conversations_select on public.member_conversations is
  'The member''s own conversations, and a covering steward''s: the member''s general Chapter steward thread (steward_user_id null) as before, and a thread addressed to one steward (#14648, project decision; the maintainers ruling Q39 option A) when it is with them, or its member is in private.steward_conversation_member_ids: assigned to them on a case, or active in a chapter that opened steward reading where they hold a steward grant.';

drop policy member_messages_select on public.member_messages;
create policy member_messages_select on public.member_messages for select to authenticated using (
  (((( select auth.uid() as uid) = user_id) and (exists ( select 1
     from public.member_conversations c
    where ((c.id = member_messages.conversation_id) and (c.user_id = ( select auth.uid() as uid)))))))
  or ((user_id in ( select private.staff_visible_member_ids('steward'::text) as staff_visible_member_ids))
    and (conversation_id in ( select private.steward_conversation_ids() as steward_conversation_ids)))
);
comment on policy member_messages_select on public.member_messages is
  'The member''s own messages in their own conversations, and a steward''s in a conversation member_conversations_select admits to them (#14648, project decision).';

-- Refresh existing lifecycle receipts for the replaced functions, and record
-- the new trigger and its function as the default unit trigger was recorded.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'private.chapter_case_readable(public.member_cases)'::regprocedure,
     'private.chapter_grievance_steward_scope(text,uuid)'::regprocedure,
     'public.get_chapter_access_workspace(text,integer,integer,integer,text)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where (surface.kind = 'trigger' and surface.object_name = 'chapter_gets_access_policy')
    or (surface.kind = 'function' and surface.schema_name = 'private'
      and pg_catalog.split_part(surface.object_name, '(', 1) in ('create_chapter_access_policy', 'steward_conversation_member_ids', 'steward_conversation_ids'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;
