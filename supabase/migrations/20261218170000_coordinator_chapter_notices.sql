-- #14530. Only a chapter grant can gain this capability. Both publishers
-- continue to authorize the exact audience through the existing scope rule.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $guard$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid=pg_catalog.to_regprocedure('private.chapter_notice_scope_allowed(text,uuid,uuid)'))
      is distinct from '4741d50dbe20fa7a23157c8e98bf09b3'
     or (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid=pg_catalog.to_regprocedure('public.get_chapter_office_access()'))
      is distinct from '7e06afc69513cc648f501d93e60bd1fd'
     or (select pg_catalog.array_agg(role order by role) from private.chapter_role_capabilities
         where capability='notices') is distinct from array['secretary','steward'] then
    raise exception 'unreviewed chapter notice predecessor' using errcode='55000';
  end if;
end;
$guard$;

insert into private.chapter_role_capabilities(role,capability) values ('coordinator','notices');

-- unscopedNotices covers all the caller's offices. A coordinator wearing
-- that hat must not inherit a second office's chapter-wide audience.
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
    'coordinatorUnscopedNotices',private.chapter_notice_scope_allowed(chapter,null,null)
      and exists (
        select 1 from public.member_role_chapters r
        where r.user_id=(select auth.uid()) and r.chapter_id=chapter and r.role='coordinator'
          and not exists (select 1 from private.chapter_role_settings setting
            where setting.chapter_id=r.chapter_id and setting.role=r.role
              and setting.capability='notices' and not setting.enabled)
          and not exists (select 1 from private.chapter_role_scopes s
            where s.chapter_id=r.chapter_id and s.user_id=r.user_id and s.role=r.role)),
    'unscopedRecords',private.chapter_officer_can(chapter,'records'),
    'unscopedDocuments',private.chapter_officer_can(chapter,'documents'),
    'scopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('role',s.role,'unitId',s.unit_id,'committeeId',s.committee_id,'name',coalesce(u.name,c.name),
      'records',exists(select 1 from private.chapter_role_capabilities cap where cap.role=s.role and cap.capability='records' and not exists(select 1 from private.chapter_role_settings setting where setting.chapter_id=chapter and setting.role=s.role and setting.capability='records' and not setting.enabled)),
      'notices',(s.role<>'coordinator' or (
        private.unit_capability_enabled(chapter,s.unit_id,s.role,'notices')
        and private.chapter_notice_scope_allowed(chapter,s.unit_id,s.committee_id)))
        and exists(select 1 from private.chapter_role_capabilities cap where cap.role=s.role and cap.capability='notices' and not exists(select 1 from private.chapter_role_settings setting where setting.chapter_id=chapter and setting.role=s.role and setting.capability='notices' and not setting.enabled)),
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

commit;
