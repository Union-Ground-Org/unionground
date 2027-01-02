-- Ledger 1340/1346: unfinished deletion keeps its place and stays retryable.
-- Repairs 20261206104270 and the archived form-file read of 20261206094920.
-- Placeholder 20261211235900: the maintainers assigns the final stamp at push word.
-- No table, policy, signature or grant changes. No hosted apply is authorized.
begin;
set local search_path = pg_catalog, public;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- Whole-definition predecessors pinned by the current database contract.
do $guard$
declare
  reviewed record;
  actual_digest text;
begin
  for reviewed in select * from (values
    ('public.register_member_form_file(uuid,text,text,bigint)', '77113ed8db018a01c8632659640d970c'),
    ('public.list_archived_member_form_files(uuid,timestamptz,uuid)', 'f62c70bbdeeb4466a66aa8f211954fbb')
  ) v(signature, digest) loop
    select pg_catalog.md5(pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure(reviewed.signature))) into actual_digest;
    if actual_digest is distinct from reviewed.digest then
      raise exception '% changed after the pending form-file deletion repair was written', reviewed.signature;
    end if;
  end loop;
end;
$guard$;

CREATE OR REPLACE FUNCTION public.register_member_form_file(p_form_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  caller uuid := (select auth.uid());
  rec record;
  file_id uuid := extensions.gen_random_uuid();
  clean_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  inserted public.member_form_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_name) not between 1 and 160
     or clean_name ~ '[/\\]' or clean_name ~ '[[:cntrl:]]' then
    raise exception 'file name must be 1-160 characters without path separators' using errcode = '22023';
  end if;
  if coalesce(p_size_bytes, 0) not between 1 and 10485760 then
    raise exception 'file must be between 1 byte and 10 MB' using errcode = '22023';
  end if;
  if p_mime_type not in (
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
    'text/plain', 'text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') then
    raise exception 'file type is not accepted' using errcode = '22023';
  end if;
  perform private.lock_member_form(p_form_id);
  select id, user_id, status into rec from public.member_forms
    where id = p_form_id for update;
  if not found or rec.user_id <> caller or rec.status not in ('draft', 'returned') then
    raise exception 'form not found or attachments are locked' using errcode = '22023';
  end if;
  if (select count(*) from public.member_form_files where form_id = p_form_id and archived_at is null) >= 20 then
    raise exception 'attachment limit reached (max 20)' using errcode = '22023';
  end if;
  -- Ledger 1215 (r1o1 of #12737): archived files keep their bytes, so they
  -- count toward a second, larger bound per form. Ledger 1340: requesting
  -- deletion does not remove the bytes, so confirmed pending deletions keep
  -- their place until finalization removes the file row. An upload never
  -- accepted whose deadline passed holds no place (#13080); one with no
  -- deadline may still be receiving bytes and counts.
  if (select count(*) from public.member_form_files
      where form_id = p_form_id
        and (confirmed_at is not null or upload_expires_at is null
          or upload_expires_at > pg_catalog.now())) >= 60 then
    raise exception 'attachment limit reached (max 60 including archived files)' using errcode = '22023';
  end if;
  perform private.invalidate_member_form_signatures(p_form_id);
  insert into public.member_form_files (
    id, form_id, object_name, filename, mime_type, size_bytes, uploaded_by, upload_expires_at
  ) values (
    file_id, p_form_id, p_form_id::text || '/' || file_id::text || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, caller, case
      when nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-client-info' = 'unionground-private-upload-expiry/1'
      then pg_catalog.now() + interval '720 hours'
    end
  ) returning * into inserted;
  return pg_catalog.jsonb_build_object(
    'id', inserted.id, 'formId', inserted.form_id, 'bucketId', inserted.bucket_id,
    'objectName', inserted.object_name, 'filename', inserted.filename,
    'mimeType', inserted.mime_type, 'sizeBytes', inserted.size_bytes,
    'confirmedAt', inserted.confirmed_at, 'createdAt', inserted.created_at,
    'uploadExpiresAt', inserted.upload_expires_at);
end;
end;
$function$;

create or replace function public.list_archived_member_form_files(
  p_form_id uuid,
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_form_id is null or (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;
  return (
    with candidates as materialized (
      select ff.id, ff.form_id, ff.filename, ff.mime_type, ff.size_bytes, ff.archived_at, ff.deletion_requested_at
      from public.member_form_files ff
      join public.member_forms f on f.id = ff.form_id
      where ff.form_id = p_form_id
        and f.user_id = caller and f.status in ('draft', 'returned')
        and ff.archived_at is not null
        and ff.confirmed_at is not null
        -- A partial deletion stays retryable even when the bytes are gone
        -- and only finalization remains (ledger 1346).
        and (ff.deletion_requested_at is not null or exists (
          select 1 from storage.objects o
          where o.bucket_id = ff.bucket_id and o.name = ff.object_name))
        and (p_before is null or (ff.archived_at, ff.id) < (p_before, p_before_id))
      order by ff.archived_at desc, ff.id desc
      limit 51
    ), page as (
      select * from candidates order by archived_at desc, id desc limit 50
    )
    select pg_catalog.jsonb_build_object(
      'files', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', id, 'formId', form_id, 'filename', filename, 'mimeType', mime_type,
          'sizeBytes', size_bytes, 'archivedAt', archived_at,
          'deletionRequestedAt', deletion_requested_at
        ) order by archived_at desc, id desc), '[]'::jsonb) from page),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > 50 then (
        select pg_catalog.jsonb_build_object('before', archived_at, 'id', id)
        from page order by archived_at, id limit 1
      ) end
    )
  );
end;
$function$;

commit;
