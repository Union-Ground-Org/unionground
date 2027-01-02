begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- #10335 part 2a: case, task and form attachments are practice for shared
-- demo actors. These are the installed writer bodies plus one early refusal.
do $preflight$
declare predecessor record;
begin
  for predecessor in select * from (values
    ('public.begin_member_case_file_upload(uuid,uuid,text,text,bigint)', '9ec1d247441efed2fef395363774dca8'),
    ('public.register_member_case_file(uuid,text,text,bigint)', '0f63e1609ea6fbce8043970febf61f78'),
    ('public.sensitive_case_upload_target(uuid)', '263d8ec6bcf46a7fcc714c9fa8b9db13'),
    ('public.confirm_member_case_file_upload(uuid)', '32501a44fdf6198b75209aa1447023b5'),
    ('public.begin_chapter_task_file_upload(uuid,uuid,text,text,bigint)', '04ce98fde8e79174360b1cc5f561ecad'),
    ('public.register_chapter_task_file(uuid,text,text,bigint)', '6408d699dbf01529301a9cba51b35900'),
    ('public.confirm_chapter_task_file_upload(uuid)', '4e3c7747ed4e43c4562708549535daa9'),
    ('public.register_member_form_file(uuid,text,text,bigint)', 'bc287757f8651d057b82630eb838596d'),
    ('public.sensitive_form_upload_target(uuid)', '08883dc95b06ea4602e16f1d6c820e8f'),
    ('public.confirm_member_form_file(uuid)', '7e707a191cac26de78bb70de74917332')
  ) as reviewed(signature, body_md5) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(
      pg_catalog.to_regprocedure(predecessor.signature)
    )) is distinct from predecessor.body_md5 then
      raise exception 'unreviewed predecessor: %', predecessor.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.begin_member_case_file_upload(p_file_id uuid, p_case_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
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
  case_row public.member_cases%rowtype;
  clean_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  inserted public.member_case_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_file_id is null then raise exception 'file id required' using errcode = '22023'; end if;
  if pg_catalog.char_length(clean_name) not between 1 and 160
     or clean_name ~ '[/\\]' or clean_name ~ '[[:cntrl:]]' then
    raise exception 'file name must be 1-160 characters without path separators' using errcode = '22023';
  end if;
  if coalesce(p_size_bytes, 0) not between 1 and 10485760 then
    raise exception 'file must be between 1 byte and 10 MB' using errcode = '22023';
  end if;
  if p_mime_type not in (
    'application/pdf','image/jpeg','image/png','image/webp','text/plain','text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) then raise exception 'file type is not accepted' using errcode = '22023'; end if;

  select c.* into case_row from public.member_cases c
  where c.id = p_case_id
    and (
      c.user_id = caller
      or (public.staff_can_see_user(c.user_id, 'coordinator')
        and private.member_case_visible_to_caller(c.id))
    )
  for update of c;
  if case_row.id is null then raise exception 'case unavailable' using errcode = '22023'; end if;
  insert into public.member_case_files(
    id, case_id, user_id, object_name, filename, mime_type, size_bytes,
    uploaded_by, confirmed_at, cleanup_requested_at
  ) values (
    p_file_id, case_row.id, case_row.user_id,
    case_row.user_id || '/' || case_row.id || '/' || p_file_id || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, caller, null, null
  ) returning * into inserted;
  return pg_catalog.jsonb_build_object(
    'id', inserted.id, 'caseId', inserted.case_id, 'userId', inserted.user_id,
    'bucketId', inserted.bucket_id, 'objectName', inserted.object_name,
    'filename', inserted.filename, 'mimeType', inserted.mime_type,
    'sizeBytes', inserted.size_bytes, 'uploadedBy', inserted.uploaded_by,
    'confirmedAt', inserted.confirmed_at, 'createdAt', inserted.created_at);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.register_member_case_file(p_case_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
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
  case_row public.member_cases%rowtype;
  file_id uuid := extensions.gen_random_uuid();
  clean_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  inserted public.member_case_files%rowtype;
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
    'application/pdf','image/jpeg','image/png','image/webp','text/plain','text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) then raise exception 'file type is not accepted' using errcode = '22023'; end if;

  select c.* into case_row from public.member_cases c
  where c.id = p_case_id
    and (
      c.user_id = caller
      or (public.staff_can_see_user(c.user_id, 'coordinator')
        and private.member_case_visible_to_caller(c.id))
    )
  for update of c;
  if case_row.id is null then raise exception 'case unavailable' using errcode = '22023'; end if;

  insert into public.member_case_files(
    id, case_id, user_id, object_name, filename, mime_type, size_bytes,
    uploaded_by, confirmed_at, cleanup_requested_at
  ) values (
    file_id, case_row.id, case_row.user_id,
    case_row.user_id || '/' || case_row.id || '/' || file_id || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, caller, now(), null
  ) returning * into inserted;
  -- The row this RPC mints is confirmed on creation, so the gate has to sit
  -- here rather than at a later confirmation step. Read from the inserted row,
  -- never from an argument.
  if not private.private_upload_is_current(inserted.bucket_id, inserted.object_name) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  perform private.learning_journal_append('case_file_upload', 'public.member_case_files', inserted.id::text, null,
      private.learning_fingerprint(private.learning_case_file_state(inserted.id)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'id', inserted.id, 'caseId', inserted.case_id, 'userId', inserted.user_id,
    'bucketId', inserted.bucket_id, 'objectName', inserted.object_name,
    'filename', inserted.filename, 'mimeType', inserted.mime_type,
    'sizeBytes', inserted.size_bytes, 'uploadedBy', inserted.uploaded_by,
    'confirmedAt', inserted.confirmed_at, 'createdAt', inserted.created_at);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sensitive_case_upload_target(p_file_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  perform private.member_pin_require_full_session();

declare f public.member_case_files%rowtype; org uuid;
begin
  perform private.casework_require_mfa();
  select * into f from public.member_case_files where id = p_file_id
    and uploaded_by = (select auth.uid()) and confirmed_at is null and removal_requested_at is null;
  if f.id is null then raise exception 'file unavailable' using errcode = '42501'; end if;
  select organization_id into org from public.member_cases where id = f.case_id;
  if org is distinct from private.mi1_require_selected_organization()
    or not (f.user_id = (select auth.uid()) or (public.staff_can_see_user(f.user_id, 'coordinator')
      and private.casework_staff_can_access(f.case_id))) then
    raise exception 'file unavailable' using errcode = '42501';
  end if;
  return to_jsonb(f) || jsonb_build_object('organization_id', org);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.confirm_member_case_file_upload(p_file_id uuid)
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
  file_row public.member_case_files%rowtype;
  object storage.objects%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into file_row from public.member_case_files f
  join public.member_cases c on c.id = f.case_id and c.user_id = f.user_id
  where f.id = p_file_id and f.uploaded_by = caller
    and f.cleanup_requested_at is null
    and f.removal_requested_at is null
    and (
      c.user_id = caller
      or (public.staff_can_see_user(c.user_id, 'coordinator')
        and private.member_case_visible_to_caller(c.id))
    )
  for update of f;
  if file_row.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  select o.* into object from storage.objects o
    where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name
      and coalesce(o.metadata ->> 'mimetype', '') = file_row.mime_type
      and coalesce(o.metadata ->> 'size', '') = file_row.size_bytes::text
    for update;
  if object.id is null then
    raise exception 'uploaded file was not found' using errcode = '22023';
  end if;
  if not private.private_upload_is_current(file_row.bucket_id, file_row.object_name) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  update public.member_case_files set confirmed_at = coalesce(confirmed_at, now())
    where id = file_row.id returning * into file_row;
  -- Journalled once, when it first becomes visible.
  if file_row.confirmed_at = pg_catalog.now() then
    perform private.learning_journal_append('case_file_upload', 'public.member_case_files', file_row.id::text, null,
      private.learning_fingerprint(private.learning_case_file_state(file_row.id)), null, '{}'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    'id', file_row.id, 'caseId', file_row.case_id, 'userId', file_row.user_id,
    'bucketId', file_row.bucket_id, 'objectName', file_row.object_name,
    'filename', file_row.filename, 'mimeType', file_row.mime_type,
    'sizeBytes', file_row.size_bytes, 'uploadedBy', file_row.uploaded_by,
    'confirmedAt', file_row.confirmed_at, 'createdAt', file_row.created_at);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.begin_chapter_task_file_upload(p_file_id uuid, p_task_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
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
  task_row public.chapter_tasks%rowtype;
  clean_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  inserted public.chapter_task_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if p_file_id is null then raise exception 'file id required' using errcode = '22023'; end if;
  if pg_catalog.char_length(clean_name) not between 1 and 160
     or clean_name ~ '[/\\]' or clean_name ~ '[[:cntrl:]]' then
    raise exception 'file name must be 1-160 characters without path separators' using errcode = '22023';
  end if;
  if coalesce(p_size_bytes, 0) not between 1 and 10485760 then
    raise exception 'file must be between 1 byte and 10 MB' using errcode = '22023';
  end if;
  if p_mime_type not in (
    'application/pdf','image/jpeg','image/png','image/webp','text/plain','text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) then raise exception 'file type is not accepted' using errcode = '22023'; end if;

  select t.* into task_row
  from public.chapter_tasks t
  join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
  where t.id = p_task_id and t.deleted_at is null
  for update of t;
  if task_row.id is null then raise exception 'task unavailable' using errcode = '22023'; end if;
  insert into public.chapter_task_files(
    id, task_id, chapter_id, object_name, filename, mime_type, size_bytes,
    uploaded_by, confirmed_at, cleanup_requested_at
  ) values (
    p_file_id, task_row.id, task_row.chapter_id,
    task_row.chapter_id || '/' || task_row.id || '/' || p_file_id || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, caller, null, null
  ) returning * into inserted;
  return pg_catalog.jsonb_build_object(
    'id', inserted.id, 'taskId', inserted.task_id, 'chapterId', inserted.chapter_id,
    'bucketId', inserted.bucket_id, 'objectName', inserted.object_name,
    'filename', inserted.filename, 'mimeType', inserted.mime_type,
    'sizeBytes', inserted.size_bytes, 'uploadedBy', inserted.uploaded_by,
    'confirmedAt', inserted.confirmed_at, 'createdAt', inserted.created_at);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.register_chapter_task_file(p_task_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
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
  task_row public.chapter_tasks%rowtype;
  file_id uuid := extensions.gen_random_uuid();
  clean_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  inserted public.chapter_task_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_name) not between 1 and 160
     or clean_name ~ '[/\\]' or clean_name ~ '[[:cntrl:]]' then
    raise exception 'file name must be 1-160 characters without path separators' using errcode = '22023';
  end if;
  if coalesce(p_size_bytes, 0) not between 1 and 10485760 then
    raise exception 'file must be between 1 byte and 10 MB' using errcode = '22023';
  end if;
  if p_mime_type not in (
    'application/pdf','image/jpeg','image/png','image/webp','text/plain','text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) then raise exception 'file type is not accepted' using errcode = '22023'; end if;

  select t.* into task_row
  from public.chapter_tasks t
  join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
  where t.id = p_task_id and t.deleted_at is null
  for update of t;
  if task_row.id is null then raise exception 'task unavailable' using errcode = '22023'; end if;

  insert into public.chapter_task_files(
    id, task_id, chapter_id, object_name, filename, mime_type, size_bytes,
    uploaded_by, confirmed_at, cleanup_requested_at
  ) values (
    file_id, task_row.id, task_row.chapter_id,
    task_row.chapter_id || '/' || task_row.id || '/' || file_id || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, caller, now(), null
  ) returning * into inserted;
  -- Before the 'file_added' activity row: that row is visible to every chapter
  -- member, so an ungated registration published an unscanned attachment into
  -- the shared task timeline exactly the way an ungated confirm did.
  if not private.private_upload_is_current(inserted.bucket_id, inserted.object_name) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  insert into public.chapter_task_activity(task_id, chapter_id, actor_id, action, to_value)
  values (task_row.id, task_row.chapter_id, caller, 'file_added', inserted.id::text);
  perform private.learning_journal_append('task_file_upload', 'public.chapter_task_files', inserted.id::text, null, private.learning_fingerprint(private.learning_task_file_state(inserted.id)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'id', inserted.id, 'taskId', inserted.task_id, 'chapterId', inserted.chapter_id,
    'bucketId', inserted.bucket_id, 'objectName', inserted.object_name,
    'filename', inserted.filename, 'mimeType', inserted.mime_type,
    'sizeBytes', inserted.size_bytes, 'uploadedBy', inserted.uploaded_by,
    'confirmedAt', inserted.confirmed_at, 'createdAt', inserted.created_at);
end;
end
$function$;

CREATE OR REPLACE FUNCTION public.confirm_chapter_task_file_upload(p_file_id uuid)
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
  file_row public.chapter_task_files%rowtype;
  object storage.objects%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  select f.* into file_row from public.chapter_task_files f
  join public.chapter_tasks t on t.id = f.task_id and t.chapter_id = f.chapter_id and t.deleted_at is null
  join public.member_profiles p on p.id = caller and p.chapter_id = t.chapter_id
  where f.id = p_file_id and f.uploaded_by = caller
    and f.cleanup_requested_at is null
    and f.removal_requested_at is null
  for update of f;
  if file_row.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  select o.* into object from storage.objects o
    where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name
      and coalesce(o.metadata ->> 'mimetype', '') = file_row.mime_type
      and coalesce(o.metadata ->> 'size', '') = file_row.size_bytes::text
    for update;
  if object.id is null then
    raise exception 'uploaded file was not found' using errcode = '22023';
  end if;
  if not private.private_upload_is_current(file_row.bucket_id, file_row.object_name) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  if file_row.confirmed_at is null then
    update public.chapter_task_files set confirmed_at = coalesce(confirmed_at, now())
      where id = file_row.id returning * into file_row;
    insert into public.chapter_task_activity(task_id, chapter_id, actor_id, action, to_value)
    values (file_row.task_id, file_row.chapter_id, caller, 'file_added', file_row.id::text);
    perform private.learning_journal_append('task_file_upload', 'public.chapter_task_files', file_row.id::text, null, private.learning_fingerprint(private.learning_task_file_state(file_row.id)), null, '{}'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    'id', file_row.id, 'taskId', file_row.task_id, 'chapterId', file_row.chapter_id,
    'bucketId', file_row.bucket_id, 'objectName', file_row.object_name,
    'filename', file_row.filename, 'mimeType', file_row.mime_type,
    'sizeBytes', file_row.size_bytes, 'uploadedBy', file_row.uploaded_by,
    'confirmedAt', file_row.confirmed_at, 'createdAt', file_row.created_at);
end;
end
$function$;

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
  if (select count(*) from public.member_form_files where form_id = p_form_id) >= 20 then
    raise exception 'attachment limit reached (max 20)' using errcode = '22023';
  end if;
  perform private.invalidate_member_form_signatures(p_form_id);
  insert into public.member_form_files (
    id, form_id, object_name, filename, mime_type, size_bytes, uploaded_by
  ) values (
    file_id, p_form_id, p_form_id::text || '/' || file_id::text || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, caller
  ) returning * into inserted;
  return pg_catalog.jsonb_build_object(
    'id', inserted.id, 'formId', inserted.form_id, 'bucketId', inserted.bucket_id,
    'objectName', inserted.object_name, 'filename', inserted.filename,
    'mimeType', inserted.mime_type, 'sizeBytes', inserted.size_bytes,
    'confirmedAt', inserted.confirmed_at, 'createdAt', inserted.created_at);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sensitive_form_upload_target(p_file_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  perform private.member_pin_require_full_session();

declare ff public.member_form_files%rowtype; form record;
begin
  perform private.casework_require_mfa();
  select * into ff from public.member_form_files where id = p_file_id
    and uploaded_by = (select auth.uid()) and confirmed_at is null and deletion_requested_at is null;
  if ff.id is null then raise exception 'file unavailable' using errcode = '42501'; end if;
  select f.user_id, f.status, f.template_key, f.organization_id into form from public.member_forms f where f.id = ff.form_id;
  if form.user_id is distinct from (select auth.uid()) or not private.form_template_is_sealed(form.template_key)
    or form.status not in ('draft', 'returned') or form.organization_id is null
    or form.organization_id is distinct from private.mi1_require_selected_organization() then
    raise exception 'file unavailable' using errcode = '42501';
  end if;
  return to_jsonb(ff) || jsonb_build_object('organization_id', form.organization_id);
end;
end
$function$;

CREATE OR REPLACE FUNCTION public.confirm_member_form_file(p_file_id uuid)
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
  form_id uuid;
  rec public.member_form_files%rowtype;
  object storage.objects%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select ff.form_id into form_id from public.member_form_files ff where ff.id = p_file_id;
  if form_id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  perform private.lock_member_form(form_id);
  select ff.* into rec from public.member_form_files ff
    join public.member_forms f on f.id = ff.form_id
    where ff.id = p_file_id and ff.uploaded_by = caller and f.user_id = caller
      and f.status in ('draft', 'returned')
      and ff.deletion_requested_at is null for update of ff;
  if rec.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  select o.* into object from storage.objects o
    where o.bucket_id = rec.bucket_id and o.name = rec.object_name
      and coalesce(o.metadata ->> 'mimetype', '') = rec.mime_type
      and coalesce(o.metadata ->> 'size', '') = rec.size_bytes::text
    for update;
  if object.id is null then
    raise exception 'uploaded file was not found' using errcode = '22023';
  end if;
  if not private.private_upload_is_current(rec.bucket_id, rec.object_name) then
    raise exception 'file inspection required' using errcode = '42501';
  end if;
  update public.member_form_files set confirmed_at = coalesce(confirmed_at, now())
    where id = rec.id returning * into rec;
  return pg_catalog.jsonb_build_object('id', rec.id, 'confirmedAt', rec.confirmed_at);
end;
end;
$function$;

commit;
