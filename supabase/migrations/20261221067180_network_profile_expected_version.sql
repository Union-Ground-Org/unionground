-- BUG-UNIONGROUND-NETWORK-PROFILE-SAVE-REPLACES-A-NEWER-ONE-20261224 (#16269):
-- public.upsert_organization_network_profile now checks the profile version
-- (updated_at) the form loaded before overwriting an existing directory profile.
--
-- - First profile (no row yet): p_expected_updated_at NULL inserts as before;
--   sending a non-null version when no row exists is refused (23000).
-- - Existing row matching p_expected_updated_at: updates and advances
--   updated_at strictly past the stored value, returning the new updatedAt.
-- - Retried save whose answer was lost: when the caller themselves wrote the
--   current row with the exact same normalized fields, acknowledge it without
--   calling it somebody else's change.
-- - Stale or versionless overwrite of an existing row: refused with errcode
--   23000 ('network profile changed since load') and nothing is written.
--
-- Only this function and its account-lifecycle review entry change.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc)
      from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.upsert_organization_network_profile(text,text,text,text,uuid)'))
      is distinct from '9aeba63cb7933a9e4987915deb017f2e' then
    raise exception 'unreviewed predecessor: public.upsert_organization_network_profile(text,text,text,text,uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

drop function public.upsert_organization_network_profile(text,text,text,text,uuid);

create function public.upsert_organization_network_profile(
  p_display_name text,
  p_summary text default ''::text,
  p_visibility text default 'private'::text,
  p_contact_mode text default 'disabled'::text,
  p_parent_organization_id uuid default null::uuid,
  p_expected_updated_at timestamptz default null::timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  organization uuid := private.current_mobile_staff_organization();
  v_display_name text := pg_catalog.btrim(p_display_name);
  v_summary text := coalesce(p_summary, '');
  existing public.organization_network_directory_profiles%rowtype;
  saved public.organization_network_directory_profiles%rowtype;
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

  select profile.* into existing
  from public.organization_network_directory_profiles profile
  where profile.organization_id = organization
  for update;

  if not found then
    if p_expected_updated_at is not null then
      raise exception 'network profile changed since load' using errcode = '23000';
    end if;
    before_state := private.learning_membership_state('public.organization_network_directory_profiles', organization::text);
    insert into public.organization_network_directory_profiles (
      organization_id, display_name, summary, visibility, contact_mode,
      parent_organization_id, updated_by
    ) values (
      organization, v_display_name, v_summary,
      p_visibility, p_contact_mode, p_parent_organization_id, caller
    ) on conflict (organization_id) do nothing
    returning * into saved;
    if found then
      perform private.learning_membership_journal('network_profile_change', 'public.organization_network_directory_profiles', organization::text, before_state);
      return pg_catalog.jsonb_build_object(
        'saved', true, 'organizationId', organization,
        'visibility', saved.visibility, 'contactMode', saved.contact_mode,
        'parentOrganizationId', saved.parent_organization_id,
        'updatedAt', saved.updated_at
      );
    end if;
    select profile.* into existing
    from public.organization_network_directory_profiles profile
    where profile.organization_id = organization
    for update;
  end if;

  if p_expected_updated_at is not null and existing.updated_at = p_expected_updated_at then
    before_state := private.learning_membership_state('public.organization_network_directory_profiles', organization::text);
    update public.organization_network_directory_profiles
    set display_name = v_display_name,
        summary = v_summary,
        visibility = p_visibility,
        contact_mode = p_contact_mode,
        parent_organization_id = p_parent_organization_id,
        updated_by = caller,
        updated_at = greatest(pg_catalog.clock_timestamp(), existing.updated_at + interval '1 microsecond')
    where organization_id = organization
    returning * into saved;
    perform private.learning_membership_journal('network_profile_change', 'public.organization_network_directory_profiles', organization::text, before_state);
    return pg_catalog.jsonb_build_object(
      'saved', true, 'organizationId', organization,
      'visibility', saved.visibility, 'contactMode', saved.contact_mode,
      'parentOrganizationId', saved.parent_organization_id,
      'updatedAt', saved.updated_at
    );
  end if;

  if existing.updated_by = caller
    and existing.display_name = v_display_name
    and existing.summary = v_summary
    and existing.visibility = p_visibility
    and existing.contact_mode = p_contact_mode
    and existing.parent_organization_id is not distinct from p_parent_organization_id then
    return pg_catalog.jsonb_build_object(
      'saved', true, 'organizationId', organization,
      'visibility', existing.visibility, 'contactMode', existing.contact_mode,
      'parentOrganizationId', existing.parent_organization_id,
      'updatedAt', existing.updated_at
    );
  end if;

  raise exception 'network profile changed since load' using errcode = '23000';
end;
end;
$function$;

revoke all on function public.upsert_organization_network_profile(text,text,text,text,uuid,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.upsert_organization_network_profile(text,text,text,text,uuid,timestamptz) to authenticated;

delete from private.account_lifecycle_trigger_review
where kind = 'function'
  and schema_name = 'public'
  and table_name = ''
  and object_name = 'upsert_organization_network_profile(p_display_name text, p_summary text, p_visibility text, p_contact_mode text, p_parent_organization_id uuid)';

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
