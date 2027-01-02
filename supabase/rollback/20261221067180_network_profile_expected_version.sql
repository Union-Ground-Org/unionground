-- Rollback for supabase/migrations/20261221067180_network_profile_expected_version.sql (#16269).
-- Restores the 5-argument public.upsert_organization_network_profile from 20261202234440
-- and restores its account_lifecycle_trigger_review entry. No row changes.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  if (select pg_catalog.md5(p.prosrc)
      from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.upsert_organization_network_profile(text,text,text,text,uuid,timestamptz)'))
      is distinct from 'ef9ce67141103a0b151f6ef76da274bc' then
    raise exception 'not the definition this migration installed: public.upsert_organization_network_profile(text,text,text,text,uuid,timestamptz)' using errcode = '55000',
      hint = 'Roll back the later migration that changed it first, newest first.';
  end if;
end;
$guard$;

drop function public.upsert_organization_network_profile(text,text,text,text,uuid,timestamptz);

CREATE OR REPLACE FUNCTION public.upsert_organization_network_profile(p_display_name text, p_summary text DEFAULT ''::text, p_visibility text DEFAULT 'private'::text, p_contact_mode text DEFAULT 'disabled'::text, p_parent_organization_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  before_state jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if caller is null or organization is null
    or not private.has_organization_role(organization, array['coordinator','admin','vp']) then
    raise exception 'organization directory role required' using errcode = '42501';
  end if;
  if p_parent_organization_id is not null and not exists (
    select 1
    from public.organization_network_permission_grants permission
    join public.organization_coordination_records network
      on network.id = permission.network_record_id
    join public.organization_coordination_organization_participants parent_participant
      on parent_participant.record_id = network.id
      and parent_participant.organization_id = p_parent_organization_id
      and parent_participant.status = 'active'
    join public.organization_coordination_organization_participants child_participant
      on child_participant.record_id = network.id
      and child_participant.organization_id = organization
      and child_participant.status = 'active'
    where permission.grantor_organization_id = p_parent_organization_id
      and permission.grantee_organization_id = organization
      and permission.capability = 'oversight'
      and permission.status = 'active'
      and network.kind = 'network_link' and network.status = 'active'
  ) then
    raise exception 'accepted parent oversight grant required' using errcode = '42501';
  end if;
  before_state := private.learning_membership_state('public.organization_network_directory_profiles', organization::text);
  insert into public.organization_network_directory_profiles (
    organization_id, display_name, summary, visibility, contact_mode,
    parent_organization_id, updated_by
  ) values (
    organization, pg_catalog.btrim(p_display_name), coalesce(p_summary, ''),
    p_visibility, p_contact_mode, p_parent_organization_id, caller
  ) on conflict (organization_id) do update
    set display_name = excluded.display_name,
        summary = excluded.summary,
        visibility = excluded.visibility,
        contact_mode = excluded.contact_mode,
        parent_organization_id = excluded.parent_organization_id,
        updated_by = caller,
        updated_at = pg_catalog.clock_timestamp();
  perform private.learning_membership_journal('network_profile_change', 'public.organization_network_directory_profiles', organization::text, before_state);
  return pg_catalog.jsonb_build_object(
    'saved', true, 'organizationId', organization,
    'visibility', p_visibility, 'contactMode', p_contact_mode,
    'parentOrganizationId', p_parent_organization_id
  );
end;
end;
$function$;

revoke all on function public.upsert_organization_network_profile(text,text,text,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.upsert_organization_network_profile(text,text,text,text,uuid) to authenticated;

delete from private.account_lifecycle_trigger_review
where kind = 'function'
  and schema_name = 'public'
  and table_name = ''
  and object_name = 'upsert_organization_network_profile(p_display_name text, p_summary text, p_visibility text, p_contact_mode text, p_parent_organization_id uuid, p_expected_updated_at timestamp with time zone)';

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where surface.kind = 'function'
  and surface.schema_name = 'public'
  and surface.table_name = ''
  and pg_catalog.split_part(surface.object_name, '(', 1) = 'upsert_organization_network_profile'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$lifecycle$;

notify pgrst, 'reload schema';
commit;
