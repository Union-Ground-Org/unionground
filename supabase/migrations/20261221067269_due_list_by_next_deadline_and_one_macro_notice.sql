-- #16347; nothing here changes who may read or change a case.
--
-- 1. BUG-UNIONGROUND-COORDINATOR-DUE-LIST-ORDER-BY-NEXT-DEADLINE-20261225.
--    public.list_coordinator_cases('due') chose cases by their next deadline and
--    ordered and paged them by the case's own date. It now orders and pages by the
--    next deadline, earliest first (private.coordinator_due_case_page, in the place of
--    private.coordinator_due_case_ids).
-- 2. C1 and C2 of the comment of December 26, 2026. public.list_coordinator_due_cases
--    returns the same rows, each with the day it was sorted by, from one statement. The
--    website hands that day back, so a case moved or closed between two pages skips no
--    other case. A page that was open before the website knew this reader starts the
--    list again when its last case is no longer due.
-- 3. BUG-UNIONGROUND-CASE-MACRO-ASSIGNMENT-SENDS-ONE-NOTICE-PER-CASE-20261225.
--    public.casework_apply_macro told the same Steward or coordinator once for every
--    case. It now notes each assignment and tells each person once at the end. The
--    notices of a closing (#16618) stay as they are.
--
-- Order: after 20261221067238 and after 20261221067245 (#16618), whose version of the
-- macro it builds on. The website of #16737, which calls
-- public.list_coordinator_due_cases, is live. A later change that
-- lists every covered chapter replaces public.list_coordinator_cases and has to name
-- this file's versions as its predecessors.
-- Rollback: supabase/rollback/20261221067269_due_list_by_next_deadline_and_one_macro_notice.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
-- pg_get_functiondef writes types out in full under this path, so the definition
-- hashes are stable.
set local search_path = pg_catalog;

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.casework_apply_macro(uuid,uuid[],uuid)', '24555ef8f068ca75b77d770b916c17b7', null::text),
    ('public.list_coordinator_cases(text,date,uuid,integer)', '8b7816bd0bcab3a3848a548b957931f6', null),
    ('private.coordinator_due_case_ids()', '28a801baa6e91a4ab5707b87bafbd2a2', 'authenticated=X/postgres postgres=X/postgres')
  ) v(signature, digest, rights) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature)
        and pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) = reviewed.digest
        and p.proowner::pg_catalog.regrole::text = 'postgres'
        and (reviewed.rights is null
          or (select pg_catalog.string_agg(held::text, ' ' order by held::text collate "C") from pg_catalog.unnest(p.proacl) held) = reviewed.rights)) then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.coordinator_due_case_page(date,uuid)') is not null then
    raise exception 'already installed: private.coordinator_due_case_page(date,uuid)' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.coordinator_due_dates()') is not null then
    raise exception 'already installed: private.coordinator_due_dates()' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('public.list_coordinator_due_cases(date,uuid,integer)') is not null then
    raise exception 'already installed: public.list_coordinator_due_cases(date,uuid,integer)' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION private.coordinator_due_case_page(p_after_deadline date, p_after_id uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with due as materialized (
    select c.id, c.deadline as own_date, next_deadline.due_on
    from public.member_cases c
    cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
    where (select public.member_has_role(array['coordinator']))
      and c.status = 'active'
      and ((c.organization_id = (select private.current_member_organization())
          and c.chapter_id = (select private.current_member_chapter()))
        or c.id in (
          select g.case_id from public.casework_access_grants g
          where g.grantee_user_id = (select auth.uid()) and g.revoked_at is null))
      and next_deadline.days between 0 and 6
  ), page_start as (
    -- A page from before public.list_coordinator_due_cases names its last row by the
    -- case's own date, or by none; the next one goes on from the deadline the row was
    -- sorted by. When that row is no longer due (closed, or its step met), nobody can
    -- tell that deadline any more: the list starts again. A row shown twice is better
    -- than a case nobody is shown.
    select case
      when previous.id is null then '-infinity'::date
      when p_after_deadline is null
        or (previous.own_date = p_after_deadline and previous.due_on < previous.own_date) then previous.due_on
      else p_after_deadline
    end as due_on
    from (select 1) one
    left join due previous on previous.id = p_after_id
  )
  select coalesce(pg_catalog.array_agg(due.id order by due.due_on, due.id), '{}'::uuid[])
  from due cross join page_start
  where p_after_id is null
    or due.due_on > page_start.due_on
    or (due.due_on = page_start.due_on and due.id > p_after_id);
$function$;
revoke all on function private.coordinator_due_case_page(date,uuid) from public, anon, authenticated, service_role;
grant execute on function private.coordinator_due_case_page(date,uuid) to authenticated;
comment on function private.coordinator_due_case_page(date,uuid) is
  '#16347: ids of the active cases in the signed-in Coordinator''s queue whose next deadline (private.case_next_deadline) is within seven days, today included, earliest first and after the given row. Called by public.list_coordinator_cases only, which returns just the rows the caller may read.';

CREATE OR REPLACE FUNCTION public.list_coordinator_cases(p_focus text DEFAULT 'all'::text, p_after_deadline date DEFAULT NULL::date, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 200)
 RETURNS SETOF public.member_cases
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  page_limit integer := least(greatest(coalesce(p_limit, 200), 1), 200);
  due_ids uuid[] := '{}'::uuid[];
begin
  if (select auth.uid()) is null or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if p_focus not in ('all', 'due', 'arbitration') then
    raise exception 'unknown focus' using errcode = '22023';
  end if;
  -- #15888: due by the deadline a case runs to next, an open step's or its own.
  -- #16347: in that order too, from the page's start on. The ids only narrow and
  -- order the rows this read may already return.
  if p_focus = 'due' then
    due_ids := private.coordinator_due_case_page(p_after_deadline, p_after_id);
  end if;

  -- Tenant bound copied from private.casework_dashboard_open_cases
  -- (20260917142000) / public.get_coordinator_kpis (PR #2171) and MUST stay
  -- in sync with both. Applied before the remaining focus and keyset
  -- predicates so the RLS-visible read visits another chapter's case only
  -- when the caller holds an active grant for it and the case is theirs to
  -- work (private.coordinator_covers_case, #16153). Due window is seven days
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
      and (p_focus <> 'due' or c.id = any(due_ids))
      and (p_focus <> 'arbitration' or (c.step ~* 'arb' or c.step = 'Step 4'))
      and (
        p_focus = 'due' or p_after_id is null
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
      and private.coordinator_covers_case_id(c.id)
      and private.casework_staff_can_access(c.id)
      and (c.organization_id = (select private.current_member_organization())
        and c.chapter_id = (select private.current_member_chapter())) is not true
      and (p_focus <> 'due' or c.id = any(due_ids))
      and (p_focus <> 'arbitration' or (c.step ~* 'arb' or c.step = 'Step 4'))
      and (
        p_focus = 'due' or p_after_id is null
        or (p_after_deadline is not null and (
          c.deadline > p_after_deadline
          or (c.deadline = p_after_deadline and c.id > p_after_id)
          or c.deadline is null))
        or (p_after_deadline is null and c.deadline is null and c.id > p_after_id)
      )
  ) c
  order by case when p_focus = 'due' then pg_catalog.array_position(due_ids, c.id) end asc nulls last,
    c.deadline asc nulls last, c.id asc
  limit page_limit;
end;
$function$;
drop function private.coordinator_due_case_ids();

CREATE OR REPLACE FUNCTION private.coordinator_due_dates()
 RETURNS TABLE(case_id uuid, due_on date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.id, next_deadline.due_on
  from public.member_cases c
  cross join lateral private.case_next_deadline(c.id, c.deadline, c.time_zone) next_deadline
  where c.id = any (private.coordinator_due_case_page(null, null));
$function$;
revoke all on function private.coordinator_due_dates() from public, anon, authenticated, service_role;
grant execute on function private.coordinator_due_dates() to authenticated;
comment on function private.coordinator_due_dates() is
  '#16347: the active cases due within seven days in the signed-in Coordinator''s queue, each with its next deadline''s day. Called by public.list_coordinator_due_cases only.';

CREATE OR REPLACE FUNCTION public.list_coordinator_due_cases(p_after_due date, p_after_id uuid, p_limit integer)
 RETURNS TABLE(due_on date, case_row public.member_cases)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if (select auth.uid()) is null or not public.member_has_role(array['coordinator']) then
    raise exception 'coordinator role required' using errcode = '42501';
  end if;
  if (p_after_id is null) <> (p_after_due is null) then
    raise exception 'a page starts after a day and a case' using errcode = '22023';
  end if;
  -- One statement, so one state of the data: the day beside a row is the day it was
  -- sorted by. The next page starts strictly after the day and the id it is given,
  -- whatever became of that case. The rows are those of
  -- public.list_coordinator_cases: the open chapter's under the reader's own rights,
  -- and a shared case only while the reader works it.
  return query
  with sorted as materialized (
    select dates.case_id, dates.due_on from private.coordinator_due_dates() dates
    where p_after_id is null or dates.due_on > p_after_due
      or (dates.due_on = p_after_due and dates.case_id > p_after_id)
  )
  select sorted.due_on, c
  from public.member_cases c
  join sorted on sorted.case_id = c.id
  where c.id = any (array(select due.case_id from sorted due))
    and c.status = 'active'
    and ((c.organization_id = (select private.current_member_organization())
        and c.chapter_id = (select private.current_member_chapter()))
      or (private.coordinator_covers_case_id(c.id) and private.casework_staff_can_access(c.id)))
  order by sorted.due_on, c.id
  limit least(greatest(coalesce(p_limit, 200), 1), 200);
end;
$function$;
revoke all on function public.list_coordinator_due_cases(date,uuid,integer) from public, anon, authenticated, service_role;
grant execute on function public.list_coordinator_due_cases(date,uuid,integer) to authenticated;
comment on function public.list_coordinator_due_cases(date,uuid,integer) is
  '#16347: one page of the Coordinator''s cases due this week, each row with the day it was sorted by. The next page starts after the last row''s day and id.';

CREATE OR REPLACE FUNCTION public.casework_apply_macro(p_macro_id uuid, p_case_ids uuid[], p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_macro public.casework_macros%rowtype;
  v_case public.member_cases%rowtype;
  v_case_id uuid;
  v_action jsonb;
  v_index integer;
  v_key uuid;
  v_applied integer;
  v_skipped integer;
  v_count integer;
  v_org_count integer;
  v_org uuid;
  v_alert_id uuid;
  v_entity uuid;
  v_earlier bigint;
  v_entry public.member_case_assignment_audit%rowtype;
  v_held_before jsonb;
  v_held_after jsonb;
  v_assignments jsonb;
  v_statuses jsonb;
  v_told jsonb;
begin
  -- Applying a macro re-enters casework_advance_step, casework_bulk_update_cases
  -- and the assignment of a case, so this routine is itself a message-lifecycle and
  -- case-graph writer entry. It therefore opens with the canonical entry gate in
  -- the exact shape every other enrolled entry carries (the wrapper's
  -- array[auth.uid()], array[]::uuid[] form, pinned by
  -- tests/message-preservation-db.test.js), and only then adds this batch's own
  -- case identifiers. Both calls run through private.lock_case_graph, which takes
  -- the message-lifecycle lock and (509, 700) first and then walks its
  -- identifiers in sorted order, so the second call widens the acquisition
  -- without reordering it. Each per-action routine re-enters the same advisory
  -- locks, so the ordering established here is the ordering they all see.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[(select auth.uid())], p_case_ids);
  v_applied := 0;
  v_skipped := 0;
  v_assignments := '[]'::jsonb;
  perform private.casework_require_mfa();
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;
  if coalesce(pg_catalog.array_length(p_case_ids, 1), 0) not between 1 and 100 then
    raise exception 'select 1 to 100 cases' using errcode = '22023';
  end if;

  -- Decide the caller's application role before touching the supplied id.
  -- Unreadable and missing macros take the same caller-scoped lookup and
  -- refusal, without inspecting their active flag, actions or chapter.
  v_org := (select private.current_mobile_staff_organization());
  if not private.has_organization_role(v_org, array['coordinator','admin','vp']) then
    raise exception 'macro not found' using errcode = 'P0002';
  end if;
  select * into v_macro from public.casework_macros
    where id = p_macro_id and organization_id = v_org
      and private.casework_macro_audience(organization_id, chapter_id, false);
  if v_macro.id is null or not v_macro.active then
    raise exception 'macro not found' using errcode = 'P0002';
  end if;

  -- Same selection bound casework_bulk_update_cases enforces: every case
  -- accessible, every case in this macro's organization, one organization.
  select pg_catalog.count(*), pg_catalog.count(distinct c.organization_id)
    into v_count, v_org_count
  from public.member_cases c
  where c.id = any(p_case_ids)
    and c.organization_id = v_macro.organization_id
    and private.casework_staff_can_change(c.id);
  if v_count <> pg_catalog.array_length(p_case_ids, 1) or v_org_count <> 1 then
    raise exception 'case selection is not authorized' using errcode = 'P0002';
  end if;
  if v_macro.chapter_id is not null and exists (
    select 1 from public.member_cases c
    where c.id = any(p_case_ids) and c.chapter_id is distinct from v_macro.chapter_id
  ) then
    raise exception 'macro is scoped to another chapter' using errcode = '42501';
  end if;

  -- The gate above admits the organization admin/VP hats because only they may
  -- author an organization-wide macro, but two delegates ask a narrower hat.
  -- Settle both before any write, so an author is never told mid-batch that
  -- they lack a role this routine just admitted:
  --   add_note: coordinator_add_case_note (through
  --     private.coordinator_case_for_update, the one visibility-gated note
  --     path every client-callable note writer must use) wants coordinator.
  --   assign: assign_member_case's role gate and its
  --     staff_can_see_user(..., 'coordinator') scope check, which only a
  --     coordinator hat passes, evaluated for every selected case.
  -- An admin/VP without the coordinator hat can write neither anywhere, so a
  -- macro does not grant it; their macros of the other kinds run as before.
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(v_macro.actions) as t(element)
    where t.element->>'kind' = 'add_note'
  ) and not public.member_has_role(array['coordinator']) then
    raise exception 'adding case notes requires the coordinator role' using errcode = '42501';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_array_elements(v_macro.actions) as t(element)
    where t.element->>'kind' = 'assign'
  ) and (
    not public.member_has_role(array['coordinator', 'admin'])
    or exists (
      select 1 from public.member_cases c
      where c.id = any(p_case_ids)
        and not private.coordinator_covers_case(c))
  ) then
    raise exception 'assigning cases requires the coordinator role' using errcode = '42501';
  end if;

  -- #16618: what the whole macro does to a case's status decides who is told, so a
  -- macro that closes and reopens a case in one press tells nobody.
  select pg_catalog.jsonb_object_agg(c.id::text, c.status) into v_statuses
  from public.member_cases c where c.id = any(p_case_ids);

  foreach v_case_id in array p_case_ids loop
    v_index := 0;
    v_held_before := null;
    for v_action in select element from pg_catalog.jsonb_array_elements(v_macro.actions) as t(element) loop
      v_key := pg_catalog.md5(p_idempotency_key::text || v_case_id::text || v_index::text)::uuid;
      if exists (
        select 1 from public.casework_audit_events e
        where e.case_id = v_case_id and e.event_type = 'macro_applied'
          and e.metadata->>'operationId' = v_key::text
      ) then
        v_skipped := v_skipped + 1;
        v_index := v_index + 1;
        continue;
      end if;

      select * into v_case from public.member_cases where id = v_case_id;
      v_entity := v_case.id;

      if v_action->>'kind' = 'advance_step' then
        -- casework_advance_step refuses a no-op hop, so a case already parked
        -- on the target step is left alone instead of failing the batch.
        if v_case.step is distinct from pg_catalog.btrim(v_action->>'step') then
          perform public.casework_advance_step(
            v_case.id, v_case.step, v_action->>'step', v_action->>'outcome', v_key);
        end if;
      elsif v_action->>'kind' = 'set_status' then
        if v_case.status is distinct from (v_action->>'status') then
          perform private.casework_change_cases(
            array[v_case.id], v_case.status, v_action->>'status', null, v_key, null, false);
        end if;
      elsif v_action->>'kind' = 'assign' then
        -- #16347: the assignment itself, with every check of public.assign_member_case.
        -- That function would tell the same Steward or coordinator once for each case;
        -- the change is noted here and told once, below. A save that changed nothing
        -- wrote no history row.
        select coalesce(pg_catalog.max(a.id), 0) into v_earlier
        from public.member_case_assignment_audit a where a.case_id = v_case.id;
        perform private.assign_member_case_implementation(
          v_case.id, (v_action->>'stewardId')::uuid, (v_action->>'coordinatorId')::uuid, null, false);
        select a.* into v_entry from public.member_case_assignment_audit a
        where a.case_id = v_case.id and a.id > v_earlier order by a.id desc limit 1;
        if found then
          v_held_before := coalesce(v_held_before, v_entry.before_assignment);
          v_held_after := v_entry.after_assignment;
        end if;
        insert into public.casework_audit_events(
          organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
        values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
          'case_assigned', 'case', v_case.id,
          pg_catalog.jsonb_build_object('operationId', v_key::text, 'macroId', v_macro.id));
      elsif v_action->>'kind' = 'add_note' then
        perform public.coordinator_add_case_note(v_case.id, v_action->>'body');
      elsif v_action->>'kind' = 'add_alert' then
        insert into public.casework_alerts(
          case_id, organization_id, chapter_id, kind, severity, message, created_by)
        values (v_case.id, v_case.organization_id, v_case.chapter_id,
          v_action->>'alertKind', v_action->>'severity',
          pg_catalog.btrim(v_action->>'message'), (select auth.uid()))
        returning id into v_alert_id;
        v_entity := v_alert_id;
        insert into public.casework_audit_events(
          organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
        values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
          'alert_created', 'alert', v_alert_id,
          pg_catalog.jsonb_build_object('operationId', v_key::text, 'macroId', v_macro.id));
      end if;

      insert into public.casework_audit_events(
        organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
        'macro_applied', 'macro', v_macro.id,
        pg_catalog.jsonb_build_object(
          'operationId', v_key::text, 'batchId', p_idempotency_key::text,
          'macroId', v_macro.id, 'actionIndex', v_index,
          'kind', v_action->>'kind', 'entityId', v_entity));
      v_applied := v_applied + 1;
      v_index := v_index + 1;
    end loop;
    if v_held_before is not null then
      v_assignments := v_assignments || pg_catalog.jsonb_build_object(
        'caseId', v_case_id, 'before', v_held_before, 'after', v_held_after);
    end if;
  end loop;

  -- #16347: one notice for each Steward and coordinator about all these cases.
  if v_assignments <> '[]'::jsonb then
    perform private.notify_case_assignments(v_assignments);
  end if;

  -- #15867: a macro can assign, move and write a note in one save. Each member
  -- reads one notice about all of it, the assignment's (#14158) included.
  perform private.merge_case_member_notices(subject.user_id)
  from (select distinct c.user_id from public.member_cases c where c.id = any(p_case_ids)) subject;
  -- #16618: closing or reopening tells the member and the Steward, once each.
  select private.tell_case_status_change(coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('caseId', c.id,
    'change', case c.status when 'resolved' then 'closed' else 'reopened' end) order by c.id), '[]'::jsonb), p_case_ids) into v_told
  from public.member_cases c where c.id = any(p_case_ids) and c.status is distinct from (v_statuses ->> c.id::text);
  return pg_catalog.jsonb_build_object(
    'told', v_told,
    'macroId', v_macro.id,
    'caseCount', pg_catalog.array_length(p_case_ids, 1),
    'actionsApplied', v_applied,
    'actionsSkipped', v_skipped);
end;
$function$;

-- Project decision, grants and comments are unchanged by create or replace. A function the
-- account-lifecycle trigger surface reaches keeps a current receipt; absent
-- receipts stay absent.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in ('public.casework_apply_macro(uuid,uuid[],uuid)'::regprocedure,
                 'public.list_coordinator_cases(text,date,uuid,integer)'::regprocedure)
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

notify pgrst, 'reload schema';
commit;
