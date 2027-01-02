-- #13551 3a. The old row has no trustworthy role: Member, Steward and
-- leadership could all write it. Keep it once, as a read-only fallback for
-- untouched hats. Never infer roles or create rows on behalf of other hats.
-- Rollback before writes: restore the three guarded predecessor definitions
-- and manifest, drop hat and restore the original key and entries constraint.
-- After writes, do not collapse distinct layouts; roll forward instead.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_pulse_layout(text,text)'::regprocedure)
    is distinct from 'c74326d820dfa9ed45a9cd6be8a72c67' then
    raise exception 'unreviewed predecessor: public.get_pulse_layout(text,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.save_pulse_layout(text,jsonb,text)'::regprocedure)
    is distinct from 'b84e3c908f4e88c04054c681799d75e6' then
    raise exception 'unreviewed predecessor: public.save_pulse_layout(text,jsonb,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.account_lifecycle_export_additional_domains(uuid)'::regprocedure)
    is distinct from 'bdbd35253f7862093f69373f87414190' then
    raise exception 'unreviewed predecessor: private.account_lifecycle_export_additional_domains(uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

alter table private.pulse_layouts add column hat text not null default 'legacy'
  constraint pulse_layouts_hat_check check (hat in ('legacy','member','steward','coordinator','advisor','vp','president','secretary','admin','treasurer'));
alter table private.pulse_layouts
  alter column hat drop default,
  drop constraint pulse_layouts_pkey,
  add primary key (owner_id,chapter_id,hat),
  alter column entries drop not null,
  drop constraint pulse_layouts_entries_check,
  add constraint pulse_layouts_entries_check check (
    case when entries is null then hat <> 'legacy' else private.pulse_layout_entries_valid(entries) end
  );
comment on column private.pulse_layouts.hat is 'One layout per hat. Only pre-migration rows have the non-selectable legacy key.';
comment on column private.pulse_layouts.entries is 'SQL NULL resets this hat to standard despite a legacy row; [] is a deliberately empty layout.';

create or replace function public.get_pulse_layout(p_chapter_id text,p_hat text default 'member')
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare org uuid; keys text[]; entries jsonb; customized boolean;
begin
  perform private.lock_case_graph_read();
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  keys := private.pulse_layout_options(p_chapter_id,p_hat);
  select l.entries into entries from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id
      and p_hat <> 'regional_rep' and l.hat in (p_hat,'legacy')
    order by (l.hat = p_hat) desc limit 1;
  customized := entries is not null;
  return pg_catalog.jsonb_build_object('customized',customized,
    'entries',coalesce((select pg_catalog.jsonb_agg(e.value order by e.ordinality)
      from pg_catalog.jsonb_array_elements(coalesce(entries,'[]'::jsonb)) with ordinality e(value,ordinality)
      where (e.value->>'key') = any(keys)),'[]'::jsonb),
    'options',pg_catalog.to_jsonb(keys));
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_pulse_layout(p_chapter_id text, p_entries jsonb DEFAULT NULL::jsonb, p_hat text DEFAULT 'member'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; keys text[];
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- #15090: Pulse is read only for a Regional rep,
  -- its layout included.
  if p_hat = 'regional_rep' then
    raise exception 'Pulse is read-only for a Regional rep. Nothing was saved.' using errcode = '42501';
  end if;
  org := private.pulse_layout_context(p_chapter_id,p_hat);
  -- A reset without a legacy row needs no stored override. With one, keep
  -- an explicit reset so the old layout cannot reappear under this hat.
  if p_entries is null and not exists (
    select 1 from private.pulse_layouts l
    where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id and l.hat = 'legacy'
  ) then
    delete from private.pulse_layouts l
      where l.owner_id = auth.uid() and l.organization_id = org and l.chapter_id = p_chapter_id and l.hat = p_hat;
    return;
  end if;
  if p_entries is not null and not private.pulse_layout_entries_valid(p_entries) then
    raise exception 'invalid layout' using errcode = '22023';
  end if;
  keys := private.pulse_layout_options(p_chapter_id,p_hat);
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_entries) e
    where not ((e->>'key') = any(keys))) then
    -- Unknown, deleted, foreign-owned and currently unauthorized keys all
    -- receive the same refusal; stored chart existence is never disclosed.
    raise exception 'layout unavailable' using errcode = '42501';
  end if;
  insert into private.pulse_layouts(owner_id,organization_id,chapter_id,hat,entries)
    values(auth.uid(),org,p_chapter_id,p_hat,p_entries)
    on conflict(owner_id,chapter_id,hat) do update set entries = excluded.entries,organization_id = excluded.organization_id;
end;
$function$;

-- Keep the existing RPC signatures, owners and ACLs (CREATE OR REPLACE).
update private.account_lifecycle_manifest
  set export_columns = array['owner_id','organization_id','chapter_id','hat','entries']::text[],
      note = 'Caller-owned Pulse layouts by chapter and hat, including legacy layouts and explicit resets. Account deletion cascades.',
      reviewed_at = date '2026-12-22'
  where schema_name = 'private' and table_name = 'pulse_layouts' and user_column = 'owner_id';

CREATE OR REPLACE FUNCTION private.account_lifecycle_export_additional_domains(p_caller uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'pulse_layouts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('owner_id',l.owner_id,'organization_id',l.organization_id,'chapter_id',l.chapter_id,'hat',l.hat,'entries',l.entries) order by l.chapter_id,l.hat) from private.pulse_layouts l where l.owner_id=p_caller),'[]'::jsonb),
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

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private'
  and s.object_name = 'account_lifecycle_export_additional_domains(p_caller uuid)'
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

commit;
