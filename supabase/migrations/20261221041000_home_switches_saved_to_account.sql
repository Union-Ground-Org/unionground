-- REQ-UNIONGROUND-COMPONENT-KIT-SLOTS-20261208 (#13235), Home storage: the two
-- Home switches, the drifting background and the glass cards, are kept on the
-- person's account, each on its own (the project decision 1 A and 2 A of
-- December 12, 2026; standards list 2.10 and 2.16).
--
-- It extends the person's one home-background row. The motion choice stays the
-- slot's version. home_motion_reset remembers that the person went back to
-- their organization's setting, which is different from never having chosen: an
-- old choice kept in a browser counts only while neither is saved. home_glass
-- is null until the person changes the glass switch. Saving one never writes
-- the other. Nothing is filled in here for anybody.
--
-- Nothing calls the new parts until the website that shows them is deployed,
-- after the legal release that describes them.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_my_kit_slot_settings()'::regprocedure)
    is distinct from 'b7d98f9deb4c3788d9f4023d38a9eebf' then
    raise exception 'unreviewed predecessor: public.get_my_kit_slot_settings()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.set_my_kit_slot_choice(text,text)'::regprocedure)
    is distinct from '1413eb38be8f0bc13091cc1c7702e52f' then
    raise exception 'unreviewed predecessor: public.set_my_kit_slot_choice(text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.account_lifecycle_export_additional_domains(uuid)'::regprocedure)
    is distinct from 'a71b93c247b6d2417cc1344de98236f8' then
    raise exception 'unreviewed predecessor: private.account_lifecycle_export_additional_domains(uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

alter table private.member_kit_slot_choices
  alter column version_id drop not null,
  add column home_glass boolean,
  add column home_motion_reset boolean not null default false,
  add constraint member_kit_slot_choices_home_fields check (
    case when slot_id = 'home-background'
      then not (home_motion_reset and version_id is not null)
        and (version_id is not null or home_motion_reset or home_glass is not null)
      else version_id is not null and home_glass is null and not home_motion_reset
    end
  );
comment on column private.member_kit_slot_choices.version_id is 'Null only on a home-background row that keeps a glass choice or a return to the organization''s motion setting.';
comment on column private.member_kit_slot_choices.home_glass is 'Home glass cards on or off; null until the person changes that switch.';
comment on column private.member_kit_slot_choices.home_motion_reset is 'The person chose to follow their organization''s Home motion setting.';

create or replace function public.get_my_kit_slot_settings()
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
      where c.user_id = caller and c.version_id is not null), '{}'::jsonb),
    'home', coalesce((
      select pg_catalog.jsonb_build_object('glass', c.home_glass, 'motionReset', c.home_motion_reset)
      from private.member_kit_slot_choices c
      where c.user_id = caller and c.slot_id = 'home-background'),
      pg_catalog.jsonb_build_object('glass', null, 'motionReset', false)),
    'canSetDefaults', org is not null and private.has_organization_role(org, array['admin']));
end;
$function$;

create or replace function public.set_my_kit_slot_choice(p_slot text, p_version text)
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
  if p_slot = 'home-background' then
    -- Following the organization is a choice the account remembers, so a
    -- browser's earlier value cannot come back. The glass is left alone.
    insert into private.member_kit_slot_choices (user_id, slot_id, version_id, home_motion_reset)
    values (caller, p_slot, p_version, p_version is null)
    on conflict (user_id, slot_id)
    do update set version_id = excluded.version_id, home_motion_reset = excluded.home_motion_reset, updated_at = pg_catalog.now();
  elsif p_version is null then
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

-- The glass switch alone; the motion choice is left as it is.
create function public.set_my_home_glass(p_glass boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_glass is null then
    raise exception 'a glass choice is required' using errcode = '22023';
  end if;
  insert into private.member_kit_slot_choices (user_id, slot_id, version_id, home_glass)
  values (caller, 'home-background', null, p_glass)
  on conflict (user_id, slot_id)
  do update set home_glass = excluded.home_glass, updated_at = pg_catalog.now();
  return pg_catalog.jsonb_build_object('glass', p_glass);
end;
$function$;
revoke all on function public.set_my_home_glass(boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_my_home_glass(boolean) to authenticated;

update private.account_lifecycle_manifest
  set export_columns = array['slot_id','version_id','updated_at','home_glass','home_motion_reset']::text[],
      note = 'Which version of each Component Kit slot the person chose for themselves (a look, never a function), with their Home glass choice and whether they follow the organization''s Home motion setting. Account deletion cascades.',
      reviewed_at = date '2026-12-23'
  where schema_name = 'private' and table_name = 'member_kit_slot_choices' and user_column = 'user_id';

CREATE OR REPLACE FUNCTION private.account_lifecycle_export_additional_domains(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'hat',l.hat,'entries',l.entries,'board',l.board,'share_id',l.share_id,'shared_at',l.shared_at) order by l.chapter_id,l.hat) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),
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
  || pg_catalog.jsonb_build_object('member_kit_slot_choices', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('slot_id',c.slot_id,'version_id',c.version_id,'updated_at',c.updated_at,'home_glass',c.home_glass,'home_motion_reset',c.home_motion_reset) order by c.slot_id) from private.member_kit_slot_choices c where c.user_id=p_caller),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('coordinator_people_current',private.account_lifecycle_export_coordinator_people_current(p_caller),'coordinator_people_history',private.account_lifecycle_export_coordinator_people_history(p_caller))
  || pg_catalog.jsonb_build_object('member_message_drafts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('place_kind',d.place_kind,'place_id',d.place_id,'organization_id',d.organization_id,'body',d.body,'created_at',d.created_at,'updated_at',d.updated_at) order by d.organization_id,d.place_kind,d.place_id) from private.member_message_drafts d where d.owner_id=p_caller and d.updated_at > pg_catalog.now() - interval '720 hours'),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('weekly_response', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('period_id',r.period_id,'workload',r.workload,'safety',r.safety) order by r.period_id) from private.weekly_response r join private.weekly_period p on p.id=r.period_id where r.author_id=p_caller and r.workload is not null and p.closes + interval '720 hours' > pg_catalog.statement_timestamp()),'[]'::jsonb))
  || pg_catalog.jsonb_build_object(
    'member_evidence_log_entries', private.account_lifecycle_export_member_evidence_log_entries(p_caller),
    'member_evidence_log_files', private.account_lifecycle_export_member_evidence_log_files(p_caller)
  )
  || pg_catalog.jsonb_build_object('case_filing_states', private.account_lifecycle_export_case_filing_states(p_caller))
  || pg_catalog.jsonb_build_object('platform_work_sessions', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'entered_as',s.entered_as,'work_day',s.work_day,'started_at',s.started_at,'ended_at',s.ended_at,'typed_minutes',s.typed_minutes,'note',s.note) order by s.work_day,s.started_at,s.id) from private.platform_work_sessions s where s.user_id=p_caller and s.removed_at is null),'[]'::jsonb))
  || pg_catalog.jsonb_build_object('steward_action_plans', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', p.id, 'organization_id', p.organization_id, 'chapter_id', p.chapter_id,
      'title', p.title, 'answers', p.answers, 'updated_at', p.updated_at
    ) order by p.updated_at, p.id)
    from private.steward_action_plans p where p.author_id = p_caller
  ), '[]'::jsonb))
  -- #14450: the caller's own photos, ordered by organization and chapter.
  || pg_catalog.jsonb_build_object('chapter_profile_photos', coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'organization_id', p.organization_id, 'chapter_id', p.chapter_id,
      'pixels', replace(pg_catalog.encode(p.pixels, 'base64'), chr(10), '')
    ) order by p.organization_id, p.chapter_id)
    from private.chapter_profile_photos p where p.user_id = p_caller
  ), '[]'::jsonb))
  -- #14666 (owner answer 10A): each staff-only workplace issue that names the
  -- caller, with its title, date raised and status only.
  || pg_catalog.jsonb_build_object('chapter_workplace_issue_members', private.account_lifecycle_export_workplace_issues(p_caller))
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;
revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public,anon,authenticated,service_role;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.schema_name = 'private' and s.table_name = 'member_kit_slot_choices')
 or (s.kind = 'function' and s.schema_name = 'private'
   and s.object_name = 'account_lifecycle_export_additional_domains(p_caller uuid)')
 or (s.kind = 'function' and s.schema_name = 'public'
   and s.object_name in ('get_my_kit_slot_settings()', 'set_my_kit_slot_choice(p_slot text, p_version text)', 'set_my_home_glass(p_glass boolean)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';

commit;
