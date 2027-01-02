-- PERF-UNIONGROUND-COORDINATOR-DESK-SERVER-READS-TAKE-FOUR-SECONDS-20261125 (#10112),
-- demo walk rows 35 and 46, Refs #10029.
--
-- On the demo database the Coordinator's case pages waited on three server
-- reads that each spent 1.4 to 1.9 s inside the database (read-only probe of
-- Nov 25, 2026 as the Coordinator persona, C561-SERVER-READS-PROBE-RESULT.txt).
-- Two of them did access work they did not need. Who can read which case does
-- not change: every policy, refusal, grant and signature stays.
--
-- 1. public.list_coordinator_cases (SECURITY INVOKER, so the member_cases
--    row-security policies apply). Its tenant bound was one OR of the caller's
--    own chapter and the grant branch. Because the OR holds function calls
--    that are not leakproof, PostgreSQL could not apply it below the policies,
--    so private.chapter_case_readable ran on every active case of every
--    organization (258 on the demo database, 144 returned; 1.7 s). The same
--    predicate is now two disjoint branches joined by UNION ALL: the own
--    chapter (plain equalities), and the grant branch minus the rows the
--    first branch returns, with its grant test written as
--    c.id = any(<the caller's open grant case ids, one array>). Both bounds
--    are leakproof, which PERMITS PostgreSQL to apply them before the
--    policies (c.id in (...) and the OR did not); on a disposable
--    database it did, and the policy ran on the own chapter's active cases
--    and the granted ones only. No plan is forced.
--    Same predicates, rows, order, keyset and page limit; the database test
--    compares both forms row for row.
-- 2. public.get_case_queue_next_actions. Its cases CTE required
--    private.chapter_case_staff_readable(c) and then
--    private.casework_staff_can_read(c.id) again for every case of the
--    organization (420 calls for 210 cases on the demo database, about 0.9 s).
--    With c.organization_id = org (never null when a row qualifies) and
--    c.user_id <> caller, chapter_case_staff_readable(c) is true only when
--    casework_staff_can_read(c.id) is true, so the second call is removed.
--    Nothing else in the body changes.
--
-- Both bodies are the ones Main holds (20261123104000_case_deadline_time_zones.sql
-- and 20261124231800_next_actions_deadline_item_says_no_evidence.sql) with
-- those edits; the predecessor guard refuses a database whose definitions
-- have changed since.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(
    pg_catalog.to_regprocedure('public.list_coordinator_cases(text,date,uuid,integer)')
  )) is distinct from '5ff723e9a32af0de16c26e3bc5c8bf79' then
    raise exception 'unreviewed predecessor: public.list_coordinator_cases(text,date,uuid,integer)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(
    pg_catalog.to_regprocedure('public.get_case_queue_next_actions(text,integer)')
  )) is distinct from 'de658fb2a9c9d3bd92b3a70889ccd2ec' then
    raise exception 'unreviewed predecessor: public.get_case_queue_next_actions(text,integer)' using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.list_coordinator_cases(p_focus text DEFAULT 'all'::text, p_after_deadline date DEFAULT NULL::date, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 200)
 RETURNS SETOF public.member_cases
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 200), 1), 200);
begin
  if (select auth.uid()) is null or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if p_focus not in ('all', 'due', 'arbitration') then
    raise exception 'unknown focus' using errcode = '22023';
  end if;

  -- Tenant bound copied from private.casework_dashboard_open_cases
  -- (20260917142000) / public.get_coordinator_kpis (PR #2171) and MUST stay
  -- in sync with both. Applied before the remaining focus and keyset
  -- predicates so the RLS-visible read visits another chapter's case only
  -- when the caller holds an active grant for it and staff_can_see_user
  -- admits them (20261022053100). Due window is the Eastern day + 6: seven days
  -- inclusive of today (#8568).
  -- #10112: the same rows as the single OR form, as two disjoint branches.
  -- Branch one is the caller's own chapter. Its equalities are leakproof, so
  -- PostgreSQL MAY apply them before the row-security policies and evaluate
  -- the policies on that chapter's active cases only (it did on a
  -- disposable database; leakproofness permits this order, no plan is
  -- forced). In the OR form it could not. Branch two is the grant
  -- branch (the same grant set, tested as an array below) minus the rows
  -- branch one already returns ("is not true": a null chapter or
  -- organization leaves branch one empty, exactly as it left the OR's first
  -- arm not true). Same policies, same order, same page limit and keyset.
  return query
  select c.*
  from (
    select c.*
    from public.member_cases c
    where c.status = 'active'
      and c.organization_id is not null
      and c.chapter_id is not null
      and c.organization_id = (select private.current_member_organization())
      and c.chapter_id = (select private.current_member_chapter())
      and (p_focus <> 'due' or (c.deadline is not null
        and c.deadline between (pg_catalog.now() at time zone c.time_zone)::date and (pg_catalog.now() at time zone c.time_zone)::date + 6))
      and (p_focus <> 'arbitration' or (c.step ~* 'arb' or c.step = 'Step 4'))
      and (
        p_after_id is null
        or (p_after_deadline is not null and (
          c.deadline > p_after_deadline
          or (c.deadline = p_after_deadline and c.id > p_after_id)
          or c.deadline is null))
        or (p_after_deadline is null and c.deadline is null and c.id > p_after_id)
      )
    union all
    -- The caller's open grants as one array, computed once: c.id = any(...)
    -- is leakproof, so PostgreSQL may apply it before the policies (it did on
    -- the disposable database), which c.id in (...) does not allow.
    -- No grant gives an empty array and no row, as the IN gave none.
    select c.*
    from public.member_cases c
    where c.status = 'active'
      and c.organization_id is not null
      and c.chapter_id is not null
      and c.id = any(array(
        select g.case_id
        from public.casework_access_grants g
        where g.grantee_user_id = (select auth.uid())
          and g.revoked_at is null
      ))
      and public.staff_can_see_user(c.user_id, 'coordinator')
      and private.casework_staff_can_access(c.id)
      and (c.organization_id = (select private.current_member_organization())
        and c.chapter_id = (select private.current_member_chapter())) is not true
      and (p_focus <> 'due' or (c.deadline is not null
        and c.deadline between (pg_catalog.now() at time zone c.time_zone)::date and (pg_catalog.now() at time zone c.time_zone)::date + 6))
      and (p_focus <> 'arbitration' or (c.step ~* 'arb' or c.step = 'Step 4'))
      and (
        p_after_id is null
        or (p_after_deadline is not null and (
          c.deadline > p_after_deadline
          or (c.deadline = p_after_deadline and c.id > p_after_id)
          or c.deadline is null))
        or (p_after_deadline is null and c.deadline is null and c.id > p_after_id)
      )
  ) c
  order by c.deadline asc nulls last, c.id asc
  limit page_limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_case_queue_next_actions(p_selected_hat text, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.case_signals_staff_organization(p_selected_hat);
  hat text := pg_catalog.btrim(p_selected_hat);
  lookahead integer;
  critical_days integer;
  high_days integer;
  stale_days integer;
  evidence_days integer;
  weak_below integer;
  bounded integer := greatest(1, least(coalesce(p_limit, 25), 100));
  items jsonb;
begin
  if not (select private.mfa_satisfied()) then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.casework.next_action_queue') then
    return pg_catalog.jsonb_build_object('enabled', false, 'items', '[]'::jsonb,
      'summary', pg_catalog.jsonb_build_object('total', 0, 'urgent', 0, 'missingOwner', 0));
  end if;
  lookahead := private.organization_limit(org, 'limits.casework.deadline_lookahead_days');
  critical_days := private.organization_limit(org, 'limits.casework.deadline_risk_critical_days');
  high_days := private.organization_limit(org, 'limits.casework.deadline_risk_high_days');
  stale_days := private.organization_limit(org, 'limits.casework.stale_contact_days');
  evidence_days := private.organization_limit(org, 'limits.casework.evidence_deadline_days');
  weak_below := private.organization_limit(org, 'limits.casework.weak_strength_threshold');

  with cases as (
    select c.id, c.user_id, c.reference, c.step, c.steward_user_id, c.deadline as case_deadline, c.time_zone,
      nd.due_on as next_due, nd.days as next_days, nd.kind as next_kind, nd.label as next_label
    from (select access_row.* from public.member_cases access_row where (private.chapter_case_staff_readable(access_row) or (access_row.organization_id is null and private.current_member_organization() is null))) c
    left join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) nd on true
    where c.organization_id = org
      and c.status = 'active'
      and c.user_id <> caller
      and (hat <> 'steward' or c.steward_user_id = caller)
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
      ) as has_evidence,
      (
        select a.score from public.casework_strength_analyses a
        where a.case_id = cs.id
        order by a.created_at desc, a.id desc
        limit 1
      ) as strength
    from cases cs
  ),
  members as (
    select e.user_id,
      pg_catalog.count(*) as open_cases,
      (pg_catalog.array_agg(e.id order by e.due_days nulls last, e.reference))[1] as top_case,
      (pg_catalog.array_agg(e.reference order by e.due_days nulls last, e.reference))[1] as top_reference,
      (pg_catalog.array_agg(e.time_zone order by e.due_days nulls last, e.reference))[1] as top_time_zone,
      greatest(
        (select pg_catalog.max(n.created_at) from public.member_contact_notes n
          join public.chapters ch on ch.id = n.chapter_id and ch.organization_id = org
          where n.member_user_id = e.user_id),
        (select pg_catalog.max(m.created_at) from public.member_messages m
          join public.member_conversations conversation
            on conversation.id = m.conversation_id and conversation.organization_id = org
          where m.user_id = e.user_id and m.sender_kind = 'steward' and m.learning_removal_held_at is null)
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
      330::numeric
    from enriched e
    where hat <> 'steward' and e.steward_user_id is null
    union all
    -- Stale member contact (workflow-queues.ts:468-541), one item per member.
    select pg_catalog.jsonb_build_object(
        'id', 'stale_contact:' || mb.user_id, 'kind', 'stale_contact', 'severity', 'medium',
        'caseId', mb.top_case, 'reference', mb.top_reference, 'memberId', mb.user_id,
        'memberName', private.member_support_member_label(mb.user_id),
        'openCases', mb.open_cases,
        'lastContactDays', case when mb.last_contact is null then null
          else private.local_day(mb.top_time_zone, pg_catalog.now()) - private.local_day(mb.top_time_zone, mb.last_contact) end),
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
      200 + greatest(0, weak_below - e.strength)::numeric / 100
    from enriched e
    where e.strength is not null and e.strength < weak_below
  ),
  ranked as (
    select r.item, r.score,
      case r.item ->> 'severity' when 'critical' then 4 when 'high' then 3 when 'medium' then 2 else 1 end as severity_rank
    from raw_items r
  )
  select pg_catalog.jsonb_build_object(
    'enabled', true,
    'items', coalesce((
      select pg_catalog.jsonb_agg(top.item order by top.score desc, top.severity_rank desc, top.item ->> 'dueDate' nulls last, top.item ->> 'id')
      from (select * from ranked order by score desc, severity_rank desc, item ->> 'dueDate' nulls last, item ->> 'id' limit bounded) top
    ), '[]'::jsonb),
    'summary', pg_catalog.jsonb_build_object(
      'total', (select pg_catalog.count(*) from ranked),
      'urgent', (select pg_catalog.count(*) from ranked where severity_rank >= 3),
      'missingOwner', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_owner'),
      'staleContact', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'stale_contact'),
      'missingEvidence', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_evidence'),
      'weakStrength', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'weak_strength')
    ),
    'settings', pg_catalog.jsonb_build_object('staleContactDays', stale_days, 'evidenceDays', evidence_days, 'weakStrengthBelow', weak_below)
  ) into items;
  return items;
end;
$function$;

commit;
