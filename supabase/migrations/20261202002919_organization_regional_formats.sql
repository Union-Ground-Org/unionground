-- REQ-UNIONGROUND-ORGANIZATION-HAS-NO-COUNTRY-OR-REGIONAL-FORMATS-20261122
-- Assign a migration version only when the rollout queue reaches #9493.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- The delivery queue may install other changes before this migration.
-- Refuse to replace a routine whose installed body was not reviewed.
do $predecessors$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.organization_claim_verify_placement(uuid,text,uuid)'::regprocedure)
     is distinct from 'a2819207e7db9488ce0a56f461520fe6' then
    raise exception 'unreviewed predecessor: private.organization_claim_verify_placement' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.casework_add_business_days(timestamptz,integer,uuid,text)'::regprocedure)
     is distinct from '9662bc3f5d3a926f37febdf7790c213b' then
    raise exception 'unreviewed predecessor: private.casework_add_business_days' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.stage_member_operations_import(text,text,jsonb,jsonb,uuid)'::regprocedure))
     is distinct from '90a133077fd2cd9b83cdbffdd00bf9c2' then
    raise exception 'unreviewed predecessor: public.stage_member_operations_import' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.validate_member_operations_import(uuid, uuid)'::regprocedure))
     is distinct from '7796c8e993e6b282ed6e609198be8c5f' then
    raise exception 'unreviewed predecessor: public.validate_member_operations_import';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.commit_member_operations_import(uuid, uuid)'::regprocedure))
     is distinct from 'ca16f6104fcecb6f73bf980e9e546353' then
    raise exception 'unreviewed predecessor: public.commit_member_operations_import';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.import_chapter_seniority(text, jsonb, boolean)'::regprocedure))
     is distinct from '020781fea1d46da4493f673a080c93f9' then
    raise exception 'unreviewed predecessor: public.import_chapter_seniority';
  end if;
end;
$predecessors$;

create function private.organization_weekend_valid(p_days integer[])
returns boolean language sql immutable set search_path = '' as $function$
  select coalesce(pg_catalog.cardinality(p_days) between 0 and 6
     and p_days <@ array[1,2,3,4,5,6,7]
     and pg_catalog.cardinality(p_days) = (select count(distinct day) from pg_catalog.unnest(p_days) day), false);
$function$;
revoke all on function private.organization_weekend_valid(integer[]) from public, anon, authenticated, service_role;
-- Existing hosted service DML must still be able to check organization rows.
grant execute on function private.organization_weekend_valid(integer[]) to service_role;

alter table public.organizations
  add column country text not null default 'US' check (country ~ '^[A-Z]{2}$'),
  add column regional_date_order text not null default 'MDY' check (regional_date_order in ('MDY','DMY','YMD')),
  add column regional_clock text not null default 'h12' check (regional_clock in ('h12','h23')),
  add column regional_week_start integer not null default 1 check (regional_week_start between 1 and 7),
  add column regional_weekend integer[] not null default array[6,7] check (private.organization_weekend_valid(regional_weekend)),
  add column regional_catalog_default_pending boolean not null default false;
-- Existing organizations stay on their current settings even if verified later.
alter table public.organizations alter column regional_catalog_default_pending set default true;

create function private.organization_regional_formats(p_organization_id uuid)
returns jsonb language sql stable set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'country', o.country, 'dateOrder', o.regional_date_order, 'clock', o.regional_clock,
    'weekStart', o.regional_week_start, 'weekendDays', o.regional_weekend)
  from public.organizations o where o.id = p_organization_id;
$function$;
revoke all on function private.organization_regional_formats(uuid) from public, anon, authenticated, service_role;

create function public.get_organization_regional_formats(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if p_organization_id is null or (select auth.uid()) is null or not private.is_organization_member(p_organization_id) then
    raise exception 'organization membership required' using errcode = '42501';
  end if;
  return private.organization_regional_formats(p_organization_id);
end;
$function$;
revoke all on function public.get_organization_regional_formats(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_organization_regional_formats(uuid) to authenticated;

create function public.set_organization_regional_formats(
  p_organization_id uuid, p_country text, p_date_order text, p_clock text,
  p_week_start integer, p_weekend_days integer[]
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  previous jsonb;
  current_formats jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if p_organization_id is null or (select auth.uid()) is null or not (select private.mfa_satisfied())
     or not private.has_organization_role(p_organization_id, array['admin']) then
    raise exception 'organization administrator required' using errcode = '42501';
  end if;
  if not coalesce(private.catalog_country_valid(p_country), false)
     or not coalesce(p_date_order in ('MDY','DMY','YMD'), false)
     or not coalesce(p_clock in ('h12','h23'), false)
     or not coalesce(p_week_start between 1 and 7, false)
     or not private.organization_weekend_valid(p_weekend_days) then
    raise exception 'invalid organization regional formats' using errcode = '22023';
  end if;
  perform 1 from public.organizations where id = p_organization_id for update;
  previous := private.organization_regional_formats(p_organization_id);
  update public.organizations set country = p_country, regional_date_order = p_date_order,
    regional_clock = p_clock, regional_week_start = p_week_start,
    regional_weekend = array(select day from pg_catalog.unnest(p_weekend_days) day order by day),
    regional_catalog_default_pending = false, updated_at = pg_catalog.now()
  where id = p_organization_id;
  current_formats := private.organization_regional_formats(p_organization_id);
  if previous is distinct from current_formats then
    insert into public.organization_configuration_audit (organization_id, actor_user_id, action, item_key, previous_value, new_value)
    values (p_organization_id, (select auth.uid()), 'setting_updated', 'regional_formats', previous, current_formats);
  end if;
  return current_formats;
end;
$function$;
revoke all on function public.set_organization_regional_formats(uuid,text,text,text,integer,integer[]) from public, anon, authenticated, service_role;
grant execute on function public.set_organization_regional_formats(uuid,text,text,text,integer,integer[]) to authenticated;

create or replace function private.organization_claim_verify_placement(
  p_claim_id uuid,
  p_actor_kind text,
  p_actor_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  claim private.organization_claims%rowtype;
  prior_status text;
begin
  perform private.lock_case_graph(array[p_actor_user_id], array[]::uuid[]);
  select * into claim from private.organization_claims as c where c.id = p_claim_id;
  if not found or claim.status <> 'approved' or claim.organization_id is null then
    raise exception 'claim unavailable' using errcode = '22023';
  end if;

  select p.verification_status into prior_status
    from private.organization_catalog_placements as p
   where p.organization_id = claim.organization_id
   for update;
  if prior_status = 'verified' then
    raise exception 'organization already verified' using errcode = '23505';
  end if;
  if claim.catalog_key is not null and exists (
    select 1 from private.organization_catalog_placements as p
     where p.identity_catalog_key = claim.catalog_key) then
    raise exception 'catalog identity already verified' using errcode = '23505';
  end if;
  if claim.catalog_key is not null and exists (
    select 1 from private.organization_catalog_placements as p
     where p.organization_id = claim.organization_id
       and p.parent_catalog_key = claim.catalog_key) then
    raise exception 'placement parent is the claimed listing' using errcode = '22023';
  end if;

  insert into private.organization_catalog_placements as p (
    organization_id, identity_catalog_key, identity_unlisted, verification_status,
    verified_claim_id, verified_at, updated_at
  ) values (
    claim.organization_id, claim.catalog_key, claim.catalog_key is null, 'verified',
    claim.id, pg_catalog.now(), pg_catalog.now()
  )
  on conflict (organization_id) do update
    set identity_catalog_key = excluded.identity_catalog_key,
        identity_unlisted = excluded.identity_unlisted,
        verification_status = 'verified',
        verified_claim_id = excluded.verified_claim_id,
        verified_at = excluded.verified_at,
        updated_at = pg_catalog.now();

  -- The existing graph gate covers provisioning and this organization update.
  -- A catalog parent alone never sets the organization's country.
  if claim.catalog_key is not null then
    update public.organizations as o set country = c.country,
      regional_date_order = case when c.country = 'US' then 'MDY'
        when c.country in ('CA','CN','JP','KR','TW') then 'YMD' else 'DMY' end,
      regional_clock = case when c.country in ('US','CA','AU','IN','NZ','PH') then 'h12' else 'h23' end,
      regional_week_start = case
        when c.country in ('BD','DZ','IR') then 6
        when c.country in ('CA','IL','IN','JP','KR','PH','SA','TW') then 7 else 1 end,
      regional_weekend = case
        when c.country in ('BD','DZ','EG','IL','IQ','JO','KW','LY','OM','QA','SA','SD','SY','YE') then array[5,6]
        when c.country = 'IR' then array[5]
        when c.country = 'NP' then array[6]
        else array[6,7] end,
      regional_catalog_default_pending = false
    from private.catalog_organizations as c
    where c.catalog_key = claim.catalog_key and c.country is not null
      and o.id = claim.organization_id and o.regional_catalog_default_pending;
  end if;

  insert into private.catalog_review_events (
    event_type, actor_kind, actor_user_id, subject_kind, claim_id, organization_id, metadata, idempotency_key
  ) values (
    'placement_verified', p_actor_kind, p_actor_user_id, 'placement', claim.id, claim.organization_id,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'catalogKey', claim.catalog_key,
      'fromStatus', coalesce(prior_status, 'unset'),
      'toStatus', 'verified',
      'verificationStatus', 'verified',
      'verifierKind', claim.verifier_kind)),
    extensions.gen_random_uuid()
  );

  insert into public.organization_audit_ledger (
    organization_id, domain, event_type, action, actor_user_id,
    entity_type, entity_id, idempotency_key, metadata
  ) values (
    claim.organization_id, 'administration', 'organization_catalog_placement_verified', 'update',
    null, 'organization', claim.organization_id::text, extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object(
      'organizationId', claim.organization_id,
      'entityType', 'catalog_organization',
      'entityId', coalesce(claim.catalog_key, 'unlisted'),
      'fromStatus', coalesce(prior_status, 'unset'),
      'toStatus', 'verified',
      'reasonCode', claim.verifier_kind
    )
  );
end;
$function$;

create or replace function private.casework_add_business_days(
  p_start timestamptz, p_count integer, p_organization_id uuid, p_time_zone text
)
returns timestamptz language plpgsql stable security definer set search_path = '' as $function$
declare
  v_date timestamp;
  v_left integer := p_count;
  v_start date;
  v_offset integer;
  v_weekend integer[];
  v_workdays integer;
begin
  if p_start is null or not pg_catalog.isfinite(p_start) or p_count is null or p_count < 0
     or p_organization_id is null or p_time_zone is null then
    raise exception 'invalid business-day input' using errcode = '22023';
  end if;
  select regional_weekend into v_weekend from public.organizations where id = p_organization_id;
  v_weekend := coalesce(v_weekend, array[6,7]);
  v_workdays := 7 - pg_catalog.cardinality(v_weekend);
  v_date := private.local_day(p_time_zone, p_start)::timestamp;
  while v_left > 0 loop
    v_start := v_date::date;
    -- Elide full weeks, then find the last required workday in at most seven days.
    v_date := v_date + (((v_left - 1) / v_workdays)::bigint * 7 * interval '1 day');
    select offset_day into v_offset from pg_catalog.generate_series(1, 7) offset_day
      where extract(isodow from (v_date + offset_day * interval '1 day'))::integer <> all(v_weekend)
      order by offset_day offset ((v_left - 1) % v_workdays) limit 1;
    v_date := v_date + v_offset * interval '1 day';
    select count(*)::integer into v_left from public.organization_holidays h
      where h.organization_id = p_organization_id and h.holiday_date > v_start
        and h.holiday_date <= v_date::date and extract(isodow from h.holiday_date)::integer <> all(v_weekend);
  end loop;
  return (v_date::date + time '23:59:59') at time zone p_time_zone;
end;
$function$;

create function private.regional_import_date(p_value text, p_order text)
returns date language plpgsql immutable set search_path = '' as $function$
declare
  value text := pg_catalog.btrim(p_value);
  fields text[];
  y integer;
  m integer;
  d integer;
  parsed date;
begin
  fields := pg_catalog.regexp_match(value, '^([0-9]{4})-([0-9]{2})-([0-9]{2})$');
  if fields is not null then
    y := fields[1]::integer;
    m := fields[2]::integer;
    d := fields[3]::integer;
  elsif p_order in ('MDY','DMY') then
    fields := pg_catalog.regexp_match(value, '^([0-9]{1,2})([./-])([0-9]{1,2})\2([0-9]{4})$');
    if fields is null then return null; end if;
    -- Swapping unequal numbers that can both be months changes the date.
    if fields[1]::integer <= 12 and fields[3]::integer <= 12 and fields[1]::integer <> fields[3]::integer then
      return null;
    end if;
    y := fields[4]::integer;
    m := case when p_order = 'MDY' then fields[1] else fields[3] end::integer;
    d := case when p_order = 'MDY' then fields[3] else fields[1] end::integer;
  end if;
  if y is null or y < 1 or m not between 1 and 12 or d not between 1 and 31 then return null; end if;
  parsed := pg_catalog.make_date(y, m, 1) + (d - 1);
  if extract(month from parsed) <> m then return null; end if;
  return parsed;
end;
$function$;
revoke all on function private.regional_import_date(text,text) from public, anon, authenticated, service_role;

alter table public.organization_import_batches add column regional_date_order text not null default 'MDY'
  check (regional_date_order in ('MDY','DMY','YMD'));

create or replace function public.stage_member_operations_import(
  p_kind text,
  p_filename text,
  p_mapping jsonb,
  p_rows jsonb,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.require_member_operations_admin();
  created_batch_id uuid;
  request_payload jsonb;
  prior jsonb;
  result jsonb;
  allowed_fields text[];
begin
  if p_idempotency_key is null or p_kind not in ('member','grievance')
     or pg_catalog.jsonb_typeof(p_mapping) <> 'object'
     or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_mapping)) > 64
     or pg_catalog.octet_length(pg_catalog.convert_to(p_mapping::text, 'UTF8')) > 65536
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_mapping) key
       where pg_catalog.char_length(key) > 200)
     or pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) < 1
     or pg_catalog.jsonb_array_length(p_rows) > 500
     or pg_catalog.octet_length(pg_catalog.convert_to(p_rows::text, 'UTF8')) > 2097152
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_filename, ''))) not between 1 and 240 then
    raise exception 'import kind must be member or grievance and contain 1 to 500 rows' using errcode = '22023';
  end if;
  allowed_fields := case when p_kind = 'member' then array[
    'member_id','email','member_number','job_title','department','work_location',
    'hire_date','membership_class','preferred_language','administrative_notes'
  ] else array[
    'member_id','member_email','chapter_id','reference','title','deadline','articles'
  ] end;
  if exists (
      select 1 from pg_catalog.jsonb_each_text(p_mapping) mapped
      where mapped.value <> '' and mapped.value <> all(allowed_fields)
    ) or (
      select pg_catalog.count(*) from pg_catalog.jsonb_each_text(p_mapping) mapped where mapped.value <> ''
    ) <> (
      select pg_catalog.count(distinct mapped.value) from pg_catalog.jsonb_each_text(p_mapping) mapped where mapped.value <> ''
    ) or not exists (
      select 1 from pg_catalog.jsonb_each_text(p_mapping) mapped
      where mapped.value in ('member_id', case when p_kind = 'member' then 'email' else 'member_email' end)
    ) or (p_kind = 'grievance' and exists (
      select required.field from pg_catalog.unnest(array['chapter_id','reference','title']) required(field)
      where not exists (select 1 from pg_catalog.jsonb_each_text(p_mapping) mapped where mapped.value = required.field)
    )) then
    raise exception 'import mapping is incomplete, duplicated, or unsupported' using errcode = '22023';
  end if;
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_rows) item(value)
       where pg_catalog.jsonb_typeof(item.value) <> 'object')
     or (select pg_catalog.count(*)
      from pg_catalog.jsonb_array_elements(p_rows) item(value)
      cross join lateral pg_catalog.jsonb_object_keys(case
        when pg_catalog.jsonb_typeof(item.value) = 'object' then item.value else '{}'::jsonb end)) > 10000
     or exists (
       select 1
       from pg_catalog.jsonb_array_elements(p_rows) item(value)
       cross join lateral pg_catalog.jsonb_each(case
         when pg_catalog.jsonb_typeof(item.value) = 'object' then item.value else '{}'::jsonb end) cell
       where cell.key <> all(allowed_fields)
          or pg_catalog.jsonb_typeof(cell.value) not in ('string','null')
          or pg_catalog.char_length(coalesce(cell.value #>> '{}', '')) > 10000
     ) then
    raise exception 'import rows exceed the bounded allowlist' using errcode = '22023';
  end if;
  request_payload := pg_catalog.jsonb_build_object(
    'kind', p_kind,
    'filename', pg_catalog.btrim(p_filename),
    'mapping', p_mapping,
    'rowCount', pg_catalog.jsonb_array_length(p_rows),
    'rowsSha256', pg_catalog.encode(extensions.digest(p_rows::text, 'sha256'), 'hex')
  );
  prior := private.member_operations_replay(
    org, 'stage_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  insert into public.organization_import_batches (
    organization_id, kind, filename, mapping, row_count, created_by, regional_date_order
  ) values (org, p_kind, pg_catalog.btrim(p_filename), p_mapping, pg_catalog.jsonb_array_length(p_rows), (select auth.uid()),
    (select o.regional_date_order from public.organizations as o where o.id = org))
  returning id into created_batch_id;
  insert into public.organization_import_rows (organization_id, batch_id, row_number, normalized_data)
  select org, created_batch_id, item.ordinality::integer, item.value
  from pg_catalog.jsonb_array_elements(p_rows) with ordinality item(value, ordinality)
  where pg_catalog.jsonb_typeof(item.value) = 'object'
    and (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(item.value)) <= 64;
  if (select pg_catalog.count(*) from public.organization_import_rows row where row.batch_id = created_batch_id)
     <> pg_catalog.jsonb_array_length(p_rows) then
    raise exception 'every import row must be a bounded object' using errcode = '22023';
  end if;
  result := pg_catalog.jsonb_build_object(
    'id', created_batch_id, 'state', 'uploaded', 'rowCount', pg_catalog.jsonb_array_length(p_rows)
  );
  perform private.member_operations_store_receipt(
    org, 'stage_member_operations_import', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.validate_member_operations_import(p_batch_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.require_member_operations_admin();
  batch public.organization_import_batches%rowtype;
  row_item public.organization_import_rows%rowtype;
  errors jsonb;
  member_id uuid;
  raw_member_id text;
  raw_hire_date text;
  raw_deadline text;
  valid_rows integer;
  invalid_rows integer;
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id);
  prior jsonb;
  result jsonb;
begin
  prior := private.member_operations_replay(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  select * into batch from public.organization_import_batches where id = p_batch_id and organization_id = org for update;
  if not found or batch.state in ('committed','discarded') then raise exception 'batch is not editable' using errcode = '55000'; end if;
  for row_item in select * from public.organization_import_rows row where row.batch_id = batch.id order by row.row_number
  loop
    errors := '[]'::jsonb;
    member_id := null;
    raw_member_id := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_id', '')), '');
    if raw_member_id is not null then
      if raw_member_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
        member_id := raw_member_id::uuid;
      else
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','member_id','code','invalid_uuid','message','Member ID must be a UUID'
        ));
      end if;
    end if;
    if member_id is null and coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email') is not null then
      select membership.user_id into member_id
      from public.organization_memberships membership join auth.users user_row on user_row.id = membership.user_id
      where membership.organization_id = org and membership.status = 'active'
        and pg_catalog.lower(user_row.email) = pg_catalog.lower(coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email'))
      limit 1;
    end if;
    if member_id is null or not exists (select 1 from public.organization_memberships membership
      where membership.organization_id = org and membership.user_id = member_id and membership.status = 'active') then
      -- A supplied id outside this organization is an unresolved member.
      -- Do not use it for chapter, case-reference or stored resolution lookups.
      member_id := null;
      errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member','code','member_not_found','message','Existing active member not found'));
    end if;
    if batch.kind = 'member' then
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'member_number', '')) > 80 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','too_long','message','Member number is limited to 80 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'job_title', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','job_title','code','too_long','message','Job title is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'department', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','department','code','too_long','message','Department is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'work_location', '')) > 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','work_location','code','too_long','message','Work location is limited to 200 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'membership_class', '')) > 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','membership_class','code','too_long','message','Membership classification is limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'administrative_notes', '')) > 4000 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','administrative_notes','code','too_long','message','Administrative notes are limited to 4,000 characters'));
      end if;
      if nullif(row_item.normalized_data ->> 'preferred_language', '') is not null
         and row_item.normalized_data ->> 'preferred_language' not in ('en','es') then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','preferred_language','code','invalid_language','message','Preferred language must be en or es'));
      end if;
      -- Keep an empty cell's legacy meaning. A supplied nonempty value must parse.
      raw_hire_date := nullif(row_item.normalized_data ->> 'hire_date', '');
      if raw_hire_date is not null and private.regional_import_date(raw_hire_date, batch.regional_date_order) is null then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','hire_date','code','ambiguous_or_invalid_date','message','Use an unambiguous hire date or YYYY-MM-DD'));
      end if;
      if nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_number', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'member_number'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        ) or exists (
          select 1 from public.organization_member_operational_profiles profile
          where profile.organization_id = org and profile.member_user_id is distinct from member_id
            and pg_catalog.lower(profile.member_number) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','duplicate','message','Member number must be unique'));
      end if;
    else
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'title', ''))) not between 1 and 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','title','code','invalid_title','message','Title is required and limited to 200 characters'));
      end if;
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', ''))) not between 1 and 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','invalid_reference','message','Reference is required and limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'articles', '')) > 500 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','articles','code','too_long','message','Articles are limited to 500 characters'));
      end if;
      if not exists (select 1 from public.chapters chapter where chapter.id = row_item.normalized_data ->> 'chapter_id' and chapter.organization_id = org) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','chapter_id','code','chapter_not_found','message','Chapter not found'));
      end if;
      if member_id is not null and not exists (
        select 1
        from public.member_profiles profile
        where profile.id = member_id
          and profile.chapter_id = row_item.normalized_data ->> 'chapter_id'
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','chapter_id','code','case_owner_chapter_mismatch',
          'message','Grievance chapter must match the member case-owning chapter'
        ));
      end if;
      raw_deadline := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'deadline', '')), '');
      if raw_deadline is not null then
        begin
          perform raw_deadline::date;
          -- fixed-zone: retain the grievance import range while changing roster hire date parsing.
          if raw_deadline::date < (select private.eastern_day()) - 3650 or raw_deadline::date > (select private.eastern_day()) + 3650 then
            errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','out_of_range','message','Deadline must be within 10 years'));
          end if;
        exception when others then
          errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','invalid_date','message','Deadline must be a valid date'));
        end;
      end if;
      if member_id is not null and nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and duplicate_row.normalized_data ->> '_resolved_member_id' = member_id::text
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'reference'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        ) or exists (
          select 1 from public.member_cases existing_case
          where existing_case.user_id = member_id
            and pg_catalog.lower(existing_case.reference) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','duplicate','message','Reference already exists for this member'));
      end if;
    end if;
    update public.organization_import_rows set normalized_data = normalized_data || pg_catalog.jsonb_build_object('_resolved_member_id', member_id),
      validation_errors = errors where batch_id = batch.id and row_number = row_item.row_number;
  end loop;
  select pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) = 0),
    pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) > 0)
  into valid_rows, invalid_rows from public.organization_import_rows row where row.batch_id = batch.id;
  update public.organization_import_batches set state = 'validated', valid_count = valid_rows, error_count = invalid_rows,
    validated_at = pg_catalog.now() where id = batch.id;
  result := pg_catalog.jsonb_build_object(
    'id', batch.id, 'state', 'validated', 'validCount', valid_rows, 'errorCount', invalid_rows
  );
  perform private.member_operations_store_receipt(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;

create or replace function public.commit_member_operations_import(
  p_batch_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  org uuid := private.require_member_operations_admin();
  batch public.organization_import_batches%rowtype;
  imported integer := 0;
  row_item public.organization_import_rows%rowtype;
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id);
  prior jsonb;
  result jsonb;
  validation_result jsonb;
begin
  prior := private.member_operations_replay(
    org, 'commit_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  select * into batch from public.organization_import_batches where id = p_batch_id and organization_id = org for update;
  if not found or batch.state <> 'validated' then raise exception 'batch must be validated' using errcode = '55000'; end if;
  validation_result := public.validate_member_operations_import(batch.id, extensions.gen_random_uuid());
  select * into batch from public.organization_import_batches
  where id = p_batch_id and organization_id = org for update;
  if batch.error_count > 0 or exists (select 1 from public.organization_import_rows row
    where row.batch_id = batch.id and row.organization_id = org
      and pg_catalog.jsonb_array_length(row.validation_errors) > 0) then
    result := validation_result || pg_catalog.jsonb_build_object(
      'state', 'validated', 'committed', false, 'reason', 'revalidation_failed'
    );
    perform private.member_operations_store_receipt(
      org, 'commit_member_operations_import', p_idempotency_key, request_payload, result
    );
    return result;
  end if;
  for row_item in select * from public.organization_import_rows row where row.batch_id = batch.id order by row.row_number for update
  loop
    if batch.kind = 'member' then
      insert into public.organization_member_operational_profiles as existing_profile (
        organization_id, member_user_id, member_number, job_title, department, work_location,
        hire_date, membership_class, preferred_language, administrative_notes, updated_by
      ) values (
        org, (row_item.normalized_data ->> '_resolved_member_id')::uuid,
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'), ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'job_title'), ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'department'), ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'work_location'), ''),
        private.regional_import_date(row_item.normalized_data ->> 'hire_date', batch.regional_date_order),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'membership_class'), ''),
        nullif(row_item.normalized_data ->> 'preferred_language', ''),
        nullif(pg_catalog.btrim(row_item.normalized_data ->> 'administrative_notes'), ''),
        (select auth.uid())
      ) on conflict (organization_id, member_user_id) do update
        set member_number = case when row_item.normalized_data ? 'member_number'
              then excluded.member_number else existing_profile.member_number end,
            job_title = case when row_item.normalized_data ? 'job_title'
              then excluded.job_title else existing_profile.job_title end,
            department = case when row_item.normalized_data ? 'department'
              then excluded.department else existing_profile.department end,
            work_location = case when row_item.normalized_data ? 'work_location'
              then excluded.work_location else existing_profile.work_location end,
            hire_date = case when row_item.normalized_data ? 'hire_date'
              then excluded.hire_date else existing_profile.hire_date end,
            membership_class = case when row_item.normalized_data ? 'membership_class'
              then excluded.membership_class else existing_profile.membership_class end,
            preferred_language = case when row_item.normalized_data ? 'preferred_language'
              then excluded.preferred_language else existing_profile.preferred_language end,
            administrative_notes = case when row_item.normalized_data ? 'administrative_notes'
              then excluded.administrative_notes else existing_profile.administrative_notes end,
            version = existing_profile.version + 1,
            updated_by = excluded.updated_by, updated_at = pg_catalog.now();
    else
      insert into public.member_cases (
        user_id, organization_id, chapter_id, reference, title, deadline, case_type, articles, step, status
      ) values (
        (row_item.normalized_data ->> '_resolved_member_id')::uuid, org,
        row_item.normalized_data ->> 'chapter_id', pg_catalog.btrim(row_item.normalized_data ->> 'reference'),
        pg_catalog.btrim(row_item.normalized_data ->> 'title'), nullif(row_item.normalized_data ->> 'deadline', '')::date,
        'Other', coalesce(row_item.normalized_data ->> 'articles', ''), 'Intake', 'active'
      );
    end if;
    imported := imported + 1;
  end loop;
  update public.organization_import_batches set state = 'committed', committed_at = pg_catalog.now() where id = batch.id;
  perform private.mi1_w2_write_audit(org, 'member_operations_import_committed', pg_catalog.jsonb_build_object(
    'organizationId', org, 'batchId', batch.id, 'kind', batch.kind, 'count', imported
  ));
  result := pg_catalog.jsonb_build_object(
    'id', batch.id, 'state', 'committed', 'importedCount', imported
  );
  perform private.member_operations_store_receipt(
    org, 'commit_member_operations_import', p_idempotency_key, request_payload, result
  );
  perform private.learning_casework_journal('case_operations_import', null, true);
  return result;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.import_chapter_seniority(p_chapter_id text, p_rows jsonb, p_apply boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  result jsonb;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'between 1 and 500 rows are required' using errcode = '22023', detail = 'seniority_import_size';
  end if;

  with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
), source as (
    select item.ordinality::integer as row_number,
      pg_catalog.lower(pg_catalog.btrim(coalesce(item.value ->> 'email', ''))) as email,
      coalesce(item.value ->> 'seniorityDate', '') as raw_date,
      nullif(pg_catalog.left(pg_catalog.btrim(coalesce(item.value ->> 'classification', '')), 120), '') as classification,
      nullif(pg_catalog.left(pg_catalog.btrim(coalesce(item.value ->> 'tieBreakNote', '')), 300), '') as tie_break_note
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
  ), dated as (
    select source.*, private.regional_import_date(source.raw_date, o.regional_date_order) as seniority_date
    from source
    join public.chapters c on c.id = p_chapter_id
    join public.organizations o on o.id = c.organization_id
  ), members as (
    -- Active members of this chapter of its organization, by sign-in email.
    select account.id, pg_catalog.lower(account.email) as email, profile.full_name
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    join auth.users account on account.id = membership.user_id
    join public.member_profiles profile on profile.id = membership.user_id
    where membership.chapter_id = p_chapter_id
      and membership.status = 'active'
      and account.id in (select user_id from permitted_members)
  ), matched as (
    select dated.*, members.id as user_id, members.full_name as name,
      pg_catalog.row_number() over (partition by members.id order by dated.row_number) as copy
    from dated
    left join members on members.email = dated.email and dated.email <> ''
  ), judged as (
    select matched.*,
      case
        when matched.seniority_date is null then 'invalid_date'
        when matched.user_id is null then 'no_member'
        when matched.copy > 1 then 'duplicate'
        else 'ready'
      end as outcome
    from matched
  ), saved as (
    insert into private.chapter_seniority_entries as e
      (organization_id, chapter_id, user_id, seniority_date, classification, tie_break_note)
    select chapter.organization_id, chapter.id, judged.user_id, judged.seniority_date, judged.classification, judged.tie_break_note
    from judged
    join public.chapters chapter on chapter.id = p_chapter_id
    where coalesce(p_apply, false) and judged.outcome = 'ready'
    on conflict (chapter_id, user_id) do update set
      seniority_date = excluded.seniority_date,
      classification = excluded.classification,
      tie_break_note = excluded.tie_break_note,
      updated_at = pg_catalog.now()
    returning 1
  )
  select pg_catalog.jsonb_build_object(
    'applied', coalesce(p_apply, false),
    'saved', (select pg_catalog.count(*)::integer from saved),
    'rows', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'row', judged.row_number,
      'outcome', judged.outcome,
      'userId', case when judged.outcome in ('ready', 'duplicate') then judged.user_id end,
      'name', case when judged.outcome in ('ready', 'duplicate') then judged.name end,
      'seniorityDate', judged.seniority_date,
      'classification', judged.classification
    ) order by judged.row_number) from judged), '[]'::jsonb)
  ) into result;
  return result;
end;
end;
$function$;

create or replace function public.get_member_organization_configuration()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org_id uuid := private.current_member_organization();
  admin_org_id uuid;
  enrollment_enabled boolean := true;
  recovery_enrollment_enabled boolean := true;
  labels jsonb := '{}'::jsonb;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if org_id is null then
    admin_org_id := private.current_mobile_staff_organization();
    if private.has_organization_role(admin_org_id, array['admin']) then
      org_id := admin_org_id;
    end if;
  end if;
  if org_id is null then
    return pg_catalog.jsonb_build_object('available', true, 'organizationId', null,
      'passkeyEnrollmentEnabled', true, 'recoveryCodeEnrollmentEnabled', true,
      'labelOverrides', '{}'::jsonb,
      'switches', private.organization_member_switches(null));
  end if;
  if not private.is_organization_member(org_id) then raise exception 'organization membership required' using errcode = '42501'; end if;

  enrollment_enabled := private.organization_feature_enabled(org_id, 'features.passkey_enrollment');
  recovery_enrollment_enabled := private.organization_feature_enabled(org_id, 'features.mfa_recovery_code_enrollment');

  select coalesce(pg_catalog.jsonb_object_agg(o.label_key, o.label_value), '{}'::jsonb)
  into labels
  from public.organization_label_overrides o
  where o.organization_id = org_id;

  return pg_catalog.jsonb_build_object(
    'available', true,
    'organizationId', org_id,
    'regionalFormats', private.organization_regional_formats(org_id),
    'passkeyEnrollmentEnabled', coalesce(enrollment_enabled, true),
    'recoveryCodeEnrollmentEnabled', coalesce(recovery_enrollment_enabled, true),
    'labelOverrides', coalesce(labels, '{}'::jsonb),
    'switches', private.organization_member_switches(org_id)
  );
end;
$function$;

commit;
