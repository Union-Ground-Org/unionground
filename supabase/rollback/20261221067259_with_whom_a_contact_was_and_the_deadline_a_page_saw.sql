-- Undo of 20261221067259_with_whom_a_contact_was_and_the_deadline_a_page_saw.sql (#15869).
-- Refuses once somebody has said with whom a contact was: dropping the column would
-- delete what they wrote. The key goes with it; only such entries have one. The three
-- replaced functions come back word for word. Undo this before 20261221067245,
-- whose undo refuses until then.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $said$
begin
  lock table public.member_case_contacts in access exclusive mode;
  if exists (select 1 from public.member_case_contacts x where x.contact_with is not null) then
    raise exception 'a contact says with whom it was; its entry needs this migration' using errcode = '55000';
  end if;
end;
$said$;

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.get_case_queue_next_actions(text,integer)', '9a3d46e7a55400d350943927d2773f48'),
    ('private.automation_v2_candidates(uuid,boolean)', '181e8f4b0326d79f75522ebe218b6c57'),
    ('private.demo_seed_case_graph_digest(uuid)', 'faa75d84166dabfaa31f174458a8e491'),
    ('public.coordinator_log_case_contact_with(uuid,text,text,text,text,timestamptz,uuid)', 'cd3bed6b9cf188e4e06c71b2daa52e00'),
    ('public.coordinator_update_case(uuid,timestamptz,date,text,text,date,text,text)', 'c78fddd11738305f221c99b4a2d94060')
  ) v(signature, digest) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and pg_catalog.md5(p.prosrc) = reviewed.digest
        and p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner::pg_catalog.regrole::text = 'postgres') then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

create or replace function public.get_case_queue_next_actions(p_selected_hat text, p_limit integer DEFAULT 25)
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
  officer boolean;
begin
  if not has_mfa then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.casework.next_action_queue') then
    return pg_catalog.jsonb_build_object('enabled', false, 'items', '[]'::jsonb,
      'summary', pg_catalog.jsonb_build_object('total', 0, 'urgent', 0, 'missingOwner', 0));
  end if;
  -- #16131: the list names the member. Somebody who also reads every case as an
  -- officer gets the cases they can open.
  officer := private.has_organization_role(org, array['advisor', 'admin', 'vp']);
  lookahead := private.organization_limit(org, 'limits.casework.deadline_lookahead_days');
  critical_days := private.organization_limit(org, 'limits.casework.deadline_risk_critical_days');
  high_days := private.organization_limit(org, 'limits.casework.deadline_risk_high_days');
  stale_days := private.organization_limit(org, 'limits.casework.stale_contact_days');
  evidence_days := private.organization_limit(org, 'limits.casework.evidence_deadline_days');
  weak_below := private.organization_limit(org, 'limits.casework.weak_strength_threshold');

  with cases as (
    select c.id, c.user_id, c.chapter_id, c.reference, c.step, c.steward_user_id, c.deadline as case_deadline, c.time_zone, c.created_at,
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
      and (not officer or private.case_words_open(c.id))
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
          where m.user_id = e.user_id and m.sender_kind = 'steward' and m.learning_removal_held_at is null),
        -- #15869: a contact with the member in the Contact Log, on the day it
        -- happened, as far as the reader may see that entry. The newest entry
        -- they may see ends the search.
        (select l.occurred_at from public.chapter_contact_log l
          where l.subject_user_id = e.user_id and l.organization_id = org
            and l.contact_kind = 'member' and l.archived_at is null
            and l.occurred_at <= pg_catalog.now()
            and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
          order by l.occurred_at desc limit 1)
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
    -- #16621: no date runs on the case, so a filing date can pass unseen. It stays
    -- until a date is recorded or somebody says that none applies; no date is
    -- guessed. The case that waits longest comes first.
    select pg_catalog.jsonb_build_object(
        'id', 'no_deadline:' || e.id, 'kind', 'no_deadline', 'severity', 'high',
        'caseId', e.id, 'reference', e.reference, 'step', e.step, 'memberId', e.user_id,
        'memberName', private.member_support_member_label(e.user_id),
        'dueDate', null, 'dueKind', null, 'dueLabel', null, 'days', null),
      e.chapter_id,
      320 + least(greatest(pg_catalog.date_part('day', pg_catalog.now() - e.created_at), 0), 900)::numeric / 100
    from enriched e
    where e.next_due is null and not private.case_no_deadline_applies(e.id)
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
      'noDeadline', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'no_deadline'),
      'staleContact', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'stale_contact'),
      'missingEvidence', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_evidence'),
      'weakStrength', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'weak_strength')
    ),
    'settings', pg_catalog.jsonb_build_object('staleContactDays', stale_days, 'evidenceDays', evidence_days, 'weakStrengthBelow', weak_below)
  ) into items;
  return items;
end;
$function$;

create or replace function private.automation_v2_candidates(p_definition_id uuid, p_deduplicate boolean DEFAULT true)
 RETURNS TABLE(source_kind text, source_id text, chapter_id text, sort_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with d as (select * from public.organization_automation_definitions where id=p_definition_id and schema_version=2),
 raw as (
 select 'task'::text kind,t.id::text id,t.chapter_id,t.updated_at sort_at,t.status
 from d join public.chapter_tasks t on true join public.chapters ch on ch.id=t.chapter_id
 where ch.organization_id=d.organization_id and t.deleted_at is null and t.status<>'done'
 and not exists(select 1 from public.organization_automation_effects e where e.planned_task_id=t.id)
 and case d.trigger_kind
   when 'overdue_task' then t.due_date <= private.local_day(private.record_time_zone(ch.organization_id, ch.id, null))-d.threshold_days
   when 'task_due' then t.due_date between private.local_day(private.record_time_zone(ch.organization_id, ch.id, null)) and private.local_day(private.record_time_zone(ch.organization_id, ch.id, null))+d.threshold_days
   when 'blocked_task' then t.blocked
   when 'unassigned_task' then t.assignee_id is null and not exists(select 1 from public.chapter_task_assignments a where a.task_id=t.id)
   when 'stale_task' then t.updated_at <= now()-d.threshold_days*interval '24 hours'
   when 'review_task' then t.status='needs_review' and t.updated_at<=now()-d.threshold_days*interval '24 hours'
   else false end
 union all
 select 'case',c.id::text,c.chapter_id,c.created_at,c.status
 from d join public.member_cases c on c.organization_id=d.organization_id
 where c.chapter_id is not null and c.status='active' and case d.trigger_kind
 when 'case_deadline' then c.deadline <= private.local_day(c.time_zone, pg_catalog.now())+d.threshold_days
 when 'unassigned_case' then c.steward_user_id is null and c.coordinator_user_id is null
 -- Restored stale_contact_followup (20261003030000): one source per member,
 -- the member's oldest active case, when the organization recorded no contact
 -- with that member inside the window.
 when 'stale_member_contact' then c.created_at <= now()-d.threshold_days*interval '24 hours'
   and c.id=(select o.id from public.member_cases o where o.organization_id=c.organization_id and o.user_id=c.user_id
     and o.status='active' and o.chapter_id is not null order by o.created_at,o.id limit 1)
   and exists(select 1 from public.organization_memberships m where m.organization_id=c.organization_id and m.user_id=c.user_id and m.status='active')
   and not exists(select 1 from public.member_case_contacts x join public.member_cases xc on xc.id=x.case_id and xc.organization_id=c.organization_id
     where x.user_id=c.user_id and x.contacted_at>now()-d.threshold_days*interval '24 hours')
   and not exists(select 1 from public.chapter_contact_log x where x.organization_id=c.organization_id and x.subject_user_id=c.user_id
     and x.archived_at is null and x.occurred_at>now()-d.threshold_days*interval '24 hours')
   and not exists(select 1 from public.member_contact_notes x join public.chapters xch on xch.id=x.chapter_id and xch.organization_id=c.organization_id
     where x.member_user_id=c.user_id and x.created_at>now()-d.threshold_days*interval '24 hours')
 else false end
 union all
 select 'casework_deadline',x.id::text,x.chapter_id,x.due_at,x.status
 from d join public.casework_deadlines x on x.organization_id=d.organization_id
 join public.member_cases c on c.id=x.case_id and c.organization_id=x.organization_id and c.chapter_id=x.chapter_id
 where d.trigger_kind='casework_deadline' and c.status='active' and x.status in ('active','missed')
 and x.due_at <= now()+d.threshold_days*interval '24 hours'
 and (not d.conditions ? 'deadlineKind' or x.kind=d.conditions->>'deadlineKind')
 union all
 select 'checklist',x.id::text,x.chapter_id,x.created_at,null::text
 from d join public.casework_checklists x on x.organization_id=d.organization_id
 join public.member_cases c on c.id=x.case_id and c.organization_id=x.organization_id and c.chapter_id=x.chapter_id
 where d.trigger_kind='incomplete_case_checklist' and c.status='active' and x.completed_at is null
 and exists(select 1 from public.casework_checklist_items i where i.checklist_id=x.id and i.organization_id=x.organization_id and i.required and i.completed_at is null)
 union all
 select 'appointment',a.id::text,a.chapter_id,a.starts_at,a.status
 from d join public.member_appointments a on true join public.chapters ch on ch.id=a.chapter_id and ch.organization_id=d.organization_id
 where case d.trigger_kind
 when 'appointment_upcoming' then a.status='confirmed' and a.starts_at between now() and now()+d.threshold_days*interval '24 hours'
 when 'appointment_followup' then a.status in ('completed','no_show') and a.ends_at between now()-d.threshold_days*interval '24 hours' and now()
 else false end
 union all
 select 'event',e.id,e.chapter_id,e.starts_at,null::text
 from d join public.member_events e on true join public.chapters ch on ch.id=e.chapter_id and ch.organization_id=d.organization_id
 where e.cancelled_at is null and case d.trigger_kind
 when 'event_upcoming' then e.starts_at between now() and now()+d.threshold_days*interval '24 hours'
 -- Events have a start instant, not a completion state. Follow-up means after
 -- the recorded start; the UI must not claim the event was completed.
 when 'event_followup' then e.starts_at between now()-d.threshold_days*interval '24 hours' and now()
 else false end
 )
 select r.kind,r.id,r.chapter_id,r.sort_at from raw r cross join d
 -- A scheduled, approved default recipe may cover non-restricted work across
 -- its organization. Manual evaluations retain the actor's own visibility.
 -- The executor separately requires d.updated_by to remain a live approver;
 -- source scope alone never grants execution authority.
 where case when auth.uid() is null and d.recipe_key is not null
              and d.status = 'active' and d.review_status = 'approved'
              and d.review_version = d.version
              and private.automation_v2_operator(d.updated_by, d.organization_id)
   then private.automation_recipe_source_in_scope(d.organization_id,r.kind,r.id)
   else private.automation_v2_source_visible(coalesce(auth.uid(),d.updated_by),d.organization_id,r.kind,r.id) end
 and (not d.conditions ? 'chapterId' or r.chapter_id=d.conditions->>'chapterId')
 -- Case-family context always identifies the parent case. Effect provenance
 -- still identifies the actual deadline/checklist that matched the predicate.
 and (not d.conditions ? 'sourceId' or case r.kind
   when 'casework_deadline' then exists(select 1 from public.casework_deadlines x where x.id::text=r.id and x.case_id::text=d.conditions->>'sourceId')
   when 'checklist' then exists(select 1 from public.casework_checklists x where x.id::text=r.id and x.case_id::text=d.conditions->>'sourceId')
   else r.id=d.conditions->>'sourceId' end)
 and (not d.conditions ? 'status' or r.status=d.conditions->>'status')
 and (not d.conditions ? 'priority' or exists(select 1 from public.chapter_tasks t where r.kind='task' and t.id::text=r.id and t.priority=d.conditions->>'priority'))
 and (not d.conditions ? 'assignment' or exists(select 1 from public.chapter_tasks t where r.kind='task' and t.id::text=r.id
   and (t.assignee_id is not null or exists(select 1 from public.chapter_task_assignments a where a.task_id=t.id))=(d.conditions->>'assignment'='assigned')))
 -- Action no-ops never consume the first page of a capped run or starve later
 -- eligible sources. The executor repeats these checks after row locking.
 and (d.action_kind<>'assign_task' or exists(select 1 from public.chapter_tasks t where t.id::text=r.id and r.kind='task' and t.assignee_id is null
   and not exists(select 1 from public.chapter_task_assignments a where a.task_id=t.id)))
 and (d.action_kind<>'raise_task_priority' or exists(select 1 from public.chapter_tasks t where t.id::text=r.id and r.kind='task'
   and array_position(array['low','medium','high'],t.priority)<array_position(array['low','medium','high'],d.action_config->>'priority')))
 and (not p_deduplicate or not exists(select 1 from public.organization_automation_effects e
 where e.organization_id=d.organization_id and e.definition_id=d.id and e.source_kind=r.kind and e.source_id=r.id and e.status in ('pending','created')))
 order by r.sort_at,r.id;
$function$;

create or replace function private.demo_seed_case_graph_digest(p_case_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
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
    select 'private.chapter_post_removals' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_post_removals x
      where x.thread_id in (select id from threads)
    union all
    select 'private.chapter_post_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_post_reports x
      where x.post_id in (select id from posts)
    union all
    select 'private.chapter_thread_reply_reads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_thread_reply_reads x
      where x.root_post_id in (select id from posts)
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
    select 'private.case_filing_states' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_filing_states x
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
    union all
    select 'public.member_evidence_log_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'private.chapter_workplace_issues' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.case_settlements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_settlements x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_requests' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_information_requests x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_request_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_information_request_files x
      where x.case_id = p_case_id
  )
  select pg_catalog.md5(pg_catalog.string_agg(tbl || ':' || part, ',' order by tbl)) from parts
$function$;

drop function public.coordinator_update_case(uuid,timestamptz,date,text,text,date,text,text) restrict;
drop function public.coordinator_log_case_contact_with(uuid,text,text,text,text,timestamptz,uuid) restrict;
drop index public.member_case_contacts_log_operation_uidx;
alter table public.member_case_contacts drop column contact_with, drop column log_operation_id;

notify pgrst, 'reload schema';
commit;
