-- BUG-UNIONGROUND-ADMIN-TWO-STEP-STATUS-SHOWS-CHALLENGE-DATE-20261126 (#10227)
-- Keep the existing verifiedAt response field. Auth challenge verification can
-- advance updated_at, so the roster uses the first verified TOTP creation time.
-- CREATE OR REPLACE preserves the existing function owner and grants.

begin;

create or replace function public.get_admin_mfa_status()
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  org_admin boolean := private.has_organization_role(caller_org, array['admin']);
begin
  if caller is null or caller_org is null or caller_chapter is null
     or not (org_admin or private.member_has_chapter_role(caller_chapter, array['admin'])) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'staff', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', s.user_id,
        'fullName', s.full_name,
        'initials', s.initials,
        'roles', s.roles,
        'totpVerified', s.totp_verified,
        'verifiedAt', s.verified_at,
        'otherFactors', s.other_factors
      ) order by s.totp_verified, s.full_name, s.user_id)
      from (
        select p.id as user_id, p.full_name, p.initials,
          private.organization_member_roles(
            p.id, caller_org, case when org_admin then null else caller_chapter end
          ) as roles,
          exists (
            select 1 from auth.mfa_factors f
            where f.user_id = p.id and f.status = 'verified' and f.factor_type = 'totp'
          ) as totp_verified,
          (
            select pg_catalog.min(f.created_at) from auth.mfa_factors f
            where f.user_id = p.id and f.status = 'verified' and f.factor_type = 'totp'
          ) as verified_at,
          (
            select pg_catalog.count(*) from auth.mfa_factors f
            where f.user_id = p.id and f.status = 'verified' and f.factor_type <> 'totp'
          )::integer as other_factors
        from public.member_profiles p
        join public.organization_memberships om
          on om.user_id = p.id
         and om.organization_id = caller_org
         and om.status = 'active'
        where exists (
          select 1
          from public.member_chapter_memberships cm
          join public.chapters c
            on c.id = cm.chapter_id and c.organization_id = caller_org
          where cm.user_id = p.id and cm.status = 'active'
            and (org_admin or c.id = caller_chapter)
        )
          and private.organization_member_roles(
            p.id, caller_org, case when org_admin then null else caller_chapter end
          ) <> '[]'::jsonb
      ) s
    ), '[]'::jsonb),
    'enrolledMembers', (
      select pg_catalog.count(distinct f.user_id)
      from auth.mfa_factors f
      join public.organization_memberships om
        on om.user_id = f.user_id
       and om.organization_id = caller_org
       and om.status = 'active'
      where f.status = 'verified' and f.factor_type = 'totp'
        and exists (
          select 1
          from public.member_chapter_memberships cm
          join public.chapters c
            on c.id = cm.chapter_id and c.organization_id = caller_org
          where cm.user_id = f.user_id and cm.status = 'active'
            and (org_admin or c.id = caller_chapter)
        )
    )
  );
end;
$function$;

commit;
