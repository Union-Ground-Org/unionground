-- #14473. No plan data on chapter_tasks, in task notifications or in Compass history.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.steward_action_plans (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  chapter_id text not null references public.chapters(id) on update cascade on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  answers jsonb not null check (jsonb_typeof(answers) = 'array' and jsonb_array_length(answers) = 13),
  revision integer not null default 1,
  updated_at timestamptz not null default now()
);
create index steward_action_plans_owner on private.steward_action_plans(author_id, organization_id, chapter_id);
create table private.steward_plan_tasks (
  plan_id uuid not null references private.steward_action_plans(id) on delete cascade,
  task_id uuid not null references public.chapter_tasks(id) on delete cascade,
  primary key (plan_id, task_id)
);
create index steward_plan_tasks_task on private.steward_plan_tasks(task_id);
alter table private.steward_action_plans enable row level security;
alter table private.steward_plan_tasks enable row level security;
revoke all on private.steward_action_plans, private.steward_plan_tasks from public, anon, authenticated, service_role;

-- One guarded boundary. Every write targets the exact version that the steward
-- reviewed. In particular a retry after a lost create-task receipt cannot
-- insert a second card. Index reads never return coaching answers.
create function public.steward_action_plans(
  p_organization_id uuid, p_chapter_id text, p_action text, p_plan_id uuid default null,
  p_revision integer default null, p_title text default null, p_answers jsonb default null,
  p_task_id uuid default null
) returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  caller uuid;
  plan_key uuid;
  task_key uuid;
  current_plan private.steward_action_plans%rowtype;
  plans jsonb;
  place text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  caller := auth.uid();
  plan_key := p_plan_id;
  task_key := p_task_id;
  if caller is null or not coalesce(private.mfa_satisfied(), false)
     or private.is_shared_demo_persona_user(caller) or private.user_is_demo_persona(caller)
     or not exists (select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = p_organization_id)
     or not coalesce(private.member_reads_chapter_tasks(p_chapter_id)
       and private.member_has_chapter_role(p_chapter_id, array['steward'])
       and private.organization_feature_enabled(p_organization_id, 'features.ai_assistant.enabled'), false) then
    raise exception 'active steward access required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('list','open','save','delete','link','unlink','create_task') then
    raise exception 'unknown plan operation' using errcode = '22023';
  end if;

  if p_action <> 'list' and not (p_action = 'save' and plan_key is null) then
    select * into current_plan from private.steward_action_plans p
      where p.id = plan_key and p.author_id = caller and p.chapter_id = p_chapter_id
        and p.organization_id = p_organization_id for update;
    if not found then
      raise exception 'plan unavailable' using errcode = '42501';
    end if;
    if p_action <> 'open' and current_plan.revision is distinct from p_revision then
      -- Only reloading or saving a copy can resolve a stale revision.
      raise exception 'plan changed' using errcode = 'PT409';
    end if;
  end if;
  if p_action = 'save' then
    if pg_catalog.jsonb_typeof(p_answers) is distinct from 'array'
       or pg_catalog.jsonb_array_length(p_answers) <> 13
       or exists (select 1 from pg_catalog.jsonb_array_elements(p_answers) e
         where pg_catalog.jsonb_typeof(e->'value') is distinct from 'string'
           or pg_catalog.char_length(e->>'value') > 4000
           or coalesce(e->>'status','invalid') not in ('','done','draft','deferred')
           or e - 'value' - 'status' <> '{}'::jsonb) then
      raise exception 'invalid answers' using errcode = '22023';
    end if;
    if plan_key is null then
      insert into private.steward_action_plans(author_id,organization_id,chapter_id,title,answers)
        values(caller,p_organization_id,p_chapter_id,pg_catalog.btrim(p_title),p_answers) returning id into plan_key;
    else
      update private.steward_action_plans set title = pg_catalog.btrim(p_title), answers = p_answers where id = plan_key;
    end if;
  elsif p_action = 'delete' then
    delete from private.steward_action_plans where id = plan_key;
    plan_key := null;
  elsif p_action in ('link','create_task') then
    if p_action = 'create_task' then
      -- Same bootstrap as Tasks, including chapters where General was renamed.
      perform public.ensure_chapter_default_workstream();
      select w.name into place from public.chapter_workstreams w
        where w.chapter_id = p_chapter_id and w.archived_at is null
        order by (w.name = 'General') desc, w.name, w.id limit 1;
      select t.id into task_key from public.create_chapter_task(
        pg_catalog.jsonb_build_object('title', pg_catalog.btrim(p_title), 'workstream', place)) t;
    end if;
    perform 1 from public.chapter_tasks t where t.id = task_key and t.chapter_id = p_chapter_id
      and t.deleted_at is null for share;
    if not found then
      raise exception 'task unavailable' using errcode = '42501';
    end if;
    insert into private.steward_plan_tasks(plan_id,task_id) values(plan_key,task_key) on conflict do nothing;
  elsif p_action = 'unlink' then
    delete from private.steward_plan_tasks where plan_id = plan_key and task_id = task_key;
  end if;
  if p_action in ('save','link','unlink','create_task') and p_plan_id is not null then
    update private.steward_action_plans set revision = revision + 1, updated_at = now() where id = plan_key;
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id',p.id,'title',p.title,'revision',p.revision,
    'tasks',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',t.id,'title',t.title,'status',t.status,'dueDate',t.due_date,'assigneeName',t.assignee_name
    ) order by t.created_at,t.id)
    from private.steward_plan_tasks l join public.chapter_tasks t on t.id = l.task_id
    where l.plan_id = p.id and t.chapter_id = p_chapter_id and t.deleted_at is null),'[]'::jsonb)
  ) order by p.updated_at desc,p.id),'[]'::jsonb) into plans
  from private.steward_action_plans p
  where p.author_id = caller and p.chapter_id = p_chapter_id and p.organization_id = p_organization_id;
  return pg_catalog.jsonb_build_object('plans',plans,'id',plan_key,
    'answers',case when p_action = 'open' then current_plan.answers end);
end;
$function$;
revoke all on function public.steward_action_plans(uuid,text,text,uuid,integer,text,jsonb,uuid) from public, anon, authenticated, service_role;
grant execute on function public.steward_action_plans(uuid,text,text,uuid,integer,text,jsonb,uuid) to authenticated;
create trigger a00_case_graph_lock before insert or update or delete on private.steward_action_plans
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.steward_action_plans
for each row execute function private.lock_case_graph_row_keys('{author_id}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.steward_plan_tasks
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.steward_plan_tasks
for each row execute function private.lock_case_graph_row_keys('', '');

-- Account deletion cascades through the plan to its links, never to the shared task.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition,
   export_projection, export_inventory_basis, export_projection_version, export_domain, export_columns, note)
values ('private', 'steward_action_plans', 'author_id', 'cascade', 'included',
  'additional_domains', 'auth_user_fk', 1, 'additionalDomains.steward_action_plans',
  array['id','organization_id','chapter_id','title','answers','updated_at'],
  'Only the author exports their plan. No chapter task content or internal revision.');

do $preflight$
begin
  -- Predecessor: 20261216120400_task_history_and_service_updates_part4.sql (prosrc md5).
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.account_lifecycle_export_additional_domains(uuid)'::pg_catalog.regprocedure)
    is distinct from 'dba456a21df153815f37c2c02e63d185' then
    raise exception 'unreviewed account export predecessor' using errcode = '55000';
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
  || pg_catalog.jsonb_build_object(
    'member_capacity_commitments', private.account_lifecycle_export_member_capacity_commitments(p_caller), 'member_learning_assignments', private.account_lifecycle_export_member_learning_assignments(p_caller), 'member_membership_periods', private.account_lifecycle_export_member_membership_periods(p_caller), 'member_onboarding_steps', private.account_lifecycle_export_member_onboarding_steps(p_caller), 'member_participation_completions', private.account_lifecycle_export_member_participation_completions(p_caller), 'member_participation_events', private.account_lifecycle_export_member_participation_events(p_caller), 'member_recognition_events', private.account_lifecycle_export_member_recognition_events(p_caller)
  );
$function$;
revoke all on function private.account_lifecycle_export_additional_domains(uuid) from public, anon, authenticated, service_role;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.schema_name = 'private' and (
  (s.table_name in ('steward_action_plans','steward_plan_tasks') and s.object_name in ('a00_case_graph_lock','z99_case_graph_keys'))
  or (s.kind = 'function' and s.object_name = 'account_lifecycle_export_additional_domains(p_caller uuid)'))
  or (s.schema_name = 'public' and s.kind = 'function' and s.object_name =
    'steward_action_plans(p_organization_id uuid, p_chapter_id text, p_action text, p_plan_id uuid, p_revision integer, p_title text, p_answers jsonb, p_task_id uuid)')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;
commit;
