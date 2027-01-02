-- REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446), part 4b: tasks,
-- automation candidates, import checks and undated case notes, each on its
-- own record's zone.
--
-- Part 4a (20261123104000) stored the zone each case and step deadline was
-- set in and counted every reader of those deadlines on it. These readers
-- still counted on New York's day:
--
-- 1. Tasks: the automation candidates (overdue and due-soon tasks), the
--    opportunities card, the chapter's task report and a field notes packet's
--    "days ago" count each task on its chapter's zone
--    (private.record_time_zone(organization, chapter, null)). Part 4a marked
--    these lines to move here. The chapter Pulse's casework rows count a case
--    with no step deadline on the case's own zone, as part 4a's readers do.
-- 2. The member operations import's ten-year deadline range is read on the
--    importing organization's day.
-- 3. A case note's date (member_case_updates.occurred_on), when the writer
--    gives none, is the case's day: the column's New York default becomes a
--    marker (-infinity) that a new trigger, which can read the case and fires
--    in every replication mode, replaces
--    (private.fill_case_update_occurred_on). An explicit null (a note from
--    before the column existed) stays null.
--
-- Unfair labor practice and safety deadlines and the retaliation flags keep
-- New York's day here: they need a zone stored on each flag (review of
-- #11353) and move in their own part.
--
-- While features.governance.group_time_zones is held every zone read here
-- answers New York's, so nothing anyone sees changes. Grants are unchanged
-- (create or replace keeps them).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- Every body below is replaced from the definition Main holds; refuse a
-- database where one has changed since.
do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.automation_v2_candidates(uuid,boolean)'::regprocedure)
     is distinct from '4cecb2031b7208ddf493dc7376c88279' then
    raise exception 'unreviewed predecessor: private.automation_v2_candidates(uuid,boolean)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.cr108_candidate_count(uuid,uuid,text,integer)'::regprocedure)
     is distinct from '9d3882edf1106b94ac59d0a9028c6e41' then
    raise exception 'unreviewed predecessor: private.cr108_candidate_count(uuid,uuid,text,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.cr108_candidate_sources(uuid,uuid,text,integer,integer)'::regprocedure)
     is distinct from 'b74440eae1dba766dbc5c49e6268cb30' then
    raise exception 'unreviewed predecessor: private.cr108_candidate_sources(uuid,uuid,text,integer,integer)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.mi1_get_automation_opportunities()'::regprocedure)
     is distinct from '34f27b79ad6c23f1e2e873ea81c2bda4' then
    raise exception 'unreviewed predecessor: public.mi1_get_automation_opportunities()' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.chapter_task_report(date,date)'::regprocedure)
     is distinct from '1f4ae551cab7a8da558d71e5506f7389' then
    raise exception 'unreviewed predecessor: public.chapter_task_report(date,date)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.get_compass_field_notes_packet_context(uuid,uuid[])'::regprocedure)
     is distinct from '4387c28efb6c0f5bde138d2324a77504' then
    raise exception 'unreviewed predecessor: public.get_compass_field_notes_packet_context(uuid,uuid[])' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.pulse_casework_rows(uuid,text)'::regprocedure)
     is distinct from '7599c6d1ff9617c756399bbdd97f134f' then
    raise exception 'unreviewed predecessor: private.pulse_casework_rows(uuid,text)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.validate_member_operations_import(uuid,uuid)'::regprocedure)
     is distinct from '14e58a71643a7ee9a750a68d72693824' then
    raise exception 'unreviewed predecessor: public.validate_member_operations_import(uuid,uuid)' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.add_my_case_update(uuid,text,date)'::regprocedure)
     is distinct from 'd0d4a65ece7c0c20c6d792e3de98308b' then
    raise exception 'unreviewed predecessor: public.add_my_case_update(uuid,text,date)' using errcode = '55000';
  end if;
end
$preflight$;


-- private.automation_v2_candidates
CREATE OR REPLACE FUNCTION private.automation_v2_candidates(p_definition_id uuid, p_deduplicate boolean DEFAULT true)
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

-- private.cr108_candidate_count
CREATE OR REPLACE FUNCTION private.cr108_candidate_count(p_organization_id uuid, p_definition_id uuid, p_trigger_kind text, p_threshold_days integer)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  total bigint := 0;
begin
  if exists(select 1 from public.organization_automation_definitions where id=p_definition_id and organization_id=p_organization_id and schema_version=2) then
    return (select count(*)::integer from private.automation_v2_candidates(p_definition_id));
  end if;
  case p_trigger_kind
    when 'overdue_task' then
      select pg_catalog.count(*) into total
      from public.chapter_tasks t
      join public.chapters ch on ch.id = t.chapter_id
      where ch.organization_id = p_organization_id
        and t.deleted_at is null
        and t.status <> 'done'
        and t.due_date is not null
        and t.due_date <= private.local_day(private.record_time_zone(ch.organization_id, ch.id, null)) - p_threshold_days
        and not exists (
          select 1 from public.organization_automation_effects e
          where e.organization_id = p_organization_id
            and e.definition_id = p_definition_id
            and e.source_kind = 'task'
            and e.source_id = t.id::text
            and e.status in ('pending', 'created')
        );
    when 'case_deadline' then
      select pg_catalog.count(*) into total
      from public.member_cases c
      where c.organization_id = p_organization_id
        and c.chapter_id is not null
        and c.status = 'active'
        and c.deadline is not null
        and c.deadline <= private.local_day(c.time_zone, pg_catalog.now()) + p_threshold_days
        and not exists (
          select 1 from public.organization_automation_effects e
          where e.organization_id = p_organization_id
            and e.definition_id = p_definition_id
            and e.source_kind = 'case'
            and e.source_id = c.id::text
            and e.status in ('pending', 'created')
        );
    when 'unassigned_case' then
      select pg_catalog.count(*) into total
      from public.member_cases c
      where c.organization_id = p_organization_id
        and c.chapter_id is not null
        and c.status = 'active'
        and c.steward_user_id is null
        and c.coordinator_user_id is null
        and not exists (
          select 1 from public.organization_automation_effects e
          where e.organization_id = p_organization_id
            and e.definition_id = p_definition_id
            and e.source_kind = 'case'
            and e.source_id = c.id::text
            and e.status in ('pending', 'created')
        );
    else
      raise exception 'unsupported automation trigger' using errcode = '22023';
  end case;
  return total::integer;
end;
$function$;

-- private.cr108_candidate_sources
CREATE OR REPLACE FUNCTION private.cr108_candidate_sources(p_organization_id uuid, p_definition_id uuid, p_trigger_kind text, p_threshold_days integer, p_limit integer)
 RETURNS TABLE(source_kind text, source_id uuid, chapter_id text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_limit not between 1 and 50 then
    raise exception 'automation effect limit out of range' using errcode = '22023';
  end if;
  case p_trigger_kind
    when 'overdue_task' then
      return query
      select 'task'::text, t.id, t.chapter_id
      from public.chapter_tasks t
      join public.chapters ch on ch.id = t.chapter_id
      where ch.organization_id = p_organization_id
        and t.deleted_at is null
        and t.status <> 'done'
        and t.due_date is not null
        and t.due_date <= private.local_day(private.record_time_zone(ch.organization_id, ch.id, null)) - p_threshold_days
        and not exists (
          select 1 from public.organization_automation_effects e
          where e.organization_id = p_organization_id
            and e.definition_id = p_definition_id
            and e.source_kind = 'task'
            and e.source_id = t.id::text
            and e.status in ('pending', 'created')
        )
      order by t.due_date, t.created_at, t.id
      limit p_limit;
    when 'case_deadline' then
      return query
      select 'case'::text, c.id, c.chapter_id
      from public.member_cases c
      where c.organization_id = p_organization_id and c.learning_undone_at is null
        and c.chapter_id is not null
        and c.status = 'active'
        and c.deadline is not null
        and c.deadline <= private.local_day(c.time_zone, pg_catalog.now()) + p_threshold_days
        and not exists (
          select 1 from public.organization_automation_effects e
          where e.organization_id = p_organization_id
            and e.definition_id = p_definition_id
            and e.source_kind = 'case'
            and e.source_id = c.id::text
            and e.status in ('pending', 'created')
        )
      order by c.deadline, c.created_at, c.id
      limit p_limit;
    when 'unassigned_case' then
      return query
      select 'case'::text, c.id, c.chapter_id
      from public.member_cases c
      where c.organization_id = p_organization_id and c.learning_undone_at is null
        and c.chapter_id is not null
        and c.status = 'active'
        and c.steward_user_id is null
        and c.coordinator_user_id is null
        and not exists (
          select 1 from public.organization_automation_effects e
          where e.organization_id = p_organization_id
            and e.definition_id = p_definition_id
            and e.source_kind = 'case'
            and e.source_id = c.id::text
            and e.status in ('pending', 'created')
        )
      order by c.created_at, c.id
      limit p_limit;
    else
      raise exception 'unsupported automation trigger' using errcode = '22023';
  end case;
end;
$function$;

-- public.mi1_get_automation_opportunities
CREATE OR REPLACE FUNCTION public.mi1_get_automation_opportunities()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := (select auth.uid());
  org uuid := private.automation_v3_require_author();
  result jsonb;
  counted_chapters text[];
  organization_chapters integer;
  scope_label text;
  scope_chapter text;
begin
  select
    coalesce(pg_catalog.array_agg(ch.id order by ch.id)
      filter (where private.actor_has_chapter_staff_role(actor, ch.id)), array[]::text[]),
    pg_catalog.count(*)::integer
  into counted_chapters, organization_chapters
  from public.chapters ch
  where ch.organization_id = org;

  scope_label := case
    when organization_chapters > 0
      and pg_catalog.cardinality(counted_chapters) = organization_chapters then 'organization'
    else 'chapter'
  end;
  scope_chapter := case
    when pg_catalog.cardinality(counted_chapters) = 1 then counted_chapters[1]
    else null
  end;

  with visible_tasks as (
    select t.*, private.local_day(private.record_time_zone((select ch.organization_id from public.chapters ch where ch.id = t.chapter_id), t.chapter_id, null)) as chapter_today
    from public.chapter_tasks t
    where t.deleted_at is null and t.chapter_id = any(counted_chapters)
  ), aggregates(trigger_kind, candidate_count, threshold_days) as (
    select 'overdue_task', count(*)::integer, 1 from visible_tasks where due_date < chapter_today and status in ('backlog','to_do','in_progress','needs_review')
    union all select 'task_due', count(*)::integer, 3 from visible_tasks where due_date between chapter_today and chapter_today + 3 and status in ('backlog','to_do','in_progress','needs_review')
    union all select 'blocked_task', count(*)::integer, 0 from visible_tasks where blocked and status in ('backlog','to_do','in_progress','needs_review')
    union all select 'unassigned_task', count(*)::integer, 0 from visible_tasks t where t.assignee_id is null and not exists(select 1 from public.chapter_task_assignments a where a.task_id = t.id)
    union all select 'stale_task', count(*)::integer, 7 from visible_tasks where updated_at < pg_catalog.now() - interval '7 days' and status in ('backlog','to_do','in_progress','needs_review')
    union all select 'review_task', count(*)::integer, 2 from visible_tasks where status = 'needs_review'
  ), bounded as (
    select a.*, exists (
      select 1 from public.organization_automation_definitions d
      where d.organization_id = org
        and d.trigger_kind = a.trigger_kind
        and d.status <> 'archived'
        and d.review_status in ('submitted', 'approved')
        and private.automation_v3_definition_visible(d, actor, org)
    ) covered
    from aggregates a
    where a.candidate_count > 0
    order by a.candidate_count desc, a.trigger_kind
    limit 8
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'triggerKind', trigger_kind,
    'candidateCount', least(candidate_count, 9999),
    'thresholdDays', threshold_days,
    'scope', scope_label,
    'covered', covered
  ) order by candidate_count desc, trigger_kind), '[]'::jsonb)
  into result from bounded;
  return pg_catalog.jsonb_build_object(
    'capabilityVersion', 2,
    'observedAt', pg_catalog.now(),
    'scopeChapterId', scope_chapter,
    'rows', result
  );
end;
$function$;

-- public.chapter_task_report
CREATE OR REPLACE FUNCTION public.chapter_task_report(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
  -- Every day in the report is the caller's chapter's day (#9446 part 4b).
  v_zone text;
  today date;
  range_from date;
  range_to date;
  result jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;

  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;

  if caller_chapter is null then
    raise exception 'member chapter required' using errcode = '42501';
  end if;
  if private.chapter_belongs_to_platform(caller_chapter) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  v_zone := private.record_time_zone((select ch.organization_id from public.chapters ch where ch.id = caller_chapter), caller_chapter, null);
  today := private.local_day(v_zone);

  -- Default window is all of it. A null bound means unbounded on that side;
  -- the caller decides, and the UI names whatever it asked for.
  range_from := coalesce(p_from, '2000-01-01'::date);
  range_to := coalesce(p_to, today);

  if range_to < range_from then
    raise exception 'report range is inverted' using errcode = '22023';
  end if;

  with scoped as (
    select t.*,
           private.local_day(v_zone, t.done_at) as done_on
    from public.chapter_tasks t
    where t.chapter_id = caller_chapter
      and t.deleted_at is null
      and private.local_day(v_zone, t.created_at) <= range_to
      and (t.done_at is null or private.local_day(v_zone, t.done_at) between range_from and range_to)
      and (t.due_date is null or private.local_day(v_zone, t.done_at) between range_from and range_to or t.due_date >= range_from)
  ),
  totals as (
    select
      pg_catalog.count(*) as total,
      pg_catalog.count(*) filter (where status = 'done') as done,
      pg_catalog.count(*) filter (where status <> 'done') as open,
      pg_catalog.count(*) filter (where blocked) as blocked,
      pg_catalog.count(*) filter (where status <> 'done' and due_date is not null and due_date < today) as overdue,
      pg_catalog.count(*) filter (where milestone) as milestones,
      -- Cycle time in whole days, median rather than mean: one task that sat
      -- for a year would otherwise describe the whole chapter.
      pg_catalog.percentile_cont(0.5) within group (
        order by extract(epoch from (done_at - created_at)) / 86400.0
      ) filter (where done_at is not null) as median_days_to_done,
      -- Delivery honesty: of the work that finished, how much finished late.
      pg_catalog.count(*) filter (where done_at is not null and due_date is not null and done_on > due_date) as done_late
    from scoped
  ),
  by_month as (
    select pg_catalog.to_char(private.local_day(v_zone, done_at), 'YYYY-MM') as month,
           pg_catalog.count(*) as done
    from scoped
    where done_at is not null
    group by 1
    order by 1
  ),
  by_workstream as (
    select workstream as name,
           pg_catalog.count(*) as total,
           pg_catalog.count(*) filter (where status = 'done') as done,
           pg_catalog.count(*) filter (where blocked) as blocked
    from scoped
    group by 1
    order by 2 desc, 1
  ),
  by_person as (
    -- assignee_name, not assignee_id: this is a report, and a member who has
    -- left the chapter still did the work. Unassigned is its own row.
    select coalesce(nullif(assignee_name, ''), '—') as name,
           pg_catalog.count(*) as total,
           pg_catalog.count(*) filter (where status = 'done') as done,
           pg_catalog.count(*) filter (where status <> 'done' and due_date is not null and due_date < today) as overdue
    from scoped
    group by 1
    order by 2 desc, 1
  ),
  removed as (
    select pg_catalog.count(*) as deleted_count
    from public.chapter_tasks t
    where t.chapter_id = caller_chapter
      and t.deleted_at is not null
      and private.local_day(v_zone, t.deleted_at) between range_from and range_to
  )
  select pg_catalog.jsonb_build_object(
    'chapterId', caller_chapter,
    'from', range_from,
    'to', range_to,
    'generatedAt', now(),
    'totals', (select pg_catalog.to_jsonb(totals) from totals),
    'deletedCount', (select deleted_count from removed),
    'byMonth', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(by_month)) from by_month), '[]'::jsonb),
    'byWorkstream', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(by_workstream)) from by_workstream), '[]'::jsonb),
    'byPerson', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(by_person)) from by_person), '[]'::jsonb)
  ) into result;

  return result;
end
$function$;

-- public.get_compass_field_notes_packet_context
CREATE OR REPLACE FUNCTION public.get_compass_field_notes_packet_context(p_task_id uuid, p_note_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
declare
  caller uuid;
  org uuid;
  note_limit integer;
  task_row public.chapter_tasks%rowtype;
  notes jsonb;
begin
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  if not public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'staff role required' using errcode = '42501';
  end if;
  org := private.member_organization_for(caller);
  if org is null
     or not private.organization_feature_enabled(org, 'features.ai_assistant.enabled')
     or not private.organization_feature_enabled(org, 'features.ai_assistant.field_notes_packet') then
    raise exception 'field notes packets are turned off' using errcode = '55000';
  end if;
  if p_note_ids is null or pg_catalog.array_length(p_note_ids, 1) is null then
    raise exception 'select at least one field note' using errcode = '22023';
  end if;
  note_limit := private.organization_limit(org, 'limits.ai_assistant.packet_notes');

  select t.* into task_row
  from public.chapter_tasks t
  join public.member_profiles p
    on p.id = caller
   and p.chapter_id = t.chapter_id
  where t.id = p_task_id
    and t.deleted_at is null;
  if task_row.id is null then
    raise exception 'task unavailable' using errcode = 'P0002';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'daysAgo', note.days_ago, 'body', note.body) order by note.created_at), '[]'::jsonb)
    into notes
  from (
    select c.body, c.created_at,
           greatest(0, (private.local_day(packet_zone.zone) - private.local_day(packet_zone.zone, c.created_at))) as days_ago
    from public.chapter_task_comments c
    cross join (select private.record_time_zone((select ch.organization_id from public.chapters ch where ch.id = task_row.chapter_id), task_row.chapter_id, null) as zone) packet_zone
    where c.task_id = task_row.id
      and c.chapter_id = task_row.chapter_id
      and c.id = any(p_note_ids)
    order by c.created_at, c.id
    limit note_limit
  ) note;

  return pg_catalog.jsonb_build_object(
    'organization_id', org,
    'noteLimit', note_limit,
    'data', pg_catalog.jsonb_build_object('title', task_row.title, 'notes', notes)
  );
end;
end;
$function$;

-- private.pulse_casework_rows
CREATE OR REPLACE FUNCTION private.pulse_casework_rows(p_org uuid, p_chapter text)
 RETURNS TABLE(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date, case_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.user_id,
    c.status = 'active',
    c.status = 'active' and (
      exists(select 1 from public.casework_deadlines d where d.case_id = c.id
        and d.status in ('active','extended','missed') and (d.due_at < pg_catalog.now() or d.status = 'missed'))
      or (c.deadline is not null
        and not exists(select 1 from public.casework_deadlines d where d.case_id = c.id)
        and c.deadline < private.local_day(c.time_zone))),
    intake.recorded_at is not null,
    (intake.recorded_at at time zone 'America/New_York')::date,  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
    case when intake.recorded_at is not null then (resolution.resolved_at at time zone 'America/New_York')::date end,  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
    c.id
  from public.member_cases c
  left join lateral (
    select v.at as recorded_at from private.casework_record_versions v
    where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'INSERT'
      and v.new_row->>'status' = 'active'
    order by v.id limit 1
  ) intake on true
  left join lateral (
    select pg_catalog.min(v.at) as resolved_at from private.casework_record_versions v
    where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'UPDATE'
      and v.old_row->>'status' = 'active' and v.new_row->>'status' = 'resolved'
  ) resolution on true
  where c.organization_id = p_org and c.chapter_id = p_chapter
    and c.learning_undone_at is null
    and c.user_id is distinct from (select auth.uid())
    and private.casework_resolve_procedure(c.organization_id, c.chapter_id, c.case_type) is not null
    and private.chapter_case_readable(c);
$function$;

-- public.validate_member_operations_import
CREATE OR REPLACE FUNCTION public.validate_member_operations_import(p_batch_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.require_member_operations_admin();
  batch public.organization_import_batches%rowtype;
  row_item public.organization_import_rows%rowtype;
  errors jsonb;
  member_id uuid;
  raw_member_id text;
  raw_hire_date text;
  raw_deadline text;
  valid_rows integer;
  invalid_rows integer;
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id);
  prior jsonb;
  result jsonb;
begin
  prior := private.member_operations_replay(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  select * into batch from public.organization_import_batches where id = p_batch_id and organization_id = org for update;
  if not found or batch.state in ('committed','discarded') then raise exception 'batch is not editable' using errcode = '55000'; end if;
  for row_item in select * from public.organization_import_rows row where row.batch_id = batch.id order by row.row_number
  loop
    errors := '[]'::jsonb;
    member_id := null;
    raw_member_id := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_id', '')), '');
    if raw_member_id is not null then
      if raw_member_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
        member_id := raw_member_id::uuid;
      else
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','member_id','code','invalid_uuid','message','Member ID must be a UUID'
        ));
      end if;
    end if;
    if member_id is null and coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email') is not null then
      select membership.user_id into member_id
      from public.organization_memberships membership join auth.users user_row on user_row.id = membership.user_id
      where membership.organization_id = org and membership.status = 'active'
        and pg_catalog.lower(user_row.email) = pg_catalog.lower(coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email'))
      limit 1;
    end if;
    if member_id is null or not exists (select 1 from public.organization_memberships membership
      where membership.organization_id = org and membership.user_id = member_id and membership.status = 'active') then
      -- A supplied id outside this organization is an unresolved member.
      -- Do not use it for chapter, case-reference or stored resolution lookups.
      member_id := null;
      errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member','code','member_not_found','message','Existing active member not found'));
    end if;
    if batch.kind = 'member' then
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'member_number', '')) > 80 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','too_long','message','Member number is limited to 80 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'job_title', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','job_title','code','too_long','message','Job title is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'department', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','department','code','too_long','message','Department is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'work_location', '')) > 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','work_location','code','too_long','message','Work location is limited to 200 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'membership_class', '')) > 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','membership_class','code','too_long','message','Membership classification is limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'administrative_notes', '')) > 4000 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','administrative_notes','code','too_long','message','Administrative notes are limited to 4,000 characters'));
      end if;
      if nullif(row_item.normalized_data ->> 'preferred_language', '') is not null
         and row_item.normalized_data ->> 'preferred_language' not in ('en','es') then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','preferred_language','code','invalid_language','message','Preferred language must be en or es'));
      end if;
      -- Keep an empty cell's legacy meaning. A supplied nonempty value must parse.
      raw_hire_date := nullif(row_item.normalized_data ->> 'hire_date', '');
      if raw_hire_date is not null and private.regional_import_date(raw_hire_date, batch.regional_date_order) is null then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','hire_date','code','ambiguous_or_invalid_date','message','Use an unambiguous hire date or YYYY-MM-DD'));
      end if;
      if nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_number', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'member_number'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        ) or exists (
          select 1 from public.organization_member_operational_profiles profile
          where profile.organization_id = org and profile.member_user_id is distinct from member_id
            and pg_catalog.lower(profile.member_number) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','duplicate','message','Member number must be unique'));
      end if;
    else
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'title', ''))) not between 1 and 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','title','code','invalid_title','message','Title is required and limited to 200 characters'));
      end if;
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', ''))) not between 1 and 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','invalid_reference','message','Reference is required and limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'articles', '')) > 500 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','articles','code','too_long','message','Articles are limited to 500 characters'));
      end if;
      if not exists (select 1 from public.chapters chapter where chapter.id = row_item.normalized_data ->> 'chapter_id' and chapter.organization_id = org) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','chapter_id','code','chapter_not_found','message','Chapter not found'));
      end if;
      if member_id is not null and not exists (
        select 1
        from public.member_profiles profile
        where profile.id = member_id
          and profile.chapter_id = row_item.normalized_data ->> 'chapter_id'
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','chapter_id','code','case_owner_chapter_mismatch',
          'message','Grievance chapter must match the member case-owning chapter'
        ));
      end if;
      raw_deadline := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'deadline', '')), '');
      if raw_deadline is not null then
        begin
          perform raw_deadline::date;
          -- fixed-zone: retain the grievance import range while changing roster hire date parsing.
          if raw_deadline::date < private.local_day(private.record_time_zone(org, null, null)) - 3650 or raw_deadline::date > private.local_day(private.record_time_zone(org, null, null)) + 3650 then
            errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','out_of_range','message','Deadline must be within 10 years'));
          end if;
        exception when others then
          errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','invalid_date','message','Deadline must be a valid date'));
        end;
      end if;
      if member_id is not null and nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and duplicate_row.normalized_data ->> '_resolved_member_id' = member_id::text
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'reference'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        ) or exists (
          select 1 from public.member_cases existing_case
          where existing_case.user_id = member_id
            and pg_catalog.lower(existing_case.reference) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','duplicate','message','Reference already exists for this member'));
      end if;
    end if;
    update public.organization_import_rows set normalized_data = normalized_data || pg_catalog.jsonb_build_object('_resolved_member_id', member_id),
      validation_errors = errors where batch_id = batch.id and row_number = row_item.row_number;
  end loop;
  select pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) = 0),
    pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) > 0)
  into valid_rows, invalid_rows from public.organization_import_rows row where row.batch_id = batch.id;
  update public.organization_import_batches set state = 'validated', valid_count = valid_rows, error_count = invalid_rows,
    validated_at = pg_catalog.now() where id = batch.id;
  result := pg_catalog.jsonb_build_object(
    'id', batch.id, 'state', 'validated', 'validCount', valid_rows, 'errorCount', invalid_rows
  );
  perform private.member_operations_store_receipt(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;

-- public.add_my_case_update
CREATE OR REPLACE FUNCTION public.add_my_case_update(p_case_id uuid, p_body text, p_occurred_on date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  case_row public.member_cases%rowtype;
  inserted public.member_case_updates%rowtype;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'note must be 1-4000 characters' using errcode = '22023';
  end if;
  select c.* into case_row from public.member_cases c where c.id = p_case_id and c.user_id = caller;
  if case_row.id is null or not private.chapter_case_readable(case_row) then
    raise exception 'case unavailable' using errcode = '42501';
  end if;
  -- An undated note takes the column default, which the insert trigger
  -- (private.fill_case_update_occurred_on) dates on its case's zone.
  if p_occurred_on is null then
    insert into public.member_case_updates (case_id, user_id, body)
    values (case_row.id, caller, clean_body)
    returning * into inserted;
  else
    insert into public.member_case_updates (case_id, user_id, body, occurred_on)
    values (case_row.id, caller, clean_body, p_occurred_on)
    returning * into inserted;
  end if;
  perform private.learning_journal_append('case_note_add', 'public.member_case_updates', inserted.id::text, null,
    private.learning_fingerprint(private.learning_case_note_state(inserted.id)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object('id', inserted.id, 'caseId', inserted.case_id, 'body', inserted.body,
    'occurredOn', inserted.occurred_on, 'createdAt', inserted.created_at);
end;
end;
$function$;

-- A case note's date (member_case_updates.occurred_on): a writer that gives
-- none gets the entry date on the case's stored zone. A column default cannot
-- read the case, so the default becomes a marker (-infinity) this trigger
-- replaces; an explicit null (a note from before the column existed) stays
-- null, as before. The trigger fires in every replication mode, so a fixture
-- or loader that writes with triggers set aside still stores a real date.
create function private.fill_case_update_occurred_on()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_zone text;
begin
  if new.occurred_on = '-infinity'::date then
    select c.time_zone into v_zone from public.member_cases c where c.id = new.case_id;
    -- The marker is never stored: a note whose case cannot be read is refused.
    if v_zone is null then
      raise exception 'case note has no readable case' using errcode = '23503';
    end if;
    new.occurred_on := private.local_day(v_zone);
  end if;
  return new;
end;
$function$;
revoke all on function private.fill_case_update_occurred_on() from public, anon, authenticated, service_role;

create trigger member_case_updates_fill_occurred_on
before insert or update of occurred_on on public.member_case_updates
for each row execute function private.fill_case_update_occurred_on();
alter table public.member_case_updates enable always trigger member_case_updates_fill_occurred_on;

alter table public.member_case_updates alter column occurred_on set default '-infinity'::date;
comment on column public.member_case_updates.occurred_on is
  'REQ-UNIONGROUND-STEWARD-CASE-NOTES-AND-STEP-DEADLINES-20261030: the date the note is about (a call, a meeting), distinct from created_at; a writer that gives none gets the entry date on the case''s own zone (member_cases.time_zone; REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122): the column default (-infinity) is a marker private.fill_case_update_occurred_on replaces; null on notes written before the column existed.';

-- The new trigger and its function sit on the reviewed account lifecycle
-- surface (member_case_updates is in the case graph).
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
  from private.account_lifecycle_trigger_surface()
 where (kind = 'trigger' and schema_name = 'public' and table_name = 'member_case_updates'
        and object_name = 'member_case_updates_fill_occurred_on')
    or (kind = 'function' and schema_name = 'private' and object_name = 'fill_case_update_occurred_on()')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

-- Reviewed call-graph change (account lifecycle inventory): refresh the
-- reviewed hash of any restated function already on the reviewed surface.
update private.account_lifecycle_trigger_review r
   set definition_hash = s.definition_hash
  from private.account_lifecycle_trigger_surface() s
 where r.kind = s.kind and r.schema_name = s.schema_name and r.table_name = s.table_name
   and r.object_name = s.object_name and r.kind = 'function'
   and pg_catalog.split_part(r.object_name, '(', 1) in (
     'automation_v2_candidates', 'cr108_candidate_count',
     'cr108_candidate_sources', 'mi1_get_automation_opportunities', 'chapter_task_report',
     'get_compass_field_notes_packet_context', 'validate_member_operations_import', 'pulse_casework_rows',
     'add_my_case_update');

-- Grants restated as they stand (create or replace kept them): signed-in callers only.
revoke all on function public.chapter_task_report(date, date) from public, anon, authenticated;
grant execute on function public.chapter_task_report(date, date) to authenticated;
revoke all on function public.get_compass_field_notes_packet_context(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.get_compass_field_notes_packet_context(uuid, uuid[]) to authenticated;
revoke all on function public.mi1_get_automation_opportunities() from public, anon, authenticated;
grant execute on function public.mi1_get_automation_opportunities() to authenticated;
revoke all on function public.validate_member_operations_import(uuid, uuid) from public, anon, authenticated;
grant execute on function public.validate_member_operations_import(uuid, uuid) to authenticated;
revoke all on function public.add_my_case_update(uuid, text, date) from public, anon, authenticated;
grant execute on function public.add_my_case_update(uuid, text, date) to authenticated;

commit;
