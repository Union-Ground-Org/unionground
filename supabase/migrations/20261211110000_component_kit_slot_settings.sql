-- REQ-UNIONGROUND-COMPONENT-KIT-SLOTS-20261208 (#13235), database slice:
-- each organization's default version for a live slot, and each person's own
-- choice, which wins (the project decision 5 C; standards list 2.16).
--
-- The slots and their versions are the one list in
-- src/features/componentKit/kitSlots.js (pick 2 C). private.kit_slot_version_known
-- holds the same ids, and tests/component-kit-slot-settings-db.test.js keeps the
-- two equal, so a version added to a slot is added in both or the test fails.
--
-- Two points settled within the record's words (the maintainers, 6:30 PM ET Dec 10, 2026):
-- a person's choice belongs to their account, so it holds in every organization
-- they belong to; an organization's default belongs to that organization. Any
-- listed version may be stored; the website offers only built ones, and a stored
-- version that is not built falls back to the slot's first built version there.
--
-- A slot choice is a look and never a function (2.1, S2): nothing here changes
-- what any control does. Clearing a choice (null) returns the slot to the
-- organization's default, and clearing a default to the product's own.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.account_lifecycle_export_additional_domains(uuid)'::regprocedure))
    <> 'a298b0fcea7c20c61b9a9402d93deb7f' then
    raise exception 'unreviewed kit slot export predecessor' using errcode = '55000';
  end if;
end;
$preflight$;

-- The slot list's ids (kitSlots.js), every version listed or built.
create function private.kit_slot_version_known(p_slot text, p_version text)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select (p_slot, p_version) in (
    ('home-background', 'drift'), ('home-background', 'particles'), ('home-background', 'still-dots'),
    ('home-card-order', 'default'), ('home-card-order', 'own-order'),
    ('avatar-frame', 'plain'), ('avatar-frame', 'rainbow-glow'),
    ('redemption-effect', 'quiet'), ('redemption-effect', 'fireworks'),
    ('demo-pill', 'plain'), ('demo-pill', 'outside-glow'));
$function$;
revoke all on function private.kit_slot_version_known(text, text) from public, anon, authenticated, service_role;

create table private.organization_kit_slot_defaults (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  slot_id text not null,
  version_id text not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (organization_id, slot_id),
  constraint organization_kit_slot_defaults_known check (private.kit_slot_version_known(slot_id, version_id))
);
create index organization_kit_slot_defaults_updated_by_idx on private.organization_kit_slot_defaults(updated_by);
alter table private.organization_kit_slot_defaults enable row level security;
alter table private.organization_kit_slot_defaults force row level security;
revoke all on private.organization_kit_slot_defaults from public, anon, authenticated, service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.organization_kit_slot_defaults
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.organization_kit_slot_defaults
for each row execute function private.lock_case_graph_row_keys('{updated_by}', '');

create table private.member_kit_slot_choices (
  user_id uuid not null references auth.users(id) on delete cascade,
  slot_id text not null,
  version_id text not null,
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, slot_id),
  constraint member_kit_slot_choices_known check (private.kit_slot_version_known(slot_id, version_id))
);
alter table private.member_kit_slot_choices enable row level security;
alter table private.member_kit_slot_choices force row level security;
revoke all on private.member_kit_slot_choices from public, anon, authenticated, service_role;
-- A person's choices are theirs alone, even under an accidental future grant.
create policy member_kit_slot_choices_owner on private.member_kit_slot_choices
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));
create policy mfa_assurance on private.member_kit_slot_choices as restrictive
for all to authenticated
using (private.mfa_satisfied()) with check (private.mfa_satisfied());
comment on policy member_kit_slot_choices_owner on private.member_kit_slot_choices is 'Only the person who made the choice; table grants remain revoked.';
comment on policy mfa_assurance on private.member_kit_slot_choices is 'Restrictive session assurance in addition to the RPC full-session checks.';
create trigger a00_case_graph_lock before insert or update or delete on private.member_kit_slot_choices
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_kit_slot_choices
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

-- The organization whose defaults apply to the caller: their member
-- organization, else the staff organization an administrator signed in to.
create function private.kit_slot_organization()
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(private.current_member_organization(), private.current_mobile_staff_organization());
$function$;
revoke all on function private.kit_slot_organization() from public, anon, authenticated, service_role;

-- The caller's organization defaults and own choices, and whether they may
-- set the defaults (an administrator of that organization).
create function public.get_my_kit_slot_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.kit_slot_organization();
  return pg_catalog.jsonb_build_object(
    'organizationDefaults', coalesce((
      select pg_catalog.jsonb_object_agg(d.slot_id, d.version_id)
      from private.organization_kit_slot_defaults d
      where org is not null and d.organization_id = org), '{}'::jsonb),
    'choices', coalesce((
      select pg_catalog.jsonb_object_agg(c.slot_id, c.version_id)
      from private.member_kit_slot_choices c
      where c.user_id = caller), '{}'::jsonb),
    'canSetDefaults', org is not null and private.has_organization_role(org, array['admin']));
end;
$function$;

-- The caller's own choice for one slot; a null version clears it.
create function public.set_my_kit_slot_choice(p_slot text, p_version text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_slot is null or (p_version is not null and not private.kit_slot_version_known(p_slot, p_version))
     or not exists (select 1 from (values ('home-background'), ('home-card-order'), ('avatar-frame'), ('redemption-effect'), ('demo-pill')) s(id) where s.id = p_slot) then
    raise exception 'unknown slot or version' using errcode = '22023';
  end if;
  if p_version is null then
    delete from private.member_kit_slot_choices c where c.user_id = caller and c.slot_id = p_slot;
  else
    insert into private.member_kit_slot_choices (user_id, slot_id, version_id)
    values (caller, p_slot, p_version)
    on conflict (user_id, slot_id)
    do update set version_id = excluded.version_id, updated_at = pg_catalog.now();
  end if;
  return pg_catalog.jsonb_build_object('slot', p_slot, 'version', p_version);
end;
end;
$function$;

-- The organization's default for one slot; administrators only. A null version clears it.
create function public.set_organization_kit_slot_default(p_slot text, p_version text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.kit_slot_organization();
  if org is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization administrator required' using errcode = '42501';
  end if;
  if p_slot is null or (p_version is not null and not private.kit_slot_version_known(p_slot, p_version))
     or not exists (select 1 from (values ('home-background'), ('home-card-order'), ('avatar-frame'), ('redemption-effect'), ('demo-pill')) s(id) where s.id = p_slot) then
    raise exception 'unknown slot or version' using errcode = '22023';
  end if;
  if p_version is null then
    delete from private.organization_kit_slot_defaults d where d.organization_id = org and d.slot_id = p_slot;
  else
    insert into private.organization_kit_slot_defaults (organization_id, slot_id, version_id, updated_by)
    values (org, p_slot, p_version, caller)
    on conflict (organization_id, slot_id)
    do update set version_id = excluded.version_id, updated_by = excluded.updated_by, updated_at = pg_catalog.now();
  end if;
  return pg_catalog.jsonb_build_object('slot', p_slot, 'version', p_version);
end;
end;
$function$;

revoke all on function public.get_my_kit_slot_settings() from public, anon, authenticated, service_role;
revoke all on function public.set_my_kit_slot_choice(text, text) from public, anon, authenticated, service_role;
revoke all on function public.set_organization_kit_slot_default(text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_my_kit_slot_settings() to authenticated;
grant execute on function public.set_my_kit_slot_choice(text, text) to authenticated;
grant execute on function public.set_organization_kit_slot_default(text, text) to authenticated;

-- Account export includes the caller's own slot choices; deletion cascades.
-- An organization default is the organization's setting, not the editor's
-- data: deleting the editor's account clears updated_by.
insert into private.account_lifecycle_manifest
 (schema_name,table_name,user_column,delete_disposition,export_disposition,export_projection,export_inventory_basis,export_projection_version,export_domain,export_columns,note,reviewed_at)
values ('private','member_kit_slot_choices','user_id','cascade','included','additional_domains','auth_user_fk',1,'additionalDomains.member_kit_slot_choices',
 array['slot_id','version_id','updated_at']::text[],
 'Which version of each Component Kit slot the person chose for themselves (a look, never a function). Account deletion cascades.',date '2026-12-10');
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values (
  'private', 'organization_kit_slot_defaults', 'updated_by',
  'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
  'An organization''s default look for a Component Kit slot belongs to the organization, not to the administrator who set it; the editor reference is cleared when that account is deleted.'
);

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
  || pg_catalog.jsonb_build_object('member_kit_slot_choices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('slot_id',c.slot_id,'version_id',c.version_id,'updated_at',c.updated_at) order by c.slot_id) from private.member_kit_slot_choices c where c.user_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;

revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public,anon,authenticated,service_role;
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private' and s.table_name in ('member_kit_slot_choices', 'organization_kit_slot_defaults'))
 or (s.kind = 'function' and s.schema_name = 'private'
   and s.object_name in ('account_lifecycle_export_additional_domains(p_caller uuid)', 'kit_slot_organization()', 'kit_slot_version_known(p_slot text, p_version text)'))
 or (s.kind = 'function' and s.schema_name = 'public'
   and s.object_name in ('get_my_kit_slot_settings()', 'set_my_kit_slot_choice(p_slot text, p_version text)', 'set_organization_kit_slot_default(p_slot text, p_version text)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;
