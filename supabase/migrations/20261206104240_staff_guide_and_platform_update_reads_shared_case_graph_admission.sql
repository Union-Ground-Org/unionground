-- Staff guide and platform update reads shared case graph admission.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_staff_onboarding_guide()', '897fb82a202d133eb1694c5e6f8bef02'),
    ('public.platform_announcement_request(uuid,text,jsonb)', '2d22fd0433f0388519512bab53cedb30'),
    ('public.get_knowledge_file_storage_target(uuid,uuid,text)', 'ac2657540be8abe0305a4aaa9ca9dc4e')
  ) as checked(signature, hash) loop
    if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

-- public.get_staff_onboarding_guide(): from 20261206104020_member_staff_rpcs_and_private_helpers_refuse_before_case_graph_gate.sql; only its gate line changes.
create or replace function public.get_staff_onboarding_guide()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
  roles jsonb;
  units jsonb;
begin
  if ((select auth.uid())) is null then
    raise exception 'authenticated session required' using errcode = '42501';
  end if;
  -- Case-graph gate first, like every reader and writer of an identity-linked table.
  perform private.lock_case_graph_read();
  caller := (select auth.uid());
  if caller is null then
    raise exception 'authenticated session required' using errcode = '42501';
  end if;
  -- Without two-step sign-in the caller learns nothing, not even their roles.
  if not private.mfa_satisfied() then
    return pg_catalog.jsonb_build_object('state', 'hidden');
  end if;
  roles := private.staff_onboarding_roles();
  org := private.current_mobile_staff_organization();
  if org is null or pg_catalog.jsonb_array_length(roles) = 0 then
    return pg_catalog.jsonb_build_object('state', 'hidden');
  end if;
  if not private.organization_feature_enabled(org, 'features.guidance_onboarding.feature_guides') then
    return pg_catalog.jsonb_build_object('state', 'off', 'organizationId', org);
  end if;
  -- The selected chapter's unit setup, for its lead only (absent otherwise).
  units := private.staff_onboarding_chapter_units(org, roles);
  return pg_catalog.jsonb_build_object(
    'state', 'active',
    'organizationId', org,
    'roles', roles,
    'steps', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'stepId', p.step_id,
        'seenAt', p.seen_at,
        'gotAt', p.got_at,
        'reopenedAt', p.reopened_at,
        'completedAt', p.completed_at
      ) order by p.step_id)
      from private.staff_onboarding_progress p
      where p.organization_id = org and p.user_id = caller
    ), '[]'::jsonb)
  ) || case when units is null then '{}'::jsonb else pg_catalog.jsonb_build_object('chapterUnits', units) end;
end;
$function$;

-- public.platform_announcement_request(uuid,text,jsonb): from 20261206104020_member_staff_rpcs_and_private_helpers_refuse_before_case_graph_gate.sql; only its gate line changes, into the read-or-write choice.
create or replace function public.platform_announcement_request(p_organization_id uuid,p_action text,p_args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare org uuid; platform_action boolean; containment boolean; admin_action boolean;
begin
 if p_action is null or p_args is null or jsonb_typeof(p_args)<>'object' then
  raise exception 'platform updates unavailable' using errcode='42501';
 end if;
 if p_action in ('list_my_platform_announcements','get_platform_announcement_follow_settings',
  'get_platform_announcement_publisher_workspace','list_platform_follow_status') then
  perform private.lock_case_graph_read();
 else
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
 end if;
 platform_action:=p_action in ('get_platform_announcement_publisher_workspace','list_platform_follow_status',
  'save_platform_announcement_draft','review_platform_announcement','publish_platform_announcement','withdraw_platform_announcement');
 containment:=p_action in ('get_platform_announcement_follow_settings','get_platform_announcement_publisher_workspace','list_platform_follow_status','withdraw_platform_announcement','set_my_platform_announcement_preference','hide_organization_platform_announcement')
  or (p_action='set_platform_announcement_follow' and not coalesce((p_args->>'p_enabled')::boolean,true));
 admin_action:=p_action in ('get_platform_announcement_follow_settings','set_platform_announcement_follow','hide_organization_platform_announcement');
 org:=private.platform_announcement_context(platform_action,admin_action,containment);
 if org is distinct from p_organization_id then raise exception 'platform updates unavailable' using errcode='42501'; end if;
 case p_action
 when 'list_my_platform_announcements' then return public.list_my_platform_announcements(p_args->>'p_locale',(p_args->>'p_before')::timestamptz,(p_args->>'p_before_id')::uuid,coalesce((p_args->>'p_limit')::integer,20));
 when 'get_platform_announcement_follow_settings' then return public.get_platform_announcement_follow_settings();
 when 'set_platform_announcement_follow' then return public.set_platform_announcement_follow((p_args->>'p_enabled')::boolean,(p_args->>'p_expected_generation')::bigint,p_args->>'p_consent_version');
 when 'set_my_platform_announcement_preference' then return public.set_my_platform_announcement_preference((p_args->>'p_hidden')::boolean);
 when 'get_platform_announcement_publisher_workspace' then return public.get_platform_announcement_publisher_workspace(coalesce((p_args->>'p_limit')::integer,20),(p_args->>'p_after_id')::uuid,(p_args->>'p_audit_before')::bigint);
 when 'list_platform_follow_status' then return public.list_platform_follow_status((p_args->>'p_after')::uuid,coalesce((p_args->>'p_limit')::integer,20));
 when 'save_platform_announcement_draft' then return public.save_platform_announcement_draft((p_args->>'p_id')::uuid,(p_args->>'p_expected_revision')::integer,p_args->>'p_title_en',p_args->>'p_title_es',p_args->>'p_body_en',p_args->>'p_body_es',(p_args->>'p_expires_at')::timestamptz,(p_args->>'p_supersedes_id')::uuid);
 when 'review_platform_announcement' then return public.review_platform_announcement((p_args->>'p_id')::uuid,(p_args->>'p_expected_revision')::integer);
 when 'publish_platform_announcement' then return public.publish_platform_announcement((p_args->>'p_id')::uuid,(p_args->>'p_expected_revision')::integer);
 when 'withdraw_platform_announcement' then return public.withdraw_platform_announcement((p_args->>'p_id')::uuid,(p_args->>'p_expected_revision')::integer);
 when 'hide_organization_platform_announcement' then perform public.hide_organization_platform_announcement((p_args->>'p_id')::uuid);return '{}'::jsonb;
 else raise exception 'platform updates unavailable' using errcode='42501';
 end case;
end;
$function$;

-- public.get_knowledge_file_storage_target(uuid,uuid,text): from 20261206104160_compass_reads_shared_case_graph_admission.sql; only its gate line changes, into the upload-or-download choice.
create or replace function public.get_knowledge_file_storage_target(p_file_id uuid, p_storage_handle uuid, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- An upload target only reads. A download records its audit row through
  -- helpers that take the exclusive gate, so it is ordered as a writer.
  if p_mode = 'upload' then
    perform private.lock_case_graph_read();
  else
    perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  end if;

declare
  org uuid := private.mi1_w2_selected_organization();
  file public.organization_knowledge_files%rowtype;
begin
  if not private.mfa_satisfied() or p_mode not in ('upload', 'steward_download', 'catalog_download') then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into file from public.organization_knowledge_files source
  where source.id = p_file_id and source.organization_id = org;
  if not found or file.storage_handle is distinct from p_storage_handle then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_mode = 'upload' then
    if file.created_by is distinct from (select auth.uid())
       or file.review_status <> 'pending_scan' then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  elsif p_mode = 'steward_download' then
    if not private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    perform private.mi1_w2_download_knowledge_file(file.id, false);
  else
    perform private.mi1_w2_download_knowledge_file(file.id, true);
  end if;
  if file.storage_kind is distinct from 'organization_storage' then
    raise exception 'file is not stored here' using errcode = '22023', detail = 'knowledge_file_external_unsupported';
  end if;
  return pg_catalog.jsonb_build_object(
    'fileId', file.id,
    'bucketId', 'organization-knowledge',
    'objectName', file.storage_path,
    'fileName', file.file_name,
    'mimeType', file.mime_type,
    'storageHandle', file.storage_handle
  );
end;
end;
$function$;

comment on function public.list_public_interest_leads(uuid) is
  'Coordinator/admin/vp read of the selected organization''s public-interest leads (newest 500). Requires MFA and the expected-organization guard, takes the shared read admission private.lock_case_graph_read(), and writes one durable public_interest_leads_read audit event per successful read through private.mi1_write_tenant_audit.';

comment on function public.get_organization_retention_engine() is
  'Organization admin (MFA) view of the retention engine. Takes the shared read admission private.lock_case_graph_read() and writes nothing. Do not call a retention writer later in the same transaction: the writer''s lifecycle gate cannot upgrade a shared admission while another reader is open (40001). Run the writer first or in its own transaction.';

-- Refresh only the reviewed hashes of the functions changed here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and schema_name='public'
  and pg_catalog.split_part(object_name,'(',1) in ('get_staff_onboarding_guide','platform_announcement_request','get_knowledge_file_storage_target')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
do $inventory$
begin
  if exists(select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
notify pgrst, 'reload schema';
commit;
