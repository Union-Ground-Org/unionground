begin;

-- Keep the old state/receipt contract. Older clients and existing write guards
-- still treat the batch as discarded; only batches with rows kept by this
-- migration carry an archive timestamp and can be restored.
alter table public.organization_import_batches
  add column archived_at timestamptz,
  add constraint organization_import_batches_archive_state_check
    check (archived_at is null or state = 'discarded');

create index organization_import_batches_org_archive_idx
  on public.organization_import_batches (organization_id, archived_at desc, id desc)
  where archived_at is not null;

create or replace function public.discard_member_operations_import(p_batch_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
declare
  org uuid := private.require_member_operations_admin();
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id);
  prior jsonb;
  result jsonb;
  batch_kind text;
  staged_count integer;
begin
  prior := private.member_operations_replay(org, 'discard_member_operations_import', p_idempotency_key, request_payload);
  if prior is not null then return prior; end if;
  update public.organization_import_batches
  set state = 'discarded', discarded_at = pg_catalog.now(), archived_at = pg_catalog.now()
  where id = p_batch_id and organization_id = org and state in ('uploaded', 'validated', 'failed')
  returning kind into batch_kind;
  if not found then raise exception 'batch is not discardable' using errcode = '55000'; end if;
  select pg_catalog.count(*) into staged_count
  from public.organization_import_rows
  where batch_id = p_batch_id and organization_id = org;
  perform private.mi1_w2_write_audit(org, 'member_operations_import_discarded', pg_catalog.jsonb_build_object(
    'organizationId', org, 'batchId', p_batch_id, 'kind', batch_kind, 'count', staged_count
  ));
  result := pg_catalog.jsonb_build_object('id', p_batch_id, 'state', 'discarded');
  perform private.member_operations_store_receipt(org, 'discard_member_operations_import', p_idempotency_key, request_payload, result);
  return result;
end;
end;
$function$;

-- A distinct endpoint prevents new clients offering Archive from calling
-- the old destructive implementation before this migration is installed.
create function public.archive_member_operations_import(p_batch_id uuid, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  org uuid := private.require_member_operations_admin();
  receipt jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  receipt := public.discard_member_operations_import(p_batch_id, p_idempotency_key);
  -- An old discard receipt may be replayed for a batch whose rows were erased
  -- before this migration. Such a receipt cannot confirm an archive.
  if not exists (select 1 from public.organization_import_batches b
                 where b.organization_id = org and b.id = p_batch_id and b.archived_at is not null) then
    raise exception 'archive was not confirmed' using errcode = '55000';
  end if;
  return receipt || pg_catalog.jsonb_build_object('state', 'archived');
end;
end;
$function$;

create function public.list_archived_member_operations_imports(
  p_before_archived_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 10
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.require_member_operations_admin();
  cap integer := coalesce(p_limit, 10);
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if cap not between 1 and 50 or (p_before_archived_at is null) <> (p_before_id is null) then
    raise exception 'invalid archived import page' using errcode = '22023';
  end if;
  return (
    with candidates as materialized (
      select b.id, b.kind, b.filename, b.row_count, b.archived_at
      from public.organization_import_batches b
      where b.organization_id = org and b.archived_at is not null
        and (p_before_archived_at is null or (b.archived_at, b.id) < (p_before_archived_at, p_before_id))
      order by b.archived_at desc, b.id desc limit cap + 1
    ), page as (
      select * from candidates order by archived_at desc, id desc limit cap
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', id, 'kind', kind, 'filename', filename, 'rowCount', row_count, 'archivedAt', archived_at
      ) order by archived_at desc, id desc) from page), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > cap then
        (select pg_catalog.jsonb_build_object('archivedAt', archived_at, 'id', id)
         from page order by archived_at, id limit 1) else null end
    )
  );
end;
$function$;

create function public.restore_member_operations_import(
  p_batch_id uuid,
  p_expected_archived_at timestamptz,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
declare
  org uuid := private.require_member_operations_admin();
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id, 'archivedAt', p_expected_archived_at);
  prior jsonb;
  result jsonb;
begin
  prior := private.member_operations_replay(org, 'restore_member_operations_import', p_idempotency_key, request_payload);
  if prior is not null then return prior; end if;
  update public.organization_import_batches b
  set state = 'uploaded', archived_at = null, discarded_at = null,
      validated_at = null, valid_count = 0, error_count = 0
  where b.id = p_batch_id and b.organization_id = org and b.archived_at = p_expected_archived_at
    and b.state = 'discarded' and b.row_count > 0
    and b.row_count = (select pg_catalog.count(*) from public.organization_import_rows r
                       where r.organization_id = org and r.batch_id = b.id);
  if not found then raise exception 'archived batch is unavailable or changed' using errcode = '55000'; end if;
  update public.organization_import_rows
  set normalized_data = normalized_data - '_resolved_member_id', validation_errors = '[]'::jsonb
  where batch_id = p_batch_id and organization_id = org;
  result := pg_catalog.jsonb_build_object('id', p_batch_id, 'state', 'uploaded');
  perform private.member_operations_store_receipt(org, 'restore_member_operations_import', p_idempotency_key, request_payload, result);
  return result;
end;
end;
$function$;

revoke all on function public.archive_member_operations_import(uuid, uuid),
  public.list_archived_member_operations_imports(timestamptz, uuid, integer),
  public.restore_member_operations_import(uuid, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.archive_member_operations_import(uuid, uuid),
  public.list_archived_member_operations_imports(timestamptz, uuid, integer),
  public.restore_member_operations_import(uuid, timestamptz, uuid) to authenticated;

comment on function public.discard_member_operations_import(uuid, uuid) is
  'Legacy archive entry point for staged imports. Keeps staged rows and the discarded response for older clients.';
comment on function public.restore_member_operations_import(uuid, timestamptz, uuid) is
  'Returns an archived import to staging for fresh validation. Never applies the CSV.';

-- Exclude archived batches before paging the ordinary list.
create or replace function public.list_member_import_batches(
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 10
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.require_member_operations_admin();
  cap integer := coalesce(p_limit, 10);
begin
  if cap not between 1 and 50 or (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'invalid import batch page' using errcode = '22023';
  end if;
  return (
    with candidates as materialized (
      select source.* from public.organization_import_batches source
      where source.organization_id = org and source.archived_at is null
        and (p_before_created_at is null
          or (source.created_at, source.id) < (p_before_created_at, p_before_id))
      order by source.created_at desc, source.id desc limit cap + 1
    ), page as (
      select * from candidates order by created_at desc, id desc limit cap
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', page.id, 'kind', page.kind, 'state', page.state, 'filename', page.filename,
        'mapping', page.mapping, 'rowCount', page.row_count, 'validCount', page.valid_count,
        'errorCount', page.error_count, 'createdAt', page.created_at, 'committedAt', page.committed_at,
        'errors', coalesce((select pg_catalog.jsonb_agg(error_item.payload order by error_item.row_number)
          from (
            select row.row_number, pg_catalog.jsonb_build_object(
              'rowNumber', row.row_number, 'field', error ->> 'field',
              'code', error ->> 'code', 'message', error ->> 'message'
            ) payload
            from public.organization_import_rows row
            cross join lateral pg_catalog.jsonb_array_elements(row.validation_errors) error
            where row.batch_id = page.id and row.organization_id = org
            order by row.row_number limit 100
          ) error_item), '[]'::jsonb)
      ) order by page.created_at desc, page.id desc) from page), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > cap then
        (select pg_catalog.jsonb_build_object('createdAt', page.created_at, 'id', page.id)
         from page order by page.created_at, page.id limit 1) else null end
    )
  );
end;
$function$;

commit;
