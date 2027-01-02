-- #12411, the line "Accepted case and form files": removing an accepted case
-- file or form file archives it. Its row and its stored bytes stay, marked
-- archived_at / archived_by, and the person who could remove it lists the
-- archived files and restores one after their access is checked again.
--
-- Case files follow the task-file archive of 20261201084429 (#11212):
-- - request_member_case_file_removal and the retired remove_member_case_file
--   archive the file instead of tombstoning it for the reconciler. The archive
--   saves a removal receipt, so a lost reply replayed (also after a restore)
--   gets the same "absent" answer old and new clients already accept and never
--   archives the file again.
-- - A removal requested before this migration finishes as it began.
-- - Members can no longer delete case-file bytes through Storage directly:
--   only the service reconciler removes objects, and it never selects an
--   archived row (it deletes only rows whose bytes are already gone).
-- - Undoing an upload during a learning period archives the file too, and a
--   restore is journalled, so it can be undone the same way.
--
-- Form files:
-- - request_member_form_file_removal archives an accepted file and asks for
--   the signatures again, as a removal did. An upload never accepted (an
--   abandoned upload) keeps its deletion path through the files route.
-- - The content fingerprint, the filing status, submit, sign, approve and the
--   filing payload count current attachments only, so an archived file is not
--   filed, and archiving or restoring a file changes what the signers signed.
-- - A restore is allowed only on the filer's own draft or returned form, and
--   it asks for the signatures again, as adding a file does.
--
-- Archived rows are hidden from every client read by a restrictive policy and
-- from the Storage byte checks. Account erasure is unchanged: archived rows go
-- with the account exactly as current ones do, and an erased archiver's
-- pointer is set null. The member's own data export keeps listing every file
-- row it listed before, archived ones included.

begin;
set local search_path = pg_catalog, public;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- Refuse to overwrite a function changed since this migration was written.
do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('public.approve_form(uuid,text,jsonb)'::regprocedure, 'cea9eebec609143ce61935dd33b5ae7b'),
    ('public.casework_suggest_case_strength(uuid,text)'::regprocedure, '6560a1f469d38f315c50a3dd81b4bf72'),
    ('public.get_case_queue_next_actions(text,integer)'::regprocedure, '44022c5ed1b99b17c41a83ca567bcc27'),
    ('public.get_form_filing_payload(uuid,uuid)'::regprocedure, '4405e6eb3ceb887cd85b6adede01998d'),
    ('public.get_form_filing_status(uuid)'::regprocedure, '748764318e1b5521c17996c317f5e931'),
    ('private.can_read_member_case_object(text,text)'::regprocedure, '33f9dbee785065fe20bda4bf2653f21c'),
    ('private.can_read_member_form_object(text,text)'::regprocedure, 'b948b9efd46d29f19997f96e435083fe'),
    ('private.can_write_member_case_object(text,text)'::regprocedure, 'bb8a4529d2724777f8acbc77834b017d'),
    ('private.can_write_member_form_object(text,text)'::regprocedure, '3d3666a15520c574798bc5faac40ad14'),
    ('private.form_content_digest(uuid)'::regprocedure, 'a6a0727c0a40f206a2ef7730ef19ab3f'),
    ('private.learning_case_file_state(uuid)'::regprocedure, '04fd1fbdd001a08010e8dbe2d370b6cf'),
    ('private.learning_undo_case_file(text,jsonb)'::regprocedure, '12f7d469d4d37fde59dfc7a5a85e8125'),
    ('public.remove_member_case_file(uuid)'::regprocedure, '7520c25810d00ffe709eec0d45be9f15'),
    ('public.request_member_case_file_removal(uuid,uuid)'::regprocedure, 'f1fe17c69384bca7a28637b378aa6dfc'),
    ('public.request_member_form_file_removal(uuid)'::regprocedure, '757256c600cf41e6334b0e515fcaf731'),
    ('public.sign_member_form(uuid,jsonb,boolean,jsonb,text)'::regprocedure, '848fb538159bcde6bab0e70823f60e29'),
    ('public.submit_form(uuid,jsonb)'::regprocedure, 'e0d37d461f191b61be9d1539bfbd028c'),
    ('public.register_member_form_file(uuid,text,text,bigint)'::regprocedure, 'c30207063ddd60717d7821707c906684'),
    ('private.learning_undo_case(text,jsonb)'::regprocedure, 'f29b5b16d3f34faa0102106da7b9918d')
  ) v(fn, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(reviewed.fn)) <> reviewed.digest then
      raise exception '% changed after the case and form file archive was written', reviewed.fn;
    end if;
  end loop;
end;
$guard$;

-- An archived file keeps its row, its bytes and its identity.
alter table public.member_case_files
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users(id) on delete set null;
alter table public.member_form_files
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users(id) on delete set null;

create index member_case_files_archived_idx
  on public.member_case_files (case_id, archived_at desc, id desc) where archived_at is not null;
create index member_case_files_archived_by_idx
  on public.member_case_files (archived_by) where archived_by is not null;
create index member_form_files_archived_idx
  on public.member_form_files (form_id, archived_at desc, id desc) where archived_at is not null;
create index member_form_files_archived_by_idx
  on public.member_form_files (archived_by) where archived_by is not null;

create policy member_case_files_current on public.member_case_files
  as restrictive for select to authenticated using (archived_at is null);
comment on policy member_case_files_current on public.member_case_files is
  '#12411: current case-file reads exclude archived files. list_archived_member_case_files is the archive read path.';
create policy member_form_files_current on public.member_form_files
  as restrictive for select to authenticated using (archived_at is null);
comment on policy member_form_files_current on public.member_form_files is
  '#12411: current form-file reads exclude archived files. list_archived_member_form_files is the archive read path.';

-- A member's own Storage delete of a confirmed case file would destroy the
-- bytes an archive keeps. Current web and phone clients remove case files only
-- through request_member_case_file_removal; only the bounded service
-- reconciler physically removes case-file objects.
drop policy if exists member_case_files_storage_delete on storage.objects;

-- Account erasure clears the archiver pointer; the file stays with its case or
-- form. These are shared attribution fields outside the portable export.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values
  ('public', 'member_case_files', 'archived_by', 'not_applicable', 'excluded_with_reason', 'auth_user_fk',
    'Archive actor attribution belongs to the case file, not to the person who archived it.'),
  ('public', 'member_form_files', 'archived_by', 'not_applicable', 'excluded_with_reason', 'auth_user_fk',
    'Archive actor attribution belongs to the form file, not to the person who archived it.');

create or replace trigger z99_case_graph_keys
before insert or update or delete on public.member_case_files
for each row execute function private.lock_case_graph_row_keys('{archived_by},{uploaded_by},{user_id}', '{case_id}');
create or replace trigger z99_case_graph_keys
before insert or update or delete on public.member_form_files
for each row execute function private.lock_case_graph_row_keys('{archived_by},{deletion_requested_by},{uploaded_by}', '');

-- Removing a case file is now an archive, and a restore is a journalled
-- action that Undo archives again.
update private.learning_action_kinds
   set note = 'Uploading your own case file. Undo archives it; it can be restored from the archived files.'
 where action_kind = 'case_file_upload';
update private.learning_action_kinds
   set note = 'Removing a case file archives it. It comes back through Restore in the archived files, not through Undo.'
 where action_kind = 'case_file_remove';
insert into private.learning_action_kinds
  (action_kind, domain, disposition, target_table, creates, handler, before_image_columns, note)
values
  ('case_file_restore', 'cases', 'reverse', 'public.member_case_files', true,
    'private.learning_undo_case_file', array[]::text[], 'Restoring an archived case file. Undo archives it again.');

-- Archived case file bytes are read and written by nobody until a restore.

create or replace function private.can_read_member_case_object(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select not private.member_pin_session_restricted() and exists (
    select 1 from public.member_case_files f where f.bucket_id=p_bucket and f.object_name=p_name and f.confirmed_at is not null and f.removal_requested_at is null and f.archived_at is null
      and private.member_case_is_live(f.case_id) and (f.user_id=(select auth.uid()) or exists(select 1 from public.member_cases c where c.id=f.case_id and private.chapter_case_readable(c))));
$function$;

create or replace function private.can_write_member_case_object(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from public.member_case_files f
    where f.bucket_id = p_bucket and f.object_name = p_name
      and ((f.confirmed_at is null and f.uploaded_by = (select auth.uid()))
        or f.confirmed_at is not null)
      and (f.confirmed_at is not null or f.cleanup_requested_at is null)
      and f.removal_requested_at is null
      and f.archived_at is null
      and (
        f.user_id = (select auth.uid())
        or (public.staff_can_see_user(f.user_id, 'coordinator')
          and private.member_case_visible_to_caller(f.case_id))
      )
  );
$function$;

-- A case file is live while it is confirmed, not archived and nobody asked to
-- remove it.
create or replace function private.learning_case_file_state(p_file_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select (select pg_catalog.jsonb_build_object('live',
      f.confirmed_at is not null and f.removal_id is null and f.archived_at is null)
    from public.member_case_files f where f.id = p_file_id);
$function$;

-- Undo for your own upload, or for a restore: the file is archived, as a
-- removal now is. Nothing is destroyed, and the archived list brings it back.
create or replace function private.learning_undo_case_file(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  file_row public.member_case_files%rowtype;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_case_files f where f.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_file_state(target);
  elsif p_mode = 'before' then
    return '{"live": false}'::jsonb;
  end if;
  select f.* into file_row from public.member_case_files f where f.id = target;
  if p_mode = 'check' then
    -- An upload must be yours. A restore may concern someone else's file, so
    -- the access that removal and restore require now governs it.
    if file_row.id is null
       or (p_entry ->> 'action_kind' = 'case_file_upload' and file_row.uploaded_by is distinct from caller)
       or file_row.confirmed_at is null or file_row.removal_id is not null
       or file_row.archived_at is not null
       or not (file_row.user_id = caller
         or (public.staff_can_see_user(file_row.user_id, 'coordinator')
           and private.member_case_visible_to_caller(file_row.case_id))) then
      raise exception 'you can no longer remove this file' using errcode = '42501';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  update public.member_case_files f
  set archived_at = pg_catalog.now(), archived_by = caller
  where f.id = target and f.removal_id is null and f.archived_at is null;
  return null;
end;
end;
$function$;

-- Removing an accepted case file archives it. The rule for who may remove it
-- is unchanged: the case's member, or a coordinator who can see the member and
-- the case. The reply is the exact absent receipt old and new clients accept
-- for an item that left their list; the receipt row also answers a replay of
-- the same removal, including after a restore, without archiving again.
create or replace function public.request_member_case_file_removal(p_file_id uuid, p_removal_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  file_row public.member_case_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_file_id is null or p_removal_id is null then
    raise exception 'file and removal ids required' using errcode = '22023';
  end if;

  if exists (
    select 1 from private.attachment_removal_receipts r
    where r.file_kind = 'member_case'
      and r.file_id = p_file_id
      and r.removal_id = p_removal_id
      and r.requested_by = caller
  ) then
    -- A replayed archive says archived while the file is still kept; a
    -- receipt from a removal completed before the archive says only absent.
    return pg_catalog.jsonb_build_object(
      'deleted', false, 'absent', true, 'id', p_file_id, 'removalId', p_removal_id,
      'archived', exists (select 1 from public.member_case_files f
        where f.id = p_file_id and f.archived_at is not null));
  end if;

  select f.* into file_row from public.member_case_files f
  where f.id = p_file_id
    and (
      (f.removal_id = p_removal_id and f.removal_requested_by = caller)
      or (
        f.removal_id is null
        and f.confirmed_at is not null
        and (
          f.user_id = caller
          or (public.staff_can_see_user(f.user_id, 'coordinator')
            and private.member_case_visible_to_caller(f.case_id))
        )
      )
    )
  for update;
  if file_row.id is null then
    raise exception 'file unavailable' using errcode = '22023';
  end if;
  if file_row.confirmed_at is null then
    raise exception 'file unavailable' using errcode = '22023';
  end if;
  if file_row.removal_id is not null then
    -- A removal requested before archives existed finishes as it began.
    if file_row.removal_id <> p_removal_id or file_row.removal_requested_by <> caller then
      raise exception 'file unavailable' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object(
      'id', file_row.id, 'caseId', file_row.case_id, 'userId', file_row.user_id,
      'bucketId', file_row.bucket_id, 'objectName', file_row.object_name,
      'filename', file_row.filename, 'mimeType', file_row.mime_type,
      'sizeBytes', file_row.size_bytes, 'uploadedBy', file_row.uploaded_by,
      'confirmedAt', file_row.confirmed_at, 'createdAt', file_row.created_at,
      'removalId', file_row.removal_id,
      'removalRequestedAt', file_row.removal_requested_at);
  end if;

  if file_row.archived_at is null then
    update public.member_case_files
    set archived_at = pg_catalog.now(), archived_by = caller
    where id = file_row.id and archived_at is null;
    perform private.learning_journal_append('case_file_remove', 'public.member_case_files', file_row.id::text);
  end if;
  insert into private.attachment_removal_receipts (file_kind, file_id, removal_id, requested_by)
  values ('member_case', file_row.id, p_removal_id, caller)
  on conflict do nothing;
  return pg_catalog.jsonb_build_object(
    'deleted', false, 'absent', true, 'archived', true, 'id', p_file_id, 'removalId', p_removal_id);
end;
end;
$function$;

-- The retired one-step removal archives as well, under the same access rule.
create or replace function public.remove_member_case_file(p_file_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  file_row public.member_case_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into file_row from public.member_case_files f
  where f.id = p_file_id and f.confirmed_at is not null
    and f.removal_requested_at is null
    and (
      f.user_id = caller
      or (public.staff_can_see_user(f.user_id, 'coordinator')
        and private.member_case_visible_to_caller(f.case_id))
    )
  for update of f;
  if file_row.id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  if file_row.archived_at is null then
    update public.member_case_files
    set archived_at = pg_catalog.now(), archived_by = caller
    where id = file_row.id and archived_at is null;
    perform private.learning_journal_append('case_file_remove', 'public.member_case_files', file_row.id::text);
  end if;
  return pg_catalog.jsonb_build_object('deleted', true, 'archived', true, 'id', file_row.id);
end;
end;
$function$;

-- An archived file is not evidence on the case queue or in a strength suggestion.

CREATE OR REPLACE FUNCTION public.get_case_queue_next_actions(p_selected_hat text, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.case_signals_staff_organization(p_selected_hat);
  hat text := pg_catalog.btrim(p_selected_hat);
  has_mfa boolean := private.mfa_satisfied();
  lookahead integer;
  critical_days integer;
  high_days integer;
  stale_days integer;
  evidence_days integer;
  weak_below integer;
  bounded integer := greatest(1, least(coalesce(p_limit, 25), 100));
  items jsonb;
begin
  if not has_mfa then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.casework.next_action_queue') then
    return pg_catalog.jsonb_build_object('enabled', false, 'items', '[]'::jsonb,
      'summary', pg_catalog.jsonb_build_object('total', 0, 'urgent', 0, 'missingOwner', 0));
  end if;
  lookahead := private.organization_limit(org, 'limits.casework.deadline_lookahead_days');
  critical_days := private.organization_limit(org, 'limits.casework.deadline_risk_critical_days');
  high_days := private.organization_limit(org, 'limits.casework.deadline_risk_high_days');
  stale_days := private.organization_limit(org, 'limits.casework.stale_contact_days');
  evidence_days := private.organization_limit(org, 'limits.casework.evidence_deadline_days');
  weak_below := private.organization_limit(org, 'limits.casework.weak_strength_threshold');

  with cases as (
    select c.id, c.user_id, c.chapter_id, c.reference, c.step, c.steward_user_id, c.deadline as case_deadline, c.time_zone,
      nd.due_on as next_due, nd.days as next_days, nd.kind as next_kind, nd.label as next_label
    from (
      select access_row.* from public.member_cases access_row
      where access_row.learning_undone_at is null and private.casework_staff_can_read(access_row.id)
    ) c
    left join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) nd on true
    -- These organization and owner filters rule out the wrapper's legacy
    -- and self branches. A NULL assurance result still admits no rows.
    where has_mfa
      and c.organization_id = org
      and c.status = 'active'
      and c.user_id <> caller
      and (hat <> 'steward' or c.steward_user_id = caller)
  ),
  enriched as (
    select cs.*,
      -- Which deadline next_due is, and its days left on its own zone:
      -- private.case_next_deadline. The member's My cases card and Home
      -- pick the same one (src/lib/caseNextDeadline.js).
      cs.next_days as due_days,
      cs.next_kind as due_kind,
      cs.next_label as due_label,
      exists (
        select 1 from public.member_case_files f
        where f.case_id = cs.id and f.confirmed_at is not null and f.removal_requested_at is null
          and f.archived_at is null
      ) as has_evidence,
      (
        select a.score from public.casework_strength_analyses a
        where a.case_id = cs.id
        order by a.created_at desc, a.id desc
        limit 1
      ) as strength
    from cases cs
  ),
  -- Keep contact-history lookups shared between the stale filter and scoring.
  members as materialized (
    select e.user_id,
      pg_catalog.count(*) as open_cases,
      (pg_catalog.array_agg(e.id order by e.due_days nulls last, e.reference))[1] as top_case,
      (pg_catalog.array_agg(e.reference order by e.due_days nulls last, e.reference))[1] as top_reference,
      (pg_catalog.array_agg(e.chapter_id order by e.due_days nulls last, e.reference))[1] as top_chapter,
      (pg_catalog.array_agg(e.time_zone order by e.due_days nulls last, e.reference))[1] as top_time_zone,
      greatest(
        (select pg_catalog.max(n.created_at) from public.member_contact_notes n
          join public.chapters ch on ch.id = n.chapter_id and ch.organization_id = org
          where n.member_user_id = e.user_id),
        (select pg_catalog.max(m.created_at) from public.member_messages m
          join public.member_conversations conversation
            on conversation.id = m.conversation_id and conversation.organization_id = org
          where m.user_id = e.user_id and m.sender_kind = 'steward' and m.learning_removal_held_at is null)
      ) as last_contact
    from enriched e
    group by e.user_id
  ),
  raw_items as (
    -- Deadline risk (workflow-queues.ts:322-361): due within the lookahead,
    -- overdue always included.
    -- #9901 (ledger 870): the deadline item stands for the missing-evidence
    -- item the case no longer raises inside the lookahead (#9782), so it says
    -- whether evidence is missing, with the same test as that item below.
    select pg_catalog.jsonb_build_object(
        'id', 'deadline_risk:' || e.id, 'kind', 'deadline_risk',
        'severity', case when e.due_days <= critical_days then 'critical' when e.due_days <= high_days then 'high' else 'medium' end,
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days,
        'noEvidence', coalesce(e.due_days <= evidence_days and not e.has_evidence, false)) as item,
      e.chapter_id,
      case when e.due_days <= 0 then 500 + pg_catalog.abs(e.due_days) else 360 - e.due_days end::numeric as score
    from enriched e
    where e.due_days is not null and e.due_days <= lookahead
    union all
    -- Owner gap (unassigned case), for queue owners only.
    select pg_catalog.jsonb_build_object(
        'id', 'missing_owner:' || e.id, 'kind', 'missing_owner', 'severity', 'high',
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days),
      e.chapter_id,
      330::numeric
    from enriched e
    where hat <> 'steward' and e.steward_user_id is null
    union all
    -- Stale member contact (workflow-queues.ts:468-541), one item per member.
    select pg_catalog.jsonb_build_object(
        'id', 'stale_contact:' || mb.user_id, 'kind', 'stale_contact', 'severity', 'medium',
        'caseId', mb.top_case, 'reference', mb.top_reference, 'memberId', mb.user_id,
        'memberName', private.member_support_member_label(mb.user_id),
        'openCases', mb.open_cases,
        'lastContactDays', case when mb.last_contact is null then null
          else private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact) end),
      mb.top_chapter,
      210 + coalesce(private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact), stale_days + 1)::numeric / 100
    from members mb
    where mb.last_contact is null
       or private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact) > stale_days
    union all
    -- Missing evidence before a deadline (workflow-queues.ts:543-590).
    select pg_catalog.jsonb_build_object(
        'id', 'missing_evidence:' || e.id, 'kind', 'missing_evidence',
        'severity', case when e.due_days <= 0 then 'critical' else 'high' end,
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days),
      e.chapter_id,
      case when e.due_days <= 0 then 440 + least(pg_catalog.abs(e.due_days), 9) else 348 - e.due_days end::numeric
    from enriched e
    where e.due_days is not null and e.due_days <= evidence_days and not e.has_evidence
      -- #9782: a case whose deadline already raises a deadline item above is
      -- not listed a second time, as missing evidence, for the same deadline.
      -- With no lookahead setting there is no deadline item, so the evidence
      -- item stays.
      and (lookahead is null or e.due_days > lookahead)
    union all
    -- Weak case strength (workflow-queues.ts:603-645): scored cases only.
    select pg_catalog.jsonb_build_object(
        'id', 'weak_strength:' || e.id, 'kind', 'weak_strength',
        'severity', case when e.strength < weak_below / 2.0 then 'high' else 'medium' end,
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', e.next_due, 'dueKind', e.due_kind, 'dueLabel', e.due_label, 'days', e.due_days, 'strength', e.strength),
      e.chapter_id,
      200 + greatest(0, weak_below - e.strength)::numeric / 100
    from enriched e
    where e.strength is not null and e.strength < weak_below
  ),
  ranked as (
    select r.item, r.chapter_id, r.score,
      case r.item ->> 'severity' when 'critical' then 4 when 'high' then 3 when 'medium' then 2 else 1 end as severity_rank
    from raw_items r
  )
  select pg_catalog.jsonb_build_object(
    'enabled', true,
    'items', coalesce((
      -- Resolve chapter names only for the authorized, ranked page.
      select pg_catalog.jsonb_agg(
        top.item || pg_catalog.jsonb_build_object('chapterName', chapter.name)
        order by top.score desc, top.severity_rank desc, top.item ->> 'dueDate' nulls last, top.item ->> 'id'
      )
      from (select * from ranked order by score desc, severity_rank desc, item ->> 'dueDate' nulls last, item ->> 'id' limit bounded) top
      left join public.chapters chapter on chapter.id = top.chapter_id and chapter.organization_id = org
    ), '[]'::jsonb),
    'summary', pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from ranked),
      'urgent', (select pg_catalog.count(*) from ranked where severity_rank >= 3),
      'missingOwner', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_owner'),
      'staleContact', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'stale_contact'),
      'missingEvidence', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_evidence'),
      'weakStrength', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'weak_strength')
    ),
    'settings', pg_catalog.jsonb_build_object('staleContactDays', stale_days, 'evidenceDays', evidence_days, 'weakStrengthBelow', weak_below)
  ) into items;
  return items;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_suggest_case_strength(p_case_id uuid, p_evidence_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_case public.member_cases%rowtype;
  v_answers jsonb;
  v_words text[];
  v_word_count integer;
  v_matches jsonb;
  v_max integer;
  v_contract integer;
  v_evidence_type text;
  v_inferred boolean;
  v_evidence integer;
  v_incident date;
  v_window integer;
  v_warning_days integer;
  v_days_since integer;
  v_procedural integer;
  v_days_remaining integer;
  v_due date;
  v_step_days integer;
  v_today date;
  v_overall integer;
begin
  perform private.casework_require_mfa();
  if p_case_id is null or not private.casework_staff_can_read(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if p_evidence_type is not null and p_evidence_type not in ('witness_statements', 'documents', 'photos', 'none') then
    raise exception 'invalid evidence type' using errcode = '22023';
  end if;
  select * into strict v_case from public.member_cases where id = p_case_id;
  v_today := private.local_day(v_case.time_zone, pg_catalog.now());
  if not private.organization_feature_enabled(v_case.organization_id, 'features.casework.strength_auto_suggest') then
    raise exception 'strength suggestion is turned off' using errcode = '55000';
  end if;
  select f.answers into v_answers from public.member_forms f
  where f.case_id = v_case.id and f.user_id = v_case.user_id
    and (f.user_id=(select auth.uid()) or f.status in ('submitted','in_review','approved') or private.member_draft_shared_to_caller(f))
  order by f.created_at, f.id limit 1;
  v_answers := coalesce(v_answers, '{}'::jsonb);

  -- Old words(): lower case, drop non-alphanumerics, split, keep >= 3 chars.
  select coalesce(array_agg(w), '{}'::text[]) into v_words
  from pg_catalog.regexp_split_to_table(
    pg_catalog.regexp_replace(pg_catalog.lower(pg_catalog.concat_ws(' ',
      v_case.title, v_case.articles, v_answers ->> 'summary', v_answers ->> 'articles', v_answers ->> 'narrative')),
      '[^a-z0-9[:space:]]', '', 'g'),
    '[[:space:]]+') w
  where pg_catalog.char_length(w) >= 3;
  v_word_count := pg_catalog.cardinality(v_words);

  with scored as (
    select c.id, c.article, c.title, c.sort_order,
      (select pg_catalog.count(*)::integer from pg_catalog.unnest(v_words) w
        where pg_catalog.strpos(
          pg_catalog.lower(pg_catalog.array_to_string(c.keywords, ' ') || ' ' || coalesce(c.summary, '')), w) > 0
      ) as match_count
    from public.contract_clauses c
    where c.organization_id = v_case.organization_id and c.status = 'published'
  ), ranked as (
    select s.*, row_number() over (order by s.match_count desc, s.sort_order, s.article, s.id) as position
    from scored s where s.match_count > 0
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id, 'article', r.article, 'title', r.title, 'matchCount', r.match_count,
      'tag', case when r.position = 1 then 'Primary' else 'Supporting' end) order by r.position)
      filter (where r.position <= 3), '[]'::jsonb),
    coalesce(max(r.match_count), 0)
  into v_matches, v_max
  from ranked r;
  v_contract := case when v_max > 0
    then least(100, round(v_max::numeric / greatest(v_word_count, 1) * 100))::integer else 0 end;

  v_inferred := p_evidence_type is null;
  v_evidence_type := coalesce(p_evidence_type, case
    when nullif(pg_catalog.btrim(coalesce(v_answers ->> 'witnesses', '')), '') is not null then 'witness_statements'
    when exists (select 1 from public.member_case_files mf where mf.case_id = v_case.id and mf.removal_id is null and mf.archived_at is null
      and mf.mime_type not like 'image/%') then 'documents'
    when exists (select 1 from public.member_case_files mf where mf.case_id = v_case.id and mf.removal_id is null and mf.archived_at is null
      and mf.mime_type like 'image/%') then 'photos'
    else 'none' end);
  v_evidence := private.organization_limit(v_case.organization_id, case v_evidence_type
    when 'witness_statements' then 'limits.casework.strength_evidence_witness'
    when 'documents' then 'limits.casework.strength_evidence_documents'
    when 'photos' then 'limits.casework.strength_evidence_photos'
    else 'limits.casework.strength_evidence_none' end);

  v_window := private.organization_limit(v_case.organization_id, 'limits.casework.strength_filing_window_days');
  v_warning_days := private.organization_limit(v_case.organization_id, 'limits.casework.strength_deadline_warning_days');
  if coalesce(v_answers ->> 'incident_date', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    v_incident := (v_answers ->> 'incident_date')::date;
  end if;
  v_procedural := 100;
  if v_incident is not null then
    v_days_since := greatest(0, v_today - v_incident);
    v_procedural := greatest(0, round(100 - v_days_since::numeric / v_window * 100))::integer;
    v_days_remaining := v_window - v_days_since;
  end if;
  -- The earliest open filing or procedure deadline, and its days left on its own zone.
  select private.local_day(d.time_zone, d.due_at), private.local_day(d.time_zone, d.due_at) - private.local_day(d.time_zone, pg_catalog.now())
    into v_due, v_step_days
  from public.casework_deadlines d
  where d.case_id = v_case.id and d.kind in ('filing', 'procedure') and d.status in ('active', 'extended')
  order by d.due_at, d.id
  limit 1;
  if v_due is not null then
    v_days_remaining := v_step_days;
  end if;

  v_overall := round(v_contract * 0.4 + v_evidence * 0.35 + v_procedural * 0.25)::integer;
  return pg_catalog.jsonb_build_object(
    'overallScore', v_overall,
    'band', case when v_overall < 45 then 'needs_evidence' when v_overall < 75 then 'developing' else 'strong' end,
    'contractScore', v_contract,
    'evidenceScore', v_evidence,
    'proceduralScore', v_procedural,
    'evidenceType', v_evidence_type,
    'evidenceInferred', v_inferred,
    'matchedClauses', v_matches,
    'daysRemaining', case when v_days_remaining is not null then greatest(0, v_days_remaining) end,
    'deadlineWarning', case
      when v_days_remaining is null then null
      when v_days_remaining < 0 then 'passed'
      when v_days_remaining <= v_warning_days then 'soon' end,
    'warningDays', v_warning_days,
    'suggestedInputs', pg_catalog.jsonb_build_object(
      'contract_support', least(5, round(v_contract / 20.0))::integer,
      'documentation', least(5, round(v_evidence / 20.0))::integer,
      'timeliness', least(5, round(v_procedural / 20.0))::integer,
      'witnesses', case when v_evidence_type = 'witness_statements' then 5 else 0 end));
end;
$function$;

-- The archived files of one case, for whoever may remove and restore them
-- there: the case's member, or a coordinator who can see the member and the
-- case. The list shows exactly the files restore_member_case_file accepts.
-- Names and sizes only, 50 a page by (archived_at, id), newest first.
create function public.list_archived_member_case_files(
  p_case_id uuid,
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
  if p_case_id is null or (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;
  return (
    with candidates as materialized (
      select f.id, f.case_id, f.filename, f.mime_type, f.size_bytes, f.archived_at
      from public.member_case_files f
      where f.case_id = p_case_id
        and f.archived_at is not null
        and f.confirmed_at is not null and f.removal_id is null and f.cleanup_requested_at is null
        and private.member_case_is_live(f.case_id)
        and (
          f.user_id = caller
          or (public.staff_can_see_user(f.user_id, 'coordinator')
            and private.member_case_visible_to_caller(f.case_id))
        )
        and exists (select 1 from storage.objects o
          where o.bucket_id = f.bucket_id and o.name = f.object_name)
        and (p_before is null or (f.archived_at, f.id) < (p_before, p_before_id))
      order by f.archived_at desc, f.id desc
      limit 51
    ), page as (
      select * from candidates order by archived_at desc, id desc limit 50
    )
    select pg_catalog.jsonb_build_object(
      'files', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', id, 'caseId', case_id, 'filename', filename, 'mimeType', mime_type,
          'sizeBytes', size_bytes, 'archivedAt', archived_at
        ) order by archived_at desc, id desc), '[]'::jsonb) from page),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > 50 then (
        select pg_catalog.jsonb_build_object('before', archived_at, 'id', id)
        from page order by archived_at, id limit 1
      ) end
    )
  );
end;
$function$;

-- Restore checks the same access again under the case lock and puts the file
-- back exactly as it was. Storage still checks the file's current safety
-- verdict on every byte read. Restoring sends, schedules or shares nothing.
create function public.restore_member_case_file(p_file_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  file_row public.member_case_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into file_row from public.member_case_files f
  where f.id = p_file_id
    and f.confirmed_at is not null and f.removal_id is null and f.cleanup_requested_at is null
    and private.member_case_is_live(f.case_id)
    and (
      f.user_id = caller
      or (public.staff_can_see_user(f.user_id, 'coordinator')
        and private.member_case_visible_to_caller(f.case_id))
    )
  for update of f;
  if file_row.id is null or not exists (
    select 1 from storage.objects o
    where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name
  ) then
    raise exception 'archived file unavailable' using errcode = '22023';
  end if;
  -- A repeated restore (a lost reply) answers with the file as it now is.
  if file_row.archived_at is not null then
    update public.member_case_files f
    set archived_at = null, archived_by = null
    where f.id = file_row.id
    returning * into file_row;
    perform private.learning_journal_append('case_file_restore', 'public.member_case_files', file_row.id::text, null,
      private.learning_fingerprint(private.learning_case_file_state(file_row.id)), null, '{}'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    'restored', true,
    'id', file_row.id, 'caseId', file_row.case_id, 'userId', file_row.user_id,
    'bucketId', file_row.bucket_id, 'objectName', file_row.object_name,
    'filename', file_row.filename, 'mimeType', file_row.mime_type,
    'sizeBytes', file_row.size_bytes, 'uploadedBy', file_row.uploaded_by,
    'confirmedAt', file_row.confirmed_at, 'createdAt', file_row.created_at);
end;
end;
$function$;

revoke all on function public.list_archived_member_case_files(uuid, timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.restore_member_case_file(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_member_case_files(uuid, timestamptz, uuid) to authenticated;
grant execute on function public.restore_member_case_file(uuid) to authenticated;

-- Archived form file bytes are read and written by nobody until a restore.

create or replace function private.can_read_member_form_object(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select not private.member_pin_session_restricted() and exists (
    select 1 from public.member_form_files ff join public.member_forms f on f.id=ff.form_id
    where ff.bucket_id=p_bucket and ff.object_name=p_name and ff.confirmed_at is not null and ff.archived_at is null
      and private.member_form_scope_and_identity_allowed(f)
      and (f.user_id=(select auth.uid())
        or (f.status in ('submitted','in_review','approved') and public.member_has_role(array['steward']) and public.staff_can_see_user(f.user_id,'steward'))
        or private.member_draft_shared_to_caller(f)));
$function$;

create or replace function private.can_write_member_form_object(p_bucket text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.member_form_files ff
    join public.member_forms f on f.id = ff.form_id
    where ff.bucket_id = p_bucket and ff.object_name = p_name
      and ff.uploaded_by = (select auth.uid()) and f.user_id = (select auth.uid())
      and f.status in ('draft', 'returned')
      and ff.archived_at is null
  );
$$;

-- The form's content fingerprint covers its current attachments only, so
-- archiving or restoring a file changes it and asks for the signatures again.

create or replace function private.form_content_digest(p_form_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  -- Only a sealed template's stored envelope makes the marker authoritative;
  -- an ordinary or legacy plaintext row's answers.legacyDigest is just an
  -- answer and never chooses the digest (#6363 round 1). The frozen digest
  -- covers a backfilled filing only while it stays in a frozen status with the
  -- digest it was submitted under: a returned form can change its attachments,
  -- so it and any later resubmission derive the live fingerprint (#6105).
  select case when private.form_template_is_sealed(f.template_key) and f.encrypted_content ? 'answers'
    and f.answers->>'sealed' = 'true' and f.answers ? 'legacyDigest'
    and f.status in ('submitted', 'in_review', 'approved')
    and f.content_digest = f.answers->>'legacyDigest' then f.answers->>'legacyDigest'
  else pg_catalog.encode(extensions.digest(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'formId', f.id,
      'templateKey', f.template_key,
      'templateVersion', f.template_version,
      'answers', f.answers,
      'attachments', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', ff.id, 'filename', ff.filename, 'mimeType', ff.mime_type,
          'sizeBytes', ff.size_bytes) order by ff.id)
        from public.member_form_files ff
        where ff.form_id = f.id and ff.confirmed_at is not null and ff.archived_at is null
      ), '[]'::jsonb)
    )::text, 'UTF8'), 'sha256'), 'hex') end
  from public.member_forms f where f.id = p_form_id;
$$;

create or replace function public.get_form_filing_status(p_form_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  rec record;
  current_digest text;
  filer_signature record;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.* into rec from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f where f.id = p_form_id;
  if not found or not (public.form_is_owned_by_caller(p_form_id)
    or (rec.status in ('submitted', 'in_review', 'approved')
      and public.member_has_role(array['steward'])
      and public.staff_can_see_user(rec.user_id, 'steward'))) then
    raise exception 'form unavailable' using errcode = '22023';
  end if;
  current_digest := private.form_content_digest(p_form_id);
  select s.signature_kind, s.typed_name into filer_signature
    from private.member_form_signatures s
    where s.form_id = rec.id and s.signer_kind = 'filer'
      and s.signer_user_id = rec.user_id and s.content_digest = current_digest;
  return pg_catalog.jsonb_build_object(
    'formId', rec.id, 'status', rec.status,
    'filerSigned', exists (select 1 from private.member_form_signatures s
      where s.form_id = rec.id and s.signer_kind = 'filer'
        and s.signer_user_id = rec.user_id and s.content_digest = current_digest),
    'filerSignedAt', rec.filer_signed_at,
    'signatureRequired', private.form_template_requires_signature(rec.template_key),
    'filerSignatureKind', filer_signature.signature_kind,
    'filerTypedName', filer_signature.typed_name,
    'cosignatures', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'cosignerId', c.id, 'kind', cs.signature_kind, 'typedName', cs.typed_name)
      order by c.invited_at, c.id)
      from public.member_form_cosigners c
      join private.member_form_signatures cs on cs.cosigner_id = c.id
        and cs.signer_kind = 'cosigner'
        and cs.signature_digest = c.signature_digest
        and cs.content_digest = current_digest
      where c.form_id = rec.id and c.status = 'accepted'), '[]'::jsonb),
    'contentDigest', rec.content_digest,
    'artifactDigest', rec.artifact_digest,
    'artifactApprovedAt', rec.artifact_approved_at,
    'uploadTimeZone', private.record_time_zone(rec.organization_id,
      (select chapter_id from public.member_profiles where id = caller)),
    'attachments', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', ff.id, 'bucketId', ff.bucket_id, 'objectName', ff.object_name,
      'filename', ff.filename, 'mimeType', ff.mime_type,
      'sizeBytes', ff.size_bytes, 'confirmedAt', ff.confirmed_at,
      'uploadExpiresAt', case when ff.confirmed_at is null then ff.upload_expires_at end,
      'scanCurrent', private.private_upload_is_current(ff.bucket_id, ff.object_name))
      order by ff.created_at, ff.id) from public.member_form_files ff
      where ff.form_id = rec.id and ff.archived_at is null), '[]'::jsonb));
end;
end;
$function$;

create or replace function public.submit_form(p_form_id uuid, p_expected jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  rec record;
  signature record;
  missing text;
  v_key text;
  had_event boolean;
  actual integer;
  current_digest text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.lock_member_form(p_form_id);
  select id, user_id, status, template_key, template_version, answers, encrypted_content into rec
    from public.member_forms where id = p_form_id for update;
  if not found or rec.user_id <> caller then raise exception 'form not found' using errcode = '22023'; end if;
  if rec.status not in ('draft', 'returned') then raise exception 'form not submittable' using errcode = '22023'; end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and deletion_requested_at is not null) then
    raise exception 'wait for attachment deletion to finish' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and confirmed_at is null) then
    raise exception 'wait for every attachment upload to finish' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files ff
             where ff.form_id = p_form_id and ff.deletion_requested_at is null and ff.archived_at is null
               and not private.private_upload_is_current(ff.bucket_id, ff.object_name)) then
    raise exception 'wait for every attachment inspection to finish' using errcode = '22023';
  end if;
  -- What the submitter reviewed (#8705), in the shape sign_member_form takes:
  -- compared under the form lock before the signature check and before
  -- anything is filed, so the filed content, and the signature that must
  -- cover it, are the reviewed ones.
  if p_expected is not null then
    if pg_catalog.jsonb_typeof(p_expected) <> 'object'
       or (private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'dataVersion'))
       or (not private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'answers'))
       or pg_catalog.jsonb_typeof(p_expected->'attachmentIds') is distinct from 'array' then
      raise exception 'expected review must name the reviewed answers and attachments' using errcode = '22023';
    end if;
    if (private.form_template_is_sealed(rec.template_key)
          and (p_expected->>'dataVersion') is distinct from (rec.encrypted_content #>> '{answers,dataVersion}'))
       or (not private.form_template_is_sealed(rec.template_key)
          and (p_expected->'answers') is distinct from rec.answers)
       or ((
          select coalesce(pg_catalog.array_agg(distinct ff.id::text order by ff.id::text), '{}'::text[])
            from public.member_form_files ff
            where ff.form_id = p_form_id and ff.confirmed_at is not null and ff.archived_at is null
        ) is distinct from (
          select coalesce(pg_catalog.array_agg(distinct pg_catalog.lower(seen.id) order by pg_catalog.lower(seen.id)), '{}'::text[])
            from pg_catalog.jsonb_array_elements_text(p_expected->'attachmentIds') seen(id)
        )) then
      raise exception 'form changed since review' using errcode = 'PT409',
        detail = 'form_changed_since_review';
    end if;
  end if;
  current_digest := private.form_content_digest(p_form_id);
  -- A signed-statement template needs the filer's current signature (drawn
  -- or typed); a template that is not one
  -- (private.form_template_requires_signature) submits without it.
  if private.form_template_requires_signature(rec.template_key) then
    select content_digest, signature_digest, strokes into signature
      from private.member_form_signatures
      where form_id = p_form_id and signer_kind = 'filer' and signer_user_id = caller;
    if signature.signature_digest is null
       or signature.content_digest <> current_digest
       or signature.signature_digest <> private.form_signature_digest(
         current_digest, caller, signature.strokes) then
      raise exception 'draw and save a current signature before submitting' using errcode = '22023';
    end if;
  end if;
  select k into missing
  from pg_catalog.unnest(private.form_required_keys(rec.template_key, rec.template_version)) as k
  -- The server-written "filled" list answers the check only for a sealed
  -- template's enveloped row; elsewhere answers.sealed and answers.filled are
  -- ordinary answers and cannot stand in for required ones (#6363 round 1).
  where case when private.form_template_is_sealed(rec.template_key) and rec.encrypted_content ? 'answers'
      and rec.answers->>'sealed' = 'true' then not coalesce(rec.answers->'filled' ? k, false)
    when pg_catalog.jsonb_typeof(rec.answers -> k) = 'array'
    then pg_catalog.jsonb_array_length(rec.answers -> k) = 0
    else pg_catalog.btrim(coalesce(rec.answers ->> k, '')) = '' end limit 1;
  if missing is not null then
    raise exception 'form incomplete: %', missing using errcode = '22023';
  end if;
  update public.member_forms set status='submitted', submitted_at=now(),
    review_note=null, content_digest=current_digest, updated_at=now()
    where id=p_form_id and user_id=caller;
  v_key := 'form-' || p_form_id::text;
  had_event := exists (select 1 from public.member_point_events
                       where user_id = caller and action_key = v_key);
  insert into public.member_action_log (user_id, action_key, action_kind)
    values (caller, v_key, 'form') on conflict (user_id, action_key) do nothing;
  select points into actual from public.member_point_events
    where user_id = caller and action_key = v_key;
  return pg_catalog.jsonb_build_object('status', 'submitted',
    'awardedPoints', case when had_event then 0 else coalesce(actual, 0) end);
end;
end
$function$;

CREATE OR REPLACE FUNCTION public.approve_form(p_form_id uuid, p_note text DEFAULT NULL::text, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  clean_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  rec record;
  signature record;
  current_digest text;
  approved_time timestamptz := now();
  frozen_digest text;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if clean_note is not null and (pg_catalog.char_length(clean_note) > 4000
      or pg_catalog.regexp_replace(clean_note,
        '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]') then
    raise exception 'note is invalid' using errcode = '22023';
  end if;
  perform private.lock_member_form(p_form_id);
  select f.id, f.user_id, f.status, f.template_key, f.template_version,
         f.answers, f.encrypted_content,
         coalesce(p.language, 'en') as lang into rec
    from (select scope_form.* from public.member_forms scope_form where private.member_form_scope_and_identity_allowed(scope_form)) f left join public.member_profiles p on p.id = f.user_id
    where f.id = p_form_id for update of f;
  if not found or rec.status not in ('submitted', 'in_review') or rec.user_id = caller
     or not public.staff_can_see_user(rec.user_id, 'steward') then
    raise exception 'form not found, not reviewable, or your own' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and deletion_requested_at is not null) then
    raise exception 'form has a pending attachment deletion' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and confirmed_at is null) then
    raise exception 'form has an unfinished attachment' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files ff
             where ff.form_id = p_form_id and ff.deletion_requested_at is null and ff.archived_at is null
               and not private.private_upload_is_current(ff.bucket_id, ff.object_name)) then
    raise exception 'form has an attachment without a current inspection' using errcode = '22023';
  end if;
  -- What the steward reviewed (#8707): the answers (ordinary) or the stored
  -- version (sealed), the confirmed attachments and the accepted co-signers
  -- the review showed, compared under the form lock before anything is
  -- approved, so a return and resubmission or a co-signer change after the
  -- steward's read is never approved unseen.
  if p_expected is not null then
    if pg_catalog.jsonb_typeof(p_expected) <> 'object'
       or (private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'dataVersion'))
       or (not private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'answers'))
       or pg_catalog.jsonb_typeof(p_expected->'attachmentIds') is distinct from 'array'
       or pg_catalog.jsonb_typeof(p_expected->'cosignerIds') is distinct from 'array' then
      raise exception 'expected review must name the reviewed answers, attachments and co-signers' using errcode = '22023';
    end if;
    if (private.form_template_is_sealed(rec.template_key)
          and (p_expected->>'dataVersion') is distinct from (rec.encrypted_content #>> '{answers,dataVersion}'))
       or (not private.form_template_is_sealed(rec.template_key)
          and (p_expected->'answers') is distinct from rec.answers)
       or ((
          select coalesce(pg_catalog.array_agg(distinct ff.id::text order by ff.id::text), '{}'::text[])
            from public.member_form_files ff
            where ff.form_id = p_form_id and ff.confirmed_at is not null and ff.archived_at is null
        ) is distinct from (
          select coalesce(pg_catalog.array_agg(distinct pg_catalog.lower(seen.id) order by pg_catalog.lower(seen.id)), '{}'::text[])
            from pg_catalog.jsonb_array_elements_text(p_expected->'attachmentIds') seen(id)
        ))
       or ((
          select coalesce(pg_catalog.array_agg(distinct c.id::text order by c.id::text), '{}'::text[])
            from public.member_form_cosigners c
            where c.form_id = p_form_id and c.status = 'accepted'
        ) is distinct from (
          select coalesce(pg_catalog.array_agg(distinct pg_catalog.lower(seen.id) order by pg_catalog.lower(seen.id)), '{}'::text[])
            from pg_catalog.jsonb_array_elements_text(p_expected->'cosignerIds') seen(id)
        )) then
      raise exception 'form changed since review' using errcode = 'PT409',
        detail = 'form_changed_since_review';
    end if;
  end if;
  current_digest := private.form_content_digest(p_form_id);
  select content_digest, signature_digest, strokes into signature
    from private.member_form_signatures
    where form_id = p_form_id and signer_kind = 'filer' and signer_user_id = rec.user_id;
  if signature.signature_digest is null
     or signature.content_digest <> current_digest
     or signature.signature_digest <> private.form_signature_digest(
       current_digest, rec.user_id, signature.strokes) then
    -- Only a signed-statement template needs it; any other is approved as
    -- unsigned, so no stale signature enters the approved artifact.
    if private.form_template_requires_signature(rec.template_key) then
      raise exception 'form does not have a current filer signature' using errcode = '22023';
    end if;
    signature.signature_digest := null;
  end if;
  if exists (
    select 1 from public.member_form_cosigners c
    where c.form_id = p_form_id and c.status = 'accepted'
      and (c.signature_digest is null or not exists (
        select 1 from private.member_form_signatures s
        where s.cosigner_id = c.id and s.signer_kind = 'cosigner'
          and s.content_digest = current_digest
          and s.signature_digest = c.signature_digest
          and s.signature_digest = private.form_signature_digest(
            current_digest, c.id, s.strokes)
      ))
  ) then
    raise exception 'form has an invalid co-signature' using errcode = '22023';
  end if;
  frozen_digest := private.form_artifact_digest(
    p_form_id, current_digest, signature.signature_digest,
    clean_note, caller, approved_time);
  update public.member_forms set
    status = 'approved', review_note = clean_note, reviewed_by = caller,
    reviewed_at = approved_time, content_digest = current_digest,
    artifact_digest = frozen_digest, artifact_approved_at = approved_time,
    artifact_approved_by = caller, updated_at = approved_time
  where id = p_form_id and private.member_form_case_readable(p_form_id);
  if rec.lang = 'es' then
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Formulario aprobado',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang)
        || ' — revisado y aprobado por tu delegado. Ya puedes descargar tu copia oficial de Union Ground.'
        || case when clean_note is not null then ' Abre Formularios para leer la nota de tu delegado.' else '' end, 'forms');
  else
    insert into public.member_notifications (user_id, title, body, kind)
    values (rec.user_id, 'Form approved',
      private.form_template_label_localized(rec.template_key, rec.template_version, rec.lang)
        || ' — reviewed and approved by your steward. Your Union Ground official filing copy is ready to download.'
        || case when clean_note is not null then ' Open Forms to read your steward''s note.' else '' end, 'forms');
  end if;
  return pg_catalog.jsonb_build_object(
    'formId', p_form_id, 'status', 'approved',
    'artifactDigest', frozen_digest, 'approvedAt', approved_time);
end;
end;
$function$;

create or replace function public.sign_member_form(
  p_form_id uuid, p_strokes jsonb, p_consent boolean, p_expected jsonb default null,
  p_typed_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  rec record;
  current_digest text;
  signed_time timestamptz := now();
  signed_digest text;
  signed_kind text := 'drawn';
  signed_name text;
  material jsonb := p_strokes;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_consent is distinct from true then
    raise exception 'signature consent required' using errcode = '22023';
  end if;
  if p_typed_name is null then
    perform private.validate_form_signature_strokes(p_strokes);
  elsif p_strokes is not null then
    raise exception 'sign by drawing or by typing your name, not both' using errcode = '22023';
  else
    signed_name := private.normalize_form_typed_signature(p_typed_name);
    signed_kind := 'typed';
    material := pg_catalog.jsonb_build_object('kind', 'typed', 'name', signed_name);
  end if;
  perform private.lock_member_form(p_form_id);
  select id, user_id, status, template_key, answers, encrypted_content into rec from public.member_forms
    where id = p_form_id for update;
  if not found or rec.user_id <> caller or rec.status not in ('draft', 'returned') then
    raise exception 'form not found or not signable' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and deletion_requested_at is not null) then
    raise exception 'wait for attachment deletion to finish' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id and confirmed_at is null) then
    raise exception 'wait for every attachment upload to finish' using errcode = '22023';
  end if;
  if p_expected is not null then
    if pg_catalog.jsonb_typeof(p_expected) <> 'object'
       or (private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'dataVersion'))
       or (not private.form_template_is_sealed(rec.template_key) and not (p_expected ? 'answers'))
       or pg_catalog.jsonb_typeof(p_expected->'attachmentIds') is distinct from 'array' then
      raise exception 'expected review must name the reviewed answers and attachments' using errcode = '22023';
    end if;
    if (private.form_template_is_sealed(rec.template_key)
          and (p_expected->>'dataVersion') is distinct from (rec.encrypted_content #>> '{answers,dataVersion}'))
       or (not private.form_template_is_sealed(rec.template_key)
          and (p_expected->'answers') is distinct from rec.answers)
       or ((
          select coalesce(pg_catalog.array_agg(distinct ff.id::text order by ff.id::text), '{}'::text[])
            from public.member_form_files ff
            where ff.form_id = p_form_id and ff.confirmed_at is not null and ff.archived_at is null
        ) is distinct from (
          select coalesce(pg_catalog.array_agg(distinct pg_catalog.lower(seen.id) order by pg_catalog.lower(seen.id)), '{}'::text[])
            from pg_catalog.jsonb_array_elements_text(p_expected->'attachmentIds') seen(id)
        )) then
      raise exception 'form changed since review' using errcode = 'PT409',
        detail = 'form_changed_since_review';
    end if;
  end if;
  current_digest := private.form_content_digest(p_form_id);
  signed_digest := private.form_signature_digest(current_digest, caller, material);
  insert into private.member_form_signatures (
    form_id, signer_kind, signer_user_id, strokes, signature_kind, typed_name,
    content_digest, signature_digest, consented_at
  ) values (
    p_form_id, 'filer', caller, material, signed_kind, signed_name,
    current_digest, signed_digest, signed_time
  )
  on conflict (form_id, signer_kind, signer_user_id) do update set
    strokes = excluded.strokes, signature_kind = excluded.signature_kind,
    typed_name = excluded.typed_name, content_digest = excluded.content_digest,
    signature_digest = excluded.signature_digest,
    consented_at = excluded.consented_at, created_at = now();
  update public.member_forms set
    filer_signed_at = signed_time, filer_signature_digest = signed_digest,
    content_digest = current_digest, updated_at = now()
  where id = p_form_id;
  return pg_catalog.jsonb_build_object(
    'formId', p_form_id, 'signedAt', signed_time, 'signatureKind', signed_kind,
    'signatureDigest', signed_digest, 'contentDigest', current_digest);
end;
end
$$;

CREATE OR REPLACE FUNCTION public.get_form_filing_payload(p_form_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  payload jsonb;
  rec record;
  current_digest text;
  filer_digest text;
  revalidated_digest text;
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  select f.*, p.chapter_id as owner_chapter into rec
  from (select scope_form.* from public.member_forms scope_form where private.member_form_actor_scope_and_identity_allowed(p_user_id,scope_form)) f
  left join public.member_profiles p on p.id = f.user_id
  where p_user_id is not null
    and f.id = p_form_id
    and f.status = 'approved'
    and f.artifact_digest is not null
    and (f.user_id = p_user_id or exists (
      select 1 from public.member_roles r
      where r.user_id = p_user_id
        and r.role = 'steward'
        and (r.chapter_id is null or r.chapter_id = p.chapter_id)
    ));
  if not found then raise exception 'filing unavailable' using errcode = '22023'; end if;

  current_digest := private.form_content_digest(p_form_id);
  select s.signature_digest into filer_digest
  from private.member_form_signatures s
  where s.form_id = p_form_id
    and s.signer_kind = 'filer'
    and s.signer_user_id = rec.user_id
    and s.content_digest = current_digest
    and s.signature_digest = rec.filer_signature_digest
    and s.signature_digest = private.form_signature_digest(
      current_digest, rec.user_id, s.strokes);
  -- A template that is not a signed statement may have been approved
  -- unsigned; the artifact digest below still binds whichever it was.
  if current_digest is null
     or rec.content_digest is distinct from current_digest
     or (filer_digest is null and private.form_template_requires_signature(rec.template_key)) then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.member_form_cosigners c
    where c.form_id = p_form_id and c.status = 'accepted'
      and (c.signature_digest is null or not exists (
        select 1 from private.member_form_signatures s
        where s.cosigner_id = c.id
          and s.signer_kind = 'cosigner'
          and s.signature_digest = c.signature_digest
          and s.content_digest = current_digest
          and s.signature_digest = private.form_signature_digest(
            current_digest, c.id, s.strokes)
      ))
  ) then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.member_form_files ff
    where ff.form_id = p_form_id and ff.confirmed_at is not null
      and ff.deletion_requested_at is null and ff.archived_at is null
      and not private.private_upload_is_current(ff.bucket_id, ff.object_name)
  ) then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;
  revalidated_digest := private.form_artifact_digest(
    p_form_id, current_digest, filer_digest, rec.review_note,
    rec.artifact_approved_by, rec.artifact_approved_at);
  if rec.artifact_digest is distinct from revalidated_digest then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;

  select pg_catalog.jsonb_build_object(
    'form', pg_catalog.to_jsonb(f),
    'template', pg_catalog.to_jsonb(t),
    'filer', pg_catalog.jsonb_build_object('id', p.id, 'name', p.full_name),
    'filerSignature', (select pg_catalog.jsonb_build_object(
      'strokes', s.strokes, 'signedAt', s.consented_at,
      'signatureDigest', s.signature_digest)
      from private.member_form_signatures s
      where s.form_id = f.id and s.signer_kind = 'filer'
        and s.signature_digest = f.filer_signature_digest
        and s.content_digest = f.content_digest),
    'cosigners', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', c.id, 'email', c.invited_email, 'status', c.status,
      'signedAt', c.signed_at, 'signatureDigest', c.signature_digest,
      'strokes', cs.strokes)
      order by c.invited_at, c.id)
      from public.member_form_cosigners c
      left join private.member_form_signatures cs on cs.cosigner_id = c.id
        and cs.signature_digest = c.signature_digest
        and cs.content_digest = f.content_digest
      where c.form_id = f.id), '[]'::jsonb),
    'attachments', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ff)
      order by ff.created_at, ff.id) from public.member_form_files ff
      where ff.form_id = f.id and ff.confirmed_at is not null and ff.archived_at is null
        and private.private_upload_is_current(ff.bucket_id, ff.object_name)), '[]'::jsonb),
    'approval', pg_catalog.jsonb_build_object(
      'approvedBy', f.artifact_approved_by, 'approvedAt', f.artifact_approved_at,
      'reviewerName', rp.full_name, 'note', f.review_note,
      'artifactDigest', f.artifact_digest)
  ) into payload
  from (select scope_form.* from public.member_forms scope_form where private.member_form_actor_scope_and_identity_allowed(p_user_id,scope_form)) f
  join public.form_templates t on t.key = f.template_key and t.version = f.template_version
  left join public.member_profiles p on p.id = f.user_id
  left join public.member_profiles rp on rp.id = f.artifact_approved_by
  where p_user_id is not null
    and f.id = p_form_id
    and f.status = 'approved'
    and f.artifact_digest is not null
    and (f.user_id = p_user_id or exists (
      select 1 from public.member_roles r
      where r.user_id = p_user_id
        and r.role = 'steward'
         and (r.chapter_id is null or r.chapter_id = p.chapter_id)
     ));
  if payload is null then raise exception 'filing unavailable' using errcode = '22023'; end if;
  return payload;
end
$function$;

-- An archived file no longer takes one of a form's 20 attachment places.

create or replace function public.register_member_form_file(p_form_id uuid, p_filename text, p_mime_type text, p_size_bytes bigint)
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

-- A removed (archived) file, like a removed one before, does not keep a
-- learning-period Undo of the case from running.

CREATE OR REPLACE FUNCTION private.learning_undo_case(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  case_row public.member_cases%rowtype;
  earlier jsonb;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_state(target);
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'case_create' then return null; end if;
    return private.learning_case_state_from(
      (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  end if;
  select c.* into case_row from public.member_cases c where c.id = target;
  if p_mode = 'check' then
    -- Today's rule for changing the case: its owner, or staff who can work on it.
    if case_row.id is null or not private.mfa_satisfied() or not (
        (case_row.user_id = caller and private.chapter_case_readable(case_row))
        or private.casework_staff_can_access(case_row.id)
        -- Whoever opened the case at intake may undo that, under the same
        -- intake rule open_member_case applies, assigned or not.
        or (p_entry ->> 'action_kind' = 'case_create' and (
          private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')))) then
      raise exception 'you can no longer change this case' using errcode = '42501';
    end if;
    -- Undoing a member's own edit is still the member changing status,
    -- deadline and step: refused once a steward, a coordinator or an
    -- organization procedure holds the case, as update_my_member_case refuses
    -- the edit itself (#7980). Staff who can work on the case keep their undo,
    -- and so does an undo whose chain also undoes the caller's own creation of
    -- this case: the case goes as a whole, under the case_create checks below.
    if p_entry ->> 'action_kind' = 'case_edit' and not private.casework_staff_can_access(case_row.id)
       and not exists (
         select 1 from private.learning_action_journal created
         where created.id::text in (select pg_catalog.jsonb_array_elements_text(coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)))
           and created.action_kind = 'case_create'
           and created.target_table = 'public.member_cases'
           and created.target_id = target::text
           and created.actor_user_id = caller)
       and private.member_case_managed(case_row) then
      raise exception 'case is managed by its representative' using errcode = '42501';
    end if;
    -- A step this edit moved cannot go back by hand once a procedure governs
    -- the case: the procedure's own transition is the only way to move it.
    -- The step is the one the newer undos in this chain leave (projected).
    if p_entry ->> 'action_kind' = 'case_edit'
       and coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) is distinct from (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)
       and private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null
       -- A step the caller's own transition moved goes back by the reverse
       -- transition (20261104123000); any other step change still does not.
       and not exists (select 1 from public.casework_step_transitions st
         where st.case_id = target and st.to_step = coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) and st.transitioned_by = caller
           and st.from_step = (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)) then
      raise exception 'this case now follows a procedure; move its step there' using errcode = '55000';
    end if;
    -- Opening a case is undone only while nobody else has worked on it:
    -- no one else's note, contact, file, outcome, audited action or change
    -- in its history.
    if p_entry ->> 'action_kind' = 'case_create' and (
        exists (select 1 from public.member_case_updates u
          where u.case_id = target and u.learning_undone_at is null and u.author_user_id is distinct from caller)
        or exists (select 1 from public.member_case_files f
          where f.case_id = target and f.removal_requested_at is null and f.archived_at is null and f.uploaded_by is distinct from caller)
        or exists (select 1 from public.member_case_outcomes o where o.case_id = target and o.recorded_by is distinct from caller)
        or exists (select 1 from public.member_case_contacts k where k.case_id = target and k.coordinator_id is distinct from caller)
        or exists (select 1 from public.coordinator_case_audit a where a.case_id = target and a.actor_id is distinct from caller)
        -- A President's review and a steward's identity-privacy decision
        -- leave no case history row, so they are checked here (#7000 r2s2, r2g1).
        or exists (select 1 from public.member_vp_case_reviews r where r.case_id = target and r.reviewed_by is distinct from caller)
        -- An administrator's Action Lab action on the case (#7000 r3s3).
        or exists (select 1 from public.organization_object_action_runs a
          where a.target_kind = 'member_case' and a.target_id = target and a.actor_user_id is distinct from caller)
        or exists (select 1 from public.member_admin_audit a
          where a.action = 'grievance_identity_visibility_updated' and a.detail ->> 'caseId' = target::text
            and a.actor is distinct from caller)
        or exists (select 1 from private.casework_record_versions v
          where v.case_id = target and v.actor is not null and v.actor is distinct from caller)) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    -- Conversion also changed a staff-managed report. Changing the task or
    -- case alone is insufficient: recheck convert_member_intake_report's
    -- current role and same-chapter readable-profile predicate before any
    -- restoring write. An ordinary creation carries no report image.
    if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is not null
       and (not public.member_has_role(array['steward', 'coordinator'])
         or not exists (
           select 1 from public.member_intake_reports r
           join public.member_profiles p on p.id = caller
           where r.id = (p_entry -> 'before_image' -> 'intake_report' ->> 'id')::uuid
             and p.chapter_id = r.chapter_id)) then
      raise exception 'intake staff role required' using errcode = '42501';
    end if;
    if p_entry ->> 'action_kind' = 'case_create' then
      -- Ordinary staff intake uses open_member_case's current predicate.
      -- Conversion, import and approved forms have their own gates instead;
      -- none acquires an unrelated intake requirement from this handler.
      if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is null
         and not exists (select 1 from public.member_forms f where f.case_id = target)
         and not exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and case_row.user_id is distinct from caller
         and not (private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')) then
        raise exception 'case intake authority required' using errcode = '42501';
      end if;
      -- Freeing an approved form is open_form_as_case's steward-only action,
      -- even when an admin or coordinator could otherwise open a case.
      -- Evaluate the unlinked form the forward writer saw, without changing
      -- its stored row: linked-case readability is not form-opening authority.
      if exists (select 1 from public.member_forms f where f.case_id = target)
         and (not public.member_has_role(array['steward']) or exists (
           select 1 from public.member_forms f where f.case_id = target
             and (f.user_id = caller or not private.member_form_scope_and_identity_allowed(
                 pg_catalog.jsonb_populate_record(f, '{"case_id": null}'::jsonb))
               or not public.staff_can_see_user(f.user_id, 'steward')))) then
        raise exception 'steward role and form scope required' using errcode = '42501';
      end if;
      -- Import children retain the parent's provenance. A broad case role
      -- must not stand in for the import writer's current organization admin.
      if exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and private.require_member_operations_admin() is distinct from case_row.organization_id then
        raise exception 'admin role required' using errcode = '42501';
      end if;
    end if;
    -- A report the record was converted from must still stand as conversion
    -- left it; anyone's later triage refuses the undo.
    if not private.learning_intake_report_unchanged(p_entry -> 'before_image' -> 'intake_report') then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if p_entry ->> 'action_kind' = 'case_create' then
    update public.member_cases c set learning_undone_at = pg_catalog.clock_timestamp()
    where c.id = target and c.learning_undone_at is null;
    -- A form the case was opened from can be opened as a case again.
    update public.member_forms f set case_id = null, updated_at = pg_catalog.now() where f.case_id = target;
    -- An intake report converted into the case goes back to how it stood.
    perform private.learning_restore_intake_report(p_entry -> 'before_image' -> 'intake_report');
    return null;
  end if;
  earlier := private.learning_case_state_from(
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  if earlier is null then
    raise exception 'this practice action can no longer be undone' using errcode = '55000';
  end if;
  perform private.restore_case_deadline_zone('member_cases', target,
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  update public.member_cases c
  set title = earlier ->> 'title', deadline = (earlier ->> 'deadline')::date, case_type = earlier ->> 'case_type',
      articles = earlier ->> 'articles', status = earlier ->> 'status', description = earlier ->> 'description',
      filing_status = earlier ->> 'filing_status', incident_date = (earlier ->> 'incident_date')::date,
      remedy_sought = earlier ->> 'remedy_sought'
  where c.id = target;
  -- An unused restore never outlives its statement.
  perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
  -- The step guard fires only on a real change; a step the edit did not
  -- move is left alone.
  if case_row.step is distinct from earlier ->> 'step' then
    if private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null then
      perform private.learning_reverse_transition(target, case_row.step, earlier ->> 'step');
    end if;
    update public.member_cases c set step = earlier ->> 'step' where c.id = target;
  end if;
  return null;
end;
end;
$function$;

-- Removing an accepted form file archives it; who may remove it is unchanged:
-- the filer, on their own draft or returned form. The signatures are asked
-- for again, as a removal did. An upload that was never accepted (an abandoned
-- upload) keeps the deletion path: the files route deletes its bytes and
-- finalize_member_form_file_removal retires the row.
create or replace function public.request_member_form_file_removal(p_file_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  form_id uuid;
  rec public.member_form_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select ff.form_id into form_id from public.member_form_files ff where ff.id = p_file_id;
  if form_id is null then raise exception 'file unavailable' using errcode = '22023'; end if;
  perform private.lock_member_form(form_id);
  select ff.* into rec from public.member_form_files ff
    join public.member_forms f on f.id = ff.form_id
    where ff.id = p_file_id and f.user_id = caller
      and f.status in ('draft', 'returned') for update of f, ff;
  if rec.id is null or (rec.deletion_requested_by is not null
      and rec.deletion_requested_by <> caller) then
    raise exception 'file unavailable' using errcode = '22023';
  end if;
  if rec.confirmed_at is not null and rec.deletion_requested_at is null then
    if rec.archived_at is null then
      update public.member_form_files
        set archived_at = pg_catalog.now(), archived_by = caller
        where id = rec.id returning * into rec;
      perform private.invalidate_member_form_signatures(rec.form_id);
    end if;
    return pg_catalog.jsonb_build_object(
      'id', rec.id, 'formId', rec.form_id, 'archived', true, 'archivedAt', rec.archived_at);
  end if;
  if rec.deletion_requested_at is null then
    update public.member_form_files
      set deletion_requested_at = now(), deletion_requested_by = caller
      where id = rec.id returning * into rec;
    perform private.invalidate_member_form_signatures(rec.form_id);
  end if;
  return pg_catalog.jsonb_build_object(
    'id', rec.id, 'formId', rec.form_id, 'bucketId', rec.bucket_id,
    'objectName', rec.object_name, 'deletionRequestedAt', rec.deletion_requested_at);
end;
end
$function$;

-- The archived files of one form, for its filer while the form is a draft or
-- returned: exactly the files restore_member_form_file accepts. Names and
-- sizes only, 50 a page by (archived_at, id), newest first.
create function public.list_archived_member_form_files(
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
      select ff.id, ff.form_id, ff.filename, ff.mime_type, ff.size_bytes, ff.archived_at
      from public.member_form_files ff
      join public.member_forms f on f.id = ff.form_id
      where ff.form_id = p_form_id
        and f.user_id = caller and f.status in ('draft', 'returned')
        and ff.archived_at is not null
        and ff.confirmed_at is not null and ff.deletion_requested_at is null
        and exists (select 1 from storage.objects o
          where o.bucket_id = ff.bucket_id and o.name = ff.object_name)
        and (p_before is null or (ff.archived_at, ff.id) < (p_before, p_before_id))
      order by ff.archived_at desc, ff.id desc
      limit 51
    ), page as (
      select * from candidates order by archived_at desc, id desc limit 50
    )
    select pg_catalog.jsonb_build_object(
      'files', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', id, 'formId', form_id, 'filename', filename, 'mimeType', mime_type,
          'sizeBytes', size_bytes, 'archivedAt', archived_at
        ) order by archived_at desc, id desc), '[]'::jsonb) from page),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > 50 then (
        select pg_catalog.jsonb_build_object('before', archived_at, 'id', id)
        from page order by archived_at, id limit 1
      ) end
    )
  );
end;
$function$;

-- Restore checks the filer again under the form lock, puts the file back and
-- asks for the signatures again, as adding a file does. A submitted, approved
-- or archived form takes no file back.
create function public.restore_member_form_file(p_file_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  form_id uuid;
  rec public.member_form_files%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select ff.form_id into form_id from public.member_form_files ff where ff.id = p_file_id;
  if form_id is null then raise exception 'archived file unavailable' using errcode = '22023'; end if;
  perform private.lock_member_form(form_id);
  select ff.* into rec from public.member_form_files ff
    join public.member_forms f on f.id = ff.form_id
    where ff.id = p_file_id and f.user_id = caller
      and f.status in ('draft', 'returned')
      and ff.confirmed_at is not null and ff.deletion_requested_at is null
    for update of f, ff;
  if rec.id is null or not exists (
    select 1 from storage.objects o
    where o.bucket_id = rec.bucket_id and o.name = rec.object_name
  ) then
    raise exception 'archived file unavailable' using errcode = '22023';
  end if;
  -- A repeated restore (a lost reply) answers with the file as it now is.
  if rec.archived_at is not null then
    -- The form's 20 attachment places are counted as register_member_form_file counts them.
    if (select count(*) from public.member_form_files current_file
        where current_file.form_id = rec.form_id and current_file.archived_at is null) >= 20 then
      raise exception 'attachment limit reached (max 20)' using errcode = '22023';
    end if;
    update public.member_form_files
      set archived_at = null, archived_by = null
      where id = rec.id returning * into rec;
    perform private.invalidate_member_form_signatures(rec.form_id);
  end if;
  return pg_catalog.jsonb_build_object(
    'restored', true,
    'id', rec.id, 'formId', rec.form_id, 'bucketId', rec.bucket_id,
    'objectName', rec.object_name, 'filename', rec.filename,
    'mimeType', rec.mime_type, 'sizeBytes', rec.size_bytes,
    'confirmedAt', rec.confirmed_at, 'createdAt', rec.created_at);
end;
end
$function$;

revoke all on function public.list_archived_member_form_files(uuid, timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.restore_member_form_file(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_member_form_files(uuid, timestamptz, uuid) to authenticated;
grant execute on function public.restore_member_form_file(uuid) to authenticated;

-- Refresh the lifecycle review receipts of the replaced functions and the two
-- re-created key triggers; nothing else is waived.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'public'
    and s.table_name in ('member_case_files', 'member_form_files') and s.object_name = 'z99_case_graph_keys')
  or (s.kind = 'function' and (s.schema_name, pg_catalog.split_part(s.object_name, '(', 1)) in (
    ('private', 'can_read_member_case_object'), ('private', 'can_write_member_case_object'),
    ('private', 'learning_case_file_state'), ('private', 'learning_undo_case_file'),
    ('public', 'request_member_case_file_removal'), ('public', 'remove_member_case_file'),
    ('public', 'get_case_queue_next_actions'), ('public', 'casework_suggest_case_strength'),
    ('public', 'list_archived_member_case_files'), ('public', 'restore_member_case_file'),
    ('private', 'can_read_member_form_object'), ('private', 'can_write_member_form_object'),
    ('private', 'form_content_digest'), ('public', 'get_form_filing_status'),
    ('public', 'submit_form'), ('public', 'approve_form'), ('public', 'sign_member_form'),
    ('public', 'get_form_filing_payload'),
    ('public', 'request_member_form_file_removal'),
    ('public', 'register_member_form_file'), ('private', 'learning_undo_case'),
    ('public', 'list_archived_member_form_files'), ('public', 'restore_member_form_file')))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $assert_file_archive_trigger_review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the case and form file archive';
  end if;
end;
$assert_file_archive_trigger_review$;

notify pgrst, 'reload schema';
commit;
