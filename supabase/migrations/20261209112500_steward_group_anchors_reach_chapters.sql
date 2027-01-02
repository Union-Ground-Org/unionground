-- REQ-UNIONGROUND-GROUP-STRUCTURE-STOPS-AT-THREE-LEVELS-20261122 (#9491), slice S3.
-- Access follows the group chain, ruling B scoped to C
--: a Steward
-- whose group anchor (private.organization_group_steward_roots) sits at a chapter's
-- group, or at a group above chapter groups, reaches every chapter at or below it,
-- and no chapter beside it. In each such chapter the anchor counts exactly as
-- chapter-wide (carry-over) Steward coverage counts there today.
--
-- One predicate decides it, private.group_anchor_covers(actor, role, chapter,
-- target), with its set form private.group_anchor_chapters(actor) for the set-wise
-- readers. Every function that decides Steward coverage by reading assignment rows
-- itself gets the anchor arm in this one change, so lists and detail reads agree
-- (the drift #11078 closed): the two chapter helpers, the organization Steward rule
-- and its "unassigned" twin, the #11078 reader, staff_can_see_user's membership arm,
-- the case-note mention, task check-off, intake owner, coordination document,
-- unit capability and analytics roster readers. Everything else reaches Steward
-- coverage through one of these. private.steward_assignment_scopes and the
-- one-assignment-per-chapter rule do not change.
--
-- Out of this slice: coordinator, advisor and vp anchors (the anchor table holds
-- Stewards only), anchors at a unit or department group (they reach nothing yet),
-- notices and broadcast audiences (S4), and per-group settings (S5). Production
-- holds no anchors (only the SAMPLE seed writes them), so no Production reader
-- changes its answer.
--
-- Each replaced body is its latest one on Main with one arm added; the predecessor
-- guard refuses a database whose stored body differs.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.organization_steward_scope_allows(uuid,text,uuid)'::pg_catalog.regprocedure)
      is distinct from '728b2d0ebb7d85c8b5936a6b469b6605' then
    raise exception 'unreviewed predecessor: private.organization_steward_scope_allows(uuid,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.organization_steward_unassigned(uuid,text)'::pg_catalog.regprocedure)
      is distinct from '0566a8351e94370841af3906cd968e6c' then
    raise exception 'unreviewed predecessor: private.organization_steward_unassigned(uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_scoped_role_allows(text,text,uuid,boolean)'::pg_catalog.regprocedure)
      is distinct from '1ff5dcb209fd21aea55c68d9247509b8' then
    raise exception 'unreviewed predecessor: private.chapter_scoped_role_allows(text,text,uuid,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_scoped_member_ids(text)'::pg_catalog.regprocedure)
      is distinct from 'f73aa65fa77a2c64b2f3d1a317ba2016' then
    raise exception 'unreviewed predecessor: private.chapter_scoped_member_ids(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.steward_reader_covers_member(uuid,uuid)'::pg_catalog.regprocedure)
      is distinct from '2f76e5e4cd11ed058c710f0b86a0e7c0' then
    raise exception 'unreviewed predecessor: private.steward_reader_covers_member(uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.staff_can_see_user(uuid,text)'::pg_catalog.regprocedure)
      is distinct from '9b4a58f4f488c828c6551352367d1e1b' then
    raise exception 'unreviewed predecessor: public.staff_can_see_user(uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.case_note_mention_role_covers_member(uuid,text,text,uuid,boolean)'::pg_catalog.regprocedure)
      is distinct from '458468fe346c65a47f677221e1d7df9c' then
    raise exception 'unreviewed predecessor: private.case_note_mention_role_covers_member(uuid,text,text,uuid,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.task_checkoff_actor_can_see_member(uuid,text,uuid)'::pg_catalog.regprocedure)
      is distinct from 'c722fc7e4200486174082829556b39d9' then
    raise exception 'unreviewed predecessor: private.task_checkoff_actor_can_see_member(uuid,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.create_task_checkoff_list(uuid,text,uuid[],uuid[],jsonb)'::pg_catalog.regprocedure)
      is distinct from 'cf7844a85bbcd7001897f755c5093851' then
    raise exception 'unreviewed predecessor: public.create_task_checkoff_list(uuid,text,uuid[],uuid[],jsonb)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.intake_owner_roles(uuid,text)'::pg_catalog.regprocedure)
      is distinct from '717765bcb924f8c2218dd10f39e2c658' then
    raise exception 'unreviewed predecessor: private.intake_owner_roles(uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.intake_owner_in_actor_scope(uuid,uuid,text)'::pg_catalog.regprocedure)
      is distinct from '2ba169a1bef8141f752b1b81e90bfdf6' then
    raise exception 'unreviewed predecessor: private.intake_owner_in_actor_scope(uuid,uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.organization_coordination_document_allows(uuid)'::pg_catalog.regprocedure)
      is distinct from '1d14b1c3686c0ab8e3fafd0f0c4904d9' then
    raise exception 'unreviewed predecessor: private.organization_coordination_document_allows(uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.unit_staff_capability_allows(text,uuid,text)'::pg_catalog.regprocedure)
      is distinct from '12f41c0b104a6b482e41d7992a82ef37' then
    raise exception 'unreviewed predecessor: private.unit_staff_capability_allows(text,uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.unit_staff_member_capability_allows(text,uuid,text)'::pg_catalog.regprocedure)
      is distinct from '4936f940f4c597a20f996156837bc359' then
    raise exception 'unreviewed predecessor: private.unit_staff_member_capability_allows(text,uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_organization_analytics_workspace()'::pg_catalog.regprocedure)
      is distinct from 'b02a9d6e36edf917b34cf1579cda2aaf' then
    raise exception 'unreviewed predecessor: public.get_organization_analytics_workspace()' using errcode = '55000';
  end if;
end;
$predecessor$;

-- The chapters a person's Steward group anchor reaches: the anchor's own chapter
-- group, or every chapter group below an anchor placed above chapter groups. An
-- anchor at a unit, or at any group with a chapter or unit group above it (a
-- department), reaches no chapter, even if a chapter group were moved below it.
-- The walk goes down through groups that are neither a unit nor a chapter and
-- stops at each chapter group.
-- The anchor counts only while its organization is an active union, the person
-- holds the organization Steward grant and an active organization membership.
create function private.group_anchor_chapters(p_actor uuid)
returns table(organization_id uuid, chapter_id text)
language sql
stable
security definer
set search_path = ''
as $function$
  with recursive anchor as (
    select scope.organization_id, scope.group_id
    from private.organization_group_steward_roots scope
    join public.organizations tenant on tenant.id = scope.organization_id
      and tenant.kind = 'union' and tenant.status = 'active'
    join public.organization_role_grants grant_row on grant_row.organization_id = scope.organization_id
      and grant_row.user_id = scope.user_id and grant_row.role = 'steward'
    join public.organization_memberships actor_org on actor_org.organization_id = scope.organization_id
      and actor_org.user_id = scope.user_id and actor_org.status = 'active'
    where scope.user_id = p_actor and scope.role = 'steward'
  ), reach as (
    select node.organization_id, node.id, node.chapter_id
    from anchor
    join private.organization_groups node on node.organization_id = anchor.organization_id and node.id = anchor.group_id
    where node.unit_id is null
      and not exists (
        with recursive above as (
          select parent.id, parent.parent_id, parent.chapter_id, parent.unit_id
          from private.organization_groups parent
          where parent.organization_id = node.organization_id and parent.id = node.parent_id
          union all
          select parent.id, parent.parent_id, parent.chapter_id, parent.unit_id
          from above child
          join private.organization_groups parent on parent.organization_id = node.organization_id and parent.id = child.parent_id
        )
        select 1 from above where above.chapter_id is not null or above.unit_id is not null
      )
    union all
    select child.organization_id, child.id, child.chapter_id
    from reach parent
    join private.organization_groups child on child.organization_id = parent.organization_id and child.parent_id = parent.id
    where parent.chapter_id is null and child.unit_id is null
  )
  select distinct reach.organization_id, reach.chapter_id
  from reach
  join public.chapters chapter on chapter.id = reach.chapter_id and chapter.organization_id = reach.organization_id
  where reach.chapter_id is not null;
$function$;
revoke all on function private.group_anchor_chapters(uuid) from public, anon, authenticated, service_role;

-- Whether p_actor's group anchor gives p_role coverage in p_chapter: only the
-- 'steward' role, only a chapter the anchor reaches. With p_target, the target
-- must also be an active member of the chapter and of its organization; with a
-- null target it is the chapter-wide answer. Session checks (MFA, PIN sessions,
-- the selected organization) stay with each caller, as for assignment rows.
create function private.group_anchor_covers(p_actor uuid, p_role text, p_chapter text, p_target uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(p_actor is not null and p_role = 'steward' and p_chapter is not null
    and exists (
      select 1 from private.group_anchor_chapters(p_actor) reach
      where reach.chapter_id = p_chapter
        and (p_target is null or (
          exists (select 1 from public.member_chapter_memberships target
            where target.user_id = p_target and target.chapter_id = p_chapter and target.status = 'active')
          and exists (select 1 from public.organization_memberships target_org
            where target_org.user_id = p_target and target_org.organization_id = reach.organization_id
              and target_org.status = 'active')))
    ), false);
$function$;
revoke all on function private.group_anchor_covers(uuid, text, text, uuid) from public, anon, authenticated, service_role;

-- private.organization_steward_scope_allows: latest body from 20261126133821_steward_scope_helpers_keep_their_plans.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION private.organization_steward_scope_allows(p_actor uuid, p_chapter text, p_target uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
begin
  return (
  select exists(select 1 from public.chapters chapter
    join public.organizations organization on organization.id=chapter.organization_id and organization.status='active'
    join public.organization_role_grants grant_row on grant_row.organization_id=chapter.organization_id
      and grant_row.user_id=p_actor and grant_row.role='steward'
    join public.organization_memberships membership on membership.organization_id=chapter.organization_id
      and membership.user_id=p_actor and membership.status='active'
    join private.steward_assignment_scopes(p_actor,p_chapter) scope on scope.chapter_id=chapter.id
      and scope.user_id=p_actor and scope.role='steward'
    where chapter.id=p_chapter
      and (not private.staff_mfa_required(chapter.organization_id) or private.has_second_factor(p_actor))
      and (scope.legacy_chapter_coverage or (p_target is not null
        and exists(select 1 from public.member_chapter_memberships target
          join public.organization_memberships target_org on target_org.user_id=target.user_id
            and target_org.organization_id=chapter.organization_id and target_org.status='active'
          where target.user_id=p_target and target.chapter_id=chapter.id and target.status='active')
        and private.chapter_unit_has_member(scope.unit_id,scope.chapter_id,p_target))))
  -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
  or exists(select 1 from public.chapters chapter
    where chapter.id=p_chapter
      and (not private.staff_mfa_required(chapter.organization_id) or private.has_second_factor(p_actor))
      and private.group_anchor_covers(p_actor,'steward',chapter.id,null))
  );
end;
$function$;

-- private.organization_steward_unassigned: latest body from 20261125183900_case_scope_helpers_keep_their_plans.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION private.organization_steward_unassigned(p_actor uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
  select exists(select 1 from public.organization_role_grants grant_row join public.chapters chapter on chapter.organization_id=grant_row.organization_id
      where chapter.id=p_chapter and grant_row.user_id=p_actor and grant_row.role='steward')
    and not exists(select 1 from private.steward_assignment_scopes(p_actor,p_chapter) scope
      where scope.user_id=p_actor and scope.chapter_id=p_chapter and scope.role='steward')
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    and not private.group_anchor_covers(p_actor,'steward',p_chapter,null)
    and not exists(select 1 from public.organization_role_grants grant_row join public.chapters chapter on chapter.organization_id=grant_row.organization_id
      where chapter.id=p_chapter and grant_row.user_id=p_actor and grant_row.role=any(array['coordinator','advisor','admin','vp']))
    and not exists(select 1 from public.member_role_chapters grant_row
      join public.member_chapter_memberships membership on membership.user_id=grant_row.user_id
        and membership.chapter_id=grant_row.chapter_id and membership.status='active'
      where grant_row.user_id=p_actor and grant_row.chapter_id=p_chapter
        and grant_row.role=any(array['steward','coordinator','advisor','admin','vp']))
  );
end;
$function$;

-- private.chapter_scoped_role_allows: latest body from 20261202154322_committee_mentorship_group_zones.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION private.chapter_scoped_role_allows(p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and (exists (
      select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join public.chapters c on c.id=s.chapter_id and c.organization_id=private.current_member_organization()
      join public.member_profiles target_profile on target_profile.id=p_target
      join public.chapters target_context on target_context.id=target_profile.chapter_id and target_context.organization_id=c.organization_id
      left join public.member_chapter_memberships actor on actor.user_id=s.user_id and actor.chapter_id=s.chapter_id and actor.status='active'
      join public.member_chapter_memberships target on target.user_id=p_target and target.chapter_id=s.chapter_id and target.status='active'
      join public.organization_memberships ao on ao.user_id=s.user_id and ao.organization_id=c.organization_id and ao.status='active'
      join public.organization_memberships mo on mo.user_id=p_target and mo.organization_id=c.organization_id and mo.status='active'
      where s.user_id=(select auth.uid()) and s.chapter_id=p_chapter and s.role=p_role
        and (actor.user_id is not null or (p_role='steward' and exists(select 1 from public.organization_role_grants grant_row where grant_row.organization_id=c.organization_id and grant_row.user_id=s.user_id and grant_row.role='steward')))
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))
        and (
          s.legacy_chapter_coverage or (s.unit_id is not null and private.chapter_unit_has_member(s.unit_id,s.chapter_id,p_target))
          or (s.committee_id is not null and exists (
            select 1 from private.chapter_committees cm
            join private.chapter_committee_members member on member.committee_id=cm.id and member.chapter_id=cm.chapter_id
            where cm.id=s.committee_id and cm.chapter_id=s.chapter_id and member.user_id=p_target
              and cm.starts_on<=private.chapter_local_day(cm.chapter_id) and (cm.ends_on is null or cm.ends_on>=private.chapter_local_day(cm.chapter_id))
              and (not p_grievance or cm.grievance_access)
          ))
        )
    )
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    or (p_role='steward' and private.group_anchor_covers((select auth.uid()),'steward',p_chapter,p_target)
      and exists(select 1 from public.chapters c
        join public.member_profiles target_profile on target_profile.id=p_target
        join public.chapters target_context on target_context.id=target_profile.chapter_id and target_context.organization_id=c.organization_id
        where c.id=p_chapter and c.organization_id=private.current_member_organization()
          and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid()))))));
$function$;

-- private.chapter_scoped_member_ids: latest body from 20261202154322_committee_mentorship_group_zones.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION private.chapter_scoped_member_ids(p_role text)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Relational equivalent of the enumeration filtered by
  -- chapter_scoped_role_allows(chapter_id,p_role,user_id,false). Keep the
  -- enumeration and qualifying scopes independent: EXISTS may authorize a
  -- candidate through another matching assignment. Caller/scope gates are
  -- evaluated once, with every target-side membership and container gate
  -- retained below. The scalar helper remains the differential-test oracle.
  with caller as materialized (
    select (select auth.uid()) uid,
      (select private.current_member_organization()) organization_id,
      (select private.mfa_satisfied()) mfa_satisfied,
      (select private.member_pin_session_restricted()) pin_restricted
  ), scopes as materialized (
    select scope.* from caller
    cross join lateral private.steward_assignment_scopes(caller.uid,null) scope
    where scope.user_id=caller.uid and scope.role=p_role
  ), eligible_scopes as materialized (
    select scope.*,chapter.organization_id
    from scopes scope
    cross join caller
    join public.chapters chapter on chapter.id=scope.chapter_id
      and chapter.organization_id=caller.organization_id
    join public.organization_memberships actor_org on actor_org.user_id=scope.user_id
      and actor_org.organization_id=chapter.organization_id and actor_org.status='active'
    where caller.uid is not null and caller.mfa_satisfied and not caller.pin_restricted
      and (exists(select 1 from public.member_chapter_memberships actor
        where actor.user_id=scope.user_id and actor.chapter_id=scope.chapter_id and actor.status='active')
        or (p_role='steward' and exists(select 1 from public.organization_role_grants grant_row
          where grant_row.organization_id=chapter.organization_id and grant_row.user_id=scope.user_id
            and grant_row.role='steward')))
      and (not private.staff_mfa_required(chapter.organization_id)
        or (select private.has_second_factor((select auth.uid()))))
  ), covered as (
    -- One pass over the active memberships of the eligible scopes' chapters,
    -- with each scope's coverage tested inline: chapter_unit_has_member's and
    -- the committee arm's exact predicates, without a per-candidate call.
    select membership.user_id,scope.organization_id
    from eligible_scopes scope
    join public.member_chapter_memberships membership on membership.chapter_id=scope.chapter_id and membership.status='active'
    where scope.role=p_role and (scope.legacy_chapter_coverage
      or (scope.unit_id is not null and (
        exists(select 1 from private.chapter_unit_members physical
          where physical.unit_id=scope.unit_id and physical.chapter_id=scope.chapter_id and physical.user_id=membership.user_id)
        or (exists(select 1 from private.chapter_units unit
            where unit.id=scope.unit_id and unit.chapter_id=scope.chapter_id and unit.is_default)
          and not exists(select 1 from private.chapter_unit_members physical
            where physical.user_id=membership.user_id and physical.chapter_id=scope.chapter_id))))
      or (scope.committee_id is not null and exists (
        select 1 from private.chapter_committees committee
        join private.chapter_committee_members member on member.committee_id=committee.id
          and member.chapter_id=committee.chapter_id
        where committee.id=scope.committee_id and committee.chapter_id=scope.chapter_id
          and member.user_id=membership.user_id and committee.starts_on<=private.chapter_local_day(committee.chapter_id)
          and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id)))))
    union all
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    select membership.user_id,anchor.organization_id
    from caller
    cross join lateral private.group_anchor_chapters(caller.uid) anchor
    join public.member_chapter_memberships membership on membership.chapter_id=anchor.chapter_id and membership.status='active'
    where p_role='steward' and anchor.organization_id=caller.organization_id
      and caller.uid is not null and caller.mfa_satisfied and not caller.pin_restricted
      and (not private.staff_mfa_required(anchor.organization_id)
        or (select private.has_second_factor((select auth.uid()))))
  ), organization_members as (
    select target_org.user_id from public.organization_memberships target_org
    where target_org.organization_id=(select caller.organization_id from caller) and target_org.status='active'
  ), organization_profiles as (
    select target_profile.id from public.member_profiles target_profile
    join public.chapters target_context on target_context.id=target_profile.chapter_id
    where target_context.organization_id=(select caller.organization_id from caller)
  )
  select distinct covered.user_id
  from covered
  where covered.user_id in (select user_id from organization_members)
    and covered.user_id in (select id from organization_profiles);
$function$;

-- private.steward_reader_covers_member: latest body from 20261202154322_committee_mentorship_group_zones.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION private.steward_reader_covers_member(p_reader uuid, p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.member_profiles target
    join public.chapters target_chapter on target_chapter.id = target.chapter_id
    where target.id = p_member
      and (
        (
          target_chapter.organization_id is not null
          and exists (
            select 1
            from public.member_profiles reader_profile
            join public.chapters reader_chapter
              on reader_chapter.id = reader_profile.chapter_id
             and reader_chapter.organization_id = target_chapter.organization_id
            join public.member_chapter_memberships reader_membership
              on reader_membership.user_id = reader_profile.id
             and reader_membership.chapter_id = reader_chapter.id
             and reader_membership.status = 'active'
            where reader_profile.id = p_reader
          )
          and exists (
            select 1 from public.organizations o
            where o.id = target_chapter.organization_id and o.status = 'active'
          )
          and exists (
            select 1 from public.organization_memberships om
            where om.organization_id = target_chapter.organization_id
              and om.user_id = p_reader and om.status = 'active'
          )
          and private.steward_reader_second_factor(p_reader, target_chapter.organization_id)
          and (
            -- An organization steward grant reads only through the chapter's
            -- steward assignment: retained coverage, or the member in its unit.
            exists (
              select 1
              from public.organization_role_grants grant_row
              join private.steward_assignment_scopes(p_reader, target_chapter.id) scope
                on scope.user_id = p_reader and scope.chapter_id = target_chapter.id and scope.role = 'steward'
              where grant_row.organization_id = target_chapter.organization_id
                and grant_row.user_id = p_reader
                and grant_row.role = 'steward'
                and (
                  scope.legacy_chapter_coverage
                  or (
                    exists (
                      select 1
                      from public.member_chapter_memberships target_membership
                      join public.organization_memberships target_org
                        on target_org.user_id = target_membership.user_id
                       and target_org.organization_id = target_chapter.organization_id
                       and target_org.status = 'active'
                      where target_membership.user_id = p_member
                        and target_membership.chapter_id = target_chapter.id
                        and target_membership.status = 'active'
                    )
                    and private.chapter_unit_has_member(scope.unit_id, scope.chapter_id, p_member)
                  )
                )
            )
            -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
            or private.group_anchor_covers(p_reader, 'steward', target_chapter.id, null)
            -- A chapter steward role reads its chapter unless a non-carry-over
            -- assignment limits it to a unit or committee the member is not in.
            or exists (
              select 1
              from public.member_role_chapters rc
              join public.member_chapter_memberships cm
                on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
              where rc.user_id = p_reader
                and rc.chapter_id = target_chapter.id
                and rc.role = 'steward'
                and (
                  not exists (
                    select 1
                    from (select * from private.steward_assignment_scopes(p_reader, target_chapter.id) where not legacy_chapter_coverage) scope
                    where scope.user_id = rc.user_id and scope.chapter_id = rc.chapter_id and scope.role = rc.role
                  )
                  or exists (
                    select 1
                    from (select * from private.steward_assignment_scopes(p_reader, target_chapter.id) where not legacy_chapter_coverage) scope
                    join public.organization_memberships target_org
                      on target_org.user_id = p_member
                     and target_org.organization_id = target_chapter.organization_id
                     and target_org.status = 'active'
                    join public.member_chapter_memberships target_membership
                      on target_membership.user_id = p_member
                     and target_membership.chapter_id = target_chapter.id
                     and target_membership.status = 'active'
                    where scope.user_id = rc.user_id and scope.chapter_id = rc.chapter_id and scope.role = rc.role
                      and (
                        private.chapter_unit_has_member(scope.unit_id, target_chapter.id, p_member)
                        or exists (
                          select 1
                          from private.chapter_committees committee
                          join private.chapter_committee_members committee_member
                            on committee_member.committee_id = committee.id
                           and committee_member.chapter_id = committee.chapter_id
                          where committee.id = scope.committee_id
                            and committee.chapter_id = target_chapter.id
                            and committee_member.user_id = p_member
                            and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
                            and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
                        )
                      )
                  )
                )
            )
            -- The read policy's other arm (private.chapter_scoped_member_ids):
            -- a steward assignment in any chapter of the organization reads the
            -- member through their active membership in that chapter, not only
            -- in the chapter their profile names.
            or exists (
              select 1
              from private.steward_assignment_scopes(p_reader, null) scope
              join public.chapters scope_chapter
                on scope_chapter.id = scope.chapter_id
               and scope_chapter.organization_id = target_chapter.organization_id
              join public.member_chapter_memberships target_membership
                on target_membership.user_id = p_member
               and target_membership.chapter_id = scope.chapter_id
               and target_membership.status = 'active'
              join public.organization_memberships target_org
                on target_org.user_id = p_member
               and target_org.organization_id = target_chapter.organization_id
               and target_org.status = 'active'
              where scope.user_id = p_reader
                and scope.role = 'steward'
                and (
                  exists (
                    select 1 from public.member_chapter_memberships actor
                    where actor.user_id = p_reader and actor.chapter_id = scope.chapter_id and actor.status = 'active'
                  )
                  or exists (
                    select 1 from public.organization_role_grants grant_row
                    where grant_row.organization_id = target_chapter.organization_id
                      and grant_row.user_id = p_reader
                      and grant_row.role = 'steward'
                  )
                )
                and (
                  scope.legacy_chapter_coverage
                  or (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, scope.chapter_id, p_member))
                  or (
                    scope.committee_id is not null
                    and exists (
                      select 1
                      from private.chapter_committees committee
                      join private.chapter_committee_members committee_member
                        on committee_member.committee_id = committee.id
                       and committee_member.chapter_id = committee.chapter_id
                      where committee.id = scope.committee_id
                        and committee.chapter_id = scope.chapter_id
                        and committee_member.user_id = p_member
                        and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
                        and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
                    )
                  )
                )
            )
            -- #9491 S3: the anchor twin of the arm above, as in private.chapter_scoped_member_ids.
            or exists (
              select 1
              from private.group_anchor_chapters(p_reader) anchor
              where anchor.organization_id = target_chapter.organization_id
                and private.group_anchor_covers(p_reader, 'steward', anchor.chapter_id, p_member)
            )
          )
        )
        or (
          target_chapter.organization_id is null
          and exists (
            select 1
            from public.member_profiles reader_profile
            left join public.chapters reader_chapter on reader_chapter.id = reader_profile.chapter_id
            where reader_profile.id = p_reader
              and (reader_chapter.id is null or reader_chapter.organization_id is null)
          )
          and exists (
            select 1 from public.member_roles r
            where r.user_id = p_reader and r.role = 'steward'
              and (
                r.chapter_id is null
                or exists (
                  select 1
                  from public.member_role_chapters rc
                  join public.member_chapter_memberships m
                    on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
                  where rc.user_id = r.user_id and rc.role = 'steward' and rc.chapter_id = target_chapter.id
                )
              )
          )
          and private.steward_reader_second_factor(p_reader, null)
        )
      )
  );
$function$;

-- public.staff_can_see_user: latest body from 20261113115000_stewards_require_unit_with_carry_over.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION public.staff_can_see_user(p_target uuid, p_role text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select case
    when (select auth.uid()) is null or p_target is null or p_role is null or p_role not in ('steward','coordinator','advisor','admin','vp') then false
    when not (select private.mfa_satisfied()) then false
    else exists (
      select 1
      from public.member_profiles target
      join public.chapters target_chapter on target_chapter.id = target.chapter_id
      where target.id = p_target
        and (
          (
            target_chapter.organization_id is not null
            and target_chapter.organization_id = (select private.current_member_organization())
            and (
              (private.chapter_organization_role_allowed(target_chapter.id,array[p_role]) or (p_role='steward' and private.organization_steward_scope_allows((select auth.uid()),target_chapter.id,p_target)))
              or private.member_has_chapter_role(target_chapter.id, array[p_role])
              or exists(select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope where scope.user_id=(select auth.uid()) and scope.role=p_role and private.chapter_scoped_role_allows(scope.chapter_id,p_role,p_target,false))
              -- #9491 S3: the detail twin of private.chapter_scoped_member_ids' anchor arm.
              or (p_role='steward' and exists(select 1 from private.group_anchor_chapters((select auth.uid())) anchor
                where anchor.organization_id=target_chapter.organization_id
                  and private.chapter_scoped_role_allows(anchor.chapter_id,'steward',p_target,false)))
            )
          )
          or (
            target_chapter.organization_id is null
            and (select private.current_member_organization()) is null
            and exists (
              select 1
              from public.member_profiles caller_profile
              left join public.chapters caller_chapter
                on caller_chapter.id = caller_profile.chapter_id
              where caller_profile.id = (select auth.uid())
                and (caller_chapter.id is null or caller_chapter.organization_id is null)
            )
            and (
              not (select private.staff_mfa_required())
              or (select private.has_second_factor((select auth.uid())))
            )
            and exists (
              select 1
              from public.member_roles r
              where r.user_id = (select auth.uid())
                and r.role = p_role
                and (
                  r.chapter_id is null
                  or exists (
                    select 1
                    from public.member_role_chapters rc
                    join public.member_chapter_memberships m
                      on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id
                    join public.chapters mapped on mapped.id = rc.chapter_id
                    where rc.user_id = r.user_id
                      and rc.role = r.role
                      and rc.chapter_id = target.chapter_id
                      and mapped.organization_id is null
                      and m.status = 'active'
                  )
                )
            )
          )
        )
    )
  end
  );
end;
$function$;

-- private.case_note_mention_role_covers_member: latest body from 20261203213614_scope_case_note_mentions.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION private.case_note_mention_role_covers_member(p_actor uuid, p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (
select exists(select 1 from public.chapters c
    join public.organizations organization on organization.id=c.organization_id and organization.status='active'
    join public.organization_memberships actor_org on actor_org.organization_id=c.organization_id and actor_org.user_id=p_actor and actor_org.status='active'
    left join public.organization_memberships target_org on target_org.organization_id=c.organization_id and target_org.user_id=p_target and target_org.status='active'
    left join public.member_chapter_memberships target on target.chapter_id=c.id and target.user_id=p_target and target.status='active'
    where c.id=p_chapter
      and private.steward_reader_second_factor(p_actor, c.organization_id)
      and (p_target is null or (target_org.user_id is not null and target.user_id is not null)) and (
      exists(select 1 from public.organization_role_grants r
        where r.organization_id=c.organization_id and r.user_id=p_actor and r.role=p_role
          and (p_role<>'steward' or exists (
            -- The outer query already checked active organization and target
            -- memberships and the recipient's MFA. Check the organization
            -- steward assignment without applying the caller's MFA again.
            select 1 from private.steward_assignment_scopes(p_actor,c.id) scope
            where scope.user_id=p_actor and scope.chapter_id=c.id and scope.role='steward'
              and (scope.legacy_chapter_coverage or (p_target is not null
                and private.chapter_unit_has_member(scope.unit_id,scope.chapter_id,p_target))))
            -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
            or private.group_anchor_covers(p_actor,'steward',c.id,null)))
      or exists(select 1 from public.member_role_chapters r
        join public.member_chapter_memberships actor on actor.user_id=r.user_id and actor.chapter_id=r.chapter_id and actor.status='active'
        left join (select * from private.steward_assignment_scopes(p_actor,null) where not legacy_chapter_coverage) scope on scope.user_id=r.user_id and scope.chapter_id=r.chapter_id and scope.role=r.role
        where r.user_id=p_actor and r.chapter_id=c.id and r.role=p_role and (
          scope.user_id is null
          or private.chapter_unit_has_member(scope.unit_id,c.id,p_target)
          or exists(select 1 from private.chapter_committees committee
            join private.chapter_committee_members m on m.committee_id=committee.id and m.chapter_id=committee.chapter_id
            where committee.id=scope.committee_id and committee.chapter_id=c.id and m.user_id=p_target
              and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id))
              and (not p_grievance or committee.grievance_access))))))
  );
end;
$function$;

-- private.task_checkoff_actor_can_see_member: latest body from 20261202154322_committee_mentorship_group_zones.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION private.task_checkoff_actor_can_see_member(p_actor uuid, p_chapter text, p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_actor is not null and p_member is not null
    and private.actor_has_chapter_staff_role(p_actor, p_chapter)
    and exists (
      select 1 from public.chapters chapter
      join public.organizations organization on organization.id = chapter.organization_id and organization.status = 'active'
      join public.organization_memberships member_org
        on member_org.organization_id = chapter.organization_id and member_org.user_id = p_member and member_org.status = 'active'
      join public.member_chapter_memberships member_chapter
        on member_chapter.chapter_id = chapter.id and member_chapter.user_id = p_member and member_chapter.status = 'active'
      left join public.member_profiles target_profile on target_profile.id = p_member
      left join public.chapters target_context on target_context.id = target_profile.chapter_id
      where chapter.id = p_chapter
        and (
          p_actor = p_member
          -- Broad task-chapter staff retain the original whole roster, even
          -- for members whose selected chapter currently differs.
          or exists (
            select 1 from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) held(role)
            where private.actor_role_covers_member(p_actor, p_chapter, held.role, null, false)
          )
          -- Otherwise mirror the member oracle's selected-organization and
          -- broad selected-chapter / explicit assignment arms for this actor.
          or (target_context.organization_id = chapter.organization_id and (
            exists (
              select 1 from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) held(role)
              where private.actor_role_covers_member(p_actor, target_context.id, held.role, null, false)
            )
            -- The actor's private.chapter_scoped_member_ids arm, scope for
            -- scope: carry-over coverage admits every active member of its
            -- chapter; unit and committee scopes admit their members.
            or exists (
              select 1 from private.steward_assignment_scopes(p_actor, null) assignment
              join public.chapters scope_chapter on scope_chapter.id = assignment.chapter_id
                and scope_chapter.organization_id = chapter.organization_id
              join public.organization_memberships actor_org on actor_org.user_id = p_actor
                and actor_org.organization_id = scope_chapter.organization_id and actor_org.status = 'active'
              join public.member_chapter_memberships scope_member on scope_member.user_id = p_member
                and scope_member.chapter_id = assignment.chapter_id and scope_member.status = 'active'
              where assignment.role = any(array['steward','coordinator','advisor','admin','vp'])
                and (exists (select 1 from public.member_chapter_memberships actor_chapter
                    where actor_chapter.user_id = p_actor and actor_chapter.chapter_id = assignment.chapter_id
                      and actor_chapter.status = 'active')
                  or (assignment.role = 'steward' and exists (select 1 from public.organization_role_grants grant_row
                    where grant_row.organization_id = scope_chapter.organization_id and grant_row.user_id = p_actor
                      and grant_row.role = 'steward')))
                and (not private.staff_mfa_required(scope_chapter.organization_id) or private.has_second_factor(p_actor))
                and (assignment.legacy_chapter_coverage
                  or (assignment.unit_id is not null
                    and p_member in (select private.chapter_unit_member_ids(assignment.unit_id, assignment.chapter_id)))
                  or (assignment.committee_id is not null and exists (
                    select 1 from private.chapter_committees committee
                    join private.chapter_committee_members committee_member on committee_member.committee_id = committee.id
                      and committee_member.chapter_id = committee.chapter_id
                    where committee.id = assignment.committee_id and committee.chapter_id = assignment.chapter_id
                      and committee_member.user_id = p_member
                      and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
                      and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id)))))
            )
            -- #9491 S3: the anchor twin of the arm above, as in private.chapter_scoped_member_ids.
            or exists (
              select 1 from private.group_anchor_chapters(p_actor) anchor
              where anchor.organization_id = chapter.organization_id
                and (not private.staff_mfa_required(anchor.organization_id) or private.has_second_factor(p_actor))
                and private.group_anchor_covers(p_actor, 'steward', anchor.chapter_id, p_member)
            )
          ))
        )
    );
$function$;

-- public.create_task_checkoff_list: latest body from 20261202154322_committee_mentorship_group_zones.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION public.create_task_checkoff_list(p_task_id uuid, p_mode text, p_member_ids uuid[], p_steward_ids uuid[], p_manual jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  learning_parent uuid;
  caller uuid;
  scope record;
  members uuid[];
  stewards uuid[];
  steward_count integer;
  bad_id uuid;
  member_scope_limited boolean;
  assignments jsonb;
  caller_visible_members uuid[];
  steward_eligible jsonb;
  unrestricted_stewards uuid[];
  assignment_counts integer[];
  next_member uuid;
  next_steward uuid;
  next_slot integer;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
caller := (select auth.uid());
  if not private.mfa_satisfied() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into scope from private.task_checkoff_scope(p_task_id);
  if not found then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(scope.organization_id, 'features.tasks.coop_checkoff_lists') then
    raise exception 'member check-off lists are turned off' using errcode = '55000';
  end if;
  if p_mode is null or p_mode not in ('manual', 'split_even', 'split_random', 'shared') then
    raise exception 'invalid check-off mode' using errcode = '22023';
  end if;
  assignments := '{}'::jsonb;
  -- First occurrence wins, order kept (the even split is order-preserving).
  select coalesce(pg_catalog.array_agg(item.id order by item.first_at), array[]::uuid[])
    into members
  from (
    select ids.id, pg_catalog.min(ids.ordinality) as first_at
    from pg_catalog.unnest(coalesce(p_member_ids, array[]::uuid[])) with ordinality as ids(id, ordinality)
    where ids.id is not null
    group by ids.id
  ) item;
  select coalesce(pg_catalog.array_agg(item.id order by item.first_at), array[]::uuid[])
    into stewards
  from (
    select ids.id, pg_catalog.min(ids.ordinality) as first_at
    from pg_catalog.unnest(coalesce(p_steward_ids, array[]::uuid[])) with ordinality as ids(id, ordinality)
    where ids.id is not null
    group by ids.id
  ) item;
  if pg_catalog.cardinality(members) not between 1 and 500 then
    raise exception 'pick between 1 and 500 members' using errcode = '22023';
  end if;
  if pg_catalog.cardinality(stewards) > 50 then
    raise exception 'pick at most 50 stewards' using errcode = '22023';
  end if;
  -- Raw organization steward authority is not chapter-wide member access.
  member_scope_limited := private.caller_unit_limited_in_chapter(scope.chapter_id)
    or not (private.member_has_chapter_role(scope.chapter_id, array['steward','coordinator','advisor','admin','vp'])
      or private.chapter_organization_role_allowed(scope.chapter_id, array['steward','coordinator','advisor','admin','vp']));
  if member_scope_limited then
    select coalesce(pg_catalog.array_agg(distinct member_id), array[]::uuid[]) into caller_visible_members
    from (
      select caller as member_id
      union
      select private.staff_visible_member_ids(readable_role)
      from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) readable_role
    ) admitted;
  end if;
  select ids.id into bad_id
  from pg_catalog.unnest(members) as ids(id)
  where not exists (
    select 1
    from public.member_chapter_memberships cm
    join public.organization_memberships om
      on om.user_id = cm.user_id and om.organization_id = scope.organization_id and om.status = 'active'
    where cm.user_id = ids.id and cm.chapter_id = scope.chapter_id and cm.status = 'active'
      and (not member_scope_limited or cm.user_id = any(caller_visible_members))
  )
  limit 1;
  if bad_id is not null then
    if member_scope_limited then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    raise exception 'one or more members are not active in this chapter' using errcode = '22023';
  end if;
  if p_mode = 'manual' then
    if p_manual is null or pg_catalog.jsonb_typeof(p_manual) <> 'object' then
      raise exception 'every member needs a steward in manual mode' using errcode = '22023';
    end if;
    select pg_catalog.array_agg(distinct (p_manual ->> ids.id::text)::uuid)
      into stewards
    from pg_catalog.unnest(members) as ids(id)
    where coalesce(p_manual ->> ids.id::text, '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    if exists (
      select 1 from pg_catalog.unnest(members) as ids(id)
      where coalesce(p_manual ->> ids.id::text, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) then
      raise exception 'every member needs a steward in manual mode' using errcode = '22023';
    end if;
    stewards := coalesce(stewards, array[]::uuid[]);
  elsif p_mode in ('split_even', 'split_random') then
    if pg_catalog.cardinality(stewards) = 0 then
      raise exception 'pick at least one steward to split the list across' using errcode = '22023';
    end if;
  else
    stewards := array[]::uuid[];
  end if;
  select ids.id into bad_id
  from pg_catalog.unnest(stewards) as ids(id)
  where not private.actor_has_chapter_staff_role(ids.id, scope.chapter_id)
  limit 1;
  if bad_id is not null then
    raise exception 'one or more stewards do not hold a staff role in this chapter' using errcode = '22023';
  end if;

  -- Decide every assignment before any list, entry, activity or journal write.
  -- Chapter-wide stewards retain the original round-robin distribution. For
  -- scoped stewards choose the least-loaded eligible actor; random mode only
  -- changes member order, never a steward's authority.
  steward_count := pg_catalog.cardinality(stewards);
  if p_mode <> 'shared' then
    select coalesce(pg_catalog.array_agg(candidate.id), array[]::uuid[])
      into unrestricted_stewards
    from pg_catalog.unnest(stewards) candidate(id)
    where exists (
      select 1 from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) held(role)
      where private.actor_role_covers_member(candidate.id, scope.chapter_id, held.role, null, false)
    );
    -- Build each scoped assignee's member set once: the assignee's own
    -- canonical staff_visible_member_ids arms (selected-chapter roles, then
    -- every same-organization scope, carry-over included) plus self. Tests
    -- compare it with that canonical set and the scalar actor helper; no
    -- authorization query runs in a loop.
    with scoped_actors as materialized (
      select id from pg_catalog.unnest(stewards) selected(id)
      where not (id = any(unrestricted_stewards))
    ), targets as materialized (
      select ids.id, p.chapter_id, c.organization_id
      from pg_catalog.unnest(members) ids(id)
      left join public.member_profiles p on p.id = ids.id
      left join public.chapters c on c.id = p.chapter_id
    ), selected_chapters as materialized (
      select distinct chapter_id from targets where organization_id = scope.organization_id
    ), broad_selected as materialized (
      select actor.id, selected.chapter_id
      from scoped_actors actor cross join selected_chapters selected
      where exists (
        select 1 from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) held(role)
        where private.actor_role_covers_member(actor.id, selected.chapter_id, held.role, null, false)
      )
    ), eligible_scopes as materialized (
      select actor.id as actor_id, assignment.*
      from scoped_actors actor
      cross join lateral private.steward_assignment_scopes(actor.id, null) assignment
      join public.chapters scope_chapter on scope_chapter.id = assignment.chapter_id
        and scope_chapter.organization_id = scope.organization_id
      join public.organizations organization on organization.id = scope_chapter.organization_id and organization.status = 'active'
      join public.organization_memberships actor_org on actor_org.user_id = actor.id
        and actor_org.organization_id = scope_chapter.organization_id and actor_org.status = 'active'
      -- The canonical chapter_scoped_member_ids scope gate, for this actor.
      where assignment.role = any(array['steward','coordinator','advisor','admin','vp'])
        and (not private.staff_mfa_required(scope_chapter.organization_id) or private.has_second_factor(actor.id))
        and (
          exists (select 1 from public.member_chapter_memberships actor_chapter
            where actor_chapter.user_id = actor.id and actor_chapter.chapter_id = assignment.chapter_id
              and actor_chapter.status = 'active')
          or (assignment.role = 'steward' and exists (select 1 from public.organization_role_grants grant_row
            where grant_row.user_id = actor.id and grant_row.organization_id = scope_chapter.organization_id
              and grant_row.role = 'steward'))
        )
    ), scope_members as (
      -- Carry-over coverage admits every active member of its chapter.
      select assignment.actor_id, assignment.chapter_id, membership.user_id as member_id
      from eligible_scopes assignment
      join public.member_chapter_memberships membership on membership.chapter_id = assignment.chapter_id
        and membership.status = 'active'
      where assignment.legacy_chapter_coverage
      union
      select assignment.actor_id, assignment.chapter_id, member.member_id
      from eligible_scopes assignment
      cross join lateral private.chapter_unit_member_ids(assignment.unit_id, assignment.chapter_id) member(member_id)
      where assignment.unit_id is not null
      union
      select assignment.actor_id, assignment.chapter_id, member.user_id
      from eligible_scopes assignment
      join private.chapter_committees committee on committee.id = assignment.committee_id
        and committee.chapter_id = assignment.chapter_id
        and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
        and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
      join private.chapter_committee_members member on member.committee_id = committee.id and member.chapter_id = committee.chapter_id
      union
      -- #9491 S3: a Steward group anchor counts as carry-over coverage in each chapter at or below it.
      select actor.id, anchor.chapter_id, membership.user_id
      from scoped_actors actor
      cross join lateral private.group_anchor_chapters(actor.id) anchor
      join public.member_chapter_memberships membership on membership.chapter_id = anchor.chapter_id
        and membership.status = 'active'
      where anchor.organization_id = scope.organization_id
        and (not private.staff_mfa_required(anchor.organization_id) or private.has_second_factor(actor.id))
    ), covered as materialized (
      select distinct member.actor_id, member.member_id
      from scope_members member
      join public.member_chapter_memberships target_chapter on target_chapter.user_id = member.member_id
        and target_chapter.chapter_id = member.chapter_id and target_chapter.status = 'active'
      join public.organization_memberships target_org on target_org.user_id = member.member_id
        and target_org.organization_id = scope.organization_id and target_org.status = 'active'
    )
    select coalesce(pg_catalog.jsonb_object_agg(actor.id::text || ':' || target.id::text, true), '{}'::jsonb)
      into steward_eligible
    from scoped_actors actor cross join targets target
    where actor.id = target.id or (target.organization_id = scope.organization_id and (
      exists (select 1 from broad_selected broad where broad.id = actor.id and broad.chapter_id = target.chapter_id)
      or exists (select 1 from covered where covered.actor_id = actor.id and covered.member_id = target.id)
    ));
    if p_mode = 'manual' then
      assignments := p_manual;
      foreach next_member in array members loop
        next_steward := (assignments ->> next_member::text)::uuid;
        if not (case when next_steward = any(unrestricted_stewards) then true
          else steward_eligible ? (next_steward::text || ':' || next_member::text) end) then
          raise exception 'checkoff:assignment_scope: A selected steward cannot see the assigned member.' using errcode = '22023';
        end if;
      end loop;
    else
      if p_mode = 'split_random' then
        select pg_catalog.array_agg(member_id order by pg_catalog.random())
          into members from pg_catalog.unnest(members) member_id;
      end if;
      assignment_counts := pg_catalog.array_fill(0, array[steward_count]);
      foreach next_member in array members loop
        select candidate.id, candidate.position::integer into next_steward, next_slot
        from pg_catalog.unnest(stewards) with ordinality candidate(id, position)
        where case when candidate.id = any(unrestricted_stewards) then true
          else steward_eligible ? (candidate.id::text || ':' || next_member::text) end
        order by assignment_counts[candidate.position::integer], candidate.position
        limit 1;
        if not found then
          raise exception 'checkoff:assignment_scope: No selected steward can see this member.' using errcode = '22023';
        end if;
        assignments := pg_catalog.jsonb_set(assignments, array[next_member::text], pg_catalog.to_jsonb(next_steward));
        assignment_counts[next_slot] := assignment_counts[next_slot] + 1;
      end loop;
    end if;
  end if;

  insert into private.task_checkoff_lists (task_id, organization_id, chapter_id, assignment_mode, created_by)
  values (p_task_id, scope.organization_id, scope.chapter_id, p_mode, caller)
  on conflict (task_id) do nothing;
  if not found then
    raise exception 'this task already has a check-off list' using errcode = '23505';
  end if;

  insert into private.task_checkoff_entries (task_id, member_user_id, assigned_steward_id, position)
  select p_task_id, ordered.id,
    case when p_mode = 'shared' then null else (assignments ->> ordered.id::text)::uuid end,
    ordered.position::integer - 1
  from pg_catalog.unnest(members) with ordinality ordered(id, position);

  insert into public.chapter_task_activity (task_id, chapter_id, actor_id, action, from_value, to_value)
  values (p_task_id, scope.chapter_id, caller, 'checkoff_list_created', null, p_mode);

  learning_parent := private.learning_checkoff_journal('task_checkoff_create', 'private.task_checkoff_lists', p_task_id::text, null);
  -- Each member the list created is a child of that one entry.
  perform private.learning_journal_append('task_checkoff_entry_create', 'private.task_checkoff_entries', e.id::text, learning_parent,
    private.learning_fingerprint(private.learning_task_checkoff_state('private.task_checkoff_entries', e.id::text) - 'actioned_at'), null, '{}'::jsonb)
  from private.task_checkoff_entries e where e.task_id = p_task_id order by e.id;
  return private.task_checkoff_payload(p_task_id, scope.organization_id);
end;
$function$;

-- private.intake_owner_roles: latest body from 20261203145626_intake_owner_current_chapter_authority.sql, one anchor arm added.
create or replace function private.intake_owner_roles(p_user uuid, p_chapter text)
returns text[]
language sql
stable
set search_path = ''
as $function$
  select coalesce(pg_catalog.array_agg(distinct held.role order by held.role), array[]::text[])
  from public.chapters chapter
  join public.member_chapter_memberships membership on membership.user_id = p_user
    and membership.chapter_id = chapter.id and membership.status = 'active' and membership.revoked_at is null
  cross join lateral (
    select granted.role
    from public.member_role_chapters granted
    where granted.user_id = p_user and granted.chapter_id = chapter.id
      and granted.role in ('steward', 'coordinator')
    union all
    select granted.role
    from public.organization_role_grants granted
    where granted.user_id = p_user and granted.organization_id = chapter.organization_id
      and (granted.role = 'coordinator' or (granted.role = 'steward' and (exists (
        select 1 from private.steward_assignment_scopes(p_user, chapter.id) scope
        where scope.chapter_id = chapter.id and scope.role = 'steward'
      ) or private.group_anchor_covers(p_user, 'steward', chapter.id, null))))
    union all
    select legacy.role
    from public.member_roles legacy
    where chapter.organization_id is null and legacy.user_id = p_user and legacy.chapter_id = chapter.id
      and legacy.role in ('steward', 'coordinator')
  ) held
  where chapter.id = p_chapter
    and (chapter.organization_id is null or exists (
      select 1 from public.organization_memberships org_membership
      join public.organizations organization on organization.id = org_membership.organization_id
        and organization.status = 'active'
      where org_membership.organization_id = chapter.organization_id and org_membership.user_id = p_user
        and org_membership.status = 'active' and org_membership.revoked_at is null
    ));
$function$;

-- private.intake_owner_in_actor_scope: latest body from 20261204145000_intake_owners_by_unit.sql, one anchor arm added.
create or replace function private.intake_owner_in_actor_scope(p_actor uuid, p_owner uuid, p_chapter text)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select p_actor is not null and p_owner is not null and (
    p_owner = p_actor
    or exists (
      select 1
      from public.chapters chapter
      where chapter.id = p_chapter
        and pg_catalog.cardinality(private.intake_owner_roles(p_actor, chapter.id)) > 0
        and (
          chapter.organization_id is null
          or exists (
            select 1 from public.organization_role_grants granted
            where granted.user_id = p_actor and granted.organization_id = chapter.organization_id
              and granted.role = 'coordinator'
          )
          or exists (
            select 1 from public.member_role_chapters granted
            where granted.user_id = p_actor and granted.chapter_id = chapter.id
              and granted.role in ('steward', 'coordinator')
              and not exists (
                select 1 from private.steward_assignment_scopes(p_actor, chapter.id) scope
                where scope.chapter_id = chapter.id and scope.role = granted.role
                  and not scope.legacy_chapter_coverage
              )
          )
          or exists (
            select 1 from private.steward_assignment_scopes(p_actor, chapter.id) scope
            where scope.chapter_id = chapter.id and scope.role in ('steward', 'coordinator')
              and scope.legacy_chapter_coverage
          )
          -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
          or private.group_anchor_covers(p_actor, 'steward', chapter.id, null)
        )
    )
    or exists (
      select 1 from private.steward_assignment_scopes(p_actor, p_chapter) scope
      where scope.chapter_id = p_chapter and scope.role in ('steward', 'coordinator')
        and (
          (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, p_chapter, p_owner))
          or (scope.committee_id is not null and exists (
            select 1 from private.chapter_committees committee
            join private.chapter_committee_members member
              on member.committee_id = committee.id and member.chapter_id = committee.chapter_id
            where committee.id = scope.committee_id and committee.chapter_id = p_chapter
              and member.user_id = p_owner
              and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
              and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
          ))
        )
    )
  );
$function$;

-- private.organization_coordination_document_allows: latest body from 20261113133000_coordination_shares_follow_unit_narrowing.sql, one anchor arm added.
create or replace function private.organization_coordination_document_allows(p_document uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select auth.uid()) is not null and exists(select 1 from public.chapter_documents d
    join public.chapters c on c.id=d.chapter_id
    where d.id=p_document and c.organization_id=(select private.current_member_organization())
      and ((d.access_unit_id is null and d.access_committee_id is null)
        or private.has_organization_role(c.organization_id,array['coordinator','advisor','admin','vp'])
        or private.member_has_chapter_role(d.chapter_id,array['coordinator','advisor','admin','vp'])
        or private.chapter_officer_can_for_scope(d.chapter_id,'documents',d.access_unit_id,d.access_committee_id)
        -- Carry-over chapter coverage, from either assignment source, and a
        -- chapter-wide steward role are chapter-wide routes: no unit switch
        -- narrows them, whatever other office the person holds in a unit
        -- (gate stage 195 r1s1, r2s1).
        or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),d.chapter_id) s
          where s.role='steward' and s.legacy_chapter_coverage)
        -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
        or private.group_anchor_covers((select auth.uid()),'steward',d.chapter_id,null)
        or exists(select 1 from public.member_role_chapters r
          join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
          where r.user_id=(select auth.uid()) and r.chapter_id=d.chapter_id and r.role='steward'
            and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),d.chapter_id) s
              where s.role='steward' and not s.legacy_chapter_coverage))
        -- A steward assigned to this unit needs the unit's documents switch on.
        or (d.access_unit_id is not null
          and exists(select 1 from private.steward_assignment_scopes((select auth.uid()),d.chapter_id) s
            where s.role='steward' and not s.legacy_chapter_coverage and s.unit_id=d.access_unit_id)
          and private.unit_staff_capability_allows(d.chapter_id,d.access_unit_id,'documents')))),false);
$$;

-- private.unit_staff_capability_allows: latest body from 20261113124000_per_unit_settings.sql, one anchor arm added.
create or replace function private.unit_staff_capability_allows(p_chapter text,p_unit uuid,p_capability text)
returns boolean language sql stable security definer set search_path='' as $$
  select p_unit is null or private.unit_settings_held()
    or not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      where s.unit_id=p_unit and not s.legacy_chapter_coverage)
    or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join private.chapter_role_capabilities cap on cap.role=s.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=cap.role and setting.capability=cap.capability
      where s.unit_id=p_unit and not s.legacy_chapter_coverage and coalesce(setting.enabled,true)
        and private.unit_capability_enabled(p_chapter,p_unit,s.role,p_capability))
    or private.member_has_chapter_role(p_chapter,array['coordinator','advisor','admin','vp'])
    or exists(select 1 from public.member_role_chapters r
      join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
      where r.user_id=(select auth.uid()) and r.chapter_id=p_chapter and r.role='steward'
        and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
          where s.role='steward' and not s.legacy_chapter_coverage))
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    or private.group_anchor_covers((select auth.uid()),'steward',p_chapter,null);
$$;

-- private.unit_staff_member_capability_allows: latest body from 20261202154322_committee_mentorship_group_zones.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION private.unit_staff_member_capability_allows(p_chapter text, p_target uuid, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.unit_settings_held()
    or not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      where s.unit_id is not null and not s.legacy_chapter_coverage)
    or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join private.chapter_role_capabilities cap on cap.role=s.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=cap.role and setting.capability=cap.capability
      where s.unit_id is not null and not s.legacy_chapter_coverage and coalesce(setting.enabled,true)
        and private.chapter_unit_has_member(s.unit_id,p_chapter,p_target)
        and private.unit_capability_enabled(p_chapter,s.unit_id,s.role,p_capability))
    or exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
      join private.chapter_role_capabilities cap on cap.role=s.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=cap.role and setting.capability=cap.capability
      join private.chapter_committees committee on committee.id=s.committee_id and committee.chapter_id=p_chapter
      join private.chapter_committee_members cm on cm.committee_id=committee.id and cm.chapter_id=committee.chapter_id
      where s.unit_id is null and cm.user_id=p_target and coalesce(setting.enabled,true)
        and committee.starts_on<=(select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter))))
    or private.member_has_chapter_role(p_chapter,array['coordinator','advisor','admin','vp'])
    or exists(select 1 from public.member_role_chapters r
      join public.member_chapter_memberships m on m.user_id=r.user_id and m.chapter_id=r.chapter_id and m.status='active'
      where r.user_id=(select auth.uid()) and r.chapter_id=p_chapter and r.role='steward'
        and not exists(select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) s
          where s.role='steward' and not s.legacy_chapter_coverage))
    -- #9491 S3: a Steward group anchor at or above this chapter's group counts as chapter-wide coverage.
    or private.group_anchor_covers((select auth.uid()),'steward',p_chapter,null);
$function$;

-- public.get_organization_analytics_workspace: latest body from 20261206060000_archive_organization_analytics_layouts.sql, one anchor arm added.
CREATE OR REPLACE FUNCTION public.get_organization_analytics_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  org uuid := private.mi1_require_selected_organization();
  generated timestamptz := pg_catalog.now();
  privacy_threshold integer := private.organization_limit(org, 'limits.analytics.anonymity_floor');
  health_threshold integer := private.organization_limit(org, 'limits.analytics.chapter_health_cohort_floor');
  actor uuid := (select auth.uid());
  may_read_unassigned boolean;
  scoped_actor boolean;
  default_steward_chapters text[];
  org_case_reader boolean;
  staff_chapters text[];
  roster_limited boolean;
  roster_chapters text[];
begin
  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if org is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Necessary candidate condition only, never an authorization result.
  -- Deliberately retain roles in ANY tenant/chapter (including inactive or
  -- otherwise unusable grants): false positives still reach the shared final
  -- predicate. All current organization, chapter and legacy role sources are
  -- included. Assignment is checked per case below.
  may_read_unassigned := exists (
    select 1 from public.organization_role_grants g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  ) or exists (
    select 1 from public.member_role_chapters g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  ) or exists (
    select 1 from public.member_roles g
    where g.user_id = actor
      and g.role = any(array['coordinator','advisor','admin','vp'])
  );

  -- Cached ordinary-steward authorization. The enclosing roster query
  -- already proves the target's active chapter and organization memberships.
  -- Scoped actors, private identities and legacy exceptions use the oracle.
  scoped_actor := exists(select 1 from (select * from private.steward_assignment_scopes(actor,null) where not legacy_chapter_coverage) scope where scope.user_id=actor);
  default_steward_chapters := array(
        select ch.id from public.chapters ch
        left join private.chapter_access_policies target_policy on target_policy.chapter_id=ch.id
        where ch.organization_id=org
          and coalesce(target_policy.steward_grievances,true)
          and (not private.staff_mfa_required(ch.organization_id) or private.has_second_factor(actor))
          and (private.chapter_organization_role_allowed(ch.id,array['steward'])
            or private.member_has_chapter_role(ch.id,array['steward'])
            or exists(select 1 from public.member_role_chapters r
              join public.chapters source on source.id=r.chapter_id and source.organization_id=ch.organization_id
              join public.member_chapter_memberships source_member on source_member.chapter_id=r.chapter_id and source_member.user_id=r.user_id and source_member.status='active'
              join private.chapter_access_policies policy on policy.chapter_id=r.chapter_id and policy.steward_breadth='local' and policy.steward_grievances
              where r.user_id=actor and r.role='steward' and private.member_has_chapter_role(r.chapter_id,array['steward'])))
      );

  -- BUG-UNIONGROUND-SAMPLE-ANALYTICS-PANELS-TIME-OUT-20261030: for an
  -- organization advisor, administrator or leader, every per-case clause of
  -- private.casework_staff_can_access except the chapter staff-role test is
  -- already met by that organization role, so the per-case call (about 16 ms
  -- each at demo scale, one per active case) reduces to membership in
  -- the chapters where private.actor_has_chapter_staff_role holds. Both are
  -- read once here, after lock_case_graph_read, with the same helpers and
  -- arguments the shared predicate uses; every other caller keeps the shared
  -- predicate per case.
  -- Scoped access: the shortcut applies only to an unscoped actor and a case
  -- with no identity privacy, where private.case_scope_and_identity_allowed
  -- is already true; every other case keeps the read oracle below.
  org_case_reader := private.has_organization_role(org, array['advisor','admin','vp']);
  -- #8589 rounds 1-2: a caller admitted only by an organization steward
  -- grant sees named members only where an assignment covers them: whole
  -- chapters for steward carry-over and for live, unscoped chapter-level
  -- higher roles; otherwise the unit, default-unit or committee members of
  -- each scoped steward, coordinator or advisor assignment; and themselves.
  roster_limited := not private.has_organization_role(org, array['coordinator','advisor','admin','vp']);
  roster_chapters := array(
    select scope.chapter_id from private.steward_assignment_scopes(actor,null) scope
    where roster_limited and scope.role='steward' and scope.legacy_chapter_coverage
    union
    -- #9491 S3: chapters a Steward group anchor reaches count as carry-over chapters.
    select anchor.chapter_id from private.group_anchor_chapters(actor) anchor
    where roster_limited and anchor.organization_id=org
    union
    select grant_row.chapter_id from public.member_role_chapters grant_row
    join public.chapters chapter on chapter.id=grant_row.chapter_id and chapter.organization_id=org
    join public.member_chapter_memberships membership on membership.user_id=grant_row.user_id
      and membership.chapter_id=grant_row.chapter_id and membership.status='active'
    where roster_limited and grant_row.user_id=actor and grant_row.role=any(array['coordinator','advisor','admin','vp'])
      and not exists(select 1 from private.chapter_role_scopes scope
        where scope.user_id=grant_row.user_id and scope.chapter_id=grant_row.chapter_id and scope.role=grant_row.role));
  select coalesce(pg_catalog.array_agg(c.id), array[]::text[]) into staff_chapters
  from public.chapters c
  where c.organization_id = org
    and private.actor_has_chapter_staff_role(actor, c.id);

  perform private.mi1_write_tenant_audit(org, 'analytics_snapshot_read', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'surface', 'analytics_parity_workspace'
  ));

  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'generatedAt', generated,
    'privacyThreshold', privacy_threshold,
    'chapterHealthFloor', health_threshold,
    'members', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org,
        'id', m.user_id::text || ':' || m.chapter_id,
        'name', p.full_name,
        'chapterId', c.id,
        'chapterName', c.name,
        'participationScore', case when privacy.shown then least(100, activity.event_count * 10) end,
        'profileReadiness', case when privacy.shown then
          (case when pg_catalog.char_length(pg_catalog.btrim(p.full_name)) >= 2 then 50 else 0 end) + 50 end,
        'followThrough', case when privacy.shown then least(100, activity.follow_count * 20) end,
        'overallScore', case when privacy.shown then pg_catalog.round((
          least(100, activity.event_count * 10)
          + ((case when pg_catalog.char_length(pg_catalog.btrim(p.full_name)) >= 2 then 50 else 0 end) + 50)
          + least(100, activity.follow_count * 20)
        )::numeric / 3) end,
        'scoreHidden', not privacy.shown,
        'attention', case
          when cases.overdue_cases > 0 then 'urgent'
          when not privacy.shown then null
          when activity.event_count = 0 then 'support'
          when activity.event_count < 5 then 'watch'
          else 'steady'
        end,
        'activeCases', cases.active_cases,
        'overdueCases', cases.overdue_cases,
        'lastActivityAt', case when privacy.shown then activity.last_activity end
      ) order by c.name, p.full_name, m.user_id)
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = org
      join public.organization_memberships om
        on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
      join public.member_profiles p on p.id = m.user_id
      -- #6774: a member who hides their Pulse score keeps their row; only the
      -- activity-derived fields are withheld, and their activity is not read.
      cross join lateral (select p.pulse_score_visible or m.user_id = actor as shown) privacy
      cross join lateral (
        select
          pg_catalog.count(*)::integer as event_count,
          pg_catalog.count(*) filter (
            where e.event_type in ('authorized_contact', 'survey_response', 'event_rsvp')
              and e.occurred_at >= generated - interval '90 days'
          )::integer as follow_count,
          pg_catalog.max(e.occurred_at) as last_activity
        from public.organization_engagement_events e
        where privacy.shown
          and e.organization_id = org
          and e.user_id = m.user_id
          -- Preserve train 2a participation semantics: page views are telemetry.
          and e.event_type <> 'page_view'
          and e.occurred_at >= generated - interval '180 days'
      ) activity
      cross join lateral (
        select
          pg_catalog.count(*) filter (where cs.status = 'active')::integer as active_cases,
          pg_catalog.count(*) filter (
            where cs.status = 'active' and cs.deadline < private.local_day(cs.time_zone, generated)
          )::integer as overdue_cases
        from public.member_cases cs
        where cs.organization_id = org
          and cs.chapter_id = c.id
          and cs.user_id = m.user_id
          and cs.status = 'active'
          and case
            when org_case_reader and not scoped_actor
              and cs.chapter_id = any(staff_chapters)
              and (may_read_unassigned or cs.steward_user_id=actor or cs.coordinator_user_id=actor
                or cs.chapter_id=any(default_steward_chapters))
              and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
            then true
            when not scoped_actor and not cs.is_restricted and cs.user_id<>actor
              and cs.chapter_id=any(default_steward_chapters)
              and not exists(select 1 from private.case_identity_privacy privacy where privacy.case_id=cs.id)
            then true
            else case when may_read_unassigned or cs.steward_user_id=actor or cs.coordinator_user_id=actor
                or cs.chapter_id=any(default_steward_chapters)
              then private.casework_staff_can_read(cs.id) else false end
          end
      ) cases
      where m.status = 'active'
        and (not roster_limited or m.user_id = actor or m.chapter_id = any(roster_chapters)
          or exists(select 1 from (
              select steward_scope.unit_id,steward_scope.committee_id
              from private.steward_assignment_scopes(actor,m.chapter_id) steward_scope
              where steward_scope.role='steward' and not steward_scope.legacy_chapter_coverage and steward_scope.chapter_id=m.chapter_id
              union all
              select role_scope.unit_id,role_scope.committee_id
              from private.chapter_role_scopes role_scope
              join public.member_role_chapters grant_row on grant_row.user_id=role_scope.user_id
                and grant_row.chapter_id=role_scope.chapter_id and grant_row.role=role_scope.role
              join public.member_chapter_memberships membership on membership.user_id=role_scope.user_id
                and membership.chapter_id=role_scope.chapter_id and membership.status='active'
              where role_scope.user_id=actor and role_scope.chapter_id=m.chapter_id
                and role_scope.role=any(array['coordinator','advisor'])) scope
            where ((scope.unit_id is not null and (
                  exists(select 1 from private.chapter_unit_members physical
                    where physical.unit_id=scope.unit_id and physical.chapter_id=m.chapter_id and physical.user_id=m.user_id)
                  or (exists(select 1 from private.chapter_units unit
                      where unit.id=scope.unit_id and unit.chapter_id=m.chapter_id and unit.is_default)
                    and not exists(select 1 from private.chapter_unit_members physical
                      where physical.user_id=m.user_id and physical.chapter_id=m.chapter_id))))
                or (scope.committee_id is not null and exists(select 1 from private.chapter_committees committee
                  join private.chapter_committee_members member on member.committee_id=committee.id and member.chapter_id=committee.chapter_id
                  where committee.id=scope.committee_id and committee.chapter_id=m.chapter_id and member.user_id=m.user_id
                    and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id)))))))
    ), '[]'::jsonb),
    'chapterHealth', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'organizationId', org,
        'chapterId', c.id,
        'chapterName', c.name,
        'memberCount', totals.member_count,
        'protected', totals.member_count < health_threshold
          or (latest.id is not null and latest.member_count < health_threshold),
        'score', case when totals.member_count >= health_threshold and latest.member_count >= health_threshold
          then latest.score else null end,
        'drivers', case when totals.member_count >= health_threshold and latest.member_count >= health_threshold
          then pg_catalog.jsonb_build_object(
            'participation', latest.participation,
            'caseTimeliness', latest.case_timeliness,
            'stewardCapacity', latest.steward_capacity,
            'trainingCoverage', latest.training_coverage,
            'communicationReach', latest.communication_reach,
            'governanceReadiness', latest.governance_readiness
          ) else null end,
        'trend', case when totals.member_count >= health_threshold then coalesce(trend.points, '[]'::jsonb) else '[]'::jsonb end
      ) order by c.name)
      from public.chapters c
      cross join lateral (
        select pg_catalog.count(*)::integer as member_count
        from public.member_chapter_memberships m
        join public.organization_memberships om
          on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
        where m.chapter_id = c.id and m.status = 'active'
      ) totals
      left join lateral (
        select s.* from public.chapter_health_snapshots s
        where s.chapter_id = c.id order by s.measured_on desc limit 1
      ) latest on true
      left join lateral (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'measuredOn', history.measured_on, 'score', history.score
        ) order by history.measured_on) as points
        from (
          select s.measured_on, s.score
          from public.chapter_health_snapshots s
          where s.chapter_id = c.id and s.member_count >= health_threshold
          order by s.measured_on desc limit 36
        ) history
      ) trend on true
      where c.organization_id = org
    ), '[]'::jsonb),
    'datasets', coalesce((
      select pg_catalog.jsonb_agg(dataset.value order by dataset.sort_key)
      from (
        select 0 as sort_key, pg_catalog.jsonb_build_object(
          'organizationId', org,
          'id', 'organization:chapter-health',
          'label', 'Chapter health',
          'description', 'Latest protected chapter health score.',
          'scope', 'organization',
          'chapterId', null,
          'rows', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'label', qualified.name, 'value', qualified.score
          ) order by qualified.name), '[]'::jsonb)
        ) as value
        from (
          select c.name, latest.score
          from public.chapters c
          cross join lateral (
            select pg_catalog.count(*)::integer as member_count
            from public.member_chapter_memberships m
            join public.organization_memberships om
              on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
            where m.chapter_id = c.id and m.status = 'active'
          ) totals
          join lateral (
            select s.score, s.member_count from public.chapter_health_snapshots s
            where s.chapter_id = c.id order by s.measured_on desc limit 1
          ) latest on true
          where c.organization_id = org and totals.member_count >= health_threshold
            and latest.member_count >= health_threshold
        ) qualified
        union all
        select 100 + c.order_index, pg_catalog.jsonb_build_object(
          'organizationId', org,
          'id', 'chapter:' || c.id || ':health-trend',
          'label', c.name || ' health trend',
          'description', 'Protected chapter score history.',
          'scope', 'chapter',
          'chapterId', c.id,
          'rows', coalesce((
            select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'label', s.measured_on::text, 'value', s.score
            ) order by s.measured_on)
            from public.chapter_health_snapshots s
            where s.chapter_id = c.id and s.member_count >= greatest(privacy_threshold, health_threshold)
          ), '[]'::jsonb)
        )
        from public.chapters c
        where c.organization_id = org
          and (select pg_catalog.count(*) from public.member_chapter_memberships m
               join public.organization_memberships om
                 on om.organization_id = org and om.user_id = m.user_id and om.status = 'active'
               where m.chapter_id = c.id and m.status = 'active') >= privacy_threshold
      ) dataset
    ), '[]'::jsonb),
    'layouts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', l.id,
        'organizationId', l.organization_id,
        'name', l.name,
        'scope', l.scope,
        'chapterId', l.chapter_id,
        'spec', l.spec,
        'canEdit', l.owner_user_id = (select auth.uid())
          or private.has_organization_role(org, array['admin']),
        'updatedAt', l.updated_at
      ) order by l.updated_at desc)
      from public.organization_analytics_layouts l
      where l.organization_id = org
        and l.archived_at is null
        and (
          (l.scope = 'personal' and l.owner_user_id = (select auth.uid()))
          or l.scope in ('chapter', 'organization')
        )
    ), '[]'::jsonb)
  );
end;
end;
$function$;

-- create or replace keeps owners and grants. The account-lifecycle trigger surface reaches the two new functions;
-- record their review, and keep any receipt a replaced function already has current.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'private' and object_name ~ '^group_anchor_(covers|chapters)\('
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

update private.account_lifecycle_trigger_review reviewed
   set definition_hash = surface.definition_hash
  from private.account_lifecycle_trigger_surface() surface
 where surface.kind = 'function' and reviewed.kind = surface.kind
   and reviewed.schema_name = surface.schema_name and reviewed.table_name = surface.table_name
   and reviewed.object_name = surface.object_name
   and surface.schema_name || '.' || pg_catalog.split_part(surface.object_name, '(', 1) = any(array[
     'private.organization_steward_scope_allows',
     'private.organization_steward_unassigned',
     'private.chapter_scoped_role_allows',
     'private.chapter_scoped_member_ids',
     'private.steward_reader_covers_member',
     'public.staff_can_see_user',
     'private.case_note_mention_role_covers_member',
     'private.task_checkoff_actor_can_see_member',
     'public.create_task_checkoff_list',
     'private.intake_owner_roles',
     'private.intake_owner_in_actor_scope',
     'private.organization_coordination_document_allows',
     'private.unit_staff_capability_allows',
     'private.unit_staff_member_capability_allows',
     'public.get_organization_analytics_workspace'
   ]);

commit;
