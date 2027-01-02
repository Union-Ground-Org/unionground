-- REQ-UNIONGROUND-DEMO-SEED-ATTACHES-ITS-OWN-CASE-EVIDENCE-FILES-20261125 (#10088)
--
-- Demo walk row 84: no demo case has an evidence file, so the demo's next
-- actions say "no evidence" on every deadline item. The demo seed may attach a
-- small fictional document to a case only while it can prove, under the
-- case-graph lock, that the case is still the one its reviewed plan names and
-- that nobody has touched it since the reviewed census; and it may
-- remove only files it made itself. The product's begin, confirm and removal
-- functions cannot give that proof (they lock for the signed-in caller and
-- require a person's session), so this migration adds a separate path for the
-- the operator. The product functions are not changed.
--
-- Who calls: only the operator's signed psql batches, which connect
-- directly to the database and run `set local role service_role` with the
-- JWT role claim service_role. The five entry points are granted to
-- service_role alone (revoked from public, anon and authenticated), and the
-- shared guard also refuses a service_role call that came in through the Data
-- API (session user authenticator), so a service key alone cannot reach them.
-- the operator coordinates the byte handoff with the trusted SAMPLE
-- server, which encrypts them with the SAMPLE sensitive-document key and
-- uses the existing service-only envelope writer and Storage upload with the
-- reservation's upload token in custom object metadata. This
-- path does not use a shared demo member's practice-only upload session.
--
-- SAMPLE only, by a server fact: before any row is read, each of the five
-- entry points requires the out-of-band SAMPLE installation binding
-- (private.demo_seed_installation_bindings, 20260826168000) to match this
-- cluster's system identifier and this database's oid, exactly as
-- configure_notification_dispatch (20261009220000) does. Migrations never write
-- that binding and every role is revoked from it, so on every other database,
-- Production included, each entry-point call refuses, and the receipts table
-- stays empty. (The private helpers carry no guard; no client role can call
-- them, and only the entry points do.)
-- The case-file capability starts disabled on existing and future bindings.
-- The writers first take the unscoped case-graph lock, then run the guard.
-- Neither step reads a call argument or any case, receipt, or file data.
--
-- The flow per file: demo_seed_case_file_census (the reviewed read: the
-- case's expected fields and its activity per table); demo_seed_begin_case_file
-- (the operator) mints the pending row with the case owner as uploader; the
-- trusted SAMPLE server uploads the bytes; demo_seed_confirm_case_file (database
-- lane) confirms. demo_seed_case_file_status lists a run's receipts for
-- resume. demo_seed_remove_case_file removes a confirmed seed file through the
-- product's removal request, or aborts a pending one with the cleanup mark;
-- the daily reconcile tick deletes the stored bytes and the row the product's
-- way.
--
-- "Untouched since the census" reads these durable records of a
-- person: private.casework_record_versions rows with an actor (every write to
-- the case row and the casework tables); casework_audit_events,
-- coordinator_case_audit, member_case_assignment_audit, chapter_contact_log_versions
-- and chapter_record_versions by their time (and the audit events by actor);
-- private.learning_action_journal entries with an actor that name the case;
-- the most recent reversible action on case-linked channel posts, polls and
-- reminders; the action times of every other table tied to the case (see the case graph
-- below); and, at any age, every file the seed did not make: live rows,
-- private.private_upload_scans tombstones (every stored object leaves one, and
-- it outlives the object and its row), the learning journal's case_file_upload
-- and case_file_remove entries and private.attachment_removal_receipts for
-- those files. What none of them can show is a hard delete of a row in a table
-- that keeps no version and no journal entry, made before the census.
--
-- A receipt names one file row for life: the row its begin inserted, as its
-- INSERT ... RETURNING gave it (its id, its server-made created_at, its object
-- name and its uploader). The product's begin never takes created_at from a
-- caller, so no later row can carry the same identity. Begin replay, confirm,
-- remove and status compare that identity under the lock. The receipt is
-- closed for good the moment its row is deleted (the AFTER DELETE trigger on
-- member_case_files below), and remove closes it too if it ever finds the row
-- gone or replaced. A closed receipt, or one whose row fails the comparison,
-- never leads to a write on any file row: begin and confirm refuse, and remove
-- records its removal id on the receipt only.
--
-- The seed writes no learning journal entry: an entry would read as a
-- person's action (and would trip the check above). No reader of a case file
-- needs one: the evidence lists and next actions read member_case_files, and
-- the bytes are read through /api/sensitive-case-files.
--
-- Confirm on a row the seed already confirmed answers with that row as an
-- acknowledgment of the earlier confirmation only; it re-checks nothing then.
--
-- No inspection verdict is recorded and no inspection allowance is spent: the
-- product trusts only a verdict its scanner route writes, and every verdict
-- ages out within 24 hours anyway. Storage's quarantine policy and the read
-- route still refuse the bytes until a clean verdict exists, so the first
-- person to open a seed file runs the product's ordinary file check, as for any
-- file a day old (the steward library seed works the same way,
-- the demo seed).
begin;
set local lock_timeout = '5s';

alter table private.demo_seed_installation_bindings
  add column case_files_enabled boolean not null default false,
  add column case_files_census_key bytea not null default extensions.gen_random_bytes(32);
alter table private.private_upload_scans add column demo_seed_upload_proof bytea;

-- The seed's receipts: one row per file the seed began. Keyed by the file id
-- without a foreign key to the file row, so a receipt outlives the reconcile
-- tick's retirement of its row and a replayed removal still answers.
create table private.demo_seed_case_files (
  file_id uuid primary key,
  run_id uuid not null,
  case_id uuid not null references public.member_cases(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- n of uuidFor('demo-seed-bot-v1', 'case-evidence', case, n): the seed's ids.
  file_index integer not null check (file_index between 1 and 2),
  -- The plaintext digest the seed computed. Recorded for the seed's own
  -- reconciliation; the server cannot check it (the stored bytes are
  -- ciphertext and the key never reaches the database).
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  -- The server-issued proof and timestamp from the census used at begin.
  census_fingerprint text not null check (census_fingerprint ~ '^[0-9a-f]{64}$'),
  census_at timestamptz not null,
  -- The one file row this receipt names, from the begin's INSERT ... RETURNING:
  -- its server-made creation time (the product's begin never takes one from a
  -- caller), its object name and its uploader.
  row_created_at timestamptz not null,
  object_name text not null,
  uploaded_by uuid not null,
  -- The case-graph digest (private.demo_seed_case_graph_digest) the begin left.
  case_fingerprint text not null check (case_fingerprint ~ '^[0-9a-f]{32}$'),
  upload_token uuid not null default pg_catalog.gen_random_uuid(),
  began_at timestamptz not null default pg_catalog.clock_timestamp(),
  confirmed_at timestamptz,
  object_id uuid,
  object_version text,
  removal_id uuid,
  removal_requested_at timestamptz,
  -- Set, for good, the moment the receipt's own row is deleted (the trigger
  -- below), or when remove finds that row gone or replaced.
  closed_at timestamptz,
  unique (case_id, file_index),
  check ((confirmed_at is null) = (object_id is null)),
  check ((removal_id is null) = (removal_requested_at is null))
);
create index demo_seed_case_files_run_idx on private.demo_seed_case_files(run_id);
alter table private.demo_seed_case_files enable row level security;
revoke all on table private.demo_seed_case_files from public, anon, authenticated, service_role;

-- Remember actions whose rows or links may disappear without an audit entry.
-- Keep one timestamp per case and no actor data.
create table private.demo_seed_case_transient_activity (
  case_id uuid primary key references public.member_cases(id) on delete cascade,
  changed_at timestamptz not null
);
alter table private.demo_seed_case_transient_activity enable row level security;
revoke all on table private.demo_seed_case_transient_activity from public, anon, authenticated, service_role;

-- Join the established account/case locking protocol, including FK actions.
create trigger a00_case_graph_lock before insert or update or delete on private.demo_seed_case_files
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.demo_seed_case_files
for each row execute function private.lock_case_graph_row_keys('', '{case_id}');
create trigger a00_case_graph_lock before insert or update or delete on private.demo_seed_case_transient_activity
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.demo_seed_case_transient_activity
for each row execute function private.lock_case_graph_row_keys('', '{case_id}');

insert into private.account_lifecycle_transitive_fk_manifest
  (parent_schema_name, parent_table_name, schema_name, table_name, constraint_name,
   delete_disposition, review_reason)
values
  ('public', 'member_cases', 'private', 'demo_seed_case_files',
   'demo_seed_case_files_case_id_fkey', 'cascade',
   'The demo seed''s receipts for the evidence files it attached to a case; they live exactly as long as the case and hold no personal data.'),
  ('public', 'member_cases', 'private', 'demo_seed_case_transient_activity',
   'demo_seed_case_transient_activity_case_id_fkey', 'cascade',
   'The last transient case activity; one timestamp with no actor data, removed with the case.');

-- NULL means this database has no matching SAMPLE binding.
create function private.demo_seed_case_files_sample_enabled()
returns boolean language sql stable set search_path = '' as $function$
  select binding.case_files_enabled
  from private.demo_seed_installation_bindings binding
  cross join pg_catalog.pg_control_system() control
  join pg_catalog.pg_database d on d.datname = pg_catalog.current_database()
  where binding.project_ref = 'sampledemoprojectref'
    and binding.system_identifier = control.system_identifier::numeric and binding.database_oid = d.oid
$function$;
revoke all on function private.demo_seed_case_files_sample_enabled() from public, anon, authenticated, service_role;

create function private.demo_seed_case_capture_transient_activity()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare
  target_case_id uuid;
  post_id uuid;
begin
  -- Re-enter the unscoped lock already held by the product write.
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  if (select auth.uid()) is null or private.demo_seed_case_files_sample_enabled() is not true then
    return null;
  end if;

  if tg_table_name = 'steward_private_reminders' then
    -- After a detach or remove, its former case is no longer in the graph.
    target_case_id := old.case_id;
  else
    if tg_table_name = 'chapter_channel_poll_votes' then
      select poll.post_id into post_id from public.chapter_channel_polls poll where poll.id = old.poll_id;
    else
      post_id := case when tg_op = 'DELETE' then old.channel_post_id else new.channel_post_id end;
    end if;
    select t.case_id into target_case_id from public.chapter_thread_posts p
    join public.chapter_threads t on t.id = p.thread_id
    where p.id = post_id;
  end if;

  -- A cascade may already have removed the related case.
  insert into private.demo_seed_case_transient_activity as activity (case_id, changed_at)
  select c.id, pg_catalog.clock_timestamp()
  from public.member_cases c where c.id = target_case_id
  on conflict (case_id) do update
  set changed_at = greatest(activity.changed_at + interval '1 microsecond', excluded.changed_at);
  return null;
end;
$function$;
revoke all on function private.demo_seed_case_capture_transient_activity() from public, anon, authenticated, service_role;

create trigger demo_seed_case_post_mark_inserted after insert on public.member_message_reactions
for each row when (new.channel_post_id is not null) execute function private.demo_seed_case_capture_transient_activity();
create trigger demo_seed_case_post_mark_deleted after delete on public.member_message_reactions
for each row when (old.channel_post_id is not null) execute function private.demo_seed_case_capture_transient_activity();
create trigger demo_seed_case_post_mark_inserted after insert on public.member_saved_messages
for each row when (new.channel_post_id is not null) execute function private.demo_seed_case_capture_transient_activity();
create trigger demo_seed_case_post_mark_deleted after delete on public.member_saved_messages
for each row when (old.channel_post_id is not null) execute function private.demo_seed_case_capture_transient_activity();
create trigger demo_seed_case_poll_vote_deleted after delete on public.chapter_channel_poll_votes
for each row execute function private.demo_seed_case_capture_transient_activity();
create trigger demo_seed_case_reminder_detached after update of case_id on private.steward_private_reminders
for each row when (old.case_id is not null and old.case_id is distinct from new.case_id)
execute function private.demo_seed_case_capture_transient_activity();
create trigger demo_seed_case_reminder_deleted after delete on private.steward_private_reminders
for each row when (old.case_id is not null) execute function private.demo_seed_case_capture_transient_activity();

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where (schema_name = 'private' and table_name in ('demo_seed_case_files', 'demo_seed_case_transient_activity'))
   or (schema_name = 'public' and table_name in ('member_message_reactions', 'member_saved_messages')
       and object_name in ('demo_seed_case_post_mark_inserted', 'demo_seed_case_post_mark_deleted'))
   or (schema_name = 'public' and table_name = 'chapter_channel_poll_votes' and object_name = 'demo_seed_case_poll_vote_deleted')
   or (schema_name = 'private' and table_name = 'steward_private_reminders'
       and object_name in ('demo_seed_case_reminder_detached', 'demo_seed_case_reminder_deleted'))
   or (schema_name = 'private' and kind = 'function' and object_name in
       ('demo_seed_case_capture_transient_activity()', 'demo_seed_case_files_sample_enabled()'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

-- A direct service_role session and the enabled SAMPLE installation are
-- both required before any caller-provided argument is read.
create function private.demo_seed_case_files_require_sample()
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare
  enabled boolean;
begin
  if pg_catalog.current_setting('role', true) is distinct from 'service_role'
     or (select auth.role()) is distinct from 'service_role' or (select auth.uid()) is not null
     or session_user = 'authenticator' then
    raise exception 'demo seed case files run only in the operator''s service_role session' using errcode = '42501';
  end if;
  enabled := private.demo_seed_case_files_sample_enabled();
  if enabled is null then
    raise exception 'demo seed case files: database identity is not bound to SAMPLE' using errcode = '42501';
  end if;
  if not enabled then
    raise exception 'demo seed case files: disabled on SAMPLE' using errcode = '42501';
  end if;
end;
$function$;
revoke all on function private.demo_seed_case_files_require_sample() from public, anon, authenticated, service_role;

-- The seed's deterministic file id, as the demo seed uuidFor
-- computes it: uuidFor('demo-seed-bot-v1', 'case-evidence', case, n).
create function private.demo_seed_case_file_id(p_case_id uuid, p_file_index integer)
returns uuid language sql immutable set search_path = '' as $function$
  with h as (
    select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      'demo:demo-seed-bot-v1:case-evidence:' || p_case_id::text || ':' || p_file_index::text, 'UTF8')), 'hex') as hex
  )
  select (pg_catalog.substr(hex, 1, 8) || '-' || pg_catalog.substr(hex, 9, 4) || '-4' || pg_catalog.substr(hex, 14, 3)
    || '-a' || pg_catalog.substr(hex, 18, 3) || '-' || pg_catalog.substr(hex, 21, 12))::uuid from h
$function$;
revoke all on function private.demo_seed_case_file_id(uuid, integer) from public, anon, authenticated, service_role;

-- The reviewed fields of a case: the census returns them, the plan carries
-- them, and the begin compares each one under the lock, all through
-- private.demo_seed_case_expected below, so the two agree by construction.
-- Field by field rather than an md5 of the whole row: the deadline sweeps
-- stamp notice columns and updated_at on a case without a person acting, and
-- a whole-row digest would refuse such a case falsely between the census and
-- the begin. A person's change to any other column is caught as activity
-- (a captured version with its actor) and by the confirm's case-graph digest.
create function private.demo_seed_case_expected_fields()
returns text[] language sql immutable set search_path = '' as $function$
  select array['id','user_id','organization_id','chapter_id','reference','title','status','is_restricted','created_at']::text[]
$function$;
revoke all on function private.demo_seed_case_expected_fields() from public, anon, authenticated, service_role;

create function private.demo_seed_case_expected(p_case public.member_cases)
returns jsonb language sql stable set search_path = '' as $function$
  select pg_catalog.jsonb_object_agg(k.key, k.value) from pg_catalog.jsonb_each(pg_catalog.to_jsonb(p_case)) k
  where k.key = any(private.demo_seed_case_expected_fields())
$function$;
revoke all on function private.demo_seed_case_expected(public.member_cases) from public, anon, authenticated, service_role;

-- The case graph: every table reachable from public.member_cases by foreign
-- keys (tests/demo-seed-case-files-db.test.js pins this list against the live
-- catalog, so a new child table fails it until it is classified here).
-- excluded: private.account_lifecycle_case_scope: account-lifecycle bookkeeping written only by the lifecycle triggers; no person writes it
-- excluded: private.account_lifecycle_history_scope: account-lifecycle snapshot written only by the lifecycle triggers; no person writes it
-- excluded: private.casework_record_versions: the trail itself: read for person activity (actor not null), not digested
-- excluded: private.demo_seed_case_files: the seed's own receipts
-- excluded: private.demo_seed_case_deadline_writes: the seed's own deadline proof, written only by the seed refresh
-- excluded: private.demo_seed_step_deadline_writes: the seed's own step-deadline proof, written only by the seed refresh
-- no activity column: private.member_draft_steward_shares: covered by its parent row and the digest
-- no activity column: private.member_notification_event_sources: covered by its parent row and the digest
-- no activity column: private.learning_held_meeting_minutes_event_notices: covered by its parent row and the digest
-- no activity column: private.case_identity_privacy: a staff switch with no time column; any change after the census moves the digest
-- no activity column: private.case_row_topic_marks: a steward switch with no time column; any change after the census moves the digest
-- no activity column: private.casework_escalation_flags: written only by the escalation sweep (no person writer); the digest sees any change

-- One digest of the whole case graph, excluding the seed's own files and
-- member_cases timestamps maintained by the deadline-notification sweep.
create function private.demo_seed_case_graph_digest(p_case_id uuid)
returns text language sql stable security definer set search_path = '' as $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'public.member_cases' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      (pg_catalog.to_jsonb(x) - array['updated_at', 'deadline_notice_7_sent_at', 'deadline_notice_3_sent_at', 'deadline_notice_1_sent_at'])::text,
      '|'), '')) as part
      from public.member_cases x
      where x.id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), ''))
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.casework_access_grants' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_access_grants x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alerts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alerts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alert_acknowledgements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alert_acknowledgements x
      where x.alert_id in (select id from alerts)
    union all
    select 'public.casework_audit_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_audit_events x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklists' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklists x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklist_items' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklist_items x
      where x.checklist_id in (select id from checklists)
    union all
    select 'public.casework_deadlines' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadlines x
      where x.case_id = p_case_id
    union all
    select 'public.casework_deadline_extensions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadline_extensions x
      where x.deadline_id in (select id from deadlines)
    union all
    select 'public.casework_entity_links' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_entity_links x
      where x.source_case_id = p_case_id or x.target_case_id = p_case_id
    union all
    select 'public.casework_intake_drafts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_intake_drafts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_entries x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_addenda' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_addenda x
      where x.entry_id in (select id from entries)
    union all
    select 'public.casework_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_reminders x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_reports x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_pattern_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_pattern_reports x
      where x.report_id in (select id from reports)
    union all
    select 'public.casework_step_transitions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_step_transitions x
      where x.case_id = p_case_id
    union all
    select 'public.casework_strength_analyses' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_strength_analyses x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_vp_case_reviews' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'private.member_draft_steward_shares' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_draft_steward_shares x
      where x.form_id in (select id from forms)
    union all
    select 'public.chapter_threads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'public.member_message_reactions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'private.member_notification_event_sources' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_event_sources x
      where x.notification_id in (select id from notices)
    union all
    select 'public.member_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.learning_held_meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.learning_held_meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_identity_privacy' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_identity_privacy x
      where x.case_id = p_case_id
    union all
    select 'private.case_row_topic_marks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_row_topic_marks x
      where x.case_id = p_case_id
    union all
    select 'private.casework_escalation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.casework_escalation_flags x
      where x.case_id = p_case_id
    union all
    -- Also sign the marker so a write still in flight during the census
    -- invalidates the plan even if its timestamp predates the census.
    select 'private.demo_seed_case_transient_activity' as tbl,
      coalesce((select extract(epoch from x.changed_at)::text
        from private.demo_seed_case_transient_activity x where x.case_id = p_case_id), '') as part
    union all
    select 'public.member_case_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
  )
  select pg_catalog.md5(pg_catalog.string_agg(tbl || ':' || part, ',' order by tbl)) from parts
$function$;
revoke all on function private.demo_seed_case_graph_digest(uuid) from public, anon, authenticated, service_role;

-- The latest person activity per table: for the casework tables a captured
-- version with an actor (a person's write always carries one; the seed's
-- replica writes and the sweeps carry none), elsewhere the row's own action
-- times. Only tables with any activity appear.
create function private.demo_seed_case_activity(p_case_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'versions:' || v.record_table as tbl, max(v.at) as at from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
      group by v.record_table
    union all
    select 'versions:other', max(v.at) from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table not in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
    union all
    select 'public.casework_retaliation_flags', max(greatest(x.created_at, x.updated_at, x.reviewed_at))
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates', max(x.created_at)
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts', max(x.created_at)
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes', max(greatest(x.recorded_at, x.updated_at))
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit', max(x.created_at)
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit', max(x.created_at)
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', max(x.created_at)
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.member_vp_case_reviews', max(x.reviewed_at)
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports', max(greatest(x.created_at, x.updated_at))
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes', max(greatest(x.created_at, x.reviewed_at))
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log', max(greatest(x.created_at, x.updated_at, x.archived_at))
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions', max(x.changed_at)
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms', max(greatest(x.created_at, x.updated_at, x.submitted_at, x.reviewed_at, x.filer_signed_at, x.artifact_approved_at))
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners', max(greatest(x.invited_at, x.responded_at, x.signed_at))
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files', max(greatest(x.created_at, x.confirmed_at, x.deletion_requested_at))
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures', max(greatest(x.created_at, x.consented_at))
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'public.chapter_threads', max(greatest(x.created_at, x.updated_at, x.resolved_at))
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts', max(greatest(x.created_at, x.edited_at, x.deleted_at))
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'public.member_message_reactions', max(x.created_at)
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages', max(x.saved_at)
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders', max(greatest(x.created_at, x.delivered_at))
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries', max(x.delivered_at)
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options', max(x.created_at)
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications', max(greatest(x.created_at, x.read_at))
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'public.member_notification_deliveries', max(greatest(x.created_at, x.updated_at, x.sent_at))
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts', max(x.delivered_at)
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries', max(greatest(x.created_at, x.updated_at))
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects', max(greatest(x.created_at, x.rolled_back_at))
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records', max(greatest(x.created_at, x.updated_at, x.archived_at, x.published_at, x.pinned_at))
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions', max(x.created_at)
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance', max(x.recorded_at)
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches', max(greatest(x.created_at, x.delivered_at))
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices', max(greatest(x.created_at, x.updated_at, x.processed_at))
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags', max(greatest(x.created_at, x.updated_at))
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders', max(greatest(x.created_at, x.updated_at, x.attached_at))
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_files', max(greatest(x.created_at, x.confirmed_at, x.cleanup_requested_at, x.removal_requested_at))
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks', max(x.expires_at - interval '1 hour')
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
    union all
    select 'public.casework_audit_events:actor', max(x.created_at) from public.casework_audit_events x
      where x.case_id = p_case_id and x.actor_user_id is not null
    union all
    select 'public.casework_entity_links:target', max(x.created_at) from public.casework_entity_links x where x.target_case_id = p_case_id
    union all
    select 'public.member_case_files:seed-file-removed', max(greatest(x.removal_requested_at, x.cleanup_requested_at)) from public.member_case_files x
      join private.demo_seed_case_files r on r.file_id = x.id and r.row_created_at = x.created_at
        and r.object_name = x.object_name and r.uploaded_by = x.uploaded_by
        and r.removal_id is null and r.closed_at is null where x.case_id = p_case_id
    union all
    select 'private.learning_action_journal:case', max(x.created_at) from private.learning_action_journal x
      where x.target_table = 'public.member_cases' and x.target_id = p_case_id::text and x.actor_user_id is not null
    union all
    select 'private.demo_seed_case_transient_activity', x.changed_at
      from private.demo_seed_case_transient_activity x where x.case_id = p_case_id
  )
  select coalesce(pg_catalog.jsonb_object_agg(tbl, at order by tbl) filter (where at is not null), '{}'::jsonb) from parts
$function$;
revoke all on function private.demo_seed_case_activity(uuid) from public, anon, authenticated, service_role;

create function private.demo_seed_case_activity_since(p_case_id uuid, p_since timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $function$
  select coalesce(pg_catalog.jsonb_object_agg(a.key, a.value) filter (where (a.value #>> '{}')::timestamptz >= p_since), '{}'::jsonb)
  from pg_catalog.jsonb_each(private.demo_seed_case_activity(p_case_id)) a
$function$;
revoke all on function private.demo_seed_case_activity_since(uuid, timestamptz) from public, anon, authenticated, service_role;

create function private.demo_seed_case_file_json(p_file public.member_case_files)
returns jsonb language sql immutable set search_path = '' as $function$
  select pg_catalog.jsonb_build_object(
    'id', p_file.id, 'caseId', p_file.case_id, 'userId', p_file.user_id,
    'bucketId', p_file.bucket_id, 'objectName', p_file.object_name,
    'filename', p_file.filename, 'mimeType', p_file.mime_type,
    'sizeBytes', p_file.size_bytes, 'uploadedBy', p_file.uploaded_by,
    'confirmedAt', p_file.confirmed_at, 'createdAt', p_file.created_at)
$function$;
revoke all on function private.demo_seed_case_file_json(public.member_case_files) from public, anon, authenticated, service_role;

-- A receipt's own row: the exact row its begin inserted (the id, the
-- server-made creation time and the object name), never a later row that
-- reuses the id.
create function private.demo_seed_case_file_own_row(p_receipt private.demo_seed_case_files, p_file public.member_case_files)
returns boolean language sql immutable set search_path = '' as $function$
  select p_file.id is not null and p_file.id = p_receipt.file_id and p_file.case_id = p_receipt.case_id
    and p_file.created_at = p_receipt.row_created_at and p_file.object_name = p_receipt.object_name
    and p_file.uploaded_by = p_receipt.uploaded_by
$function$;
revoke all on function private.demo_seed_case_file_own_row(private.demo_seed_case_files, public.member_case_files)
  from public, anon, authenticated, service_role;

-- Retain the digest of a tagged upload on its immutable scan record in the
-- same Storage transaction. The tag is compared to a seed receipt only under
-- the case-graph lock in the operator, so Storage never takes that lock.
create function private.demo_seed_case_file_capture_object()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if private.demo_seed_case_files_sample_enabled() is not true then return new; end if;

  if pg_catalog.length(new.user_metadata ->> 'ug_demo_seed_receipt') = 36 then
    update private.private_upload_scans
    set demo_seed_upload_proof = pg_catalog.sha256(pg_catalog.convert_to(new.user_metadata ->> 'ug_demo_seed_receipt', 'UTF8'))
    where bucket_id = new.bucket_id and object_name = new.name and object_id = new.id
      and object_version is not distinct from new.version;
  end if;
  return new;
end;
$function$;
revoke all on function private.demo_seed_case_file_capture_object() from public, anon, authenticated, service_role;
-- PostgreSQL fires same-event triggers by name. The scan row is inserted by
-- private_upload_created before this trigger updates it.
create trigger zz_demo_seed_case_file_capture_object after insert on storage.objects
for each row when (new.bucket_id = 'case-files' and new.user_metadata ? 'ug_demo_seed_receipt')
execute function private.demo_seed_case_file_capture_object();

create function private.demo_seed_case_file_own_object(
  p_receipt private.demo_seed_case_files, p_object_id uuid, p_version text
)
returns boolean language sql stable set search_path = '' as $function$
  select p_object_id is not null and (
    (p_receipt.object_id is not null and p_receipt.object_id = p_object_id
      and p_receipt.object_version is not distinct from p_version)
    or (p_receipt.object_id is null and exists (
      select 1 from private.private_upload_scans o
      where o.bucket_id = 'case-files' and o.object_name = p_receipt.object_name and o.object_id = p_object_id
        and o.object_version is not distinct from p_version
        and o.demo_seed_upload_proof = pg_catalog.sha256(pg_catalog.convert_to(p_receipt.upload_token::text, 'UTF8'))
    ))
  )
$function$;
revoke all on function private.demo_seed_case_file_own_object(private.demo_seed_case_files, uuid, text)
  from public, anon, authenticated, service_role;

-- Closes a receipt for good the moment its own row is deleted (the reconcile
-- tick's retirement, a cascade, anything). A later row that reuses the id can
-- never reopen it. On every database without receipts (Production) it finds
-- none and changes nothing.
create function private.demo_seed_case_file_row_deleted()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[]::uuid[], array[old.case_id]);
  update private.demo_seed_case_files r set closed_at = pg_catalog.now()
  where r.file_id = old.id and r.case_id = old.case_id and r.row_created_at = old.created_at
    and r.object_name = old.object_name and r.uploaded_by = old.uploaded_by and r.closed_at is null;
  return old;
end;
$function$;
revoke all on function private.demo_seed_case_file_row_deleted() from public, anon, authenticated, service_role;
create trigger demo_seed_case_file_row_deleted after delete on public.member_case_files
for each row execute function private.demo_seed_case_file_row_deleted();
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where (schema_name='public' and table_name='member_case_files' and object_name='demo_seed_case_file_row_deleted')
   or (schema_name='private' and object_name='demo_seed_case_file_row_deleted()')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;

-- Files on a case that the seed did not make, from every durable trail a
-- person's file leaves, at any age:
--   rows      live member_case_files rows that are not a receipt's own row;
--   objects   private.private_upload_scans tombstones in the case-files bucket
--             whose path (owner/case/file/name) names this case: every stored
--             object leaves one and it outlives the object's deletion and the
--             row's retirement;
--   journal   private.learning_action_journal case_file_upload and
--             case_file_remove entries with a person as actor, for those files;
--   removals  private.attachment_removal_receipts of those files.
-- A file that was begun and never stored (no bytes, no tombstone, no journal)
-- leaves no trail; it was never visible to anyone.
create function private.demo_seed_case_foreign_files(p_case_id uuid)
returns jsonb language sql stable set search_path = '' as $function$
  with seed as (
    select r.* from private.demo_seed_case_files r where r.case_id = p_case_id
  ), live as (
    select f.id::text as file_id from public.member_case_files f where f.case_id = p_case_id
      and not exists (select 1 from seed s where s.file_id = f.id and s.row_created_at = f.created_at
        and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by and s.closed_at is null
        and s.confirmed_at is not distinct from f.confirmed_at
        and (f.removal_id is null or s.removal_id = f.removal_id))
  ), stored as (
    select pg_catalog.split_part(o.object_name, '/', 3) as file_id from private.private_upload_scans o
    where o.bucket_id = 'case-files' and pg_catalog.split_part(o.object_name, '/', 2) = p_case_id::text
      and not exists (select 1 from seed s where s.object_name = o.object_name
        and private.demo_seed_case_file_own_object(s, o.object_id, o.object_version))
  ), candidates as (
    select file_id from live union select file_id from stored union select file_id::text from seed
  ), journal as (
    select j.target_id as file_id from private.learning_action_journal j
    where j.target_table = 'public.member_case_files' and j.action_kind in ('case_file_upload', 'case_file_remove')
      and j.actor_user_id is not null and j.target_id in (select file_id from candidates)
  ), removals as (
    select a.file_id::text as file_id from private.attachment_removal_receipts a
    where a.file_kind = 'member_case' and a.file_id::text in (select file_id from candidates)
      and not exists (select 1 from seed s where s.file_id = a.file_id
        and s.removal_id = a.removal_id and s.uploaded_by = a.requested_by)
  ), ids as (
    select file_id from live union select file_id from stored
    union select file_id from journal union select file_id from removals
  )
  select pg_catalog.jsonb_build_object(
    'rows', (select count(*) from live),
    'objects', (select count(*) from stored),
    'journal', (select count(*) from journal),
    'removals', (select count(*) from removals),
    'files', (select count(*) from ids))
$function$;
revoke all on function private.demo_seed_case_foreign_files(uuid) from public, anon, authenticated, service_role;

-- The seed's receipts of one run, or of one case, with where each stands.
create function private.demo_seed_case_file_receipts(p_run_id uuid, p_case_id uuid)
returns jsonb language sql stable set search_path = '' as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'fileId', r.file_id, 'runId', r.run_id, 'caseId', r.case_id, 'fileIndex', r.file_index,
      'contentSha256', r.content_sha256, 'beganAt', r.began_at, 'confirmedAt', r.confirmed_at,
      'removalId', r.removal_id, 'removalRequestedAt', r.removal_requested_at, 'closedAt', r.closed_at,
      'fileRowPresent', f.id is not null,
      'state', case
        when r.closed_at is not null then 'closed'
        when f.id is null then 'retired'
        when r.removal_id is not null then 'removing'
        when f.removal_requested_at is not null or f.cleanup_requested_at is not null then 'removed-by-someone-else'
        when r.confirmed_at is not null then 'confirmed'
        else 'pending' end)
    order by r.case_id, r.file_index), '[]'::jsonb)
  from private.demo_seed_case_files r
  left join public.member_case_files f on f.id = r.file_id and f.case_id = r.case_id
    and f.created_at = r.row_created_at and f.object_name = r.object_name and f.uploaded_by = r.uploaded_by
  where (p_run_id is null or r.run_id = p_run_id) and (p_case_id is null or r.case_id = p_case_id)
$function$;
revoke all on function private.demo_seed_case_file_receipts(uuid, uuid) from public, anon, authenticated, service_role;

-- Bind the server's census time to the exact graph. The key is never returned.
create function private.demo_seed_case_file_census_fingerprint(p_case_id uuid, p_graph text, p_at timestamptz)
returns text language sql stable set search_path = '' as $function$
  select pg_catalog.encode(extensions.hmac(pg_catalog.convert_to(
    pg_catalog.jsonb_build_array(p_case_id, p_graph, extract(epoch from p_at))::text, 'UTF8'),
    binding.case_files_census_key, 'sha256'), 'hex')
  from private.demo_seed_installation_bindings binding where binding.project_ref = 'sampledemoprojectref'
$function$;
revoke all on function private.demo_seed_case_file_census_fingerprint(uuid, text, timestamptz)
  from public, anon, authenticated, service_role;

-- What the seed needs to plan and to clean up, for at most 200 cases. One
-- statement snapshot without the graph lock: it decides nothing, and begin
-- re-checks every value under the lock.
create function public.demo_seed_case_file_census(p_case_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare
  census_at timestamptz;
begin
  perform private.demo_seed_case_files_require_sample();
  if p_case_ids is null or pg_catalog.cardinality(p_case_ids) not between 1 and 200
     or pg_catalog.array_position(p_case_ids, null) is not null then
    raise exception 'between 1 and 200 case ids required' using errcode = '22023';
  end if;
  census_at := pg_catalog.statement_timestamp();
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'caseId', c.id,
      'expectedCase', private.demo_seed_case_expected(c),
      'fingerprint', private.demo_seed_case_file_census_fingerprint(c.id, private.demo_seed_case_graph_digest(c.id), census_at),
      'censusAt', census_at,
      'fileIds', pg_catalog.jsonb_build_array(private.demo_seed_case_file_id(c.id, 1), private.demo_seed_case_file_id(c.id, 2)),
      'activity', private.demo_seed_case_activity(c.id),
      'otherFiles', private.demo_seed_case_foreign_files(c.id),
      'receipts', private.demo_seed_case_file_receipts(null, c.id))
      order by c.id)
    from public.member_cases c
    where c.id = any(p_case_ids)
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.demo_seed_case_file_census(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.demo_seed_case_file_census(uuid[]) to service_role;

-- One run's receipts, for resume and reconciliation: read only.
create function public.demo_seed_case_file_status(p_run_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.demo_seed_case_files_require_sample();
  if p_run_id is null then raise exception 'run id required' using errcode = '22023'; end if;
  return private.demo_seed_case_file_receipts(p_run_id, null);
end;
$function$;
revoke all on function public.demo_seed_case_file_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.demo_seed_case_file_status(uuid) to service_role;

-- Refuses with one fixed message per reason; the seed reports the case and
-- leaves it alone.
create function private.demo_seed_case_file_refuse(p_reason text)
returns void language plpgsql volatile set search_path = '' as $function$
begin
  raise exception 'demo seed case file refused: %', p_reason using errcode = '22023';
end;
$function$;
revoke all on function private.demo_seed_case_file_refuse(text) from public, anon, authenticated, service_role;

create function public.demo_seed_begin_case_file(
  p_run_id uuid, p_case_id uuid, p_file_index integer, p_file_id uuid,
  p_filename text, p_mime_type text, p_size_bytes bigint, p_content_sha256 text,
  p_expected_case jsonb, p_census_at timestamptz, p_census_fingerprint text
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  perform private.demo_seed_case_files_require_sample();

declare
  case_row public.member_cases%rowtype;
  live jsonb;
  field text;
  owner_id uuid;
  receipt private.demo_seed_case_files%rowtype;
  file_row public.member_case_files%rowtype;
  clean_name text := pg_catalog.btrim(coalesce(p_filename, ''));
  fingerprint text;
begin
  if p_run_id is null or p_case_id is null or p_file_index is null or p_file_id is null
     or p_content_sha256 is null or p_expected_case is null or p_census_at is null or p_census_fingerprint is null then
    raise exception 'every plan field is required' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_typeof(p_expected_case) is distinct from 'object'
     or not (p_expected_case ?& private.demo_seed_case_expected_fields())
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_expected_case) k
       where k <> all(private.demo_seed_case_expected_fields())) then
    raise exception 'the expected case must carry exactly the reviewed fields' using errcode = '22023';
  end if;
  if p_file_index not between 1 and 2 or p_file_id is distinct from private.demo_seed_case_file_id(p_case_id, p_file_index) then
    perform private.demo_seed_case_file_refuse('the file id is not the seed''s id for this case');
  end if;
  if p_content_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'content digest must be 64 lowercase hex characters' using errcode = '22023';
  end if;
  if not pg_catalog.isfinite(p_census_at) or p_census_at > pg_catalog.clock_timestamp() then
    perform private.demo_seed_case_file_refuse('invalid census time');
  end if;
  if p_census_fingerprint !~ '^[0-9a-f]{64}$' then
    perform private.demo_seed_case_file_refuse('invalid census fingerprint');
  end if;
  -- The product's own file rules (begin_member_case_file_upload).
  if pg_catalog.char_length(clean_name) not between 1 and 160
     or clean_name ~ '[/\\]' or clean_name ~ '[[:cntrl:]]' then
    raise exception 'file name must be 1-160 characters without path separators' using errcode = '22023';
  end if;
  if coalesce(p_size_bytes, 0) not between 1 and 10485760 then
    raise exception 'file must be between 1 byte and 10 MB' using errcode = '22023';
  end if;
  if p_mime_type is null or p_mime_type not in (
    'application/pdf','image/jpeg','image/png','image/webp','text/plain','text/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) then raise exception 'file type is not accepted' using errcode = '22023'; end if;

  -- The planned owner's lock too, then the case, field by field.
  owner_id := case when p_expected_case ->> 'user_id' ~ '^[0-9a-f-]{36}$' then (p_expected_case ->> 'user_id')::uuid end;
  perform private.lock_case_graph(array[owner_id], array[p_case_id]);
  select c.* into case_row from public.member_cases c where c.id = p_case_id for update of c;
  if case_row.id is null then
    perform private.demo_seed_case_file_refuse('the case is not the planned one');
  end if;
  live := private.demo_seed_case_expected(case_row);
  foreach field in array private.demo_seed_case_expected_fields() loop
    if live -> field is distinct from p_expected_case -> field then
      perform private.demo_seed_case_file_refuse('the case is not the planned one: ' || field);
    end if;
  end loop;
  if coalesce(case_row.is_restricted, false) or case_row.status is distinct from 'active' then
    perform private.demo_seed_case_file_refuse('the case is restricted or no longer open');
  end if;

  -- A resumed begin of a pending file reuses its id and answers with the same
  -- row, only for the same plan (fingerprint, census time, file) and only
  -- while the receipt's own row is still there and unchanged; the receipt
  -- keeps its first run.
  select r.* into receipt from private.demo_seed_case_files r where r.file_id = p_file_id for update;
  if receipt.file_id is not null then
    select f.* into file_row from public.member_case_files f where f.id = p_file_id for update;
    if receipt.case_id = p_case_id and receipt.file_index = p_file_index
       and receipt.content_sha256 = p_content_sha256
       and receipt.census_fingerprint = p_census_fingerprint and receipt.census_at = p_census_at
       and receipt.confirmed_at is null and receipt.removal_id is null and receipt.closed_at is null
       and private.demo_seed_case_file_own_row(receipt, file_row)
       and file_row.user_id = case_row.user_id and file_row.uploaded_by = case_row.user_id
       and file_row.filename = clean_name and file_row.mime_type = p_mime_type
       and file_row.size_bytes = p_size_bytes
       and file_row.confirmed_at is null and file_row.cleanup_requested_at is null
       and file_row.removal_requested_at is null
       and private.demo_seed_case_graph_digest(p_case_id) = receipt.case_fingerprint
       and private.demo_seed_case_activity_since(p_case_id, receipt.census_at) = '{}'::jsonb
       and (private.demo_seed_case_foreign_files(p_case_id) ->> 'files')::integer = 0 then
      return private.demo_seed_case_file_json(file_row)
        || pg_catalog.jsonb_build_object('replay', true, 'organizationId', case_row.organization_id, 'uploadToken', receipt.upload_token);
    end if;
    perform private.demo_seed_case_file_refuse('this file id is already used');
  end if;
  if exists (select 1 from public.member_case_files f where f.id = p_file_id) then
    perform private.demo_seed_case_file_refuse('this file id is already used');
  end if;
  -- One seed file per case: n = 1 first; n = 2 only to replace a removed n = 1.
  if p_file_index = 2 and not exists (select 1 from private.demo_seed_case_files r
      where r.case_id = p_case_id and r.file_index = 1 and r.removal_id is not null) then
    perform private.demo_seed_case_file_refuse('the second id only replaces a removed first file');
  end if;

  -- The signed graph also detects changes without a timestamp and prevents
  -- the caller from choosing a later activity cutoff.
  if private.demo_seed_case_activity_since(p_case_id, p_census_at) <> '{}'::jsonb then
    perform private.demo_seed_case_file_refuse('the case shows activity since the census');
  end if;
  -- ...and no file the seed did not make, at any age, by any durable trail.
  if (private.demo_seed_case_foreign_files(p_case_id) ->> 'files')::integer > 0 then
    perform private.demo_seed_case_file_refuse('the case has a file the seed did not make');
  end if;

  -- The graph leaves the seed's own rows out, so this fingerprint is also the
  -- graph's once this file and its receipt exist; the confirm compares to it.
  fingerprint := private.demo_seed_case_graph_digest(p_case_id);
  if p_census_fingerprint is distinct from private.demo_seed_case_file_census_fingerprint(p_case_id, fingerprint, p_census_at) then
    perform private.demo_seed_case_file_refuse('the graph or time does not match the census fingerprint');
  end if;
  -- The pending row exactly as the product's begin mints it, the owner as uploader.
  insert into public.member_case_files(
    id, case_id, user_id, object_name, filename, mime_type, size_bytes,
    uploaded_by, confirmed_at, cleanup_requested_at
  ) values (
    p_file_id, case_row.id, case_row.user_id,
    case_row.user_id || '/' || case_row.id || '/' || p_file_id || '/' || clean_name,
    clean_name, p_mime_type, p_size_bytes, case_row.user_id, null, null
  ) returning * into file_row;
  insert into private.demo_seed_case_files(file_id, run_id, case_id, organization_id, file_index, content_sha256,
    census_fingerprint, census_at, row_created_at, object_name, uploaded_by, case_fingerprint)
  values (file_row.id, p_run_id, case_row.id, case_row.organization_id, p_file_index, p_content_sha256,
    p_census_fingerprint, p_census_at, file_row.created_at, file_row.object_name,
    file_row.uploaded_by, fingerprint) returning * into receipt;
  return private.demo_seed_case_file_json(file_row)
    || pg_catalog.jsonb_build_object('replay', false, 'organizationId', case_row.organization_id, 'uploadToken', receipt.upload_token);
end;
end;
$function$;
revoke all on function public.demo_seed_begin_case_file(uuid, uuid, integer, uuid, text, text, bigint, text, jsonb, timestamptz, text)
  from public, anon, authenticated, service_role;
grant execute on function public.demo_seed_begin_case_file(uuid, uuid, integer, uuid, text, text, bigint, text, jsonb, timestamptz, text)
  to service_role;

-- Confirms the seed's own pending row. On a row it already confirmed it
-- answers with that row as an acknowledgment of the earlier confirmation
-- only; it re-checks nothing then.
create function public.demo_seed_confirm_case_file(p_file_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  lock_case uuid;
  lock_owner uuid;
begin
  -- The graph gate precedes reading the receipt's keys.
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  perform private.demo_seed_case_files_require_sample();
  select r.case_id into lock_case from private.demo_seed_case_files r where r.file_id = p_file_id;
  select c.user_id into lock_owner from public.member_cases c where c.id = lock_case;
  perform private.lock_case_graph(array[lock_owner], array[lock_case]);

declare
  receipt private.demo_seed_case_files%rowtype;
  file_row public.member_case_files%rowtype;
  case_row public.member_cases%rowtype;
  object storage.objects%rowtype;
begin
  select r.* into receipt from private.demo_seed_case_files r where r.file_id = p_file_id for update;
  if receipt.file_id is null then
    perform private.demo_seed_case_file_refuse('not a seed file');
  end if;
  select c.* into case_row from public.member_cases c where c.id = receipt.case_id for update of c;
  select f.* into file_row from public.member_case_files f where f.id = p_file_id for update;
  if receipt.closed_at is not null or not private.demo_seed_case_file_own_row(receipt, file_row) then
    perform private.demo_seed_case_file_refuse('the file row is not the one the seed began');
  end if;
  if receipt.case_id is distinct from lock_case or case_row.user_id is distinct from lock_owner
     or file_row.user_id is distinct from case_row.user_id or file_row.uploaded_by is distinct from case_row.user_id
     or case_row.organization_id is distinct from receipt.organization_id then
    perform private.demo_seed_case_file_refuse('the file or its case changed');
  end if;
  if receipt.confirmed_at is not null and file_row.confirmed_at is not null and receipt.removal_id is null
     and file_row.removal_requested_at is null and file_row.cleanup_requested_at is null then
    return private.demo_seed_case_file_json(file_row) || pg_catalog.jsonb_build_object('replay', true);
  end if;
  if receipt.confirmed_at is not null or receipt.removal_id is not null
     or file_row.confirmed_at is not null or file_row.cleanup_requested_at is not null
     or file_row.removal_requested_at is not null or file_row.encrypted_content is null then
    perform private.demo_seed_case_file_refuse('the file is not a pending upload');
  end if;
  if coalesce(case_row.is_restricted, false) or case_row.status is distinct from 'active' then
    perform private.demo_seed_case_file_refuse('the case is restricted or no longer open');
  end if;
  if private.demo_seed_case_graph_digest(receipt.case_id) is distinct from receipt.case_fingerprint
     or private.demo_seed_case_activity_since(receipt.case_id, receipt.census_at) <> '{}'::jsonb
     or (private.demo_seed_case_foreign_files(receipt.case_id) ->> 'files')::integer > 0 then
    perform private.demo_seed_case_file_refuse('the case changed since the begin');
  end if;
  -- The exact stored object, as the product's confirm checks it.
  select o.* into object from storage.objects o
    where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name
      and private.demo_seed_case_file_own_object(receipt, o.id, o.version)
      and coalesce(o.metadata ->> 'mimetype', '') = file_row.mime_type
      and coalesce(o.metadata ->> 'size', '') = file_row.size_bytes::text
    for update;
  if object.id is null then
    perform private.demo_seed_case_file_refuse('the uploaded file was not found');
  end if;
  update public.member_case_files set confirmed_at = pg_catalog.now()
    where id = file_row.id returning * into file_row;
  update private.demo_seed_case_files
    set confirmed_at = file_row.confirmed_at, object_id = object.id, object_version = object.version
    where file_id = receipt.file_id;
  return private.demo_seed_case_file_json(file_row) || pg_catalog.jsonb_build_object('replay', false);
end;
end;
$function$;
revoke all on function public.demo_seed_confirm_case_file(uuid) from public, anon, authenticated, service_role;
grant execute on function public.demo_seed_confirm_case_file(uuid) to service_role;

-- Removes only the receipt's own row. The first call on that row hides it (a
-- confirmed file gets the product's removal request; a pending one, which is
-- an abort, its cleanup mark) in the same transaction as the receipt. When the
-- receipt's row is gone, or a later row reuses its id, the receipt is CLOSED
-- and touches no live row; a closed receipt never authorizes a mark again. A
-- replay with the same removal id answers the same way before and after the
-- reconcile tick; another removal id is refused.
create function public.demo_seed_remove_case_file(p_case_id uuid, p_file_index integer, p_removal_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  p_file_id uuid;
  lock_owner uuid;
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  perform private.demo_seed_case_files_require_sample();
  if p_case_id is null or p_file_index is null or p_removal_id is null or p_file_index not between 1 and 2 then
    raise exception 'case, file index 1 or 2 and removal id required' using errcode = '22023';
  end if;
  -- Only the seed's own planned ids can be named at all.
  p_file_id := private.demo_seed_case_file_id(p_case_id, p_file_index);
  select f.uploaded_by into lock_owner from public.member_case_files f where f.id = p_file_id;
  perform private.lock_case_graph(array[lock_owner], array[p_case_id]);

declare
  receipt private.demo_seed_case_files%rowtype;
  file_row public.member_case_files%rowtype;
  object storage.objects%rowtype;
  own boolean;
  state text;
begin
  select r.* into receipt from private.demo_seed_case_files r where r.file_id = p_file_id for update;
  if receipt.file_id is null then
    -- A planned id the seed never began answers absent; a row under it that
    -- the seed did not make is never touched.
    if exists (select 1 from public.member_case_files f where f.id = p_file_id) then
      perform private.demo_seed_case_file_refuse('not a seed file');
    end if;
    return pg_catalog.jsonb_build_object('fileId', p_file_id, 'removalId', p_removal_id, 'replay', false,
      'state', 'absent', 'fileRowPresent', false);
  end if;
  -- The receipt's case must be the locked case.
  if receipt.case_id is distinct from p_case_id then
    perform private.demo_seed_case_file_refuse('not a seed file');
  end if;
  select f.* into file_row from public.member_case_files f where f.id = p_file_id for update;
  own := receipt.closed_at is null and private.demo_seed_case_file_own_row(receipt, file_row);
  if own and (file_row.uploaded_by is distinct from lock_owner or file_row.uploaded_by is distinct from file_row.user_id
      or file_row.confirmed_at is distinct from receipt.confirmed_at) then
    perform private.demo_seed_case_file_refuse('the file row is not the seed''s');
  end if;
  -- The receipt's own row is gone, or a later row reuses its id: close the
  -- receipt for good (if the delete trigger has not already) and never write
  -- to that later row.
  if not own and receipt.closed_at is null then
    update private.demo_seed_case_files set closed_at = pg_catalog.now() where file_id = receipt.file_id
    returning * into receipt;
  end if;

  if receipt.removal_id is not null then
    if receipt.removal_id <> p_removal_id then
      perform private.demo_seed_case_file_refuse('the file was removed under another removal id');
    end if;
    return pg_catalog.jsonb_build_object('fileId', p_file_id, 'removalId', p_removal_id, 'replay', true,
      'fileRowPresent', own);
  end if;

  if not own then
    -- Closed: nothing of the seed's is left to mark. Record the removal id on
    -- the receipt only, so a replay of it answers.
    state := 'retired';
  elsif file_row.removal_requested_at is not null or file_row.cleanup_requested_at is not null then
    -- Already on its way out (the owner removed it, or the tick claimed it).
    state := 'already-removed';
  else
    -- A confirmed or pending object must still be the recorded generation.
    -- An envelope saved before any bytes were written can also be aborted.
    select o.* into object from storage.objects o
      where o.bucket_id = file_row.bucket_id and o.name = file_row.object_name for update;
    if object.id is not null and not private.demo_seed_case_file_own_object(receipt, object.id, object.version) then
      perform private.demo_seed_case_file_refuse('the stored object does not match the seed receipt');
    end if;
    if file_row.confirmed_at is not null then
      update public.member_case_files
        set removal_id = p_removal_id, removal_requested_at = pg_catalog.now(), removal_requested_by = file_row.uploaded_by
        where id = file_row.id and removal_id is null and removal_requested_at is null;
      state := 'removal-requested';
    else
      update public.member_case_files set cleanup_requested_at = pg_catalog.now()
        where id = file_row.id and confirmed_at is null and cleanup_requested_at is null and removal_requested_at is null;
      state := 'cleanup-requested';
    end if;
  end if;
  update private.demo_seed_case_files
    set removal_id = p_removal_id, removal_requested_at = pg_catalog.now()
    where file_id = receipt.file_id;
  return pg_catalog.jsonb_build_object('fileId', p_file_id, 'removalId', p_removal_id, 'replay', false,
    'state', state, 'fileRowPresent', own);
end;
end;
$function$;
revoke all on function public.demo_seed_remove_case_file(uuid, integer, uuid) from public, anon, authenticated, service_role;
grant execute on function public.demo_seed_remove_case_file(uuid, integer, uuid) to service_role;

notify pgrst, 'reload schema';
commit;
