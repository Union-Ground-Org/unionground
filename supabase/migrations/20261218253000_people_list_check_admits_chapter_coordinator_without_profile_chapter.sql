-- BUG-UNIONGROUND-CHAPTER-SCOPED-COORDINATOR-WITHOUT-PROFILE-CHAPTER-PEOPLE-PAGE-REFUSED-20261220
-- (#15044, gate follow-up of #15041), stamp 253000.
--
-- Since 20261218245000 both People checks read the list's organization
-- through private.current_mobile_staff_organization(). The person check
-- (coordinator_people_target_allowed) admits a chapter Coordinator through
-- private.actor_role_covers_member, which reads the role from the grants and
-- chapter role rows. The list check still admitted a chapter Coordinator only
-- through private.member_has_chapter_role, which needs a profile chapter. So a
-- Coordinator whose role is on one chapter, with no chapter on the profile,
-- could open a person on that chapter's People list but not the list itself.
--
-- The list check now also admits the caller when
-- private.actor_role_covers_member(caller, list chapter, 'coordinator', null)
-- holds: the same role rule the person check uses, with no member named.
-- member_has_chapter_role stays, so no one admitted today is refused; the
-- organization comparison stays, so a member of two organizations with no
-- profile chapter is still refused. Nothing else changes.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.coordinator_people_list_allowed(uuid)'::regprocedure))
    is distinct from '726ad744c13928f6a30555217907ea22' then
    raise exception 'unreviewed predecessor: private.coordinator_people_list_allowed';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION private.coordinator_people_list_allowed(p_list uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from private.coordinator_people_lists l
    join public.organizations o on o.id=l.organization_id and o.status='active'
    where l.id=p_list and l.archived_at is null and l.organization_id=private.current_mobile_staff_organization()
      and (private.has_organization_role(l.organization_id,array['coordinator'])
        or private.member_has_chapter_role(l.chapter_id,array['coordinator'])
        or private.actor_role_covers_member((select auth.uid()),l.chapter_id,'coordinator',null,false)
        or private.regional_chapter_covers(l.organization_id,l.chapter_id)));
$function$;

notify pgrst, 'reload schema';
commit;
