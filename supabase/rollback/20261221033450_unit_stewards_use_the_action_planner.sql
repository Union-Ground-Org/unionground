-- Rollback for supabase/migrations/20261221033450_unit_stewards_use_the_action_planner.sql (#15793).
-- It returns the three functions to their former bodies and removes the shared
-- test. A Steward with a unit is then refused by the action planner again and
-- reads their own plans under former chapters; no plan is changed or lost.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('public.steward_action_plans(uuid,text,text,uuid,integer,text,jsonb,uuid)', 'b43e0f20a283bc92bf648cb2fd9ed31a'),
    ('public.steward_former_chapter_plans(text,uuid)', '0d1dd1406e62565b88e6725972fe2747'),
    ('public.get_my_app_feedback_context(uuid,text,text)', 'eeb0991ab8d01049943355e0aa00d33d')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'steward planner function changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

create or replace function public.steward_action_plans(
  p_organization_id uuid, p_chapter_id text, p_action text, p_plan_id uuid default null,
  p_revision integer default null, p_title text default null, p_answers jsonb default null,
  p_task_id uuid default null
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  plan_key uuid;
  task_key uuid;
  current_plan private.steward_action_plans%rowtype;
  plans jsonb;
  place text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  caller := auth.uid();
  plan_key := p_plan_id;
  task_key := p_task_id;
  if caller is null or not coalesce(private.mfa_satisfied(), false)
     or private.is_shared_demo_persona_user(caller) or private.user_is_demo_persona(caller)
     or not exists (select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = p_organization_id)
     or not coalesce(private.member_reads_chapter_tasks(p_chapter_id)
       and private.member_has_chapter_role(p_chapter_id, array['steward'])
       and private.organization_feature_enabled(p_organization_id, 'features.ai_assistant.enabled'), false) then
    raise exception 'active steward access required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('list','open','save','delete','link','unlink','create_task') then
    raise exception 'unknown plan operation' using errcode = '22023';
  end if;

  if p_action <> 'list' and not (p_action = 'save' and plan_key is null) then
    select * into current_plan from private.steward_action_plans p
      where p.id = plan_key and p.author_id = caller and p.chapter_id = p_chapter_id
        and p.organization_id = p_organization_id for update;
    if not found then
      raise exception 'plan unavailable' using errcode = '42501';
    end if;
    if p_action <> 'open' and current_plan.revision is distinct from p_revision then
      -- Only reloading or saving a copy can resolve a stale revision.
      raise exception 'plan changed' using errcode = 'PT409';
    end if;
  end if;
  if p_action = 'save' then
    if pg_catalog.jsonb_typeof(p_answers) is distinct from 'array'
       or pg_catalog.jsonb_array_length(p_answers) <> 13
       or exists (select 1 from pg_catalog.jsonb_array_elements(p_answers) e
         where pg_catalog.jsonb_typeof(e->'value') is distinct from 'string'
           or pg_catalog.char_length(e->>'value') > 4000
           or coalesce(e->>'status','invalid') not in ('','done','draft','deferred')
           or e - 'value' - 'status' <> '{}'::jsonb) then
      raise exception 'invalid answers' using errcode = '22023';
    end if;
    if plan_key is null then
      insert into private.steward_action_plans(author_id,organization_id,chapter_id,title,answers)
        values(caller,p_organization_id,p_chapter_id,pg_catalog.btrim(p_title),p_answers) returning id into plan_key;
    else
      update private.steward_action_plans set title = pg_catalog.btrim(p_title), answers = p_answers where id = plan_key;
    end if;
  elsif p_action = 'delete' then
    delete from private.steward_action_plans where id = plan_key;
    plan_key := null;
  elsif p_action in ('link','create_task') then
    if p_action = 'create_task' then
      -- Same bootstrap as Tasks, including chapters where General was renamed.
      perform public.ensure_chapter_default_workstream();
      select w.name into place from public.chapter_workstreams w
        where w.chapter_id = p_chapter_id and w.archived_at is null
        order by (w.name = 'General') desc, w.name, w.id limit 1;
      select t.id into task_key from public.create_chapter_task(
        pg_catalog.jsonb_build_object('title', pg_catalog.btrim(p_title), 'workstream', place)) t;
    end if;
    perform 1 from public.chapter_tasks t where t.id = task_key and t.chapter_id = p_chapter_id
      and t.deleted_at is null for share;
    if not found then
      raise exception 'task unavailable' using errcode = '42501';
    end if;
    insert into private.steward_plan_tasks(plan_id,task_id) values(plan_key,task_key) on conflict do nothing;
  elsif p_action = 'unlink' then
    delete from private.steward_plan_tasks where plan_id = plan_key and task_id = task_key;
  end if;
  if p_action in ('save','link','unlink','create_task') and p_plan_id is not null then
    update private.steward_action_plans set revision = revision + 1, updated_at = now() where id = plan_key;
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',p.id,'title',p.title,'revision',p.revision,
    'tasks',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',t.id,'title',t.title,'status',t.status,'dueDate',t.due_date,'assigneeName',t.assignee_name
    ) order by t.created_at,t.id)
    from private.steward_plan_tasks l join public.chapter_tasks t on t.id = l.task_id
    where l.plan_id = p.id and t.chapter_id = p_chapter_id and t.deleted_at is null),'[]'::jsonb)
  ) order by p.updated_at desc,p.id),'[]'::jsonb) into plans
  from private.steward_action_plans p
  where p.author_id = caller and p.chapter_id = p_chapter_id and p.organization_id = p_organization_id;
  return pg_catalog.jsonb_build_object('plans',plans,'id',plan_key,
    'answers',case when p_action = 'open' then current_plan.answers end);
end;
$function$;

create or replace function public.steward_former_chapter_plans(p_action text, p_plan_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  former uuid[];
  plans jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  caller := auth.uid();
  if caller is null or not coalesce(private.mfa_satisfied(), false)
     or private.is_shared_demo_persona_user(caller) or private.user_is_demo_persona(caller) then
    raise exception 'signed-in author required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('list','delete') then
    raise exception 'unknown plan operation' using errcode = '22023';
  end if;
  -- A plan is former when the author could not reach it in the planner even
  -- after switching chapter or organization: no active organization, no
  -- active membership in it or in the chapter, no steward reach there (the
  -- planner's own steward gate, below), or the planner is off.
  -- None of this reads the caller's current chapter or organization, so a
  -- chapter the author still stewards elsewhere never lists here.
  select coalesce(pg_catalog.array_agg(p.id), array[]::uuid[]) into former
    from private.steward_action_plans p
   where p.author_id = caller
     and not (
       exists (select 1 from public.organizations o
                where o.id = p.organization_id and o.status = 'active')
       and exists (select 1 from public.chapters c
                    where c.id = p.chapter_id and c.organization_id = p.organization_id)
       and exists (select 1 from public.organization_memberships om
                    where om.user_id = caller and om.organization_id = p.organization_id and om.status = 'active')
       and exists (select 1 from public.member_chapter_memberships m
                    where m.user_id = caller and m.chapter_id = p.chapter_id and m.status = 'active')
       and (not private.staff_mfa_required(p.organization_id) or private.has_second_factor(caller))
       -- The planner's steward gate (private.member_has_chapter_role, as of
       -- 20261113115000) for this chapter: an organization steward whose
       -- scope covers it, or a chapter steward role with no unit scope.
       and (private.organization_steward_scope_allows(caller, p.chapter_id, null)
            or exists (select 1 from public.member_role_chapters rc
                        where rc.user_id = caller and rc.chapter_id = p.chapter_id and rc.role = 'steward'
                          and not exists (select 1 from private.steward_assignment_scopes(caller, null) scope
                                           where not scope.legacy_chapter_coverage and scope.user_id = rc.user_id
                                             and scope.chapter_id = rc.chapter_id and scope.role = rc.role)))
       and coalesce(private.organization_feature_enabled(p.organization_id, 'features.ai_assistant.enabled'), false)
     );
  if p_action = 'delete' then
    -- Only a former plan; the planner's own delete keeps its revision check
    -- for every plan it can still open.
    if p_plan_id is null or not p_plan_id = any(former) then
      raise exception 'plan unavailable' using errcode = '42501';
    end if;
    delete from private.steward_action_plans p where p.id = p_plan_id and p.author_id = caller;
    former := pg_catalog.array_remove(former, p_plan_id);
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', p.id, 'title', p.title, 'updatedAt', p.updated_at
    ) order by p.updated_at desc, p.id), '[]'::jsonb) into plans
    from private.steward_action_plans p
   where p.author_id = caller and p.id = any(former);
  return pg_catalog.jsonb_build_object('plans', plans);
end;
$function$;

create or replace function public.get_my_app_feedback_context(p_organization_id uuid default null::uuid, p_chapter_id text default null::text, p_role text default 'member'::text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  is_demo boolean;
  visitor_key uuid;
  organization uuid;
  union_name text;
  reply_name text;
  reply_email text;
begin
  is_demo := private.app_feedback_is_demo_account((select auth.uid()));
  if is_demo then
    visitor_key := private.app_feedback_demo_visitor();
  else
    caller := private.app_feedback_sender_caller();
  end if;
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    return pg_catalog.jsonb_build_object('released', false);
  end if;
  perform private.lock_case_graph_read();
  organization := coalesce(p_organization_id, private.current_mobile_staff_organization());
  if organization is null or not private.is_organization_member(organization)
    or p_role is null or p_role not in ('member','steward','organizer','coordinator','regional_rep','advisor','admin','vp','secretary','records','treasurer','roster') then
    raise exception 'active organization and role required' using errcode = '42501';
  end if;
  if p_role <> 'member' and not (
    private.has_organization_role(organization, array[p_role])
    or (p_chapter_id is not null and exists (
      select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = organization
    ) and private.member_has_chapter_role(p_chapter_id, array[p_role]))
  ) then
    raise exception 'active organization and role required' using errcode = '42501';
  end if;
  select o.name into union_name from public.organizations o where o.id = organization and o.status = 'active';
  if coalesce(pg_catalog.length(pg_catalog.btrim(union_name)), 0) not between 1 and 200 then
    raise exception 'organization context unavailable' using errcode = '22023';
  end if;
  if is_demo then
    -- The demo never sends a name or an email, whatever the switch says.
    return pg_catalog.jsonb_build_object('released', true, 'context', pg_catalog.jsonb_build_object(
      'role', p_role, 'union', union_name, 'replyName', null, 'replyEmail', null, 'demo', true,
      'limit', private.app_feedback_demo_limits(visitor_key)));
  end if;
  select nullif(pg_catalog.btrim(p.full_name), '') into reply_name from public.member_profiles p where p.id = caller;
  select nullif(pg_catalog.btrim(u.email), '') into reply_email from auth.users u where u.id = caller;
  return pg_catalog.jsonb_build_object('released', true, 'context', pg_catalog.jsonb_build_object(
    'role', p_role, 'union', union_name, 'replyName', reply_name, 'replyEmail', reply_email));
end;
$function$;

drop function private.steward_assigned_in_chapter(text);

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.schema_name = 'public' and s.kind = 'function' and s.object_name in (
  'steward_action_plans(p_organization_id uuid, p_chapter_id text, p_action text, p_plan_id uuid, p_revision integer, p_title text, p_answers jsonb, p_task_id uuid)',
  'steward_former_chapter_plans(p_action text, p_plan_id uuid)')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
