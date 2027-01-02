-- #14371, choice 6A. Authorize the exact selection after sealed downloads.
-- Only the pseudonymous receipt persists; no evidence in staff audit feeds.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, sort_order, category,
   member_visible, organization_editable, release_at)
values ('features.rights.evidence_pack', 'boolean', 'Evidence pack',
  'Members can export selected Pay and proof entries as a PDF timeline with their files in one ZIP.',
  'true', 2410, 'guidance_onboarding', true, true, 'infinity');

alter table private.member_account_lifecycle_audit
  drop constraint member_account_lifecycle_audit_event_type_check,
  add constraint member_account_lifecycle_audit_event_type_check check (event_type in (
    'export_generated', 'deletion_authorized', 'deletion_claimed',
    'deletion_completed', 'deletion_failed', 'evidence_pack_generated'));

create function public.export_my_evidence_pack(p_entry_ids uuid[], p_file_ids uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  entries jsonb;
  files uuid[];
  maker text;
  organization_name text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.current_member_organization();
  if org is null or private.organization_feature_enabled(org, 'features.rights.pay_and_proof_log') is not true
      or private.organization_feature_enabled(org, 'features.rights.evidence_pack') is not true then
    raise exception 'evidence pack off' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_entry_ids), 0) not between 1 and 100
      or p_file_ids is null or cardinality(p_file_ids) > 1000
      or cardinality(p_entry_ids) <> (select count(distinct id) from unnest(p_entry_ids) id) then
    raise exception 'invalid evidence selection' using errcode = '22023';
  end if;

  select jsonb_agg(private.member_evidence_log_entry_json(e)
    - array['attachedCase','attachedCaseId','attachedAt','sharedWithSteward','sharedAt']
    order by e.recorded_at, e.id)
    into entries
    from public.member_evidence_log_entries e
    where e.id = any(p_entry_ids) and e.user_id = caller
      and e.organization_id = org and e.archived_at is null;
  if coalesce(jsonb_array_length(entries), 0) <> cardinality(p_entry_ids) then
    raise exception 'evidence selection unavailable' using errcode = '42501';
  end if;

  -- Compare the exact confirmed set, including multiplicity. A file added or
  -- removed since selection requires another look at the log before export.
  files := array(select (f->>'id')::uuid from jsonb_array_elements(entries) e
    cross join lateral jsonb_array_elements(e->'files') f order by 1);
  if files <> array(select unnest(p_file_ids) order by 1)
      or cardinality(files) <> (select count(*) from public.member_evidence_log_files f
        where f.id = any(files) and f.user_id = caller and f.organization_id = org
          and f.entry_id = any(p_entry_ids) and f.confirmed_at is not null
          and f.removal_requested_at is null and f.cleanup_requested_at is null) then
    raise exception 'evidence selection unavailable' using errcode = '42501';
  end if;
  select p.full_name, o.name into strict maker, organization_name
    from public.member_profiles p cross join public.organizations o
    where p.id = caller and o.id = org;

  insert into private.member_account_lifecycle_audit (subject_hash, event_type, record_count)
    values (private.member_lifecycle_subject_hash(caller), 'evidence_pack_generated', cardinality(p_entry_ids));
  return jsonb_build_object('entries', entries, 'maker', maker, 'organization', organization_name,
    'timeZone', private.person_time_zone(caller), 'generatedAt', statement_timestamp());
end;
end;
$function$;
revoke all on function public.export_my_evidence_pack(uuid[], uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.export_my_evidence_pack(uuid[], uuid[]) to authenticated;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'public'
  and split_part(s.object_name, '(', 1) = 'export_my_evidence_pack'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;
commit;
