-- #9537: reuse the original registration when the phone loses its reply.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('public.register_member_form_file(uuid,text,text,bigint)')
      and pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) = 'c30207063ddd60717d7821707c906684'
  ) then
    raise exception 'unreviewed predecessor: register_member_form_file(uuid,text,text,bigint)' using errcode = '55000';
  end if;
end
$preflight$;

-- Retain only identifiers for as long as the form exists. Removing a file
-- must not let a delayed retry create it again. Form deletion drops the keys.
create table private.member_form_file_registration_receipts (
  form_id uuid not null references public.member_forms(id) on delete cascade,
  operation_id uuid not null,
  file_id uuid not null,
  primary key (form_id, operation_id)
);
alter table private.member_form_file_registration_receipts enable row level security;
revoke all on private.member_form_file_registration_receipts
  from public, anon, authenticated, service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.member_form_file_registration_receipts
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_form_file_registration_receipts
for each row execute function private.lock_case_graph_row_keys('', '');
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'member_form_file_registration_receipts'
  and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys');

create function public.register_member_form_file(
  p_form_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint, p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  original_id uuid;
  receipt jsonb;
  original public.member_form_files%rowtype;
begin
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if p_operation_id is null then
    raise exception 'file registration requires an operation key' using errcode = '22023';
  end if;

  perform private.lock_member_form(p_form_id);
  perform 1 from public.member_forms f
    where f.id = p_form_id and f.user_id = caller and f.status in ('draft', 'returned')
    for update of f;
  if not found then
    raise exception 'form not found or attachments are locked' using errcode = '22023';
  end if;

  select r.file_id into original_id
    from private.member_form_file_registration_receipts r
    where r.form_id = p_form_id and r.operation_id = p_operation_id;
  if not found then
    -- Keep the existing validation, signature invalidation, expiry and byte
    -- path under the same lock, without changing the old client's behavior.
    receipt := public.register_member_form_file(p_form_id, p_filename, p_mime_type, p_size_bytes);
    insert into private.member_form_file_registration_receipts (form_id, operation_id, file_id)
    values (p_form_id, p_operation_id, (receipt ->> 'id')::uuid);
    return receipt;
  end if;

  select f.* into original from public.member_form_files f
    where f.id = original_id and f.form_id = p_form_id and f.uploaded_by = caller
      and f.deletion_requested_at is null;
  if not found then
    raise exception 'file registration is no longer available' using errcode = '22023';
  end if;
  if original.filename is distinct from pg_catalog.btrim(p_filename)
     or original.mime_type is distinct from p_mime_type
     or original.size_bytes is distinct from p_size_bytes then
    raise exception 'file registration retry does not match the original file' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object(
    'id', original.id, 'formId', original.form_id, 'bucketId', original.bucket_id,
    'objectName', original.object_name, 'filename', original.filename,
    'mimeType', original.mime_type, 'sizeBytes', original.size_bytes,
    'confirmedAt', original.confirmed_at, 'createdAt', original.created_at,
    'uploadExpiresAt', original.upload_expires_at);
end;
end;
$function$;

revoke all on function public.register_member_form_file(uuid,text,text,bigint,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.register_member_form_file(uuid,text,text,bigint,uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
