-- #9507: members can read the office and contract term for their organization.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.current_member_organization()'::regprocedure) is distinct from '5c41850435c98124d05efcd3e8562368' then
    raise exception 'unreviewed member organization selector' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.current_mobile_staff_organization()'::regprocedure) is distinct from '34858f2d59905e66aaf7c8570621635f' then
    raise exception 'unreviewed staff organization selector' using errcode = '55000';
  end if;
end;
$preflight$;

create function public.get_member_organization_local_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_org uuid;
  admin_org uuid;
begin
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  caller_org := private.current_member_organization();
  if caller_org is null then
    admin_org := private.current_mobile_staff_organization();
    if private.has_organization_role(admin_org, array['admin']) then
      caller_org := admin_org;
    end if;
  end if;
  if caller_org is null or not private.is_organization_member(caller_org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;

  return (
    select pg_catalog.jsonb_build_object(
      'organizationId', profile.organization_id,
      'officeAddress', profile.office_address,
      'officePhone', profile.phone,
      'officeHours', profile.office_hours,
      'contractStartsOn', profile.contract_starts_on,
      'contractEndsOn', profile.contract_ends_on
    )
    from private.organization_local_profiles profile
    where profile.organization_id = caller_org
      and pg_catalog.num_nonnulls(profile.office_address, profile.phone, profile.office_hours,
        profile.contract_starts_on, profile.contract_ends_on) > 0
  );
end;
$function$;

revoke all on function public.get_member_organization_local_profile()
from public, anon, authenticated, service_role;
grant execute on function public.get_member_organization_local_profile() to authenticated;

comment on function public.get_member_organization_local_profile() is
  '#9507: active, full-session member read of organization office details and contract dates. No organization argument or write access.';

commit;
