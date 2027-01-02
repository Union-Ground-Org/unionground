-- REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4c: committee
-- windows and mentorship dates, each on its own group's zone.
-- Placeholder stamp; renamed to the real one when the part lands.
--
-- These still read New York's day:
--
-- 1. Committee windows. A committee counts (for a steward's or officer's
--    reach, a notice's audience, a contact or record check, the office
--    access list, read counts, the analytics workspace, task check-off lists,
--    whether a steward can read a member's conversation)
--    from its start date through its end date. Each is now read on the
--    committee's own chapter's day, through the new
--    private.chapter_local_day(chapter): once per call where the committee is
--    tied to the chapter argument, per committee where it is not.
-- 2. Mentorship. A pair's default start date and its end date (when it is
--    ended or closed) are the organization's day.
-- Dues dates (overdue, credits, settlements, reminder months) keep New
-- York's day here: an obligation must keep the zone it was set in and
-- follow its chapter, so they move in their own
-- part with a stored zone, beside the retaliation flags.
--
-- Two column defaults stay as they are: private.chapter_committees.starts_on
-- and public.member_mentorship_pairs.started_on. Every writer the apps reach
-- passes the date (save_chapter_committee passes the date it is given;
-- create_member_mentorship_pair fills it on the organization's day), so only
-- direct inserts by seeds and fixtures read them.
--
-- While features.governance.group_time_zones is held every zone read here
-- answers New York's, so nothing anyone sees changes. Grants are unchanged
-- (create or replace keeps them; restated below).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Every body below is replaced from the definition Main holds; refuse a
-- database where one has changed since.
do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_member_contact_container_allowed(text,uuid,uuid)'::regprocedure)
     is distinct from '78161d91bbd58c1017d50f5df19d557d' then
    raise exception 'unreviewed predecessor: private.chapter_member_contact_container_allowed(text,uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_notice_scope_allowed(text,uuid,uuid)'::regprocedure)
     is distinct from 'b6743c5c0a1f467db3700dfc6b350f53' then
    raise exception 'unreviewed predecessor: private.chapter_notice_scope_allowed(text,uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_officer_can_for_scope(text,text,uuid,uuid)'::regprocedure)
     is distinct from '88b98f6d67678adfc435cefca54b6efa' then
    raise exception 'unreviewed predecessor: private.chapter_officer_can_for_scope(text,text,uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_office_role_present(text,text)'::regprocedure)
     is distinct from 'f8c1e22f2d30bccd8e2245385ddb073a' then
    raise exception 'unreviewed predecessor: private.chapter_office_role_present(text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_records_member_permissions(text,uuid[])'::regprocedure)
     is distinct from '8ba0caad03dee254f0faf52c1b4c6135' then
    raise exception 'unreviewed predecessor: private.chapter_records_member_permissions(text,uuid[])' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_role_scope_expired(uuid,text,text)'::regprocedure)
     is distinct from 'b804d9d9146d00d26314727abafb760b' then
    raise exception 'unreviewed predecessor: private.chapter_role_scope_expired(uuid,text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_scope_member_allowed(text,uuid,uuid,uuid)'::regprocedure)
     is distinct from '1967fbf250af771436e621bfaaad3b24' then
    raise exception 'unreviewed predecessor: private.chapter_scope_member_allowed(text,uuid,uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_scope_recipient_allowed(text,uuid,uuid,uuid)'::regprocedure)
     is distinct from '9e094abc2f6735a3f37f989f86f6ae74' then
    raise exception 'unreviewed predecessor: private.chapter_scope_recipient_allowed(text,uuid,uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.unit_staff_member_capability_allows(text,uuid,text)'::regprocedure)
     is distinct from 'ba6cc16fa4b497d779a006c064108376' then
    raise exception 'unreviewed predecessor: private.unit_staff_member_capability_allows(text,uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.member_scoped_notice_in_audience(uuid,public.member_broadcasts)'::regprocedure)
     is distinct from 'abc3bdef4163cffc59f232dd1515751a' then
    raise exception 'unreviewed predecessor: private.member_scoped_notice_in_audience(uuid,public.member_broadcasts)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.actor_role_covers_member(uuid,text,text,uuid,boolean)'::regprocedure)
     is distinct from '901cb8b61e00889d0bdfc46c70bf004e' then
    raise exception 'unreviewed predecessor: private.actor_role_covers_member(uuid,text,text,uuid,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_record_manageable(text,uuid,uuid)'::regprocedure)
     is distinct from 'ec9573a40815342de8ddfb5933e2c20d' then
    raise exception 'unreviewed predecessor: private.chapter_record_manageable(text,uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_scoped_member_ids(text)'::regprocedure)
     is distinct from '73975ed65c932e556e9e8e423295d74e' then
    raise exception 'unreviewed predecessor: private.chapter_scoped_member_ids(text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_scoped_role_allows(text,text,uuid,boolean)'::regprocedure)
     is distinct from '070267bf1f7ce2cb572ffbd654a25876' then
    raise exception 'unreviewed predecessor: private.chapter_scoped_role_allows(text,text,uuid,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.draft_steward_covers_member(uuid,uuid,text)'::regprocedure)
     is distinct from 'f9e45576fa6a5531c35c5ab8b5502f87' then
    raise exception 'unreviewed predecessor: private.draft_steward_covers_member(uuid,uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_broadcast_read_counts()'::regprocedure)
     is distinct from '03d63d4ec51a9657fb5d0aac34d81335' then
    raise exception 'unreviewed predecessor: public.get_broadcast_read_counts()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_broadcast_read_counts_for(text[])'::regprocedure)
     is distinct from 'cac377e382aafa8ab59b99424aceef94' then
    raise exception 'unreviewed predecessor: public.get_broadcast_read_counts_for(text[])' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_chapter_office_access()'::regprocedure)
     is distinct from 'e4bbede3d321c89bb05ab73f24f4a543' then
    raise exception 'unreviewed predecessor: public.get_chapter_office_access()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.create_task_checkoff_list(uuid,text,uuid[],uuid[],jsonb)'::regprocedure)
     is distinct from 'a4d219c53bd4957b82ce964c99ce5610' then
    raise exception 'unreviewed predecessor: public.create_task_checkoff_list(uuid,text,uuid[],uuid[],jsonb)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.task_checkoff_actor_can_see_member(uuid,text,uuid)'::regprocedure)
     is distinct from '2b13a3624ee60ee0a0979b0aa971bd67' then
    raise exception 'unreviewed predecessor: private.task_checkoff_actor_can_see_member(uuid,text,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_organization_analytics_workspace()'::regprocedure)
     is distinct from '5d3eb37d96873377fd7fe346078bb4a7' then
    raise exception 'unreviewed predecessor: public.get_organization_analytics_workspace()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.steward_reader_covers_member(uuid,uuid)'::regprocedure)
     is distinct from 'f5073eb21b1dd32ee592a886588626ce' then
    raise exception 'unreviewed predecessor: private.steward_reader_covers_member(uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.create_member_mentorship_pair(uuid,uuid,date,uuid)'::regprocedure)
     is distinct from '6a45fac954e154ff93bc95d3c227d7e9' then
    raise exception 'unreviewed predecessor: public.create_member_mentorship_pair(uuid,uuid,date,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.transition_member_mentorship_pair(uuid,text,text,uuid)'::regprocedure)
     is distinct from '052dbdde46345da4f328eb140a5ce690' then
    raise exception 'unreviewed predecessor: public.transition_member_mentorship_pair(uuid,text,text,uuid)' using errcode = '55000';
  end if;
end
$preflight$;

-- A chapter's calendar day now: its own zone, or its organization's (New
-- York's while the switch is held, and for a chapter with no organization).
create or replace function private.chapter_local_day(p_chapter_id text)
returns date
language sql
stable
set search_path = ''
as $function$
  select private.local_day(private.record_time_zone(null, p_chapter_id, null));
$function$;
revoke all on function private.chapter_local_day(text) from public, anon, authenticated, service_role;
comment on function private.chapter_local_day(text) is
  'REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4c: today on the chapter''s own zone (private.record_time_zone), the day a committee window is read on.';

-- private.chapter_member_contact_container_allowed
CREATE OR REPLACE FUNCTION private.chapter_member_contact_container_allowed(p_chapter text, p_unit uuid, p_committee uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (p_unit is not null or p_committee is not null)
    and private.can_read_chapter_contact_record(p_chapter)
    and exists (
      select 1 from private.chapter_role_capabilities capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=capability.role and setting.capability=capability.capability
      where capability.capability='records'
        and capability.role=any(array['steward','coordinator','advisor','admin','vp'])
        and coalesce(setting.enabled,true)
        and private.member_has_chapter_staff_grant(p_chapter,array[capability.role])
        and exists (
          select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) scope
          where scope.user_id=(select auth.uid()) and scope.chapter_id=p_chapter
            and scope.role=capability.role and not scope.legacy_chapter_coverage
            and (
              (p_unit is not null and p_committee is null and scope.unit_id=p_unit
                and private.unit_capability_enabled(p_chapter,p_unit,capability.role,'records'))
              or (p_unit is null and p_committee is not null and scope.committee_id=p_committee
                and exists (select 1 from private.chapter_committees committee
                  where committee.id=p_committee and committee.chapter_id=p_chapter
                    and (committee.starts_on is null or committee.starts_on<=(select private.chapter_local_day(p_chapter)))
                    and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter)))))
            )
        )
    );
$function$;

-- private.chapter_notice_scope_allowed
CREATE OR REPLACE FUNCTION private.chapter_notice_scope_allowed(p_chapter text, p_unit uuid, p_committee uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and not (p_unit is not null and p_committee is not null)
    and exists (
      select 1 from public.chapters chapter
      where chapter.id=p_chapter
        and chapter.organization_id=private.current_member_organization()
        and private.is_organization_member(chapter.organization_id)
        and (p_unit is null or exists (
          select 1 from private.chapter_units unit
          where unit.id=p_unit and unit.chapter_id=p_chapter))
        and (p_committee is null or exists (
          select 1 from private.chapter_committees committee
          where committee.id=p_committee and committee.chapter_id=p_chapter
            and committee.starts_on<=(select private.chapter_local_day(p_chapter))
            and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter)))))
        and (
          private.chapter_access_leadership(p_chapter)
          or (
            private.chapter_office_role_present(p_chapter,'notices')
            and exists (
              select 1 from public.member_role_chapters grant_row
              join private.chapter_role_capabilities capability
                on capability.role=grant_row.role and capability.capability='notices'
              left join private.chapter_role_settings setting
                on setting.chapter_id=grant_row.chapter_id and setting.role=grant_row.role
               and setting.capability='notices'
              where grant_row.user_id=(select auth.uid()) and grant_row.chapter_id=p_chapter
                and coalesce(setting.enabled,true)
                -- #7667: in a unit, that unit's delegated notices switch narrows the role.
                and private.unit_capability_enabled(p_chapter,p_unit,grant_row.role,'notices')
                -- project decision: only steward offices require
                -- a container; an unscoped enabled office keeps Main's reach.
                and (grant_row.role<>'steward' or p_unit is not null or p_committee is not null)
                and (
                  exists (
                    select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) scope
                    where scope.user_id=grant_row.user_id and scope.chapter_id=grant_row.chapter_id
                      and scope.role=grant_row.role
                      and ((p_unit is not null and scope.unit_id=p_unit)
                        or (p_committee is not null and scope.committee_id=p_committee)))
                  or (grant_row.role<>'steward' and not exists (
                    select 1 from private.steward_assignment_scopes((select auth.uid()),p_chapter) scope
                    where scope.user_id=grant_row.user_id and scope.chapter_id=grant_row.chapter_id
                      and scope.role=grant_row.role))
                )
            )
          )
          -- #7664: an organization steward grant reaches only the unit it is
          -- assigned to in this chapter, under the chapter's steward notices
          -- setting, never the whole chapter or organization.
          or (
            p_unit is not null and p_committee is null
            and private.has_organization_role(chapter.organization_id,array['steward'])
            and exists (
              select 1 from private.organization_steward_unit_assignments assignment
              join private.chapter_role_capabilities capability
                on capability.role=assignment.role and capability.capability='notices'
              left join private.chapter_role_settings setting
                on setting.chapter_id=assignment.chapter_id and setting.role=assignment.role
               and setting.capability='notices'
              where assignment.user_id=(select auth.uid()) and assignment.chapter_id=p_chapter
                and assignment.organization_id=chapter.organization_id and assignment.unit_id=p_unit
                and coalesce(setting.enabled,true)
                and private.unit_capability_enabled(p_chapter,p_unit,assignment.role,'notices')
            )
          )
        )
    );
$function$;

-- private.chapter_officer_can_for_scope
CREATE OR REPLACE FUNCTION private.chapter_officer_can_for_scope(p_chapter text, p_capability text, p_unit uuid, p_committee uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(((p_unit is null or (p_committee is null
      and exists(select 1 from private.chapter_units u where u.id=p_unit and u.chapter_id=p_chapter)))
    and (
      (private.chapter_officer_can(p_chapter,p_capability) and (
        p_unit is null or private.has_organization_role(private.current_member_organization(),array['admin'])
        or private.member_has_chapter_role(p_chapter,array['admin','vp'])
        or exists(select 1 from private.chapter_role_capabilities cap
          join public.member_role_chapters r on r.role=cap.role and r.chapter_id=p_chapter and r.user_id=auth.uid()
          where cap.capability=p_capability
            and private.effective_unit_settings(p_chapter,p_unit)->'capabilities'->(cap.role||':'||p_capability)='true'::jsonb
            and not exists(select 1 from private.steward_assignment_scopes(auth.uid(),p_chapter) s where s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role))))
      or (private.chapter_office_role_present(p_chapter,p_capability)
        and exists(select 1 from private.chapter_role_scopes scope
          join private.chapter_role_capabilities cap on cap.role=scope.role and cap.capability=p_capability
          left join private.chapter_role_settings setting on setting.chapter_id=scope.chapter_id and setting.role=cap.role and setting.capability=cap.capability
          where scope.user_id=auth.uid() and scope.chapter_id=p_chapter and coalesce(setting.enabled,true)
            and ((p_unit is not null and scope.unit_id=p_unit
              and private.effective_unit_settings(p_chapter,p_unit)->'capabilities'->(cap.role||':'||p_capability)='true'::jsonb)
              or (p_committee is not null and p_unit is null and scope.committee_id=p_committee and exists(
                select 1 from private.chapter_committees c where c.id=p_committee and c.chapter_id=p_chapter
                  and c.starts_on<=(select private.chapter_local_day(p_chapter)) and (c.ends_on is null or c.ends_on>=(select private.chapter_local_day(p_chapter)))))))))),false);
$function$;

-- private.chapter_office_role_present
CREATE OR REPLACE FUNCTION private.chapter_office_role_present(p_chapter text, p_capability text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.chapter_officer_can(p_chapter,p_capability) or (
    (select auth.uid()) is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and exists(select 1 from public.chapters c
      join public.member_chapter_memberships m on m.chapter_id=c.id and m.user_id=(select auth.uid()) and m.status='active'
      join public.organization_memberships om on om.organization_id=c.organization_id and om.user_id=m.user_id and om.status='active'
      join public.member_role_chapters r on r.user_id=m.user_id and r.chapter_id=m.chapter_id
      join private.chapter_role_scopes scope on scope.user_id=r.user_id and scope.chapter_id=r.chapter_id and scope.role=r.role
      left join private.chapter_committees committee on committee.id=scope.committee_id and committee.chapter_id=scope.chapter_id
      join private.chapter_role_capabilities cap on cap.role=r.role and cap.capability=p_capability
      left join private.chapter_role_settings setting on setting.chapter_id=c.id and setting.role=r.role and setting.capability=cap.capability
      where c.id=p_chapter and c.organization_id=private.current_member_organization()
        and coalesce(setting.enabled,true)
        and (scope.unit_id is not null or (committee.starts_on<=(select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter)))))
        and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor((select auth.uid())))));
$function$;

-- private.chapter_records_member_permissions
CREATE OR REPLACE FUNCTION private.chapter_records_member_permissions(p_chapter text, p_targets uuid[])
 RETURNS TABLE(user_id uuid, allowed boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with chapter_roles as materialized (
    select r.role,
      (private.member_has_chapter_staff_grant(p_chapter, array[r.role])
        or private.chapter_organization_role_allowed(p_chapter,array[r.role])) as broad
    from pg_catalog.unnest(array['steward','coordinator','advisor','admin','vp']) r(role)
  )
  select p_target as user_id, p_target is not null and (select private.mfa_satisfied())
    and (
      ((p_target is not null
    and (select private.mfa_satisfied())
    and exists (
      select 1 from chapter_roles requested
      -- Keep the chapter gate ahead of the per-target check. Ordinary AND
      -- lets the planner try staff_can_see_user for roles that cannot qualify.
      where case
        when requested.broad or (
          requested.role = 'steward'
          and private.organization_steward_scope_allows((select auth.uid()), p_chapter, p_target)
        ) then public.staff_can_see_user(p_target, requested.role)
        else false
      end
    ))
        and private.unit_staff_member_capability_allows(p_chapter, p_target, 'records'))
      or exists (
        select 1 from private.chapter_role_capabilities capability
        left join private.chapter_role_settings setting
          on setting.chapter_id = p_chapter and setting.role = capability.role
         and setting.capability = capability.capability
        where capability.capability = 'records' and coalesce(setting.enabled, true)
          and private.actor_role_covers_member(
            (select auth.uid()), p_chapter, capability.role, p_target, false)
          -- Coverage that comes only through units whose settings turn
          -- records off for this role does not count (#7667).
          and (not exists (select 1 from private.steward_assignment_scopes((select auth.uid()), p_chapter) scope
                where scope.role = capability.role and scope.unit_id is not null and not scope.legacy_chapter_coverage
                  and not private.unit_capability_enabled(p_chapter, scope.unit_id, capability.role, 'records'))
            or exists (select 1 from private.steward_assignment_scopes((select auth.uid()), p_chapter) scope
                where scope.role = capability.role and not scope.legacy_chapter_coverage
                  and ((scope.unit_id is null and exists (select 1 from private.chapter_committees committee
                      join private.chapter_committee_members m on m.committee_id = committee.id and m.chapter_id = committee.chapter_id
                      where committee.id = scope.committee_id and committee.chapter_id = p_chapter and m.user_id = p_target
                        -- fixed-zone: Preserve the predecessor's committee-window rule for row parity.
                        and committee.starts_on <= (select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on >= (select private.chapter_local_day(p_chapter)))))
                    or (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, p_chapter, p_target)
                      and private.unit_capability_enabled(p_chapter, scope.unit_id, capability.role, 'records')))))
      )
    )
  from pg_catalog.unnest(p_targets) targets(p_target);
$function$;

-- private.chapter_role_scope_expired
CREATE OR REPLACE FUNCTION private.chapter_role_scope_expired(p_user uuid, p_chapter text, p_role text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from private.chapter_role_scopes scope
    join private.chapter_committees committee
      on committee.id = scope.committee_id and committee.chapter_id = scope.chapter_id
    where scope.user_id = p_user and scope.chapter_id = p_chapter and scope.role = p_role
      and not (committee.starts_on <= (select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on >= (select private.chapter_local_day(p_chapter))))
  );
$function$;

-- private.chapter_scope_member_allowed
CREATE OR REPLACE FUNCTION private.chapter_scope_member_allowed(p_chapter text, p_unit uuid, p_committee uuid, p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.member_chapter_memberships member
    join public.chapters c on c.id=member.chapter_id and c.organization_id=private.current_member_organization()
    join public.organization_memberships om on om.organization_id=c.organization_id and om.user_id=member.user_id and om.status='active'
    where member.user_id=p_member and member.chapter_id=p_chapter and member.status='active' and (
      (p_unit is null and p_committee is null)
      or private.chapter_unit_has_member(p_unit,p_chapter,p_member)
      or exists(select 1 from private.chapter_committees committee
        join private.chapter_committee_members m on m.committee_id=committee.id and m.chapter_id=committee.chapter_id
        where committee.id=p_committee and committee.chapter_id=p_chapter and m.user_id=p_member
          and committee.starts_on<=(select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter))))));
$function$;

-- private.chapter_scope_recipient_allowed
CREATE OR REPLACE FUNCTION private.chapter_scope_recipient_allowed(p_chapter text, p_unit uuid, p_committee uuid, p_member uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.member_chapter_memberships member
    join public.chapters c on c.id=member.chapter_id
    join public.organizations o on o.id=c.organization_id and o.status='active'
    join public.organization_memberships om on om.organization_id=c.organization_id and om.user_id=member.user_id and om.status='active'
    where member.user_id=p_member and member.chapter_id=p_chapter and member.status='active' and (
      (p_unit is null and p_committee is null)
      or private.chapter_unit_has_member(p_unit,p_chapter,p_member)
      or exists(select 1 from private.chapter_committees committee
        join private.chapter_committee_members m on m.committee_id=committee.id and m.chapter_id=committee.chapter_id
        where committee.id=p_committee and committee.chapter_id=p_chapter and m.user_id=p_member
          and committee.starts_on<=(select private.chapter_local_day(p_chapter)) and (committee.ends_on is null or committee.ends_on>=(select private.chapter_local_day(p_chapter))))));
$function$;

-- private.unit_staff_member_capability_allows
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
          where s.role='steward' and not s.legacy_chapter_coverage));
$function$;

-- private.member_scoped_notice_in_audience
CREATE OR REPLACE FUNCTION private.member_scoped_notice_in_audience(p_user uuid, p_notice public.member_broadcasts)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.member_notice_in_audience(p_user,p_notice.organization_id,p_notice.chapter_id,p_notice.audience_scope)
    and ((p_notice.access_unit_id is null and p_notice.access_committee_id is null)
      or private.chapter_unit_has_member(p_notice.access_unit_id,p_notice.chapter_id,p_user)
      or exists(select 1 from private.chapter_committees c join private.chapter_committee_members m on m.committee_id=c.id and m.chapter_id=c.chapter_id
        where c.id=p_notice.access_committee_id and c.chapter_id=p_notice.chapter_id and m.user_id=p_user and c.starts_on<=(select private.chapter_local_day(p_notice.chapter_id)) and (c.ends_on is null or c.ends_on>=(select private.chapter_local_day(p_notice.chapter_id)))));
$function$;

-- private.actor_role_covers_member
CREATE OR REPLACE FUNCTION private.actor_role_covers_member(p_actor uuid, p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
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
      and (not private.staff_mfa_required(c.organization_id) or private.has_second_factor(p_actor))
      and (p_target is null or (target_org.user_id is not null and target.user_id is not null)) and (
      exists(select 1 from public.organization_role_grants r where r.organization_id=c.organization_id and r.user_id=p_actor and r.role=p_role and (p_role<>'steward' or private.organization_steward_scope_allows(p_actor,c.id,p_target)))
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

-- private.chapter_record_manageable
CREATE OR REPLACE FUNCTION private.chapter_record_manageable(p_chapter text, p_unit uuid, p_committee uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (private.member_has_chapter_role(p_chapter,array['steward','coordinator','advisor','admin','vp'])
      and private.unit_staff_capability_allows(p_chapter,p_unit,'records'))
    or exists (
      select 1 from private.chapter_role_capabilities capability
      left join private.chapter_role_settings setting on setting.chapter_id=p_chapter
        and setting.role=capability.role and setting.capability=capability.capability
      where capability.capability='records'
        and capability.role=any(array['steward','coordinator','advisor','admin','vp'])
        and coalesce(setting.enabled,true)
        and private.member_has_chapter_staff_grant(p_chapter,array[capability.role])
      and (
        (p_unit is null and p_committee is null)
        or exists (
          select 1 from (select * from private.steward_assignment_scopes((select auth.uid()),null) where not legacy_chapter_coverage) scope
          left join private.chapter_committees committee on committee.id = scope.committee_id
          where scope.user_id = (select auth.uid()) and scope.chapter_id = p_chapter
            and scope.role=capability.role
            and (
              (p_unit is not null and p_committee is null and scope.unit_id = p_unit
                and private.unit_capability_enabled(p_chapter,p_unit,capability.role,'records'))
              or (p_unit is null and p_committee is not null and scope.committee_id = p_committee
                and (committee.starts_on is null or committee.starts_on <= private.chapter_local_day(committee.chapter_id))
                and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id)))
            )
        )
      )
    )
    or private.chapter_officer_can_for_scope(p_chapter,'records',p_unit,p_committee);
$function$;

-- private.chapter_scoped_member_ids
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

-- private.chapter_scoped_role_allows
CREATE OR REPLACE FUNCTION private.chapter_scoped_role_allows(p_chapter text, p_role text, p_target uuid, p_grievance boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
    and exists (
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
    );
$function$;

-- private.draft_steward_covers_member
CREATE OR REPLACE FUNCTION private.draft_steward_covers_member(p_steward uuid, p_owner uuid, p_chapter text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.chapters c
    join public.member_chapter_memberships recipient on recipient.chapter_id=c.id and recipient.user_id=p_steward and recipient.status='active'
    join public.member_chapter_memberships owner_member on owner_member.chapter_id=c.id and owner_member.user_id=p_owner and owner_member.status='active'
    join public.organization_memberships recipient_org on recipient_org.organization_id=c.organization_id and recipient_org.user_id=p_steward and recipient_org.status='active'
    join public.organization_memberships owner_org on owner_org.organization_id=c.organization_id and owner_org.user_id=p_owner and owner_org.status='active'
    where c.id=p_chapter and c.organization_id=private.current_member_organization()
      and (private.organization_steward_scope_allows(p_steward,c.id,p_owner)
        or exists(select 1 from public.member_role_chapters r
          left join (select * from private.steward_assignment_scopes(p_steward,null) where not legacy_chapter_coverage) s on s.user_id=r.user_id and s.chapter_id=r.chapter_id and s.role=r.role
          where r.user_id=p_steward and r.chapter_id=c.id and r.role='steward'
            and (s.user_id is null
              or (s.unit_id is not null and private.chapter_unit_has_member(s.unit_id,c.id,p_owner))
              or (s.committee_id is not null and exists(select 1 from private.chapter_committees committee
                join private.chapter_committee_members m on m.committee_id=committee.id and m.chapter_id=committee.chapter_id
                where committee.id=s.committee_id and committee.starts_on<=private.chapter_local_day(committee.chapter_id) and (committee.ends_on is null or committee.ends_on>=private.chapter_local_day(committee.chapter_id)) and m.user_id=p_owner))))));
$function$;

-- public.get_broadcast_read_counts
CREATE OR REPLACE FUNCTION public.get_broadcast_read_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result jsonb;
  publisher_org uuid := private.current_member_organization();
begin
  if (select auth.uid()) is null
     or not (private.member_has_chapter_role(private.current_member_chapter(), array['steward', 'admin', 'vp']) or private.chapter_office_role_present(private.current_member_chapter(),'notices') or exists(select 1 from private.organization_steward_unit_assignments notice_assignment where notice_assignment.user_id=(select auth.uid()) and notice_assignment.chapter_id=private.current_member_chapter() and private.chapter_notice_scope_allowed(private.current_member_chapter(),notice_assignment.unit_id,null))) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if publisher_org is null then
    return '[]'::jsonb;
  end if;

  with candidate as materialized (
    -- Candidates from the selected organization; the audience gate
    -- follows the cached publisher decisions below.
    select b.id, b.published_at, b.chapter_id, b.audience_scope, b.access_unit_id, b.access_committee_id, b.created_by
    from public.member_broadcasts b
    where b.organization_id = publisher_org

  ),
  publisher_scope as materialized (
    -- The chapter publisher checks once per chapter, unit and committee.
    select s.chapter_id, s.access_unit_id, s.access_committee_id,
      private.chapter_notice_scope_allowed(s.chapter_id,s.access_unit_id,s.access_committee_id) as allowed
    from (
      select distinct candidate.chapter_id, candidate.access_unit_id, candidate.access_committee_id
      from candidate
      where candidate.audience_scope = 'chapter'
    ) s
  ),
  organization_publisher as materialized (
    select private.has_organization_role(publisher_org,array['admin','vp']) as allowed
  ),
  readable as materialized (
    -- Membership readers and the author with current publisher authority.
    -- The latter may serve a unit without belonging to its member audience.
    -- Both publisher decisions are cached by distinct scope, never per row.
    select b.* from candidate b
    left join publisher_scope s
      on b.audience_scope='chapter' and s.chapter_id=b.chapter_id
     and s.access_unit_id is not distinct from b.access_unit_id
     and s.access_committee_id is not distinct from b.access_committee_id
    cross join organization_publisher o
    where b.id in (select private.visible_member_broadcast_ids())
       or (b.created_by is not null and b.created_by=(select auth.uid())
         and ((b.audience_scope='chapter' and s.allowed)
           or (b.audience_scope='organization' and o.allowed)))
  ),
  recent as materialized (
    select b.id, b.published_at, b.chapter_id, b.audience_scope, b.access_unit_id, b.access_committee_id
    from readable b
    left join publisher_scope s
      on b.audience_scope = 'chapter'
     and s.chapter_id = b.chapter_id
     and s.access_unit_id is not distinct from b.access_unit_id
     and s.access_committee_id is not distinct from b.access_committee_id
    cross join organization_publisher o
    where (b.audience_scope = 'chapter' and s.allowed) or (b.audience_scope = 'organization' and o.allowed)
    order by b.published_at desc
    limit 20
  ),
  reads as (
    -- Receipts from readers still in the notice's audience: the predicate of
    -- private.member_scoped_notice_in_audience, counted in one pass.
    select b.id, pg_catalog.count(*) as read_count
    from recent b
    join public.member_broadcast_receipts r on r.broadcast_id = b.id
    where exists (
        select 1
        from public.organization_memberships om
        where om.user_id = r.user_id
          and om.organization_id = publisher_org
          and om.status = 'active'
      )
      and (
        b.audience_scope = 'organization'
        or exists (
          select 1
          from public.member_chapter_memberships m
          where m.user_id = r.user_id
            and m.chapter_id = b.chapter_id
            and m.status = 'active'
        )
      )
      and (
        (b.access_unit_id is null and b.access_committee_id is null)
        or (exists (
          select 1
          from private.chapter_unit_members m
          where m.unit_id = b.access_unit_id
            and m.chapter_id = b.chapter_id
            and m.user_id = r.user_id
        ) or exists(select 1 from private.chapter_units default_unit where default_unit.id=b.access_unit_id and default_unit.chapter_id=b.chapter_id and default_unit.is_default and not exists(select 1 from private.chapter_unit_members physical_unit_member where physical_unit_member.chapter_id=b.chapter_id and physical_unit_member.user_id=r.user_id)))
        or exists (
          select 1
          from private.chapter_committees c
          join private.chapter_committee_members m on m.committee_id = c.id and m.chapter_id = c.chapter_id
          where c.id = b.access_committee_id
            and c.chapter_id = b.chapter_id
            and m.user_id = r.user_id
            and c.starts_on <= private.chapter_local_day(c.chapter_id)
            and (c.ends_on is null or c.ends_on >= private.chapter_local_day(c.chapter_id))
        )
      )
    group by b.id
  )
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'broadcastId', recent.id,
      'readCount', coalesce(reads.read_count, 0)
    ) order by recent.published_at desc
  ), '[]'::jsonb)
  into result
  from recent
  left join reads on reads.id = recent.id;

  return result;
end;
$function$;

-- public.get_broadcast_read_counts_for
CREATE OR REPLACE FUNCTION public.get_broadcast_read_counts_for(p_broadcast_ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  result jsonb;
  publisher_org uuid := private.current_member_organization();
begin
  if (select auth.uid()) is null
     or not (private.member_has_chapter_role(private.current_member_chapter(), array['steward', 'admin', 'vp']) or private.chapter_office_role_present(private.current_member_chapter(),'notices') or exists(select 1 from private.organization_steward_unit_assignments notice_assignment where notice_assignment.user_id=(select auth.uid()) and notice_assignment.chapter_id=private.current_member_chapter() and private.chapter_notice_scope_allowed(private.current_member_chapter(),notice_assignment.unit_id,null))) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_broadcast_ids is null
     or pg_catalog.cardinality(p_broadcast_ids) < 1
     or pg_catalog.cardinality(p_broadcast_ids) > 100 then
    raise exception 'between 1 and 100 broadcast ids' using errcode = '22023';
  end if;
  if publisher_org is null then
    return '[]'::jsonb;
  end if;

  with candidate as materialized (
    -- Candidates among the requested ids in the selected organization;
    -- the audience gate follows the cached publisher decisions below.
    select b.id, b.published_at, b.chapter_id, b.audience_scope, b.access_unit_id, b.access_committee_id, b.created_by
    from public.member_broadcasts b
    where b.id = any(p_broadcast_ids)
      and b.organization_id = publisher_org

  ),
  publisher_scope as materialized (
    -- The chapter publisher checks once per chapter, unit and committee.
    select s.chapter_id, s.access_unit_id, s.access_committee_id,
      private.chapter_notice_scope_allowed(s.chapter_id,s.access_unit_id,s.access_committee_id) as allowed
    from (
      select distinct candidate.chapter_id, candidate.access_unit_id, candidate.access_committee_id
      from candidate
      where candidate.audience_scope = 'chapter'
    ) s
  ),
  organization_publisher as materialized (
    select private.has_organization_role(publisher_org,array['admin','vp']) as allowed
  ),
  readable as materialized (
    -- Membership readers and the author with current publisher authority.
    -- The latter may serve a unit without belonging to its member audience.
    -- Both publisher decisions are cached by distinct scope, never per row.
    select b.* from candidate b
    left join publisher_scope s
      on b.audience_scope='chapter' and s.chapter_id=b.chapter_id
     and s.access_unit_id is not distinct from b.access_unit_id
     and s.access_committee_id is not distinct from b.access_committee_id
    cross join organization_publisher o
    where b.id in (select private.visible_member_broadcast_ids())
       or (b.created_by is not null and b.created_by=(select auth.uid())
         and ((b.audience_scope='chapter' and s.allowed)
           or (b.audience_scope='organization' and o.allowed)))
  ),
  asked as materialized (
    select b.id, b.published_at, b.chapter_id, b.audience_scope, b.access_unit_id, b.access_committee_id
    from readable b
    left join publisher_scope s
      on b.audience_scope = 'chapter'
     and s.chapter_id = b.chapter_id
     and s.access_unit_id is not distinct from b.access_unit_id
     and s.access_committee_id is not distinct from b.access_committee_id
    cross join organization_publisher o
    where (b.audience_scope = 'chapter' and s.allowed) or (b.audience_scope = 'organization' and o.allowed)
  ),
  reads as (
    -- Receipts from readers still in the notice's audience: the predicate of
    -- private.member_scoped_notice_in_audience, counted in one pass.
    select b.id, pg_catalog.count(*) as read_count
    from asked b
    join public.member_broadcast_receipts r on r.broadcast_id = b.id
    where exists (
        select 1
        from public.organization_memberships om
        where om.user_id = r.user_id
          and om.organization_id = publisher_org
          and om.status = 'active'
      )
      and (
        b.audience_scope = 'organization'
        or exists (
          select 1
          from public.member_chapter_memberships m
          where m.user_id = r.user_id
            and m.chapter_id = b.chapter_id
            and m.status = 'active'
        )
      )
      and (
        (b.access_unit_id is null and b.access_committee_id is null)
        or (exists (
          select 1
          from private.chapter_unit_members m
          where m.unit_id = b.access_unit_id
            and m.chapter_id = b.chapter_id
            and m.user_id = r.user_id
        ) or exists(select 1 from private.chapter_units default_unit where default_unit.id=b.access_unit_id and default_unit.chapter_id=b.chapter_id and default_unit.is_default and not exists(select 1 from private.chapter_unit_members physical_unit_member where physical_unit_member.chapter_id=b.chapter_id and physical_unit_member.user_id=r.user_id)))
        or exists (
          select 1
          from private.chapter_committees c
          join private.chapter_committee_members m on m.committee_id = c.id and m.chapter_id = c.chapter_id
          where c.id = b.access_committee_id
            and c.chapter_id = b.chapter_id
            and m.user_id = r.user_id
            and c.starts_on <= private.chapter_local_day(c.chapter_id)
            and (c.ends_on is null or c.ends_on >= private.chapter_local_day(c.chapter_id))
        )
      )
    group by b.id
  )
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'broadcastId', b.id,
      'readCount', coalesce(reads.read_count, 0)
    ) order by b.published_at desc
  ), '[]'::jsonb)
  into result
  from asked b
  left join reads on reads.id = b.id;

  return result;
end;
$function$;

-- public.get_chapter_office_access
CREATE OR REPLACE FUNCTION public.get_chapter_office_access()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare chapter text:=private.current_member_chapter();
begin
  if chapter is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then raise exception 'chapter context required' using errcode='42501'; end if;
  return pg_catalog.jsonb_build_object('chapterId',chapter,
    'records',private.chapter_office_role_present(chapter,'records'),
    'documents',private.chapter_office_role_present(chapter,'documents'),
    'notices',(private.chapter_notice_scope_allowed(chapter,null,null) or exists (select 1 from private.steward_assignment_scopes((select auth.uid()),chapter) notice_scope where private.chapter_notice_scope_allowed(chapter,notice_scope.unit_id,notice_scope.committee_id))),
    'unscopedNotices',private.chapter_notice_scope_allowed(chapter,null,null),
    'unscopedRecords',private.chapter_officer_can(chapter,'records'),
    'unscopedDocuments',private.chapter_officer_can(chapter,'documents'),
    'scopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role',s.role,'unitId',s.unit_id,'committeeId',s.committee_id,'name',coalesce(u.name,c.name),
      'records',exists(select 1 from private.chapter_role_capabilities cap where cap.role=s.role and cap.capability='records' and not exists(select 1 from private.chapter_role_settings setting where setting.chapter_id=chapter and setting.role=s.role and setting.capability='records' and not setting.enabled)),
      'notices',exists(select 1 from private.chapter_role_capabilities cap where cap.role=s.role and cap.capability='notices' and not exists(select 1 from private.chapter_role_settings setting where setting.chapter_id=chapter and setting.role=s.role and setting.capability='notices' and not setting.enabled)),
      'documents',exists(select 1 from private.chapter_role_capabilities cap where cap.role=s.role and cap.capability='documents' and not exists(select 1 from private.chapter_role_settings setting where setting.chapter_id=chapter and setting.role=s.role and setting.capability='documents' and not setting.enabled))))
      from private.chapter_role_scopes s left join private.chapter_units u on u.id=s.unit_id left join private.chapter_committees c on c.id=s.committee_id
      where s.user_id=(select auth.uid()) and s.chapter_id=chapter
        and (s.committee_id is null or (c.starts_on<=private.chapter_local_day(c.chapter_id) and (c.ends_on is null or c.ends_on>=private.chapter_local_day(c.chapter_id))))),'[]'::jsonb)
      -- #7664: an organization steward's assigned unit is a notice audience
      -- only; it carries no chapter records or documents office.
      || coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role',a.role,'unitId',a.unit_id,'committeeId',null,'name',u.name,
        'records',false,'notices',private.chapter_notice_scope_allowed(chapter,a.unit_id,null),'documents',false))
      from private.organization_steward_unit_assignments a join private.chapter_units u on u.id=a.unit_id and u.chapter_id=a.chapter_id
      where a.user_id=(select auth.uid()) and a.chapter_id=chapter
        and private.has_organization_role(a.organization_id,array['steward'])),'[]'::jsonb));
end;
$function$;

-- public.create_task_checkoff_list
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

-- private.task_checkoff_actor_can_see_member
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
          ))
        )
    );
$function$;

-- public.get_organization_analytics_workspace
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
        and (
          (l.scope = 'personal' and l.owner_user_id = (select auth.uid()))
          or l.scope in ('chapter', 'organization')
        )
    ), '[]'::jsonb)
  );
end;
end;
$function$;

-- private.steward_reader_covers_member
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

-- public.create_member_mentorship_pair
CREATE OR REPLACE FUNCTION public.create_member_mentorship_pair(p_mentor_user_id uuid, p_mentee_user_id uuid, p_started_on date, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare org uuid := private.member_support_selected_organization(); row_out record;
begin
  if not private.member_support_is_staff(org) then raise exception 'staff role and MFA required' using errcode = '42501'; end if;
  if p_mentor_user_id is null or p_mentee_user_id is null or p_mentor_user_id = p_mentee_user_id then raise exception 'mentor and mentee must be different members' using errcode = '22023'; end if;
  if (select pg_catalog.count(*) from public.organization_memberships m where m.organization_id = org and m.user_id in (p_mentor_user_id, p_mentee_user_id) and m.status = 'active') <> 2 then raise exception 'both participants require active organization membership' using errcode = '22023'; end if;
  insert into public.member_mentorship_pairs (
    id, organization_id, mentor_user_id, mentee_user_id, started_on, created_by
  ) values (p_idempotency_key, org, p_mentor_user_id, p_mentee_user_id, coalesce(p_started_on, (select private.local_day(private.record_time_zone(org, null, null)))), (select auth.uid()))
  on conflict (id) do nothing;
  select id, status, started_on into row_out from public.member_mentorship_pairs
  where id = p_idempotency_key and organization_id = org;
  if row_out.id is null then raise exception 'pair already exists or idempotency key is invalid' using errcode = '22023'; end if;
  perform private.member_support_record_event(p_idempotency_key, org, p_mentee_user_id, 'mentorship_pair', row_out.id, 'created');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'startedOn', row_out.started_on);
exception when unique_violation then
  raise exception 'an active mentorship pair already exists' using errcode = '22023';
end;
end;
$function$;

-- public.transition_member_mentorship_pair
CREATE OR REPLACE FUNCTION public.transition_member_mentorship_pair(p_pair_id uuid, p_status text, p_outcome text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare org uuid := private.member_support_selected_organization(); row_out record;
begin
  if not private.member_support_is_staff(org) then raise exception 'staff role and MFA required' using errcode = '42501'; end if;
  if p_status not in ('active', 'completed', 'cancelled') or pg_catalog.char_length(coalesce(p_outcome, '')) > 2000 then raise exception 'invalid mentorship transition' using errcode = '22023'; end if;
  update public.member_mentorship_pairs set
    status = p_status, outcome = coalesce(p_outcome, ''),
    ended_on = case when p_status = 'active' then null else (select private.local_day(private.record_time_zone(org, null, null))) end,
    updated_at = pg_catalog.now()
  where id = p_pair_id and organization_id = org
  returning id, mentee_user_id, status, ended_on into row_out;
  if row_out.id is null then raise exception 'mentorship pair not found' using errcode = '22023'; end if;
  perform private.member_support_record_event(p_idempotency_key, org, row_out.mentee_user_id, 'mentorship_pair', row_out.id, 'transitioned');
  return pg_catalog.jsonb_build_object('id', row_out.id, 'status', row_out.status, 'endedOn', row_out.ended_on);
end;
end;
$function$;

-- Reviewed call-graph change (account lifecycle inventory): the restated
-- functions keep their receipts, refreshed to the new definitions, and the new
-- day helper, which the committee checks under lifecycle triggers now call,
-- takes its own (a no-op for a function not on the reviewed surface).
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where s.kind = 'function' and s.schema_name in ('public', 'private')
   and pg_catalog.split_part(s.object_name, '(', 1) in ('chapter_local_day',
     'actor_role_covers_member', 'chapter_member_contact_container_allowed', 'chapter_notice_scope_allowed',
     'chapter_officer_can_for_scope', 'chapter_office_role_present', 'chapter_record_manageable',
     'chapter_records_member_permissions', 'chapter_role_scope_expired', 'chapter_scoped_member_ids',
     'chapter_scoped_role_allows', 'chapter_scope_member_allowed', 'chapter_scope_recipient_allowed',
     'draft_steward_covers_member', 'member_scoped_notice_in_audience', 'unit_staff_member_capability_allows',
     'get_broadcast_read_counts', 'get_broadcast_read_counts_for', 'get_chapter_office_access',
     'get_organization_analytics_workspace', 'create_task_checkoff_list', 'task_checkoff_actor_can_see_member',
     'create_member_mentorship_pair', 'transition_member_mentorship_pair', 'steward_reader_covers_member')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

-- Grants restated as they stand (create or replace kept them): signed-in callers only.
revoke all on function public.create_member_mentorship_pair(uuid, uuid, date, uuid) from public, anon, authenticated;
grant execute on function public.create_member_mentorship_pair(uuid, uuid, date, uuid) to authenticated;
revoke all on function public.create_task_checkoff_list(uuid, text, uuid[], uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.create_task_checkoff_list(uuid, text, uuid[], uuid[], jsonb) to authenticated;
revoke all on function public.get_broadcast_read_counts() from public, anon, authenticated;
grant execute on function public.get_broadcast_read_counts() to authenticated;
revoke all on function public.get_broadcast_read_counts_for(text[]) from public, anon, authenticated, service_role;
grant execute on function public.get_broadcast_read_counts_for(text[]) to authenticated, service_role;
revoke all on function public.get_chapter_office_access() from public, anon, authenticated;
grant execute on function public.get_chapter_office_access() to authenticated;
revoke all on function public.get_organization_analytics_workspace() from public, anon, authenticated;
grant execute on function public.get_organization_analytics_workspace() to authenticated;
revoke all on function public.transition_member_mentorship_pair(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.transition_member_mentorship_pair(uuid, text, text, uuid) to authenticated;

commit;
