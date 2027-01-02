-- #13905 area 1: a separate developer-feedback list and stepped-up operator
-- reader. Delivery stamp assigned by the maintainers: 20261211093000.
-- No client or service-role insert is shipped here. Submission, the person's
-- own list and demo throttling follow in areas 3 and 5. No existing intake
-- report or legal wording changes. The release switch starts OFF; retention
-- and the legal wording must be settled in area 6 before release.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.app_feedback_release (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into private.app_feedback_release (singleton, enabled) values (true, false);
alter table private.app_feedback_release enable row level security;
revoke all on private.app_feedback_release from public, anon, authenticated, service_role;
comment on table private.app_feedback_release is
  '#13905: developer feedback release, OFF until area 6 legal wording and retention are settled. Privileged SQL only; no client or service-role writer.';

create table private.app_feedback (
  id uuid primary key default gen_random_uuid(),
  sender_user_id uuid references auth.users(id) on delete cascade,
  body text not null check (pg_catalog.length(body) <= 4000 and pg_catalog.length(pg_catalog.btrim(body)) >= 1),
  screen text not null check (pg_catalog.length(screen) between 1 and 120),
  platform text not null check (platform in ('web', 'ios', 'android')),
  app_version text not null check (pg_catalog.length(app_version) between 1 and 80),
  device text not null check (pg_catalog.length(device) between 1 and 160),
  system text not null check (pg_catalog.length(system) between 1 and 160),
  browser text not null check (pg_catalog.length(browser) between 1 and 160),
  language text not null check (language in ('en', 'es')),
  role text not null check (role in ('member', 'steward', 'coordinator', 'advisor', 'admin', 'vp')),
  union_name text not null check (pg_catalog.length(union_name) between 1 and 200),
  demo boolean not null default false,
  reply_allowed boolean not null default false,
  reply_name text check (pg_catalog.length(reply_name) between 1 and 200),
  reply_email text check (pg_catalog.length(reply_email) between 1 and 320),
  created_at timestamptz not null default pg_catalog.now(),
  read_at timestamptz,
  constraint app_feedback_identity check (
    (demo and sender_user_id is null and not reply_allowed)
    or (not demo and sender_user_id is not null)
  ),
  constraint app_feedback_contact_consent check (
    (not reply_allowed and reply_name is null and reply_email is null)
    or (reply_allowed and coalesce(pg_catalog.length(pg_catalog.btrim(reply_name)), 0) > 0
      and coalesce(pg_catalog.length(pg_catalog.btrim(reply_email)), 0) > 0)
  )
);
alter table private.app_feedback enable row level security;
revoke all on private.app_feedback from public, anon, authenticated, service_role;
create index app_feedback_newest on private.app_feedback (created_at desc, id desc);
create index app_feedback_sender on private.app_feedback (sender_user_id, created_at desc, id desc);
create trigger a00_case_graph_lock before insert or update or delete on private.app_feedback
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.app_feedback
for each row execute function private.lock_case_graph_row_keys('{sender_user_id}', '');
comment on table private.app_feedback is
  '#13905: words deliberately sent to the developers and explicit app context only. No workspace snapshots or attachments. The operator projection never includes sender_user_id; reply contact is kept only with consent and never for demo. Account deletion cascades. No retention period is selected here; release remains off pending area 6.';

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition,
   export_projection, export_inventory_basis, export_projection_version, export_domain, export_columns, note)
values ('private', 'app_feedback', 'sender_user_id', 'cascade', 'included',
  'additional_domains', 'auth_user_fk', 1, 'additionalDomains.app_feedback',
  array['id','body','screen','platform','app_version','device','system','browser','language','role','union_name',
    'demo','reply_allowed','reply_name','reply_email','created_at','read_at'],
  'Only the sender exports their own feedback. Account deletion removes their feedback; demo rows have no account identity.');

create function public.get_operator_app_feedback(
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $function$
declare
  page constant integer := 50;
  result jsonb;
  found_count integer;
begin
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  perform private.platform_setting_release_caller(null);
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    return pg_catalog.jsonb_build_object('released', false);
  end if;
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'complete cursor required' using errcode = '22023';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', f.id, 'body', f.body, 'screen', f.screen, 'platform', f.platform,
      'appVersion', f.app_version, 'device', f.device, 'system', f.system, 'browser', f.browser,
      'language', f.language, 'role', f.role, 'union', f.union_name, 'demo', f.demo,
      'createdAt', f.created_at, 'readAt', f.read_at,
      'replyName', case when f.reply_allowed and not f.demo then f.reply_name end,
      'replyEmail', case when f.reply_allowed and not f.demo then f.reply_email end
    ) order by f.created_at desc, f.id desc), '[]'::jsonb), pg_catalog.count(*)
  into result, found_count
  from (
    select a.* from private.app_feedback a
    where p_before_created_at is null or (a.created_at, a.id) < (p_before_created_at, p_before_id)
    order by a.created_at desc, a.id desc limit page + 1
  ) f;
  if found_count > page then result := result - page; end if;
  return pg_catalog.jsonb_build_object('released', true, 'rows', result, 'hasOlder', found_count > page);
end;
$function$;

create function public.mark_operator_app_feedback_read(p_id uuid)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  marked timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  perform private.platform_setting_release_caller(null);
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    raise exception 'app feedback is not released' using errcode = '42501';
  end if;
  update private.app_feedback set read_at = coalesce(read_at, pg_catalog.now())
  where id = p_id returning read_at into marked;
  if not found then raise exception 'feedback unavailable' using errcode = '22023'; end if;
  return pg_catalog.jsonb_build_object('id', p_id, 'readAt', marked);
end;
$function$;

revoke all on function public.get_operator_app_feedback(timestamptz, uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_operator_app_feedback(timestamptz, uuid) to authenticated;
revoke all on function public.mark_operator_app_feedback_read(uuid) from public, anon, authenticated, service_role;
grant execute on function public.mark_operator_app_feedback_read(uuid) to authenticated;
comment on function public.get_operator_app_feedback(timestamptz, uuid) is
  '#13905 area 1: stepped-up platform operator only. Fifty rows per keyset page, no sender identifier, contact only with consent and never for demo. Off until release.';
comment on function public.mark_operator_app_feedback_read(uuid) is
  '#13905 area 1: stepped-up platform operator only, idempotently marks feedback read without changing its words. Off until release.';

-- The reviewed account export keeps exactly the sender's own deliberate
-- submission. The helper is never a callable client endpoint.
create function private.account_lifecycle_export_app_feedback(p_caller uuid)
returns jsonb language sql stable security definer set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', f.id, 'body', f.body, 'screen', f.screen, 'platform', f.platform,
    'app_version', f.app_version, 'device', f.device, 'system', f.system,
    'browser', f.browser, 'language', f.language, 'role', f.role, 'union_name', f.union_name,
    'demo', f.demo, 'reply_allowed', f.reply_allowed, 'reply_name', f.reply_name,
    'reply_email', f.reply_email, 'created_at', f.created_at, 'read_at', f.read_at
  ) order by f.created_at, f.id), '[]'::jsonb)
  from private.app_feedback f where f.sender_user_id = p_caller;
$function$;
revoke all on function private.account_lifecycle_export_app_feedback(uuid) from public, anon, authenticated, service_role;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.account_lifecycle_export_additional_domains(uuid)'::regprocedure))
    <> 'efb23ddc63a9f3b135d6e10f8036f88c' then
    raise exception 'unreviewed feedback export predecessor' using errcode = '55000';
  end if;
end;
$preflight$;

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
  || pg_catalog.jsonb_build_object('app_feedback', private.account_lifecycle_export_app_feedback(p_caller))
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;

revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public, anon, authenticated, service_role;
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private' and s.table_name = 'app_feedback')
 or (s.kind = 'function' and s.schema_name = 'private'
   and s.object_name in ('account_lifecycle_export_app_feedback(p_caller uuid)', 'account_lifecycle_export_additional_domains(p_caller uuid)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

commit;
