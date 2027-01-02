-- BUG-UNIONGROUND-INFINITE-CONTACT-TIME-STOPS-THE-CASE-QUEUE-20261230 (#15869).
--
-- PostgreSQL has a time before and a time after all others, 'infinity' and '-infinity'.
-- No day can be counted to them: "cannot subtract infinite dates". Its first and last
-- real times fail too, once a group's clock moves them out: "timestamp out of range". So a
-- time counts here from year 1 to before year 290000; a browser's own times end in 275760.
-- A case's own deadline is a date without a clock, and only has to be finite. Our pages and
-- apps never send such a time. Somebody signed in who called a save by hand could store one,
-- and then what to do next (public.get_case_queue_next_actions) failed as a whole for everybody
-- whose list held that member or case. A member could do it with the deadline of an own case.
--
-- Reading. What to do next passes over such a contact, as if none were known. A deadline
-- of that kind is no deadline: private.case_next_deadline leaves it out, for every list
-- and figure that asks it, and the case is listed as one without a date.
-- Saving. Every function through which a person sends one of these times refuses it, with
-- words the pages and apps know (22023). A date a case has already does not stop another
-- change of the case, and a contact entry that has such a time can still be archived.
--
-- Function bodies only. No table, row, index, policy, trigger, grant, comment or owner
-- changes, and nobody reads or saves more than before. Stored rows stay as they are.
-- After 20261221067259 and 20261221067266, whose texts it starts from; undo it before them.
-- Rollback: supabase/rollback/20261221067274_infinite_times_do_not_stop_the_case_queue.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.get_case_queue_next_actions(text,integer)', '9a3d46e7a55400d350943927d2773f48'),
    ('private.case_next_deadline(uuid,date,text)', '9b84b7cad6eebc4dfb994eec3c940007'),
    ('public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamptz,timestamptz,uuid,uuid,uuid,boolean,uuid,jsonb)', '71deded83128061d317eaa05a2f3cadc'),
    ('public.coordinator_log_case_contact(uuid,text,text,text,timestamptz)', '5a76beb7f0a264e0a469bbe74b8cd87c'),
    ('public.coordinator_log_case_contact_with(uuid,text,text,text,text,timestamptz,uuid)', 'cd3bed6b9cf188e4e06c71b2daa52e00'),
    ('public.coordinator_update_case(uuid,text,text,date,text,text)', 'c91d11853d597c564f746521515f3823'),
    ('public.update_my_member_case(uuid,text,date,text)', '43e87440242e17e066feaf0bae13c64d'),
    ('public.casework_create_deadline(uuid,text,text,timestamptz,timestamptz)', 'ba78bdca0b179ec99a9d2e4405ba49c0'),
    ('public.casework_create_deadline(uuid,text,text,timestamptz,timestamptz,uuid)', 'd87b82bf866cb14362a126a14d97587d'),
    ('public.casework_request_deadline_extension(uuid,timestamptz,text,uuid)', 'b6c0ca2146a4adb07f6457c466360b02')
  ) v(signature, digest) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and pg_catalog.md5(p.prosrc) = reviewed.digest
        and p.prosecdef and p.proowner::pg_catalog.regrole::text = 'postgres') then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$guard$;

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
            and l.occurred_at <= pg_catalog.now() and l.occurred_at >= '0001-01-01 00:00+00'
            and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
          order by l.occurred_at desc limit 1),
        -- #15869: a contact a Grievance coordinator logged on a case and said was with
        -- the member, for a reader who may see that log. One that does not say, or was
        -- with somebody else, does not count.
        (select x.contacted_at from public.member_case_contacts x
          join public.member_cases contact_case on contact_case.id = x.case_id and contact_case.organization_id = org
          where x.user_id = e.user_id and x.contact_with = 'member'
            and x.contacted_at <= pg_catalog.now() and x.contacted_at >= '0001-01-01 00:00+00'
            and private.coordinator_covers_case_id(x.case_id) and private.member_case_visible_to_caller(x.case_id)
          order by x.contacted_at desc limit 1)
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

create or replace function private.case_next_deadline(p_case_id uuid, p_case_deadline date, p_case_time_zone text)
 RETURNS TABLE(due_on date, days integer, kind text, label text, deadline_kind text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return query
  with step as (
    select private.local_day(d.time_zone, d.due_at) as due_on,
           private.local_day(d.time_zone, d.due_at) - private.local_day(d.time_zone, pg_catalog.now()) as days,
           d.label,
           d.kind as deadline_kind
      from public.casework_deadlines d
     where d.case_id = p_case_id and d.status in ('active', 'extended', 'missed')
       -- A time that no clock can show is no date: no day can be counted to it.
       and d.due_at >= '0001-01-01 00:00+00' and d.due_at < '290000-01-01 00:00+00'
     order by days, d.due_at, d.id
     limit 1
  ), own as (
    select p_case_deadline as due_on, p_case_deadline - private.local_day(p_case_time_zone, pg_catalog.now()) as days
     where p_case_deadline is not null and pg_catalog.isfinite(p_case_deadline)
  )
  select s.due_on, s.days, 'step'::text, s.label, s.deadline_kind from step s
   where not exists (select 1 from own o where o.days <= s.days)
  union all
  select o.due_on, o.days, 'case'::text, null::text, null::text from own o
   where not exists (select 1 from step s where s.days < o.days);
end;
$function$;

create or replace function public.save_chapter_contact_log(p_contact_id uuid, p_contact_kind text, p_channel text, p_purpose text, p_summary text, p_outcome text, p_occurred_at timestamp with time zone, p_follow_up_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_subject_user_id uuid DEFAULT NULL::uuid, p_case_id uuid DEFAULT NULL::uuid, p_task_id uuid DEFAULT NULL::uuid, p_archive boolean DEFAULT false, p_workplace_issue_id uuid DEFAULT NULL::uuid, p_expected jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
declare ctx record; saved public.chapter_contact_log%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(true);
  if not private.can_read_chapter_contact_record(ctx.chapter_id) then raise exception 'contact access required' using errcode='42501'; end if;
  if p_contact_kind not in ('member','management','community','provider','other')
     or p_channel not in ('in_person','phone','email','message','meeting','other')
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_purpose, ''))) not between 1 and 160
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_summary, ''))) not between 1 and 4000
     or pg_catalog.char_length(coalesce(p_outcome, '')) > 1000
     or p_occurred_at is null or (p_follow_up_at is not null and p_follow_up_at < p_occurred_at)
     or ((not (p_occurred_at >= '0001-01-01 00:00+00' and p_occurred_at < '290000-01-01 00:00+00') or (p_follow_up_at is not null and not (p_follow_up_at >= '0001-01-01 00:00+00' and p_follow_up_at < '290000-01-01 00:00+00')))
       -- An entry that holds such a time already can still be archived as it is.
       and not (p_archive is true and exists (select 1 from public.chapter_contact_log l
         where l.id = p_contact_id and l.organization_id = ctx.organization_id and l.chapter_id = ctx.chapter_id
           and l.occurred_at = p_occurred_at and l.follow_up_at is not distinct from p_follow_up_at))) then
    raise exception 'invalid contact log' using errcode = '22023';
  end if;
  if not private.chapter_contact_entry_allowed(ctx.chapter_id, p_subject_user_id, p_case_id)
     or (p_case_id is not null and not private.case_words_open(p_case_id)) then
    raise exception 'contact access required' using errcode='42501';
  end if;

  if p_subject_user_id is not null and not exists (
    select 1 from public.member_chapter_memberships cm where cm.chapter_id = ctx.chapter_id and cm.user_id = p_subject_user_id and cm.status = 'active'
  ) then raise exception 'contact subject is outside this chapter' using errcode = '42501'; end if;
  if p_case_id is not null and not exists (
    select 1 from public.member_cases c join public.member_profiles p on p.id = c.user_id
    where c.id = p_case_id and coalesce(c.chapter_id, p.chapter_id) = ctx.chapter_id
  ) then raise exception 'case is outside this chapter' using errcode = '42501'; end if;
  if p_task_id is not null and not exists (
    select 1 from public.chapter_tasks t where t.id = p_task_id and t.chapter_id = ctx.chapter_id
  ) then raise exception 'task is outside this chapter' using errcode = '42501'; end if;
  -- #14793: a workplace issue the subject member raised in this chapter, and
  -- one the caller may read under member_intake_reports_read.
  if p_workplace_issue_id is not null and not exists (
    select 1 from public.member_intake_reports r
    where r.id = p_workplace_issue_id
      and r.category = 'workplace_issue'
      and p_subject_user_id is not null and r.reporter_id = p_subject_user_id
      and r.chapter_id = ctx.chapter_id
      and r.chapter_id = private.current_member_chapter()
      and public.member_has_role(array['steward','coordinator'])
      and private.intake_report_in_caller_scope(r.reporter_id, r.chapter_id)
  ) then raise exception 'workplace issue is outside this contact' using errcode = '42501'; end if;

  if p_contact_id is null then
    insert into public.chapter_contact_log (
      organization_id, chapter_id, subject_user_id, contact_kind, channel, purpose, summary,
      outcome, occurred_at, follow_up_at, case_id, task_id, created_by, updated_by, archived_at,
      workplace_issue_id
    ) values (
      ctx.organization_id, ctx.chapter_id, p_subject_user_id, p_contact_kind, p_channel,
      pg_catalog.btrim(p_purpose), pg_catalog.btrim(p_summary), nullif(pg_catalog.btrim(p_outcome), ''),
      p_occurred_at, p_follow_up_at, p_case_id, p_task_id, ctx.caller_id, ctx.caller_id,
      case when p_archive then pg_catalog.now() end, p_workplace_issue_id
    ) returning * into saved;
    insert into public.chapter_contact_log_versions (
      contact_id, chapter_id, version, subject_user_id, contact_kind, channel, purpose, summary,
      outcome, occurred_at, follow_up_at, case_id, task_id, archived_at, changed_by, changed_at,
      workplace_issue_id
    ) values (
      saved.id, saved.chapter_id, 1, saved.subject_user_id, saved.contact_kind, saved.channel,
      saved.purpose, saved.summary, saved.outcome, saved.occurred_at, saved.follow_up_at,
      saved.case_id, saved.task_id, saved.archived_at, ctx.caller_id, pg_catalog.now(),
      saved.workplace_issue_id
    );
    insert into private.chapter_contact_log_audit (contact_id, actor_id, action, created_at)
    values (saved.id, ctx.caller_id, 'created', pg_catalog.now());
  else
    -- #15730: the entry under its lock, compared with what the person saw. An
    -- archived entry comes back only through restore_chapter_contact_log.
    select l.* into saved from public.chapter_contact_log l
    where l.id = p_contact_id and l.organization_id = ctx.organization_id and l.chapter_id = ctx.chapter_id
      and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
      -- #16131: nor learn from a refusal what it holds.
      and (l.case_id is null or private.case_words_open(l.case_id))
    for update;
    if saved.id is null then raise exception 'contact log not found' using errcode = 'P0002'; end if;
    perform private.assert_saw_current(saved, p_expected, array['subject_user_id','contact_kind','channel','purpose','summary','outcome',
      'occurred_at','follow_up_at','case_id','task_id','archived_at'],
      pg_catalog.jsonb_build_object('subject_user_id', p_subject_user_id, 'contact_kind', p_contact_kind, 'channel', p_channel,
        'purpose', pg_catalog.btrim(p_purpose), 'summary', pg_catalog.btrim(p_summary), 'outcome', nullif(pg_catalog.btrim(p_outcome), ''),
        'occurred_at', p_occurred_at, 'follow_up_at', p_follow_up_at, 'case_id', p_case_id, 'task_id', p_task_id,
        'archived_at', case when p_archive then coalesce(saved.archived_at, pg_catalog.now()) end,
        'workplace_issue_id', coalesce(p_workplace_issue_id, saved.workplace_issue_id)),
      p_archive is not true and saved.archived_at is not null);
    with pre as (
      select *
      from public.chapter_contact_log l
      where l.id = p_contact_id
        and l.organization_id = ctx.organization_id
        and l.chapter_id = ctx.chapter_id
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
        -- #16131: whoever cannot read an entry's text cannot write over it.
        and (l.case_id is null or private.case_words_open(l.case_id))
      for update
    ),
    written as (
      update public.chapter_contact_log l set
        subject_user_id = p_subject_user_id, contact_kind = p_contact_kind, channel = p_channel,
        purpose = pg_catalog.btrim(p_purpose), summary = pg_catalog.btrim(p_summary),
        outcome = nullif(pg_catalog.btrim(p_outcome), ''), occurred_at = p_occurred_at,
        follow_up_at = p_follow_up_at, case_id = p_case_id, task_id = p_task_id,
        -- #14793: a caller that does not send the link keeps it, unless the
        -- entry moves to another member, whose issue it cannot be.
        workplace_issue_id = case
          when p_workplace_issue_id is not null then p_workplace_issue_id
          when p_subject_user_id is distinct from pre.subject_user_id then null
          else pre.workplace_issue_id end,
        updated_by = ctx.caller_id, updated_at = pg_catalog.now(),
        archived_at = case when p_archive then coalesce(pre.archived_at, pg_catalog.now()) end
      from pre
      where l.id = pre.id
      returning l.*
    ),
    versioned as (
      insert into public.chapter_contact_log_versions (
        contact_id, chapter_id, version, subject_user_id, contact_kind, channel, purpose, summary,
        outcome, occurred_at, follow_up_at, case_id, task_id, archived_at, changed_by, changed_at,
        workplace_issue_id
      )
      select
        pre.id,
        pre.chapter_id,
        (select coalesce(max(v.version), 0) + 1 from public.chapter_contact_log_versions v where v.contact_id = pre.id),
        pre.subject_user_id, pre.contact_kind, pre.channel, pre.purpose, pre.summary, pre.outcome,
        pre.occurred_at, pre.follow_up_at, pre.case_id, pre.task_id, pre.archived_at,
        ctx.caller_id, pg_catalog.now(), pre.workplace_issue_id
      from pre
      returning contact_id
    ),
    audited as (
      insert into private.chapter_contact_log_audit (contact_id, actor_id, action, created_at)
      select
        written.id,
        ctx.caller_id,
        case
          when pre.archived_at is null and written.archived_at is not null then 'archived'
          when pre.archived_at is not null and written.archived_at is null then 'unarchived'
          else 'edited'
        end,
        pg_catalog.now()
      from pre
      cross join written
      returning contact_id
    )
    select written.* into saved
    from written
    left join versioned on true
    left join audited on true;
    if saved.id is null then raise exception 'contact log not found' using errcode = 'P0002'; end if;
  end if;
  return pg_catalog.to_jsonb(saved);
end;
end;
$function$;

create or replace function public.coordinator_log_case_contact(
  p_case_id uuid, p_contact_type text, p_direction text, p_summary text, p_contacted_at timestamptz
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare c public.member_cases%rowtype; clean_summary text := btrim(coalesce(p_summary,'')); inserted public.member_case_contacts%rowtype;
begin
  c := private.coordinator_case_for_update(p_case_id);
  if p_contact_type not in ('phone','email','meeting','letter','other') then raise exception 'invalid contact type' using errcode='22023'; end if;
  if p_direction not in ('outbound','inbound','internal') then raise exception 'invalid contact direction' using errcode='22023'; end if;
  if char_length(clean_summary) not between 1 and 2000 then raise exception 'summary must be 1-2000 characters' using errcode='22023'; end if;
  if p_contacted_at is null or not (p_contacted_at >= '0001-01-01 00:00+00' and p_contacted_at < '290000-01-01 00:00+00') or p_contacted_at > now() + interval '5 minutes' then raise exception 'invalid contact time' using errcode='22023'; end if;
  insert into public.member_case_contacts(case_id,user_id,coordinator_id,contact_type,direction,summary,contacted_at)
  values(c.id,c.user_id,(select auth.uid()),p_contact_type,p_direction,clean_summary,p_contacted_at) returning * into inserted;
  insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,after_value)
  values(c.id,c.user_id,(select auth.uid()),'contact_logged',jsonb_build_object('contactId',inserted.id,'type',inserted.contact_type,'direction',inserted.direction,'summary',inserted.summary,'contactedAt',inserted.contacted_at));
  return jsonb_build_object('id',inserted.id,'caseId',inserted.case_id,'type',inserted.contact_type,'direction',inserted.direction,'summary',inserted.summary,'contactedAt',inserted.contacted_at);
end;
end;
$$;

create or replace function public.coordinator_log_case_contact_with(
  p_case_id uuid, p_contact_with text, p_contact_type text, p_direction text, p_summary text, p_contacted_at timestamptz, p_operation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  c public.member_cases%rowtype;
  clean_summary text;
  saved public.member_case_contacts%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  c := private.coordinator_case_for_update(p_case_id);
  clean_summary := pg_catalog.btrim(coalesce(p_summary, ''));
  if p_contact_with is null or p_contact_with not in ('member', 'management', 'other') then
    raise exception 'invalid contact party' using errcode = '22023';
  end if;
  if p_contact_type is null or p_contact_type not in ('phone', 'email', 'meeting', 'letter', 'other') then
    raise exception 'invalid contact type' using errcode = '22023';
  end if;
  if p_direction is null or p_direction not in ('outbound', 'inbound', 'internal') then
    raise exception 'invalid contact direction' using errcode = '22023';
  end if;
  -- Nobody spoke to the member in an internal contact, so it may not stop the
  -- reminder that the member needs one.
  if p_direction = 'internal' and p_contact_with = 'member' then
    raise exception 'an internal contact is not with the member' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_summary) not between 1 and 2000 then
    raise exception 'summary must be 1-2000 characters' using errcode = '22023';
  end if;
  if p_contacted_at is null or not (p_contacted_at >= '0001-01-01 00:00+00' and p_contacted_at < '290000-01-01 00:00+00') or p_contacted_at > pg_catalog.now() + interval '5 minutes' then
    raise exception 'invalid contact time' using errcode = '22023';
  end if;
  if p_operation_id is null then
    raise exception 'a contact key is required' using errcode = '22023';
  end if;
  -- The case row is held since the access check, so two sends at once wait for
  -- each other and the second one finds the first one's entry.
  select x.* into saved from public.member_case_contacts x where x.log_operation_id = p_operation_id;
  if found then
    if (saved.case_id, saved.coordinator_id, saved.contact_with, saved.contact_type, saved.direction, saved.summary, saved.contacted_at)
       is distinct from (c.id, (select auth.uid()), p_contact_with, p_contact_type, p_direction, clean_summary, p_contacted_at) then
      raise exception 'contact retry does not match the original contact' using errcode = '22023';
    end if;
  else
    insert into public.member_case_contacts
      (case_id, user_id, coordinator_id, contact_with, contact_type, direction, summary, contacted_at, log_operation_id)
    values (c.id, c.user_id, (select auth.uid()), p_contact_with, p_contact_type, p_direction, clean_summary, p_contacted_at, p_operation_id)
    returning * into saved;
    insert into public.coordinator_case_audit (case_id, user_id, actor_id, action, after_value)
    values (c.id, c.user_id, (select auth.uid()), 'contact_logged', pg_catalog.jsonb_build_object('contactId', saved.id,
      'with', saved.contact_with, 'type', saved.contact_type, 'direction', saved.direction, 'summary', saved.summary, 'contactedAt', saved.contacted_at));
  end if;
  return pg_catalog.jsonb_build_object('id', saved.id, 'caseId', saved.case_id, 'with', saved.contact_with,
    'type', saved.contact_type, 'direction', saved.direction, 'summary', saved.summary, 'contactedAt', saved.contacted_at);
end;
$function$;

create or replace function public.coordinator_update_case(
  p_case_id uuid, p_status text default null, p_step text default null,
  p_deadline date default '-infinity'::date, p_reason text default null,
  p_articles text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  old_case public.member_cases%rowtype;
  changed public.member_cases%rowtype;
  clean_reason text;
  clean_articles text;
  next_status text;
  next_deadline date;
  article_before jsonb := '{}'::jsonb;
  article_after jsonb := '{}'::jsonb;
  told jsonb := '[]'::jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  -- Omitted fields preserve the current locked row, rather than replaying
  -- a browser snapshot. Explicit null deadlines retain the old clear refusal.
  select c.* into old_case from public.member_cases c
  where c.id = p_case_id and private.casework_staff_can_access(c.id)
  for update of c;
  if old_case.id is null then
    old_case := private.coordinator_case_for_update(p_case_id);
  end if;
  next_status := coalesce(p_status, old_case.status);
  next_deadline := case when p_deadline = '-infinity'::date then old_case.deadline else p_deadline end;
  if next_status is distinct from old_case.status
     or next_deadline is distinct from old_case.deadline
     or (p_step is not null and p_step is distinct from old_case.step) then
    -- Keep the existing coordinator gate for every status/deadline edit.
    -- Do not widen its shared helper, used by unrelated coordinator writers.
    old_case := private.coordinator_case_for_update(p_case_id);
  end if;
  if next_status is null or next_status not in ('active','resolved') then raise exception 'invalid status' using errcode = '22023'; end if;
  if p_step is not null and p_step is distinct from old_case.step then raise exception 'step changes go through the procedure transition' using errcode = '22023'; end if;
  clean_reason := pg_catalog.btrim(coalesce(p_reason, ''));
  if pg_catalog.char_length(clean_reason) not between 1 and 1000 then raise exception 'reason must be 1-1000 characters' using errcode = '22023'; end if;
  if old_case.deadline is not null and (next_deadline is null or next_deadline < old_case.deadline) then
    raise exception 'deadline may only be extended' using errcode = '22023';
  end if;
  -- '-infinity' leaves the date out, above. One the case has already stays, so that the rest can be saved.
  if next_deadline is distinct from old_case.deadline and not pg_catalog.isfinite(next_deadline) then
    raise exception 'deadline out of range' using errcode = '22023';
  end if;
  clean_articles := case when p_articles is null then old_case.articles else pg_catalog.btrim(p_articles) end;
  if p_articles is not null and pg_catalog.char_length(clean_articles) > 500 then
    raise exception 'contract articles too long (500 characters max)' using errcode = '22023';
  end if;
  update public.member_cases set status=next_status, deadline=next_deadline, articles=clean_articles
  where id=old_case.id returning * into changed;
  if old_case.articles is distinct from changed.articles then
    article_before := pg_catalog.jsonb_build_object('articles',old_case.articles);
    article_after := pg_catalog.jsonb_build_object('articles',changed.articles);
  end if;
  insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,before_value,after_value,reason)
  values (old_case.id,old_case.user_id,(select auth.uid()),'case_updated',
    pg_catalog.jsonb_build_object('status',old_case.status,'step',old_case.step,'deadline',old_case.deadline) || article_before,
    pg_catalog.jsonb_build_object('status',changed.status,'step',changed.step,'deadline',changed.deadline) || article_after,clean_reason);
  perform private.learning_case_journal('case_edit', changed.id, null);
  -- #16618: closing or reopening a case tells its member and its Steward.
  if changed.status is distinct from old_case.status then
    told := private.tell_case_status_change(
      pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('caseId', changed.id,
        'change', case changed.status when 'resolved' then 'closed' else 'reopened' end)), null);
  end if;
  return pg_catalog.jsonb_build_object('id',changed.id,'status',changed.status,'step',changed.step,'deadline',changed.deadline,'articles',changed.articles,'told',told);
end;
end;
$function$;

create or replace function public.update_my_member_case(p_case_id uuid, p_status text, p_deadline date, p_step text default null)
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
  case_row public.member_cases%rowtype;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active', 'resolved') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  select c.* into case_row from public.member_cases c where c.id = p_case_id and c.user_id = caller for update;
  if case_row.id is null or not private.chapter_case_readable(case_row) then
    raise exception 'case unavailable' using errcode = '42501';
  end if;
  -- Only a member-only case keeps the member's edit: an assigned case or one
  -- under an organization procedure is moved by its representative.
  if private.member_case_managed(case_row) then
    raise exception 'case is managed by its representative' using errcode = '42501';
  end if;
  if p_deadline is distinct from case_row.deadline and not pg_catalog.isfinite(p_deadline) then
    raise exception 'deadline out of range' using errcode = '22023';
  end if;
  if p_step is null then
    update public.member_cases c set status = p_status, deadline = p_deadline where c.id = case_row.id
    returning * into case_row;
  else
    update public.member_cases c set status = p_status, deadline = p_deadline, step = p_step where c.id = case_row.id
    returning * into case_row;
  end if;
  perform private.learning_case_journal('case_edit', case_row.id, null);
  return pg_catalog.jsonb_build_object('id', case_row.id, 'status', case_row.status,
    'deadline', case_row.deadline, 'step', case_row.step);
end;
end;
$function$;

create or replace function public.casework_create_deadline(p_case_id uuid, p_kind text, p_label text, p_due_at timestamp with time zone, p_reminder_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS public.casework_deadlines
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_case public.member_cases%rowtype;
  v_row public.casework_deadlines%rowtype;
begin
  -- Case graph gate first, before any declaration initializer, authorization
  -- read or row acquisition: this routine writes public.casework_audit_events,
  -- which carries both an auth.users and a member_cases reference.
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  select * into v_case from public.member_cases where id = p_case_id; if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not private.casework_staff_can_change(v_case.id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if not (p_due_at >= '0001-01-01 00:00+00' and p_due_at < '290000-01-01 00:00+00') then
    raise exception 'deadline out of range' using errcode = '22023';
  end if;
  insert into public.casework_deadlines(
    case_id, organization_id, chapter_id, kind, label, due_at, reminder_at, created_by)
  values (
    v_case.id, v_case.organization_id, v_case.chapter_id, p_kind,
    pg_catalog.btrim(p_label), p_due_at, p_reminder_at, (select auth.uid()))
  returning * into v_row;
  insert into public.casework_audit_events(
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()),
    'deadline_created', 'deadline', v_row.id,
    pg_catalog.jsonb_build_object(
      'kind', v_row.kind,
      'dueAt', v_row.due_at,
      'reminderSet', v_row.reminder_at is not null));
  perform private.learning_casework_journal('casework_deadline_create', p_case_id);
  return v_row;
end;
end;
$function$;

create or replace function public.casework_create_deadline(p_case_id uuid, p_kind text, p_label text, p_due_at timestamp with time zone, p_reminder_at timestamp with time zone, p_operation_id uuid)
 RETURNS public.casework_deadlines
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  v_case public.member_cases%rowtype;
  v_row public.casework_deadlines%rowtype;
  v_first public.casework_deadlines%rowtype;
begin
  perform private.lock_case_graph(array[caller], array[p_case_id]);
  perform private.casework_require_mfa();
  select * into v_case from public.member_cases where id = p_case_id;
  if not found or not private.casework_staff_can_change(v_case.id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  select * into v_case from public.member_cases where id = p_case_id for update;
  if not found or not private.casework_staff_can_change(v_case.id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if p_operation_id is null then
    raise exception 'an operation key is required' using errcode = '22023';
  end if;
  if not (p_due_at >= '0001-01-01 00:00+00' and p_due_at < '290000-01-01 00:00+00') then
    raise exception 'deadline out of range' using errcode = '22023';
  end if;

  select d.* into v_row
    from public.casework_deadlines as d
   where d.save_operation_id = p_operation_id;
  if found then
    -- The case history keeps the row as it was entered; since then it may have been moved.
    v_first := pg_catalog.jsonb_populate_record(v_row, coalesce((
      select r.new_row from private.casework_record_versions r
      where r.record_table = 'casework_deadlines' and r.record_id = v_row.id::text and r.op = 'INSERT'
      order by r.id limit 1), '{}'::jsonb));
    if (v_row.case_id, v_row.created_by, v_first.kind, v_first.label, v_first.due_at, v_first.reminder_at)
       is distinct from (v_case.id, caller, p_kind, pg_catalog.btrim(p_label), p_due_at, p_reminder_at) then
      raise exception 'deadline retry does not match the original deadline' using errcode = '22023';
    end if;
    return v_row;
  end if;

  insert into public.casework_deadlines(
    case_id, organization_id, chapter_id, kind, label, due_at, reminder_at, created_by, save_operation_id)
  values (
    v_case.id, v_case.organization_id, v_case.chapter_id, p_kind,
    pg_catalog.btrim(p_label), p_due_at, p_reminder_at, caller, p_operation_id)
  returning * into v_row;
  insert into public.casework_audit_events(
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_row.organization_id, v_row.chapter_id, v_row.case_id, caller,
    'deadline_created', 'deadline', v_row.id,
    pg_catalog.jsonb_build_object(
      'kind', v_row.kind,
      'dueAt', v_row.due_at,
      'reminderSet', v_row.reminder_at is not null));
  perform private.learning_casework_journal('casework_deadline_create', p_case_id);
  return v_row;
end;
end;
$function$;

create or replace function public.casework_request_deadline_extension(p_deadline_id uuid, p_requested_due_at timestamp with time zone, p_reason text, p_idempotency_key uuid)
 RETURNS public.casework_deadline_extensions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deadline public.casework_deadlines%rowtype;
  v_row public.casework_deadline_extensions%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  -- Preserve #8795's equal refusal and the checks before and after locking.
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id;
  if not found or not private.casework_can_read(v_deadline.case_id)
    or not (private.casework_member_owns(v_deadline.case_id) or private.casework_staff_can_change(v_deadline.case_id)) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id for share;
  if not found or not private.casework_can_read(v_deadline.case_id)
    or not (private.casework_member_owns(v_deadline.case_id) or private.casework_staff_can_change(v_deadline.case_id)) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  -- The existing graph lock serializes requests. Check for a matching receipt
  -- before the current deadline can make the original request look stale.
  select * into v_row from public.casework_deadline_extensions
  where deadline_id = v_deadline.id and organization_id = v_deadline.organization_id
    and requested_by = (select auth.uid()) and idempotency_key = p_idempotency_key
    and requested_due_at = p_requested_due_at and reason = pg_catalog.btrim(p_reason);
  if found then return v_row; end if;

  if v_deadline.status in ('met', 'waived') then
    raise exception 'deadline is already settled' using errcode = '22023';
  end if;
  if not (p_requested_due_at >= '0001-01-01 00:00+00' and p_requested_due_at < '290000-01-01 00:00+00') or p_requested_due_at <= v_deadline.due_at or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 8 and 2000 then
    raise exception 'invalid extension request' using errcode = '22023';
  end if;
  insert into public.casework_deadline_extensions(deadline_id, organization_id, requested_by, previous_due_at, requested_due_at, reason, idempotency_key)
  values (v_deadline.id, v_deadline.organization_id, (select auth.uid()), v_deadline.due_at, p_requested_due_at, pg_catalog.btrim(p_reason), p_idempotency_key)
  on conflict (organization_id, requested_by, idempotency_key) do nothing
  returning * into v_row;
  if not found then raise exception 'invalid extension request' using errcode = '22023'; end if;

  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()), 'deadline_requested', 'deadline_extension', v_row.id, pg_catalog.jsonb_build_object('deadlineId', v_deadline.id));
  perform private.learning_casework_journal('casework_extension_request', v_deadline.case_id);
  return v_row;
end;
$function$;

-- Account deletion compares every function a trigger can reach with a reviewed
-- list. It takes over the texts above, where it names them.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.unnest(array[
    'public.get_case_queue_next_actions(text,integer)',
    'private.case_next_deadline(uuid,date,text)',
    'public.save_chapter_contact_log(uuid,text,text,text,text,text,timestamptz,timestamptz,uuid,uuid,uuid,boolean,uuid,jsonb)',
    'public.coordinator_log_case_contact(uuid,text,text,text,timestamptz)',
    'public.coordinator_log_case_contact_with(uuid,text,text,text,text,timestamptz,uuid)',
    'public.coordinator_update_case(uuid,text,text,date,text,text)',
    'public.update_my_member_case(uuid,text,date,text)',
    'public.casework_create_deadline(uuid,text,text,timestamptz,timestamptz)',
    'public.casework_create_deadline(uuid,text,text,timestamptz,timestamptz,uuid)',
    'public.casework_request_deadline_extension(uuid,timestamptz,text,uuid)'
  ]) as changed(signature)
  join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(changed.signature)
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';
do $lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete' using errcode = '55000';
  end if;
end;
$lifecycle$;

commit;
