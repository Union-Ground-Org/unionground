-- REQ-UNIONGROUND-MESSAGES-ARCHIVE-RECENT-AND-MEMBER-ONLY-DELETE-20261206 (#12620),
-- database slice 1 of 2: a per-person archive for direct messages.
--
-- The owner (Sun Dec 6, 2026, about 12:22 PM and 12:56 PM ET): members see
-- their 10 most recent messages and everyone else their 25 most recent; the
-- rest are archived automatically and can be brought back; members can also
-- archive a message by hand, next to Delete.
--
-- Archive is a view state of one person. It never touches public.member_messages,
-- its body, reactions, read receipts, notifications or any other participant's
-- view, and it is not removal: deleting still goes only through
-- public.redact_member_message under docs/contracts/message-body-lifecycle.md.
--
-- What the database stores is only what a person did by hand: 'archived' (a
-- member hid a message) or 'restored' (a person brought back a message the
-- recent window had archived). The automatic part is not stored. Each
-- conversation shows its private.message_archive_window_size(...) newest
-- messages, and the clients compute the window from the rows they already
-- read, so no write happens when a message is sent and nothing needs a sweep.
-- The window size is resolved here so web and phone cannot disagree: 10 for a
-- person who holds no role beyond member in their current organization, 25 for
-- anyone holding any role (steward, coordinator, advisor, admin, vp, officer
-- roles).
--
-- Archiving by hand is for members only (the maintainers GO, 1:01 PM ET Dec 6, 2026);
-- bringing a message back is open to everyone who can read it.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.member_message_archive_states (
  viewer_id uuid not null references auth.users(id) on delete cascade,
  message_id uuid not null references public.member_messages(id) on delete cascade,
  state text not null check (state in ('archived', 'restored')),
  changed_at timestamptz not null default pg_catalog.now(),
  primary key (viewer_id, message_id)
);
create index member_message_archive_states_message_idx
  on private.member_message_archive_states(message_id);
alter table private.member_message_archive_states enable row level security;
alter table private.member_message_archive_states force row level security;
revoke all on private.member_message_archive_states from public, anon, authenticated, service_role;

-- No staff or administrator override, even under an accidental future grant:
-- a person's archive is theirs alone.
create policy member_message_archive_owner on private.member_message_archive_states
for all to authenticated
using (viewer_id = (select auth.uid()))
with check (viewer_id = (select auth.uid()));
create policy mfa_assurance on private.member_message_archive_states as restrictive
for all to authenticated
using (private.mfa_satisfied()) with check (private.mfa_satisfied());
comment on policy member_message_archive_owner on private.member_message_archive_states is 'Only the viewer who archived or restored the message; no staff or administrator reads another person''s archive. Table grants remain revoked.';
comment on policy mfa_assurance on private.member_message_archive_states is 'Restrictive session assurance in addition to the RPC full-session checks.';
create trigger a00_case_graph_lock before insert or update or delete on private.member_message_archive_states
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_message_archive_states
for each row execute function private.lock_case_graph_row_keys('{viewer_id}', '');

-- 25 for anyone holding any role in their current organization, else 10.
-- The role tables hold only roles beyond member, so any row is a staff role.
create function private.message_archive_window_size(p_user uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select case when exists (
      select 1 from public.organization_role_grants g
      where g.user_id = p_user
        and g.organization_id = private.current_member_organization())
    or exists (
      select 1 from public.member_role_chapters r
      join public.chapters c on c.id = r.chapter_id
      where r.user_id = p_user
        and c.organization_id = private.current_member_organization())
    or (private.current_member_organization() is null
      and exists (select 1 from public.member_roles legacy where legacy.user_id = p_user))
  then 25 else 10 end;
$function$;
revoke all on function private.message_archive_window_size(uuid) from public, anon, authenticated, service_role;

-- The caller's window size and their own hand-set states for the given
-- messages. Only rows the caller wrote are returned, so a message id reveals
-- nothing about another person.
create function public.get_member_message_archive_states(p_message_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
begin
  perform private.lock_case_graph_read();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_message_ids is null or coalesce(pg_catalog.array_length(p_message_ids, 1), 0) > 1000 then
    raise exception 'between 0 and 1000 message ids' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object(
    'windowSize', private.message_archive_window_size(caller),
    'canArchive', private.message_archive_window_size(caller) = 10,
    'states', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'messageId', s.message_id, 'state', s.state, 'changedAt', s.changed_at) order by s.message_id)
      from private.member_message_archive_states s
      where s.viewer_id = caller and s.message_id = any(p_message_ids)), '[]'::jsonb));
end;
$function$;

-- p_archived true: a member hides the message from their own view.
-- p_archived false: anyone who can read it brings it back, also when the
-- recent window had archived it.
create function public.set_member_message_archived(p_message_id uuid, p_archived boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  next_state text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_message_id is null or p_archived is null
     or not private.can_read_message_source(caller, 'private', p_message_id, null, null) then
    raise exception 'message unavailable' using errcode = '22023';
  end if;
  if p_archived and private.message_archive_window_size(caller) <> 10 then
    raise exception 'archive is for members' using errcode = '42501';
  end if;
  next_state := case when p_archived then 'archived' else 'restored' end;
  insert into private.member_message_archive_states (viewer_id, message_id, state)
  values (caller, p_message_id, next_state)
  on conflict (viewer_id, message_id)
  do update set state = excluded.state, changed_at = pg_catalog.now();
  return pg_catalog.jsonb_build_object('messageId', p_message_id, 'state', next_state);
end;
end;
$function$;

revoke all on function public.get_member_message_archive_states(uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.set_member_message_archived(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.get_member_message_archive_states(uuid[]) to authenticated;
grant execute on function public.set_member_message_archived(uuid, boolean) to authenticated;

-- Account export includes the caller's own archive states; account deletion
-- cascades. Re-emit the export aggregator behind its exact predecessor
-- (#8954, 20261113148000) and add only this domain.
do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.account_lifecycle_export_additional_domains(uuid)'::regprocedure))
    <> '3efd8a81cc151f2cd1ac41105861ca46' then
    raise exception 'unreviewed message archive export predecessor' using errcode = '55000';
  end if;
end;
$preflight$;

insert into private.account_lifecycle_manifest
 (schema_name,table_name,user_column,delete_disposition,export_disposition,export_projection,export_inventory_basis,export_projection_version,export_domain,export_columns,note,reviewed_at)
values ('private','member_message_archive_states','viewer_id','cascade','included','additional_domains','auth_user_fk',1,'additionalDomains.member_message_archive_states',
 array['message_id','state','changed_at']::text[],
 'Which direct messages the caller archived or restored in their own view; no message text. Account deletion cascades.',date '2026-12-06');

CREATE OR REPLACE FUNCTION private.account_lifecycle_export_additional_domains(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'entries',l.entries) order by l.chapter_id) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),
    'pulse_saved_charts', private.account_lifecycle_export_pulse_saved_charts(p_caller), 'chapter_bid_entries', private.account_lifecycle_export_chapter_bid_entries(p_caller), 'chapter_seniority_entries', private.account_lifecycle_export_chapter_seniority_entries(p_caller), 'chapter_channel_poll_votes', private.account_lifecycle_export_chapter_channel_poll_votes(p_caller), 'chapter_space_notification_settings', private.account_lifecycle_export_chapter_space_notification_settings(p_caller), 'chapter_task_watchers', private.account_lifecycle_export_chapter_task_watchers(p_caller), 'chapter_thread_posts', private.account_lifecycle_export_chapter_thread_posts(p_caller), 'chapter_threads', private.account_lifecycle_export_chapter_threads(p_caller), 'compass_message_briefings', private.account_lifecycle_export_compass_message_briefings(p_caller), 'compass_workspace_preferences', private.account_lifecycle_export_compass_workspace_preferences(p_caller), 'member_ballot_votes', private.account_lifecycle_export_member_ballot_votes(p_caller), 'member_broadcast_receipts', private.account_lifecycle_export_member_broadcast_receipts(p_caller), 'member_chapter_memberships', private.account_lifecycle_export_member_chapter_memberships(p_caller), 'member_emergency_checklists', private.account_lifecycle_export_member_emergency_checklists(p_caller), 'member_event_contact_links', private.account_lifecycle_export_member_event_contact_links(p_caller), 'member_event_contact_opt_ins', private.account_lifecycle_export_member_event_contact_opt_ins(p_caller), 'member_message_reactions', private.account_lifecycle_export_member_message_reactions(p_caller), 'member_message_reminders', private.account_lifecycle_export_member_message_reminders(p_caller), 'member_message_resources', private.account_lifecycle_export_member_message_resources(p_caller), 'member_profile_details', private.account_lifecycle_export_member_profile_details(p_caller), 'member_qa_votes', private.account_lifecycle_export_member_qa_votes(p_caller), 'member_report_preferences', private.account_lifecycle_export_member_report_preferences(p_caller), 'member_reward_tier_attainment', private.account_lifecycle_export_member_reward_tier_attainment(p_caller), 'member_saved_messages', private.account_lifecycle_export_member_saved_messages(p_caller), 'member_weekly_question_promotions', private.account_lifecycle_export_member_weekly_question_promotions(p_caller), 'member_weekly_question_supports', private.account_lifecycle_export_member_weekly_question_supports(p_caller), 'member_weekly_questions', private.account_lifecycle_export_member_weekly_questions(p_caller), 'organization_engagement_events', private.account_lifecycle_export_organization_engagement_events(p_caller), 'organization_live_poll_votes', private.account_lifecycle_export_organization_live_poll_votes(p_caller), 'organization_memberships', private.account_lifecycle_export_organization_memberships(p_caller), 'organization_pulse_events', private.account_lifecycle_export_organization_pulse_events(p_caller), 'steward_contact_preferences', private.account_lifecycle_export_steward_contact_preferences(p_caller), 'steward_private_reminders', private.account_lifecycle_export_steward_private_reminders(p_caller), 'compass_training_member_consents', private.account_lifecycle_export_compass_training_member_consents(p_caller), 'compass_training_samples', private.account_lifecycle_export_compass_training_samples(p_caller)
  ) || pg_catalog.jsonb_build_object(
    'chapter_unit_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'unit_id',m.unit_id) order by m.chapter_id,m.unit_id) from private.chapter_unit_members m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_committee_members',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'committee_id',m.committee_id) order by m.chapter_id,m.committee_id) from private.chapter_committee_members m where m.user_id=p_caller),'[]'::jsonb),
    'organization_steward_unit_assignments',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('organization_id',m.organization_id,'user_id',m.user_id,'role',m.role,'chapter_id',m.chapter_id,'unit_id',m.unit_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id) from private.organization_steward_unit_assignments m where m.user_id=p_caller),'[]'::jsonb),
    'chapter_role_scopes',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('user_id',m.user_id,'chapter_id',m.chapter_id,'role',m.role,'unit_id',m.unit_id,'committee_id',m.committee_id,'legacy_chapter_coverage',m.legacy_chapter_coverage) order by m.chapter_id,m.role) from private.chapter_role_scopes m where m.user_id=p_caller),'[]'::jsonb)
  ) || jsonb_build_object('chapter_financial_requests',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'organization_id',r.organization_id,'chapter_id',r.chapter_id,'subject_id',r.subject_id,'kind',r.kind,'title',r.title,'description',r.description,'amount',r.amount,'currency',r.currency,'status',r.status,'decision_note',r.decision_note,'revision',r.revision,'created_at',r.created_at,'decided_at',r.decided_at) order by r.created_at,r.id) from private.chapter_financial_requests r where r.subject_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('member_referral_payouts_waiting', private.account_lifecycle_export_member_referral_payouts_waiting(p_caller))
  || pg_catalog.jsonb_build_object('member_message_archive_states', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('message_id',s.message_id,'state',s.state,'changed_at',s.changed_at) order by s.message_id) from private.member_message_archive_states s where s.viewer_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;
revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public,anon,authenticated,service_role;
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private' and s.table_name = 'member_message_archive_states')
 or (s.kind = 'function' and s.schema_name = 'private'
   and s.object_name in ('account_lifecycle_export_additional_domains(p_caller uuid)', 'message_archive_window_size(p_user uuid)'))
 or (s.kind = 'function' and s.schema_name = 'public'
   and s.object_name in ('get_member_message_archive_states(p_message_ids uuid[])', 'set_member_message_archived(p_message_id uuid, p_archived boolean)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;
