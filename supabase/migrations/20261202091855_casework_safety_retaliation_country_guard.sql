-- #9498: Federal OSHA and Massachusetts DLS are US-only safety-retaliation
-- routes. After #9493 adds the organization country, return the existing
-- unknown result for countries without a supported route. This slice does
-- not change stored dates or the separate ULP calculation.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create or replace function private.casework_safety_retaliation_route(p_organization_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when not exists (
      select 1 from public.organizations as o
      where o.id = p_organization_id and o.country = 'US'
    ) then 'unknown'
    when s.sector = 'private' then 'osha_11c'
    when s.sector = 'public' and s.jurisdiction = 'MA' then 'ma_dls'
    else 'unknown'
  end
  from (
    select private.organization_setting_text(p_organization_id, 'limits.casework.employer_sector') as sector,
      private.organization_setting_text(p_organization_id, 'limits.casework.ulp_jurisdiction') as jurisdiction
  ) s;
$function$;

revoke all on function private.casework_safety_retaliation_route(uuid) from public, anon, authenticated, service_role;

comment on function private.casework_safety_retaliation_route(uuid) is
  'Returns osha_11c for US private employers, ma_dls for US public employers with Massachusetts jurisdiction, and unknown otherwise. No direct client execute grant.';

commit;
