-- Organization reads shared case graph admission.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.get_organization_retention_engine()', '083cca5cd6dd45b37859571acb896600'),
    ('public.list_public_interest_leads(uuid)', '0fa9458d11bcdeedaa979c8a3a3bca20')
  ) as checked(signature, hash) loop
    if pg_catalog.md5((select p.prosrc from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(previous.signature)))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

create function private.assert_retention_admin_read(p_organization_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare caller uuid := (select auth.uid());
begin
  if not private.lifecycle_read_admitted() then
    raise exception 'retention read requires the shared read admission' using errcode = '55000';
  end if;
  if caller is null
     or p_organization_id is null
     or p_organization_id is distinct from private.current_member_organization()
     or not private.mfa_satisfied()
     or not private.has_organization_role(p_organization_id, array['admin']) then
    raise exception 'organization admin with MFA required' using errcode = '42501';
  end if;

  perform 1
  from public.organization_role_grants g
  where g.organization_id = p_organization_id
    and g.user_id = caller
    and g.role = 'admin'
  for key share;
  if not found then
    raise exception 'organization admin role changed' using errcode = '42501';
  end if;
  return caller;
end;
$function$;
revoke all on function private.assert_retention_admin_read(uuid)
  from public, anon, authenticated, service_role;
comment on function private.assert_retention_admin_read(uuid) is
  'the retention view''s caller check, the same checks, refusals and admin-grant pin as private.assert_retention_admin() without the message-lifecycle gate; runs only inside private.lock_case_graph_read().';

-- public.get_organization_retention_engine(): from 20261003050000_automation_minutes_exports_retention_sources.sql; the gate line changes, and the caller check calls private.assert_retention_admin_read(org).
create or replace function public.get_organization_retention_engine()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  org uuid;
  caller uuid;
  result jsonb;
begin
  perform private.lock_case_graph_read();
  org := private.current_member_organization();
  caller := private.assert_retention_admin_read(org);

  with catalog(data_class) as (values
    ('organization_page_views'::text),
    ('organization_engagement_events'),
    ('integration_job_history'),
    ('public_event_rsvps'),
    ('deleted_chapter_tasks'),
    ('member_message_bodies'),
    ('casework_record_versions'),
    ('member_notifications'),
    ('ai_assistant_conversations'),
    ('ai_usage_counters')
  ), policy_rows as (
    select
      c.data_class,
      private.retention_data_class_config(c.data_class) as config,
      p.retention_days,
      p.execution_enabled,
      p.updated_at
    from catalog c
    left join public.organization_retention_policies p
      on p.organization_id = org
     and p.data_class = c.data_class
  )
  select pg_catalog.jsonb_build_object(
    'organizationId', org,
    'schedulerConfigured', private.retention_scheduler_configured(),
    'policies', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'dataClass', p.data_class,
        'label', p.config ->> 'label',
        'description', p.config ->> 'description',
        'minimumDays', (p.config ->> 'minimumDays')::integer,
        'maximumDays', (p.config ->> 'maximumDays')::integer,
        'defaultDays', (p.config ->> 'defaultDays')::integer,
        'retentionDays', coalesce(p.retention_days, (p.config ->> 'defaultDays')::integer),
        'configured', p.retention_days is not null,
        'defaultExecutionEnabled', coalesce((p.config ->> 'defaultExecution')::boolean, false),
        'executionEnabled', coalesce(p.execution_enabled, (p.config ->> 'defaultExecution')::boolean, false),
        'updatedAt', p.updated_at
      ) order by p.data_class)
      from policy_rows p
    ), '[]'::jsonb),
    'runs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', r.id,
        'dataClass', r.data_class,
        'retentionDays', r.retention_days,
        'mode', r.mode,
        'status', r.status,
        'eligibleCount', r.eligible_count,
        'deletedCount', r.deleted_count,
        'remainingCount', r.remaining_count,
        'requestedBy', r.requested_by,
        'authorizedBy', r.authorized_by,
        'authorizationExpiresAt', r.authorization_expires_at,
        'createdAt', r.created_at,
        'completedAt', r.completed_at,
        'failureCode', r.failure_code,
        'confirmationPhrase', case when r.status = 'previewed'
          then 'AUTHORIZE ' || r.data_class else null end
      ) order by r.created_at desc, r.id desc)
      from (
        select history.*
        from public.organization_retention_runs history
        where history.organization_id = org
        order by history.created_at desc, history.id desc
        limit 25
      ) r
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$function$;

-- public.list_public_interest_leads(uuid): from 20260924100200_public_interest_lead_tenant_scoped_reads.sql; only the gate line changes.
create or replace function public.list_public_interest_leads(p_expected_organization_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  leads jsonb;
  total integer;
begin
  perform private.lock_case_graph_read();
  org := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.has_organization_role(org, array['coordinator', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', lead.id,
      'email', lead.email,
      'name', lead.name,
      'interest', lead.interest,
      'locale', lead.locale,
      'status', lead.status,
      'consentAt', lead.consent_at,
      'lastSubmittedAt', lead.last_submitted_at,
      'createdAt', lead.created_at
    ) order by lead.last_submitted_at desc, lead.id), '[]'::jsonb)
  into total, leads
  from (
    select s.*
    from public.public_interest_submissions s
    where s.organization_id = org
    order by s.last_submitted_at desc, s.id
    limit 500
  ) lead;

  perform private.mi1_write_tenant_audit(org, 'public_interest_leads_read', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'surface', 'public_interest_leads',
    'rowCount', total
  ));

  return pg_catalog.jsonb_build_object('organizationId', org, 'rowCount', total, 'leads', leads);
end;
$function$;

-- Refresh only the reviewed hashes of the functions changed here.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and (
  (schema_name='public' and pg_catalog.split_part(object_name,'(',1) in ('get_organization_retention_engine','list_public_interest_leads'))
  or (schema_name='private' and pg_catalog.split_part(object_name,'(',1) = 'assert_retention_admin_read'))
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
