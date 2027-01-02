-- #14473 review r8o3, owner selection 1A (December 18, 2026): an author can
-- see the titles of their own private plans that the planner can no longer
-- reach (a chapter they no longer steward, or an organization whose planner
-- is off) and delete them. Never answers, tasks or links; never open, edit
-- or link. Plans the planner can still reach use public.steward_action_plans.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.steward_former_chapter_plans(p_action text, p_plan_id uuid default null)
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
revoke all on function public.steward_former_chapter_plans(text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.steward_former_chapter_plans(text, uuid) to authenticated;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.schema_name = 'public' and s.kind = 'function'
  and s.object_name = 'steward_former_chapter_plans(p_action text, p_plan_id uuid)'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
