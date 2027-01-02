-- Case words and changes ask who can open the case.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $pins$
declare
  pin record;
begin
  for pin in
    select * from (values
      ('public.casework_acknowledge_alert(uuid, text)', '1cc03f27f24f47b3e08179e015e42a04'),
      ('public.casework_add_management_addendum(uuid, text)', 'a118d48a0831e06007ac0f11fb5d9a34'),
      ('public.casework_advance_step(uuid, text, text, text, uuid)', 'eae835664fecfa9388fb697ed91ee708'),
      ('public.casework_apply_macro(uuid, uuid[], uuid)', 'b05281367b75e5998a245c4a2d628cd9'),
      ('public.casework_bulk_update_cases(uuid[], text, text, text, uuid)', 'd3e1bb68b856696054dd9a4889551966'),
      ('public.casework_create_alert(uuid, text, text, text, timestamp with time zone)', '19a63625f439a6c7661367b9872823fd'),
      ('public.casework_create_deadline(uuid, text, text, timestamp with time zone, timestamp with time zone)', 'b9473b26238b27e6ef1f52fc4ca75bd6'),
      ('public.casework_decide_deadline_extension(uuid, text, text)', 'd9e0c46152bca23692bcbd5e2cc2786a'),
      ('public.casework_flag_retaliation_incident(uuid, date, text, text)', 'a7c007e0d1904a71ae741bf5dfd0e40d'),
      ('public.casework_link_cases(uuid, uuid, text, text)', '83710a63720398ca10e26a0c863fc1bb'),
      ('public.casework_log_information_request(uuid, text, date, date)', '469cbec78e18221096de64a4bb24b3b8'),
      ('public.casework_log_management_behavior(uuid, text, text, text, timestamp with time zone, text, text)', '9ec2262887bf819fa4d10eb72690fee5'),
      ('public.casework_record_case_export(uuid[], text, text[])', '85b2455a6cdc9cbb93ec128327d7c6e5'),
      ('public.casework_record_information_response(uuid, date, text, uuid[])', '47b47781b2b68ae07d7062e1a4fccfff'),
      ('public.casework_rename_case(uuid, text, text)', '97021f095edea8ed02002f050938af65'),
      ('public.casework_request_deadline_extension(uuid, timestamp with time zone, text, uuid)', '4e3848166fd31b0e9b6366083c9b9bf6'),
      ('public.casework_review_retaliation_flag(uuid, text, text)', '342ba8a079aa61b8c58d0a511e6a68fe'),
      ('public.casework_score_case(uuid, jsonb, uuid)', 'a8f6aafc2bbd1266117e8bad954ef0bc'),
      ('public.casework_set_checklist_item(uuid, boolean)', '9ee66b5c05fd0c7de57606c750abbae9'),
      ('public.casework_set_deadline_status(uuid, text)', 'aedf45ec6bf8eca611b4beb4a2f76747'),
      ('public.casework_sync_case_filing_deadlines(uuid, text)', '3eb80af3dc61a90637a9cf72b1250c5a'),
      ('public.casework_withdraw_information_request(uuid)', '64a2d0f06c56cc411fe8bc24eb3925c9')
    ) as pins(signature, digest)
  loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(pin.signature)) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
end;
$pins$;

do $pins$
declare
  pin record;
begin
  for pin in
    select * from (values
      ('public.list_case_steward_emails(uuid)', 'ceb64466ad61a5f195e5637ecf8a5026'),
      ('public.list_steward_email_intakes(text, integer)', '284e4e46e33220f525da4d1b23773757'),
      ('public.sensitive_pattern_source(text, uuid)', '4c47388efa79f9c63d27ae51eff417a8'),
      ('public.casework_scan_retaliation_patterns(text)', '0adf7a770d5dc4b996037c11dc4db63d'),
      ('public.casework_review_retaliation_pattern(uuid, text, text, text)', 'abc8fc053ef741a751c1afb539aff252'),
      ('public.casework_review_retaliation_pattern(uuid, text, text, text, timestamp with time zone)', '090568469c5979762258255033ead72d'),
      ('public.get_compass_nudges()', '4a74cef1ffee0ffcf4eb3dcc9c9ce257'),
      ('private.casework_history_versions(uuid)', '8e7c11d25f7756a104f0013cdb27e050'),
      ('private.casework_retaliation_flag_json(public.casework_retaliation_flags, boolean)', 'b91d10a0d306ea21267a0d80af13875a'),
      ('private.casework_information_request_json(public.casework_information_requests)', 'dcbf034a9113a99e7cbae2e3ab2fbffa'),
      ('private.case_signals_staff_organization(text)', '50a639d7590ca84f6d853ba9f1bb0d43'),
      ('public.get_case_queue_next_actions(text, integer)', 'e4ec31e9b4f40b82c2a3e4c6c48e1f1b'),
      ('public.get_institutional_records_workspace()', '9db69851eb5c239ff8628b9b97ebee5d'),
      ('public.list_archived_chapter_contacts(text, uuid, integer, integer)', 'fc5af04742a4c8d18eebfc690f8e434c'),
      ('public.list_member_contact_log(uuid)', 'aa1c45542b43effc9b93b26129579b58'),
      ('public.save_chapter_contact_log(uuid, text, text, text, text, text, timestamp with time zone, timestamp with time zone, uuid, uuid, uuid, boolean, uuid, jsonb)', 'db53306c2f34f758d1978d7a306c37a7'),
      ('public.restore_chapter_contact_log(uuid, text, uuid)', 'eace1bd8d7ee693f8ca81e206e4eb2cc'),
      ('public.request_filtered_organization_export(text[], text, timestamp with time zone, timestamp with time zone, uuid)', '95afa7cbf6f0a438259a440191a15a40')
    ) as pins(signature, digest)
  loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(pin.signature)) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
end;
$pins$;

create function private.casework_staff_can_change(p_case_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  return (select private.casework_staff_can_access(p_case_id))
    and exists(select 1 from public.member_cases c where c.id = p_case_id
      and (c.steward_user_id = (select auth.uid())
        or c.coordinator_user_id = (select auth.uid())
        or private.coordinator_covers_case(c)
        or (c.organization_id = private.current_member_organization()
          and private.actor_role_covers_member((select auth.uid()), c.chapter_id, 'coordinator', c.user_id, true))));
end;
$function$;
revoke all on function private.casework_staff_can_change(uuid) from public, anon, authenticated, service_role;
comment on function private.casework_staff_can_change(uuid) is '#16125: whether this staff member may change the case: the shared staff rule (private.casework_staff_can_access) without the arm that lets an Advisor, Admin or President read every case. Its assigned Steward or Grievance coordinator, or a Grievance coordinator who covers it.';

CREATE OR REPLACE FUNCTION public.casework_acknowledge_alert(p_alert_id uuid, p_note text DEFAULT NULL::text)
 RETURNS public.casework_alerts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare v_alert public.casework_alerts%rowtype;
begin
  perform private.casework_require_mfa();
  -- A missing id and another organization's alert get the same refusal, and
  -- no lock is taken on a row the caller may not see (#8795).
  select * into v_alert from public.casework_alerts where id = p_alert_id;
  if not found or not private.casework_staff_can_change(v_alert.case_id) then raise exception 'alert not found' using errcode = 'P0002'; end if;
  select * into v_alert from public.casework_alerts where id = p_alert_id for update;
  if not found or not private.casework_staff_can_change(v_alert.case_id) then raise exception 'alert not found' using errcode = 'P0002'; end if;
  insert into public.casework_alert_acknowledgements(alert_id, organization_id, acknowledged_by, note)
  values (v_alert.id, v_alert.organization_id, (select auth.uid()), nullif(pg_catalog.btrim(p_note), '')) on conflict (alert_id, acknowledged_by) do nothing;
  if v_alert.status = 'open' then update public.casework_alerts set status = 'acknowledged' where id = v_alert.id returning * into v_alert; end if;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id)
  values (v_alert.organization_id, v_alert.chapter_id, v_alert.case_id, (select auth.uid()), 'alert_acknowledged', 'alert', v_alert.id);
  return v_alert;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_add_management_addendum(p_entry_id uuid, p_body text)
 RETURNS public.casework_management_addenda
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entry public.casework_management_entries%rowtype; v_row public.casework_management_addenda%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  -- A missing id and another organization's entry get the same refusal, and
  -- no lock is taken on a row the caller may not see (#8795).
  select * into v_entry from public.casework_management_entries where id = p_entry_id;
  if not found or not private.member_has_chapter_staff_grant(v_entry.chapter_id, array['steward','coordinator','advisor','admin','vp']) or (case when v_entry.case_id is not null then not private.casework_staff_can_change(v_entry.case_id) else not coalesce(private.account_lifecycle_retained_case_scope_allows('management_entry', v_entry.id::text, v_entry.chapter_id), true) end) then raise exception 'entry not found' using errcode = 'P0002'; end if;
  select * into v_entry from public.casework_management_entries where id = p_entry_id for share;
  if not found or not private.member_has_chapter_staff_grant(v_entry.chapter_id, array['steward','coordinator','advisor','admin','vp']) or (case when v_entry.case_id is not null then not private.casework_staff_can_change(v_entry.case_id) else not coalesce(private.account_lifecycle_retained_case_scope_allows('management_entry', v_entry.id::text, v_entry.chapter_id), true) end) then raise exception 'entry not found' using errcode = 'P0002'; end if;
  insert into public.casework_management_addenda(entry_id, organization_id, body, created_by)
  values (v_entry.id, v_entry.organization_id, pg_catalog.btrim(p_body), (select auth.uid())) returning * into v_row;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id)
  values (v_entry.organization_id, v_entry.chapter_id, v_entry.case_id, (select auth.uid()), 'behavior_addendum_added', 'management_addendum', v_row.id);
  -- Audit rows produced after detachment inherit the entry's retained inputs.
  insert into private.account_lifecycle_history_scope(kind, record_id, case_id)
  select 'casework_audit', a.id::text, h.case_id
  from public.casework_audit_events a
  join private.account_lifecycle_history_scope h on h.kind = 'management_entry' and h.record_id = v_entry.id::text
  where a.entity_id = v_row.id and a.entity_type = 'management_addendum'
  on conflict (kind, record_id) do update set case_id = excluded.case_id;
  return v_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_advance_step(p_case_id uuid, p_expected_step text, p_next_step text, p_outcome text, p_idempotency_key uuid)
 RETURNS public.casework_step_transitions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare v_case public.member_cases%rowtype; v_transition public.casework_step_transitions%rowtype; v_template public.casework_checklist_templates%rowtype; v_checklist_id uuid; v_procedure uuid; v_current public.casework_procedure_steps%rowtype; v_next public.casework_procedure_steps%rowtype; v_start timestamptz; v_due timestamptz; v_incident text; v_deadline_id uuid;
  v_zone text;
begin
  perform private.casework_require_mfa();
  if not private.casework_staff_can_change(p_case_id) then raise exception 'case not found' using errcode = 'P0002'; end if;
  if p_next_step is null or p_outcome is null or p_idempotency_key is null then raise exception 'invalid transition' using errcode = '22023'; end if;
  select * into strict v_case from public.member_cases where id = p_case_id;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('casework-procedure:' || v_case.organization_id::text, 0));
  select * into strict v_case from public.member_cases where id = p_case_id for update;
  select * into v_transition from public.casework_step_transitions where organization_id = v_case.organization_id and transitioned_by = (select auth.uid()) and idempotency_key = p_idempotency_key;
  if found then
    if v_transition.case_id <> p_case_id or v_transition.from_step is distinct from p_expected_step or v_transition.to_step is distinct from btrim(p_next_step) or v_transition.outcome is distinct from btrim(p_outcome) then raise exception 'idempotency key reused' using errcode = '22023'; end if;
    return v_transition;
  end if;
  if v_case.step is distinct from p_expected_step then raise exception 'case step changed' using errcode = 'PT409'; end if;
  v_procedure := private.casework_resolve_procedure(v_case.organization_id, v_case.chapter_id, v_case.case_type);
  if v_procedure is null and (char_length(btrim(p_next_step)) not between 2 and 100 or btrim(p_next_step) = btrim(p_expected_step)) then raise exception 'invalid next step' using errcode = '22023'; end if;
  if v_procedure is not null then
    select * into v_current from public.casework_procedure_steps where procedure_id = v_procedure and key = v_case.step;
    if v_current.terminal then raise exception 'terminal step cannot advance' using errcode = '22023'; end if;
    select * into v_next from private.casework_allowed_next_steps(v_procedure, v_case.step) s where s.key = btrim(p_next_step);
    if v_next.id is null then raise exception 'invalid procedure successor' using errcode = '22023'; end if;
    if v_current.requires_checklist and (not exists (select 1 from public.casework_checklists c where c.case_id = v_case.id and c.step = v_case.step)
      or exists (select 1 from public.casework_checklists c join public.casework_checklist_items i on i.checklist_id = c.id
        where c.case_id = v_case.id and c.step = v_case.step and i.required and i.completed_at is null))
      then raise exception 'required checklist incomplete' using errcode = '22023'; end if;
    if v_next.deadline_rule->>'kind' <> 'none' then
      -- A deadline set now is counted on its group's zone now, and keeps it.
      v_zone := private.record_time_zone(v_case.organization_id, v_case.chapter_id);
      v_start := now();
      if v_next.deadline_rule->>'from' = 'filing' then v_start := v_case.created_at; end if;
      if v_next.deadline_rule->>'from' = 'incident' then
        select f.answers->>'incident_date' into v_incident from public.member_forms f
          where f.case_id = v_case.id and f.user_id = v_case.user_id order by f.created_at, f.id limit 1;
        if v_incident is null or v_incident !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'incident date required on case filing' using errcode = '22023'; end if;
        v_start := v_incident::date::timestamp at time zone v_zone;
      end if;
      v_due := case v_next.deadline_rule->>'kind'
        when 'business_days' then private.casework_add_business_days(v_start, (v_next.deadline_rule->>'count')::integer, v_case.organization_id, v_zone)
        else ((private.local_day(v_zone, v_start) + (v_next.deadline_rule->>'count')::integer) + time '23:59:59') at time zone v_zone end;
    end if;
  end if;
  insert into public.casework_step_transitions(case_id, organization_id, chapter_id, from_step, to_step, outcome, transitioned_by, idempotency_key, procedure_transaction_id)
  values (v_case.id, v_case.organization_id, v_case.chapter_id, v_case.step, pg_catalog.btrim(p_next_step), pg_catalog.btrim(p_outcome), (select auth.uid()), p_idempotency_key, pg_current_xact_id())
  returning * into v_transition;
  if v_due is not null then
    insert into public.casework_deadlines(case_id, organization_id, chapter_id, kind, label, due_at, created_by)
    values(v_case.id, v_case.organization_id, v_case.chapter_id, 'procedure', v_next.label, v_due, (select auth.uid()))
    returning id into v_deadline_id;
    insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'deadline_created', 'deadline', v_deadline_id,
      pg_catalog.jsonb_build_object('kind', 'procedure', 'dueAt', v_due, 'reminderSet', false));
  end if;
  update public.member_cases set step = pg_catalog.btrim(p_next_step), updated_at = pg_catalog.now() where id = v_case.id;
  select * into v_template from public.casework_checklist_templates t
  where t.organization_id = v_case.organization_id and (t.chapter_id is null or t.chapter_id = v_case.chapter_id)
    and t.case_type = v_case.case_type and t.step = pg_catalog.btrim(p_next_step) and t.active
  order by (t.chapter_id is not null) desc, t.updated_at desc limit 1;
  if found then
    insert into public.casework_checklists(case_id, organization_id, chapter_id, template_id, step, title, created_by)
    values (v_case.id, v_case.organization_id, v_case.chapter_id, v_template.id, p_next_step, v_template.title, (select auth.uid())) returning id into v_checklist_id;
    insert into public.casework_checklist_items(checklist_id, organization_id, label, position, required)
    select v_checklist_id, v_case.organization_id, item->>'label', (ordinality - 1)::integer, coalesce((item->>'required')::boolean, true)
    from pg_catalog.jsonb_array_elements(v_template.items) with ordinality as x(item, ordinality);
  end if;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'step_advanced', 'step_transition', v_transition.id, pg_catalog.jsonb_build_object('fromStep', v_case.step, 'toStep', p_next_step, 'checklistId', v_checklist_id));
  perform private.learning_casework_journal('casework_step_advance', p_case_id);
  -- #15867: the member reads that their case moved. A repeated request returned above,
  -- and a next step that differs only by surrounding spaces is no move.
  if pg_catalog.btrim(p_next_step) is distinct from v_case.step then
    perform private.notify_case_member(p_case_id, 'case.member.step');
  end if;
  return v_transition;
end;

end;
$function$;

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
begin
  -- Applying a macro re-enters casework_advance_step, casework_bulk_update_cases
  -- and assign_member_case, so this routine is itself a message-lifecycle and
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

  foreach v_case_id in array p_case_ids loop
    v_index := 0;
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
          perform public.casework_bulk_update_cases(
            array[v_case.id], v_case.status, v_action->>'status', null, v_key);
        end if;
      elsif v_action->>'kind' = 'assign' then
        perform public.assign_member_case(
          v_case.id, (v_action->>'stewardId')::uuid, (v_action->>'coordinatorId')::uuid);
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
  end loop;

  -- #15867: a macro can assign, move and write a note in one save. Each member
  -- reads one notice about all of it, the assignment's (#14158) included.
  perform private.merge_case_member_notices(subject.user_id)
  from (select distinct c.user_id from public.member_cases c where c.id = any(p_case_ids)) subject;
  return pg_catalog.jsonb_build_object(
    'macroId', v_macro.id,
    'caseCount', pg_catalog.array_length(p_case_ids, 1),
    'actionsApplied', v_applied,
    'actionsSkipped', v_skipped);
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_bulk_update_cases(p_case_ids uuid[], p_expected_status text, p_next_status text, p_next_step text, p_idempotency_key uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare learning_parent uuid; v_count integer; v_org_count integer; v_case record; moved uuid[];
begin
  perform private.casework_require_mfa();
  if coalesce(pg_catalog.array_length(p_case_ids, 1), 0) not between 1 and 100 then raise exception 'select 1 to 100 cases' using errcode = '22023'; end if;
  if p_next_status is not null and p_next_status not in ('active','resolved') then raise exception 'invalid status' using errcode = '22023'; end if;
  select pg_catalog.count(*), pg_catalog.count(distinct organization_id) into v_count, v_org_count
  from public.member_cases c where c.id = any(p_case_ids) and private.casework_staff_can_change(c.id);
  if v_count <> pg_catalog.array_length(p_case_ids, 1) or v_org_count <> 1 then raise exception 'case selection is not authorized' using errcode = 'P0002'; end if;
  perform 1 from public.member_cases c where c.id = any(p_case_ids) order by c.id for update;
  if exists (select 1 from public.member_cases c where c.id = any(p_case_ids) and c.status <> p_expected_status) then raise exception 'case status changed' using errcode = 'PT409'; end if;
  -- #15867: the cases whose step this really changes.
  select pg_catalog.array_agg(c.id order by c.id) into moved from public.member_cases c
  where c.id = any(p_case_ids) and nullif(pg_catalog.btrim(p_next_step), '') is not null and c.step is distinct from pg_catalog.btrim(p_next_step);
  update public.member_cases set status = coalesce(p_next_status, status), step = coalesce(nullif(pg_catalog.btrim(p_next_step), ''), step), updated_at = pg_catalog.now() where id = any(p_case_ids);
  for v_case in select id, organization_id, chapter_id from public.member_cases where id = any(p_case_ids) loop
    insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'bulk_updated', 'case', v_case.id, pg_catalog.jsonb_build_object('operationId', p_idempotency_key, 'status', p_next_status, 'step', p_next_step));
  end loop;
  -- One bulk action: a parent entry and one edit per case, undone all or nothing.
  learning_parent := private.learning_journal_append('case_bulk_update', 'public.member_cases',
    'bulk:' || coalesce(p_idempotency_key::text, extensions.gen_random_uuid()::text));
  perform private.learning_case_journal('case_edit', ids.id, learning_parent)
  from pg_catalog.unnest(p_case_ids) as ids(id) order by ids.id;
  perform private.notify_case_member(m.id, 'case.member.step') from pg_catalog.unnest(moved) as m(id);
  return v_count;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_create_alert(p_case_id uuid, p_kind text, p_severity text, p_message text, p_escalation_due_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS public.casework_alerts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_case public.member_cases%rowtype;
  v_row public.casework_alerts%rowtype;
begin
  -- Same gate order as casework_create_deadline, for the same reason.
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  select * into v_case from public.member_cases where id = p_case_id; if not found then raise exception 'case not found' using errcode = 'P0002'; end if;
  if not private.casework_staff_can_change(v_case.id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  insert into public.casework_alerts(
    case_id, organization_id, chapter_id, kind, severity, message, escalation_due_at, created_by)
  values (
    v_case.id, v_case.organization_id, v_case.chapter_id, p_kind, p_severity,
    pg_catalog.btrim(p_message), p_escalation_due_at, (select auth.uid()))
  returning * into v_row;
  insert into public.casework_audit_events(
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()),
    'alert_created', 'alert', v_row.id,
    pg_catalog.jsonb_build_object(
      'kind', v_row.kind,
      'severity', v_row.severity,
      'escalationSet', v_row.escalation_due_at is not null));
  return v_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_create_deadline(p_case_id uuid, p_kind text, p_label text, p_due_at timestamp with time zone, p_reminder_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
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

CREATE OR REPLACE FUNCTION public.casework_decide_deadline_extension(p_extension_id uuid, p_decision text, p_note text DEFAULT NULL::text)
 RETURNS public.casework_deadline_extensions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_extension public.casework_deadline_extensions%rowtype;
  v_deadline public.casework_deadlines%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  if p_decision not in ('approved','denied') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  select d.* into v_deadline
  from public.casework_deadline_extensions e
  join public.casework_deadlines d on d.id = e.deadline_id and d.organization_id = e.organization_id
  where e.id = p_extension_id and private.casework_staff_can_change(d.case_id)
  for update of d;
  if not found then raise exception 'extension not found' using errcode = 'P0002'; end if;
  select * into v_extension from public.casework_deadline_extensions
  where id = p_extension_id and deadline_id = v_deadline.id
  for update;
  if not found then raise exception 'extension not found' using errcode = 'P0002'; end if;

  -- A decision already recorded is a receipt, even if the deadline has moved.
  if v_extension.status <> 'requested' then return v_extension; end if;
  if p_decision = 'approved' and (
    v_deadline.status in ('met', 'waived')
    or v_extension.requested_due_at <= v_deadline.due_at
  ) then
    raise exception 'extension is no longer available for approval' using errcode = '22023';
  end if;

  update public.casework_deadline_extensions
  set status = p_decision, decided_by = (select auth.uid()), decided_at = pg_catalog.now(),
      decision_note = nullif(pg_catalog.btrim(p_note), '')
  where id = v_extension.id returning * into v_extension;
  if p_decision = 'approved' then
    update public.casework_deadlines
    set due_at = v_extension.requested_due_at, status = 'extended', updated_at = pg_catalog.now()
    where id = v_deadline.id;
    update public.casework_deadline_extensions
    set status = 'denied', decided_by = (select auth.uid()), decided_at = pg_catalog.now(),
        decision_note = 'Closed because another extension was approved.'
    where deadline_id = v_deadline.id and status = 'requested';
  end if;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()), 'deadline_decided', 'deadline_extension', v_extension.id, pg_catalog.jsonb_build_object('decision', p_decision));
  perform private.learning_casework_journal('casework_extension_decide', v_deadline.case_id);
  return v_extension;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_flag_retaliation_incident(p_case_id uuid, p_incident_on date, p_note text DEFAULT NULL::text, p_protected_activity_category text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_case public.member_cases%rowtype;
  v_flag public.casework_retaliation_flags%rowtype;
  v_note text;
  v_category text;
  v_safety_period_days integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  if p_case_id is null or not private.casework_staff_can_change(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  select * into strict v_case from public.member_cases where id = p_case_id for update;
  if not private.organization_feature_enabled(v_case.organization_id, 'features.casework.ulp_deadline') then
    raise exception 'ulp deadline tracking is turned off' using errcode = '55000';
  end if;
  v_note := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_category := nullif(pg_catalog.btrim(coalesce(p_protected_activity_category, '')), '');
  if p_incident_on is null
     or p_incident_on > private.local_day(v_case.time_zone)
     or p_incident_on < private.local_day(v_case.time_zone) - 3650
     or (v_note is not null and pg_catalog.char_length(v_note) not between 3 and 1000)
     or (v_category is not null and v_category not in ('safety_health', 'other')) then
    raise exception 'invalid retaliation incident' using errcode = '22023';
  end if;
  select * into v_flag from public.casework_retaliation_flags f
  where f.case_id = v_case.id and f.source = 'staff' and f.incident_on = p_incident_on
    and f.protected_activity_category is not distinct from v_category
    and f.status in ('open', 'confirmed')
  order by f.created_at limit 1;
  if found then
    return private.casework_retaliation_flag_json(v_flag, true);
  end if;
  if v_category = 'safety_health' then
    select r.period_days into v_safety_period_days
    from private.reference_safety_retaliation_periods r
    where r.filing_route = private.casework_safety_retaliation_route(v_case.organization_id);
  end if;
  insert into public.casework_retaliation_flags
    (case_id, organization_id, chapter_id, source, incident_on, ulp_window_days, note, created_by,
     protected_activity_category, safety_deadline)
  values (v_case.id, v_case.organization_id, v_case.chapter_id, 'staff', p_incident_on,
    private.organization_limit(v_case.organization_id, 'limits.casework.ulp_window_days'),
    v_note, (select auth.uid()),
    v_category, p_incident_on + v_safety_period_days)
  returning * into v_flag;
  insert into public.casework_audit_events
    (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
    'pattern_detected', 'retaliation_flag', v_flag.id,
    pg_catalog.jsonb_build_object('source', 'staff', 'ulpWindowDays', v_flag.ulp_window_days)
      || case when v_category is not null
        then pg_catalog.jsonb_build_object('protectedActivityCategory', v_category)
        else '{}'::jsonb end);
  return private.casework_retaliation_flag_json(v_flag, true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_link_cases(p_source_case_id uuid, p_target_case_id uuid, p_relationship text, p_note text)
 RETURNS public.casework_entity_links
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare v_source public.member_cases%rowtype; v_target public.member_cases%rowtype; v_row public.casework_entity_links%rowtype;
begin
  perform private.casework_require_mfa();
  if not private.casework_staff_can_change(p_source_case_id) or not private.casework_staff_can_change(p_target_case_id) then raise exception 'case not found' using errcode = 'P0002'; end if;
  select * into strict v_source from public.member_cases where id = p_source_case_id;
  select * into strict v_target from public.member_cases where id = p_target_case_id;
  if v_source.organization_id <> v_target.organization_id or v_source.chapter_id <> v_target.chapter_id then raise exception 'cases must share a chapter' using errcode = '22023'; end if;
  insert into public.casework_entity_links(organization_id, chapter_id, source_case_id, target_case_id, target_kind, target_id, relationship, note, created_by)
  values (v_source.organization_id, v_source.chapter_id, v_source.id, v_target.id, 'case', v_target.id, pg_catalog.btrim(p_relationship), nullif(pg_catalog.btrim(p_note), ''), (select auth.uid())) returning * into v_row;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_source.organization_id, v_source.chapter_id, v_source.id, (select auth.uid()), 'entity_linked', 'entity_link', v_row.id, pg_catalog.jsonb_build_object('targetCaseId', v_target.id));
  return v_row;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_log_information_request(p_case_id uuid, p_asked text, p_sent_on date, p_due_on date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_case public.member_cases%rowtype;
  v_row public.casework_information_requests%rowtype;
  v_zone text;
begin
  -- The case's own lock before any authorization read: this writes the
  -- request and public.casework_audit_events for the case.
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  select * into v_case from public.member_cases where id = p_case_id;
  if not found or not private.casework_staff_can_change(v_case.id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if p_asked is null or pg_catalog.char_length(pg_catalog.btrim(p_asked)) not between 3 and 2000 then
    raise exception 'information request text invalid' using errcode = '22023', hint = 'asked_length:3-2000';
  end if;
  v_zone := private.record_time_zone(v_case.organization_id, v_case.chapter_id, null);
  if p_sent_on is null or p_sent_on > private.local_day(v_zone, pg_catalog.now()) then
    raise exception 'information request sent day invalid' using errcode = '22023', hint = 'sent_on_not_future';
  end if;
  if p_due_on is null or p_due_on < p_sent_on then
    raise exception 'information request due day invalid' using errcode = '22023', hint = 'due_on_after_sent_on';
  end if;
  insert into public.casework_information_requests (
    case_id, organization_id, chapter_id, asked, sent_on, due_on, time_zone, created_by)
  values (
    v_case.id, v_case.organization_id, v_case.chapter_id, pg_catalog.btrim(p_asked),
    p_sent_on, p_due_on, v_zone, (select auth.uid()))
  returning * into v_row;
  insert into public.casework_audit_events (
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()),
    'information_request_logged', 'information_request', v_row.id,
    pg_catalog.jsonb_build_object('sentOn', v_row.sent_on, 'dueOn', v_row.due_on));
  return private.casework_information_request_json(v_row);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_log_management_behavior(p_case_id uuid, p_display_name text, p_title text, p_workplace text, p_occurred_at timestamp with time zone, p_category text, p_summary text)
 RETURNS public.casework_management_entries
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare v_case public.member_cases%rowtype; v_person public.casework_management_people%rowtype; v_row public.casework_management_entries%rowtype;
begin
  perform private.casework_require_mfa();
  if not private.casework_staff_can_change(p_case_id) then raise exception 'case not found' using errcode = 'P0002'; end if;
  select * into strict v_case from public.member_cases where id = p_case_id;
  if p_category is null or not (p_category = any(
    private.organization_setting_text_list(v_case.organization_id, 'lists.casework.management_behavior_categories')
  )) then
    raise exception 'invalid management behavior category' using errcode = '22023';
  end if;
  select * into v_person from public.casework_management_people p where p.organization_id = v_case.organization_id and p.chapter_id = v_case.chapter_id and pg_catalog.lower(pg_catalog.btrim(p.display_name)) = pg_catalog.lower(pg_catalog.btrim(p_display_name)) order by p.created_at limit 1;
  if not found then
    insert into public.casework_management_people(organization_id, chapter_id, display_name, title, workplace, created_by)
    values (v_case.organization_id, v_case.chapter_id, pg_catalog.btrim(p_display_name), nullif(pg_catalog.btrim(p_title), ''), nullif(pg_catalog.btrim(p_workplace), ''), (select auth.uid())) returning * into v_person;
  end if;
  insert into public.casework_management_entries(management_person_id, case_id, organization_id, chapter_id, occurred_at, category, summary, created_by)
  values (v_person.id, v_case.id, v_case.organization_id, v_case.chapter_id, p_occurred_at, p_category, pg_catalog.btrim(p_summary), (select auth.uid())) returning * into v_row;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'behavior_logged', 'management_entry', v_row.id);
  return v_row;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_record_case_export(p_case_ids uuid[], p_scope text, p_filter_keys text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  export_payload jsonb;
  v_scope text;
  v_filters text[];
  v_count integer;
  v_readable integer;
  v_org uuid;
  v_org_count integer;
  v_chapter text;
  v_chapter_count integer;
  v_export_id uuid;
begin
  -- Case graph gate first, before any declaration initializer, authorization
  -- read or row acquisition: this routine writes public.casework_audit_events,
  -- which carries both an auth.users and a member_cases reference.
  perform private.lock_case_graph(array[(select auth.uid())], p_case_ids);
  perform private.casework_require_mfa();

  v_scope := pg_catalog.btrim(coalesce(p_scope, ''));
  if v_scope not in ('selection', 'visible') then
    raise exception 'export scope must be selection or visible' using errcode = '22023';
  end if;

  -- The count is derived, never asserted by the caller: the number in the audit
  -- row is the number of cases the caller had to name and pass the read gate
  -- for, so it cannot understate the export.
  --
  -- DISTINCT, because the read gate below counts distinct ids: counting the
  -- raw array would let a request with a repeated id record a rowCount above
  -- the number of cases that actually left the browser, and both caps would be
  -- measured against a number that is not the export's size either.
  select pg_catalog.count(distinct entry.id) into v_count
  from pg_catalog.unnest(coalesce(p_case_ids, '{}'::uuid[])) as entry(id);
  if v_count not between 1 and 500 then
    raise exception 'an export is limited to 500 cases' using errcode = '22023';
  end if;
  if v_scope = 'selection' and v_count > 100 then
    raise exception 'a selection export is limited to 100 cases' using errcode = '22023';
  end if;
  if pg_catalog.array_position(p_case_ids, null) is not null then
    raise exception 'export case ids must not be null' using errcode = '22023';
  end if;

  -- Closed vocabulary of facet NAMES. The facet's value never travels.
  v_filters := coalesce(p_filter_keys, '{}'::text[]);
  if pg_catalog.cardinality(v_filters) > 6 then
    raise exception 'export filter keys are not recognized' using errcode = '22023';
  end if;
  if exists (
    select 1 from pg_catalog.unnest(v_filters) as entry(key)
    where entry.key is null
      or entry.key not in ('step', 'caseType', 'assignee', 'deadline', 'status', 'chapter')
  ) then
    raise exception 'export filter keys are not recognized' using errcode = '22023';
  end if;

  -- The shared staff predicate, applied to every id. Distinct ids are counted
  -- so a repeated id cannot stand in for one the actor may not read.
  select pg_catalog.count(distinct c.id), pg_catalog.count(distinct c.organization_id),
         pg_catalog.count(distinct c.chapter_id)
    into v_readable, v_org_count, v_chapter_count
  from public.member_cases c
  where c.id = any(p_case_ids)
    and private.casework_staff_can_change(c.id);
  if v_readable <> v_count then
    raise exception 'export selection is not authorized' using errcode = 'P0002';
  end if;
  -- One tenant per export, exactly as casework_apply_macro requires: the audit
  -- row carries one organization_id, so a cross-organization export could not
  -- be recorded honestly in a single row.
  if v_org_count <> 1 then
    raise exception 'an export covers one organization' using errcode = '22023';
  end if;
  -- One row is enough: v_org_count has already proved the tenant is unique.
  select c.organization_id into v_org
  from public.member_cases c where c.id = any(p_case_ids) limit 1;
  if not private.organization_is_union(v_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  -- chapter_id is left null when the export spans chapters rather than naming
  -- one of them arbitrarily.
  if v_chapter_count = 1 then
    select c.chapter_id into v_chapter
    from public.member_cases c where c.id = any(p_case_ids) and c.chapter_id is not null limit 1;
  end if;

  v_export_id := extensions.gen_random_uuid();
  -- case_id stays null: an export is not an event on one case, and the
  -- composite member_cases reference is satisfied by the null key. The row is
  -- therefore readable by an organization coordinator who is not authorized for
  -- every exported case, so a selection records one salted digest per case id
  -- rather than the id itself: a reader who already holds a case id can prove
  -- the case was in this export, and a reader who does not learns nothing. A
  -- visible-slice export records its facets and its count.
  insert into public.casework_audit_events(
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_org, v_chapter, null, (select auth.uid()),
    'cases_exported', 'case_export', v_export_id,
    pg_catalog.jsonb_build_object(
      'scope', v_scope,
      'rowCount', v_count,
      'filterKeys', pg_catalog.to_jsonb(v_filters))
    || (case when v_scope = 'selection'
          then pg_catalog.jsonb_build_object('caseIdDigests',
                 (select pg_catalog.jsonb_agg(distinct pg_catalog.left(
                    pg_catalog.encode(
                      extensions.digest(v_export_id::text || ':' || entry.id::text, 'sha256'),
                      'hex'), 32))
                  from pg_catalog.unnest(p_case_ids) as entry(id)))
          else '{}'::jsonb end));

  export_payload := pg_catalog.jsonb_build_object(
    'exportId', v_export_id, 'scope', v_scope, 'rowCount', v_count,
    'limit', 500, 'selectionLimit', 100);
  -- Journal only after the complete, available response has been built.
  perform private.learning_journal_append('case_export_request',
    'private.learning_export_calls', v_export_id::text);

  return export_payload;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_record_information_response(p_request_id uuid, p_answered_on date, p_response_note text, p_file_ids uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_row public.casework_information_requests%rowtype;
  v_case_id uuid;
  v_files uuid[] := coalesce(p_file_ids, '{}'::uuid[]);
begin
  select r.case_id into v_case_id from public.casework_information_requests r where r.id = p_request_id;
  perform private.lock_case_graph(array[auth.uid()], array[v_case_id]);
  perform private.casework_require_mfa();
  select * into v_row from public.casework_information_requests where id = p_request_id for update;
  if not found or not private.casework_staff_can_change(v_row.case_id) then
    raise exception 'information request not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'open' then
    raise exception 'information request is not open' using errcode = '55000', hint = 'status:' || v_row.status;
  end if;
  if p_answered_on is null or p_answered_on < v_row.sent_on or p_answered_on > private.local_day(v_row.time_zone, pg_catalog.now()) then
    raise exception 'information response day invalid' using errcode = '22023', hint = 'answered_on_between_sent_and_today';
  end if;
  if p_response_note is not null and pg_catalog.char_length(pg_catalog.btrim(p_response_note)) > 4000 then
    raise exception 'information response note too long' using errcode = '22023', hint = 'response_note_max:4000';
  end if;
  if pg_catalog.cardinality(v_files) > 20 then
    raise exception 'too many files' using errcode = '22023', hint = 'files_max:20';
  end if;
  if exists (
    select 1 from pg_catalog.unnest(v_files) wanted(id)
     where not exists (
       select 1 from public.member_case_files file
        where file.id = wanted.id and file.case_id = v_row.case_id
          and file.confirmed_at is not null and file.removal_requested_at is null and file.archived_at is null)
  ) then
    raise exception 'file not on this case' using errcode = '22023', hint = 'file_ids_same_case';
  end if;
  update public.casework_information_requests
     set status = 'answered', answered_on = p_answered_on,
         response_note = nullif(pg_catalog.btrim(coalesce(p_response_note, '')), ''),
         answered_by = (select auth.uid()), updated_at = pg_catalog.now()
   where id = v_row.id
  returning * into v_row;
  insert into public.casework_information_request_files (request_id, case_id, file_id, linked_by)
  select v_row.id, v_row.case_id, wanted.id, (select auth.uid())
    from (select distinct unnest_id as id from pg_catalog.unnest(v_files) unnest_id) wanted
  on conflict (request_id, file_id) do nothing;
  insert into public.casework_audit_events (
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()),
    'information_request_answered', 'information_request', v_row.id,
    pg_catalog.jsonb_build_object('answeredOn', v_row.answered_on, 'fileCount', pg_catalog.cardinality(v_files)));
  return private.casework_information_request_json(v_row);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_rename_case(p_case_id uuid, p_title text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_case public.member_cases%rowtype;
  v_title text;
begin
  -- Case graph gate first: this routine updates public.member_cases and writes
  -- public.casework_audit_events.
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  v_title := pg_catalog.btrim(coalesce(p_title, ''));
  if pg_catalog.char_length(v_title) not between 1 and 200 or v_title ~ '[[:cntrl:]]' then
    raise exception 'case title must be 1 to 200 characters' using errcode = '22023';
  end if;
  if p_reason is null or p_reason not in ('clearer_title', 'member_request', 'correct_error', 'other') then
    raise exception 'unknown rename reason' using errcode = '22023';
  end if;
  select * into v_case from public.member_cases where id = p_case_id for update;
  if not found or not private.casework_staff_can_change(v_case.id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if v_case.title is distinct from v_title then
    update public.member_cases set title = v_title where id = v_case.id;
    perform private.learning_case_journal('case_edit', v_case.id, null);
    insert into public.casework_audit_events(
      organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (
      v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
      'case_renamed', 'case', v_case.id,
      pg_catalog.jsonb_build_object(
        'reason', p_reason,
        'titleLength', pg_catalog.char_length(v_title),
        'previousTitleLength', pg_catalog.char_length(v_case.title)));
  end if;
  return pg_catalog.jsonb_build_object(
    'caseId', v_case.id, 'title', v_title, 'changed', v_case.title is distinct from v_title);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_request_deadline_extension(p_deadline_id uuid, p_requested_due_at timestamp with time zone, p_reason text, p_idempotency_key uuid)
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
  if p_requested_due_at <= v_deadline.due_at or pg_catalog.char_length(pg_catalog.btrim(p_reason)) not between 8 and 2000 then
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

CREATE OR REPLACE FUNCTION public.casework_review_retaliation_flag(p_flag_id uuid, p_status text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_flag public.casework_retaliation_flags%rowtype;
  v_note text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  select * into v_flag from public.casework_retaliation_flags where id = p_flag_id;
  if not found or not private.casework_staff_can_change(v_flag.case_id) then
    raise exception 'flag not found' using errcode = 'P0002';
  end if;
  v_note := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  if p_status is null or p_status not in ('open', 'confirmed', 'dismissed')
     or v_flag.status = 'withdrawn'
     or (v_note is not null and pg_catalog.char_length(v_note) not between 3 and 1000)
     or (p_status = 'dismissed' and v_note is null) then
    raise exception 'invalid flag review' using errcode = '22023';
  end if;
  select * into strict v_flag from public.casework_retaliation_flags where id = p_flag_id for update;
  update public.casework_retaliation_flags
    set status = p_status,
      note = coalesce(v_note, note),
      reviewed_by = (select auth.uid()),
      reviewed_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
    where id = v_flag.id
    returning * into v_flag;
  insert into public.casework_audit_events
    (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_flag.organization_id, v_flag.chapter_id, v_flag.case_id, (select auth.uid()),
    'pattern_reviewed', 'retaliation_flag', v_flag.id,
    pg_catalog.jsonb_build_object('status', p_status));
  return private.casework_retaliation_flag_json(v_flag,
    private.organization_feature_enabled(v_flag.organization_id, 'features.casework.ulp_deadline'));
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_score_case(p_case_id uuid, p_inputs jsonb, p_idempotency_key uuid)
 RETURNS public.casework_strength_analyses
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_case public.member_cases%rowtype;
  v_score integer;
  v_row public.casework_strength_analyses%rowtype;
  v_recommendations jsonb := '[]'::jsonb;
begin
  perform private.casework_require_mfa();
  if not private.casework_staff_can_change(p_case_id) then raise exception 'case not found' using errcode = 'P0002'; end if;
  if p_inputs is null or pg_catalog.jsonb_typeof(p_inputs) <> 'object'
     or p_inputs - array['facts','documentation','timeliness','contract_support','witnesses'] <> '{}'::jsonb then
    raise exception 'invalid scoring inputs' using errcode = '22023';
  end if;
  select * into strict v_case from public.member_cases where id = p_case_id for share;
  v_score := 4 * (
    greatest(0, least(5, coalesce((p_inputs->>'facts')::integer, 0)))
    + greatest(0, least(5, coalesce((p_inputs->>'documentation')::integer, 0)))
    + greatest(0, least(5, coalesce((p_inputs->>'timeliness')::integer, 0)))
    + greatest(0, least(5, coalesce((p_inputs->>'contract_support')::integer, 0)))
    + greatest(0, least(5, coalesce((p_inputs->>'witnesses')::integer, 0)))
  );
  if coalesce((p_inputs->>'documentation')::integer, 0) < 3 then v_recommendations := v_recommendations || '["strengthen_documentation"]'::jsonb; end if;
  if coalesce((p_inputs->>'timeliness')::integer, 0) < 3 then v_recommendations := v_recommendations || '["review_deadlines"]'::jsonb; end if;
  if coalesce((p_inputs->>'contract_support')::integer, 0) < 3 then v_recommendations := v_recommendations || '["confirm_contract_support"]'::jsonb; end if;
  insert into public.casework_strength_analyses(case_id, organization_id, chapter_id, analyzed_by, inputs, score, band, recommendations, idempotency_key)
  values (v_case.id, v_case.organization_id, v_case.chapter_id, (select auth.uid()), p_inputs, v_score,
    case when v_score < 45 then 'needs_evidence' when v_score < 75 then 'developing' else 'strong' end,
    v_recommendations, p_idempotency_key)
  on conflict (organization_id, analyzed_by, idempotency_key) do update set idempotency_key = excluded.idempotency_key
  returning * into v_row;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'strength_scored', 'strength_analysis', v_row.id, pg_catalog.jsonb_build_object('score', v_row.score, 'band', v_row.band));
  perform private.learning_casework_journal('casework_case_score', p_case_id);
  return v_row;
exception when invalid_text_representation then raise exception 'scoring inputs must be integers' using errcode = '22023';
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_set_checklist_item(p_item_id uuid, p_completed boolean)
 RETURNS public.casework_checklist_items
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare v_item public.casework_checklist_items%rowtype; v_checklist public.casework_checklists%rowtype;
begin
  perform private.casework_require_mfa();
  select c.* into v_checklist
  from public.casework_checklists c join public.casework_checklist_items i on i.checklist_id = c.id
  where i.id = p_item_id for update of c; if not found then raise exception 'checklist item not found' using errcode = 'P0002'; end if;
  if not private.casework_staff_can_change(v_checklist.case_id) then raise exception 'checklist item not found' using errcode = 'P0002'; end if;
  update public.casework_checklist_items set
    completed_at = case when p_completed then pg_catalog.now() else null end,
    completed_by = case when p_completed then (select auth.uid()) else null end
  where id = p_item_id returning * into v_item;
  update public.casework_checklists set completed_at = case
    when exists (select 1 from public.casework_checklist_items i where i.checklist_id = v_checklist.id and i.completed_at is null) then null
    else pg_catalog.now()
  end where id = v_checklist.id;
  insert into public.casework_audit_events(organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_checklist.organization_id, v_checklist.chapter_id, v_checklist.case_id, (select auth.uid()), 'checklist_item_changed', 'checklist_item', v_item.id, pg_catalog.jsonb_build_object('completed', p_completed));
  perform private.learning_casework_journal('casework_checklist_item', v_checklist.case_id);
  return v_item;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_set_deadline_status(p_deadline_id uuid, p_status text)
 RETURNS public.casework_deadlines
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_deadline public.casework_deadlines%rowtype;
  v_previous text;
  v_status text;
  v_window boolean;
  v_reset boolean;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id;
  if not found or not private.casework_staff_can_change(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  if p_status is null or p_status not in ('met', 'waived', 'active') then
    raise exception 'invalid deadline status' using errcode = '22023';
  end if;
  select * into v_deadline from public.casework_deadlines where id = p_deadline_id for update;
  if not found or not private.casework_staff_can_change(v_deadline.case_id) then
    raise exception 'deadline not found' using errcode = 'P0002';
  end if;
  v_previous := v_deadline.status;
  -- A statutory window casework_upsert_wage_filing_deadlines_for_case added.
  -- Open again, it keeps the date of an extension staff approved.
  v_window := v_deadline.kind = 'filing' and v_deadline.label ~ '^(Federal|[A-Z]{2}) filing window: '
    and v_deadline.created_by is not distinct from (select c.user_id from public.member_cases c where c.id = v_deadline.case_id);
  v_status := case
    when p_status = 'active' and v_window and exists (
      select 1 from public.casework_deadline_extensions e
      where e.deadline_id = v_deadline.id and e.status = 'approved' and e.requested_due_at = v_deadline.due_at
    ) then 'extended'
    else p_status
  end;
  if v_previous = v_status then
    -- Keeping a filing deadline waived that Union Ground waived by itself is a
    -- decision: recorded once, it stops the row from coming back when its
    -- state or claim applies again (#15420 r3o3). Without the writer's
    -- 'expired' the screens no longer offer Keep waived.
    if p_status = 'waived' and v_deadline.kind = 'filing'
       and private.casework_filing_row_decision(v_deadline.case_id, v_deadline.id) = 'automatic' then
      insert into public.casework_audit_events
        (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
      values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()),
        'deadline_decided', 'deadline', v_deadline.id,
        pg_catalog.jsonb_build_object('decision', p_status, 'previousStatus', v_previous));
      update public.casework_deadlines set reminder_disposition = null, reminder_sent_at = null
        where id = v_deadline.id returning * into v_deadline;
    end if;
    return v_deadline;
  end if;
  if p_status in ('met', 'waived') then
    update public.casework_deadline_extensions
    set status = 'denied', decided_by = (select auth.uid()), decided_at = pg_catalog.now(),
        decision_note = 'Closed because the deadline was settled.'
    where deadline_id = v_deadline.id and status = 'requested';
  end if;
  -- Reopening a statutory window asks the writer at once whether it applies,
  -- so that a later change of state meets an ordinary row. One that a person
  -- had waived and that no longer applies gets the writer's own waiver on
  -- record first; the second pass then records the person's reopening after it,
  -- and that stands.
  for pass in 1..2 loop
    -- Open again, a window whose reminder never went out gets a fresh one: the
    -- writer clears it, and one that came due while the row was settled is
    -- stale. A person's waiver only clears the writer's mark.
    v_reset := v_window and case p_status
      when 'active' then v_deadline.reminder_at is null or v_deadline.reminder_disposition is distinct from 'sent'
      when 'waived' then v_deadline.reminder_at is null
      else false
    end;
    update public.casework_deadlines
      set status = v_status, updated_at = pg_catalog.now(),
          reminder_at = case when v_reset and p_status = 'active'
            then private.casework_filing_reminder_at(due_at, pg_catalog.now()) else reminder_at end,
          reminder_disposition = case when v_reset then null else reminder_disposition end,
          reminder_sent_at = case when v_reset then null else reminder_sent_at end
      where id = v_deadline.id returning * into v_deadline;
    insert into public.casework_audit_events
      (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_deadline.organization_id, v_deadline.chapter_id, v_deadline.case_id, (select auth.uid()),
      'deadline_decided', 'deadline', v_deadline.id,
      pg_catalog.jsonb_build_object('decision', p_status, 'previousStatus', v_previous));
    if pass = 1 then
      -- Before the writer runs: a practice action covers this deadline, never
      -- what the writer then settles beside it.
      perform private.learning_casework_journal('casework_deadline_status', v_deadline.case_id);
    end if;
    exit when not v_window or p_status <> 'active';
    perform private.casework_upsert_wage_filing_deadlines_for_case(v_deadline.case_id, null, true, null);
    select * into v_deadline from public.casework_deadlines where id = v_deadline.id;
    exit when v_deadline.status <> 'waived';
    v_previous := 'waived';
  end loop;
  return v_deadline;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_sync_case_filing_deadlines(p_case_id uuid, p_state text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_caller uuid;
  v_case public.member_cases%rowtype;
  v_is_owner boolean;
  v_changed integer;
  v_org_state text;
  v_effective_state text;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[p_case_id]);
  perform private.member_pin_require_full_session();
  v_caller := (select auth.uid());
  if v_caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_case_id is null then
    raise exception 'case not found' using errcode = 'P0002';
  end if;

  select * into v_case
  from public.member_cases
  where id = p_case_id and learning_undone_at is null
  for share;
  if not found or (v_caller <> v_case.user_id and not private.casework_staff_can_change(v_case.id)) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;

  if not private.organization_feature_enabled(v_case.organization_id, 'features.cases.wage_claim_deadlines') then
    raise exception 'wage claim deadline tracking is turned off' using errcode = '55000';
  end if;

  v_is_owner := (v_caller = v_case.user_id);
  v_changed := private.casework_upsert_wage_filing_deadlines_for_case(
    v_case.id,
    case when v_is_owner then p_state else null end,
    false,
    v_caller
  );

  v_org_state := private.member_filing_state(v_case.user_id, v_case.organization_id, false) ->> 'state';
  if v_is_owner then
    select coalesce(
      (select cfs.filing_state from private.case_filing_states cfs where cfs.case_id = v_case.id),
      v_org_state
    ) into v_effective_state;
    return pg_catalog.jsonb_build_object(
      'caseId', v_case.id,
      'created', v_changed,
      'synced', v_changed,
      'state', v_effective_state,
      'federalOnly', v_effective_state is null
    );
  end if;

  -- Staff callers never learn or overwrite private.case_filing_states:
  -- return state null and derive federalOnly from organization jurisdiction only.
  return pg_catalog.jsonb_build_object(
    'caseId', v_case.id,
    'created', v_changed,
    'synced', v_changed,
    'state', null,
    'federalOnly', v_org_state is null
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_withdraw_information_request(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_row public.casework_information_requests%rowtype;
  v_case_id uuid;
begin
  select r.case_id into v_case_id from public.casework_information_requests r where r.id = p_request_id;
  perform private.lock_case_graph(array[auth.uid()], array[v_case_id]);
  perform private.casework_require_mfa();
  select * into v_row from public.casework_information_requests where id = p_request_id for update;
  if not found or not private.casework_staff_can_change(v_row.case_id) then
    raise exception 'information request not found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'open' then
    raise exception 'information request is not open' using errcode = '55000', hint = 'status:' || v_row.status;
  end if;
  update public.casework_information_requests
     set status = 'withdrawn', updated_at = pg_catalog.now()
   where id = v_row.id
  returning * into v_row;
  insert into public.casework_audit_events (
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (
    v_row.organization_id, v_row.chapter_id, v_row.case_id, (select auth.uid()),
    'information_request_withdrawn', 'information_request', v_row.id, '{}'::jsonb);
  return private.casework_information_request_json(v_row);
end;
end;
$function$;

create function private.case_words_open(p_case_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  return exists(select 1 from public.member_cases c where c.id = p_case_id and private.chapter_case_readable(c));
end;
$function$;
revoke all on function private.case_words_open(uuid) from public, anon, authenticated, service_role;
-- The row policies below ask it, and a policy runs with the reader's rights.
grant execute on function private.case_words_open(uuid) to authenticated;
comment on function private.case_words_open(uuid) is '#16131: whether the caller can open the case window (private.chapter_case_readable) and so may read words the member or staff wrote in it, and what is attached to it.';

create function private.case_leaves_neutral(p_case_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  return (select c.is_restricted or exists(select 1 from private.case_identity_privacy hidden where hidden.case_id = c.id)
    from public.member_cases c where c.id = p_case_id);
end;
$function$;
revoke all on function private.case_leaves_neutral(uuid) from public, anon, authenticated, service_role;
comment on function private.case_leaves_neutral(uuid) is '#16131: a restricted case, or one whose member''s identity its Steward hid. Null for no case. Called only inside definers.';

create function private.contact_entry_json(p_entry public.chapter_contact_log)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_entry.case_id is null or private.case_words_open(p_entry.case_id) then
    return pg_catalog.to_jsonb(p_entry);
  end if;
  return pg_catalog.to_jsonb(p_entry)
    || '{"purpose":null,"summary":null,"outcome":null,"textWithheld":true}'::jsonb
    || case when private.case_leaves_neutral(p_entry.case_id)
         then '{"subject_user_id":null,"subjectName":null}'::jsonb else '{}'::jsonb end;
end;
$function$;
revoke all on function private.contact_entry_json(public.chapter_contact_log) from public, anon, authenticated, service_role;
comment on function private.contact_entry_json(public.chapter_contact_log) is '#16131: a contact log entry as the caller may read it. Without the case window its words are withheld (textWithheld) and only the date, the channel and that a contact took place remain; for a restricted or hidden-identity case also not whom it was about.';

create function private.contact_version_open(p_contact_id uuid, p_case_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  -- The case this version was saved with, and the one its entry has now: an
  -- entry may be tied to a case only after its first save.
  return (p_case_id is null or private.case_words_open(p_case_id))
    and not exists(select 1 from public.chapter_contact_log l
      where l.id = p_contact_id and l.case_id is not null and not private.case_words_open(l.case_id));
end;
$function$;
revoke all on function private.contact_version_open(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.contact_version_open(uuid, uuid) to authenticated;
comment on function private.contact_version_open(uuid, uuid) is '#16131: whether the caller may read a saved version of a contact log entry: the words of an entry tied to a case ask who can open it. Asked by one row policy.';

create function private.retaliation_pattern_open(p_pattern_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  pattern public.casework_retaliation_patterns%rowtype;
  linked integer;
begin
  select * into pattern from public.casework_retaliation_patterns p where p.id = p_pattern_id;
  if not found then return false; end if;
  if exists(select 1 from public.casework_retaliation_pattern_reports link
      join public.casework_retaliation_reports report on report.id = link.report_id
      where link.pattern_id = p_pattern_id and report.reporter_user_id is distinct from (select auth.uid())
        and case when report.case_id is not null then not private.case_words_open(report.case_id)
          else not coalesce(private.account_lifecycle_retained_case_scope_allows('retaliation_report', report.id::text, report.chapter_id), true) end) then
    return false;
  end if;
  -- A report that is gone can no longer be read by anybody: what was drawn from
  -- it stays with the Grievance coordinators.
  select pg_catalog.count(*)::integer into linked from public.casework_retaliation_pattern_reports link where link.pattern_id = p_pattern_id;
  return linked >= pattern.report_count
    or coalesce(private.member_has_chapter_role(pattern.chapter_id, array['coordinator']), false)
    or private.has_organization_role(pattern.organization_id, array['coordinator']);
end;
$function$;
revoke all on function private.retaliation_pattern_open(uuid) from public, anon, authenticated, service_role;
grant execute on function private.retaliation_pattern_open(uuid) to authenticated;
comment on function private.retaliation_pattern_open(uuid) is '#16131: whether the caller may read every report a retaliation pattern was drawn from. Its links and notes follow the pattern''s own row policy.';

CREATE OR REPLACE FUNCTION public.list_case_steward_emails(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_case_id is null or not private.casework_staff_can_access(p_case_id)
     or not private.case_words_open(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', intake.id,
      'from', intake.from_address,
      'subject', intake.subject,
      'text', intake.body_text,
      'receivedAt', intake.received_at,
      'autoRoutedAt', intake.auto_routed_at
    ) order by intake.received_at desc, intake.id)
    from (
      select row.* from public.steward_email_intakes row
      join public.member_cases mc on mc.id = row.routed_case_id and mc.chapter_id = row.chapter_id
      where row.routed_case_id = p_case_id
      order by row.received_at desc, row.id
      limit 50
    ) intake
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_steward_email_intakes(p_status text DEFAULT 'pending'::text, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  caller_chapter text;
begin
  if caller is null
     or not private.mfa_satisfied()
     or not public.member_has_role(array['steward','admin']) then
    raise exception 'MFA staff role required' using errcode = '42501';
  end if;
  caller_chapter := private.current_member_chapter();
  if caller_chapter is null then
    raise exception 'staff chapter required' using errcode = '42501';
  end if;
  if not private.actor_has_chapter_staff_role(caller, caller_chapter) then
    raise exception 'staff chapter required' using errcode = '42501';
  end if;
  if p_status not in ('pending','reviewing','accepted','rejected','all')
     or p_limit not between 1 and 100 then
    raise exception 'invalid intake filter' using errcode = '22023';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', intake.id,
      'chapterId', intake.chapter_id,
      -- #16131: an email attached to a case is read by who can open the case.
      'from', case when not intake.text_withheld then intake.from_address end,
      'subject', case when not intake.text_withheld then intake.subject end,
      'text', case when not intake.text_withheld then intake.body_text end,
      'textWithheld', intake.text_withheld,
      'receivedAt', intake.received_at,
      'status', intake.status,
      'reviewedBy', intake.reviewed_by,
      'reviewedAt', intake.reviewed_at,
      'autoRoutedAt', intake.auto_routed_at,
      'routeHold', intake.auto_route_hold,
      'routedCase', case when intake.routed_case_id is not null
          and private.casework_staff_can_access(intake.routed_case_id)
        then (select pg_catalog.jsonb_build_object('id', mc.id, 'reference', mc.reference)
              from public.member_cases mc where mc.id = intake.routed_case_id) end,
      'caseAttached', intake.routed_case_id is not null,
      'knowledgeDraft', intake.knowledge_article_id is not null
    ) order by intake.received_at desc, intake.id)
    from (
      select row.*, (row.routed_case_id is not null and not private.case_words_open(row.routed_case_id)) as text_withheld
      from public.steward_email_intakes row
      where row.chapter_id = caller_chapter
        and (p_status = 'all' or row.status = p_status)
      order by row.received_at desc, row.id
      limit p_limit
    ) intake
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.sensitive_pattern_source(p_chapter_id text, p_after uuid DEFAULT NULL::uuid)
 RETURNS SETOF public.casework_retaliation_reports
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid := private.mi1_require_selected_organization();
begin
  perform private.casework_require_mfa();
  if not exists(select 1 from public.chapters where id = p_chapter_id and organization_id = org)
    or not private.member_has_chapter_role(p_chapter_id, array['coordinator','advisor','admin','vp']) then
    raise exception 'chapter not found' using errcode = '42501';
  end if;
  return query select r.* from public.casework_retaliation_reports r
    where r.organization_id = org and r.chapter_id = p_chapter_id and r.status <> 'withdrawn'
    and (r.reporter_user_id = (select auth.uid()) or (r.case_id is null or (private.casework_staff_can_access(r.case_id) and private.case_words_open(r.case_id))))
    and r.incident_at >= now() - interval '3 years' and (p_after is null or r.id > p_after)
    order by r.id limit 200;
end
$function$;

CREATE OR REPLACE FUNCTION public.casework_scan_retaliation_patterns(p_chapter_id text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; ticket private.sensitive_write_tickets%rowtype;
  sources jsonb; g jsonb; report_ids uuid[]; count_out integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  count_out := 0;
  org := private.mi1_require_selected_organization();
  perform private.casework_require_mfa();
  if not exists(select 1 from public.chapters where id = p_chapter_id and organization_id = org)
    or not private.member_has_chapter_role(p_chapter_id, array['coordinator','advisor','admin','vp']) then
    raise exception 'chapter not found' using errcode = '42501';
  end if;
  select * into ticket from private.sensitive_write_tickets
    where id = nullif(current_setting('app.sensitive_ticket',true),'')::uuid
    and actor = (select auth.uid()) and operation = 'casework_scan_retaliation_patterns'
    and arguments->>'p_chapter_id' = p_chapter_id and expires_at > clock_timestamp();
  if ticket.id is null then raise exception 'sensitive-data-trusted-write-required' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('sensitive-pattern:' || org::text || p_chapter_id,0));
  perform 1 from public.casework_retaliation_reports r where r.organization_id = org and r.chapter_id = p_chapter_id
    and (r.reporter_user_id = (select auth.uid()) or (r.case_id is null or (private.casework_staff_can_access(r.case_id) and private.case_words_open(r.case_id)))) for update;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'version',r.encrypted_content->'management_person'->>'dataVersion') order by r.id),'[]'::jsonb)
    into sources from public.casework_retaliation_reports r where r.organization_id = org and r.chapter_id = p_chapter_id
    and (r.reporter_user_id = (select auth.uid()) or (r.case_id is null or (private.casework_staff_can_access(r.case_id) and private.case_words_open(r.case_id))))
    and r.status <> 'withdrawn' and r.incident_at >= now() - interval '3 years';
  if sources is distinct from ticket.arguments->'sources' then raise exception 'sensitive-pattern-source-changed' using errcode = 'PT409'; end if;
  for g in select value from jsonb_array_elements(ticket.envelopes->'groups') loop
    select array_agg(value::uuid) into report_ids from jsonb_array_elements_text(g->'reports');
    if cardinality(report_ids) < 2 or (select count(distinct id) from unnest(report_ids) id) <> cardinality(report_ids)
      or exists(select 1 from unnest(report_ids) id where not sources @> jsonb_build_array(jsonb_build_object('id',id)))
      or g->'label'->>'organization' is distinct from org::text
      or g->'label'->>'record' is distinct from g->>'id'
      or g->'label'->>'field' is distinct from 'subject_label'
      or g->'label'->>'purpose' is distinct from 'casework_retaliation_patterns' then
      raise exception 'sensitive-pattern-invalid-group' using errcode = '22023';
    end if;
    -- Retain existing reviewed patterns as history; replace only unreviewed
    -- generated groups whose membership overlaps this fresh detection.
    delete from public.casework_retaliation_patterns p where p.organization_id = org and p.chapter_id = p_chapter_id
      and p.reviewed_at is null and p.encrypted_content <> '{}'::jsonb
      and exists(select 1 from public.casework_retaliation_pattern_reports link where link.pattern_id = p.id and link.report_id = any(report_ids))
      and not exists(select 1 from public.casework_retaliation_pattern_reports link
        where link.pattern_id = p.id
          and not sources @> jsonb_build_array(jsonb_build_object('id',link.report_id)))
      and not exists(select 1 from public.casework_retaliation_pattern_notes n where n.pattern_id = p.id);
    insert into public.casework_retaliation_patterns(id,organization_id,chapter_id,fingerprint,subject_label,report_count,encrypted_content)
      values((g->>'id')::uuid,org,p_chapter_id,g->>'id','[encrypted]',cardinality(report_ids),jsonb_build_object('subject_label',g->'label'));
    insert into public.casework_retaliation_pattern_reports(pattern_id,report_id,organization_id)
      select (g->>'id')::uuid,id,org from unnest(report_ids) id;
    insert into public.casework_audit_events(organization_id,chapter_id,actor_user_id,event_type,entity_type,entity_id,metadata)
      values(org,p_chapter_id,(select auth.uid()),'pattern_detected','retaliation_pattern',(g->>'id')::uuid,jsonb_build_object('reportCount',cardinality(report_ids)));
    count_out := count_out + 1;
  end loop;
  return count_out;
end
$function$;

CREATE OR REPLACE FUNCTION public.casework_review_retaliation_pattern(p_pattern_id uuid, p_status text, p_disposition text, p_note text)
 RETURNS public.casework_retaliation_patterns
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare v_row public.casework_retaliation_patterns%rowtype; v_note_id uuid;
begin
  perform private.casework_require_mfa();
  if p_status not in ('flagged','investigating','substantiated','dismissed') then raise exception 'invalid pattern status' using errcode = '22023'; end if;
  -- A missing id and another organization's pattern get the same refusal,
  -- and no lock is taken on a row the caller may not see (#8795).
  select * into v_row from public.casework_retaliation_patterns where id = p_pattern_id;
  if not found or not ((v_row.chapter_id is not null and private.member_has_chapter_role(v_row.chapter_id, array['coordinator','advisor','admin','vp'])) or private.has_organization_role(v_row.organization_id, array['coordinator','advisor','admin','vp']))
    or not private.retaliation_pattern_open(v_row.id) then raise exception 'pattern not found' using errcode = 'P0002'; end if;
  select * into v_row from public.casework_retaliation_patterns where id = p_pattern_id for update;
  if not found or not ((v_row.chapter_id is not null and private.member_has_chapter_role(v_row.chapter_id, array['coordinator','advisor','admin','vp'])) or private.has_organization_role(v_row.organization_id, array['coordinator','advisor','admin','vp']))
    or not private.retaliation_pattern_open(v_row.id) then raise exception 'pattern not found' using errcode = 'P0002'; end if;
  update public.casework_retaliation_patterns set status = p_status, disposition = nullif(pg_catalog.btrim(p_disposition), ''), reviewed_by = (select auth.uid()), reviewed_at = pg_catalog.now() where id = v_row.id returning * into v_row;
  if nullif(pg_catalog.btrim(p_note), '') is not null then
    insert into public.casework_retaliation_pattern_notes(pattern_id, organization_id, body, created_by) values (v_row.id, v_row.organization_id, pg_catalog.btrim(p_note), (select auth.uid()))
    returning id into v_note_id;
    -- REQ-UNIONGROUND-LEARNING-PERIOD-CASE-ACCESS-ASSIGNMENT-20261103: kept.
    perform private.learning_journal_append('retaliation_pattern_note', 'public.casework_retaliation_pattern_notes', v_note_id::text);
  end if;
  insert into public.casework_audit_events(organization_id, chapter_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_row.organization_id, v_row.chapter_id, (select auth.uid()), 'pattern_reviewed', 'retaliation_pattern', v_row.id, pg_catalog.jsonb_build_object('status', p_status));
  return v_row;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.casework_review_retaliation_pattern(p_pattern_id uuid, p_status text, p_disposition text, p_note text, p_expected_reviewed_at timestamp with time zone)
 RETURNS public.casework_retaliation_patterns
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare v_reviewed_at timestamptz;
begin
  perform private.casework_require_mfa();
  -- Only a pattern this person may review is locked or compared. A missing one
  -- and another organization's both fall through to the refusal below (#8795).
  select p.reviewed_at into v_reviewed_at from public.casework_retaliation_patterns p
  where p.id = p_pattern_id
    and ((p.chapter_id is not null and private.member_has_chapter_role(p.chapter_id, array['coordinator','advisor','admin','vp']))
      or private.has_organization_role(p.organization_id, array['coordinator','advisor','admin','vp']))
    and private.retaliation_pattern_open(p.id)
  for update;
  if found and v_reviewed_at is distinct from p_expected_reviewed_at then
    raise exception 'someone else has changed this since' using errcode = 'PT409', detail = 'pattern_review_changed';
  end if;
  return public.casework_review_retaliation_pattern(p_pattern_id, p_status, p_disposition, p_note);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_compass_nudges()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
declare
  caller uuid;
  org uuid;
  chapter text;
  overdue_cases integer;
  open_patterns integer;
  open_reports integer;
  staff_nudges jsonb;
  member_nudges jsonb;
begin
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  org := private.member_organization_for(caller);
  if org is null
     or not private.organization_feature_enabled(org, 'features.ai_assistant.enabled')
     or not private.organization_feature_enabled(org, 'features.ai_assistant.contextual_nudges') then
    return pg_catalog.jsonb_build_object('enabled', false, 'staff', '[]'::jsonb, 'member', '[]'::jsonb);
  end if;
  chapter := private.current_member_chapter();
  staff_nudges := '[]'::jsonb;
  member_nudges := '[]'::jsonb;

  -- The casework dashboard's own open-case scope (organization and chapter,
  -- then private.casework_staff_can_access) and its overdue rule, for a Steward
  -- or Grievance coordinator only (#15855).
  if chapter is not null and private.actor_has_chapter_staff_role(caller, chapter)
     and private.compass_case_figures_allowed() then
    select pg_catalog.count(distinct deadline.case_id)::integer into overdue_cases
    from public.casework_deadlines deadline
    join private.casework_dashboard_open_cases() visible on visible.case_id = deadline.case_id
    where deadline.status in ('active', 'extended')
      and deadline.due_at < pg_catalog.now();
    if overdue_cases > 0 then
      staff_nudges := staff_nudges || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'id', 'overdue-cases', 'count', overdue_cases, 'urgent', overdue_cases >= 2));
    end if;
  end if;

  -- The casework_retaliation_patterns_staff policy predicate, applied explicitly.
  select pg_catalog.count(*)::integer into open_patterns
  from public.casework_retaliation_patterns pattern
  where pattern.organization_id = org
    and pattern.status in ('flagged', 'investigating')
    and (
      (pattern.chapter_id is not null and private.member_has_chapter_role(pattern.chapter_id, array['coordinator', 'advisor', 'admin', 'vp']))
      or private.has_organization_role(org, array['coordinator', 'advisor', 'admin', 'vp'])
    )
    and private.retaliation_pattern_open(pattern.id);
  if open_patterns > 0 then
    staff_nudges := staff_nudges || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', 'retaliation-patterns', 'count', open_patterns, 'urgent', true));
  end if;

  -- The member's own open retaliation reports, the rows the
  -- casework_retaliation_reports_read policy already shows the reporter.
  select pg_catalog.count(*)::integer into open_reports
  from public.casework_retaliation_reports report
  where report.organization_id = org
    and report.reporter_user_id = caller
    and report.status in ('submitted', 'in_review');
  if open_reports > 0 then
    member_nudges := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', 'retaliation-flag', 'count', open_reports, 'urgent', true));
  end if;

  return pg_catalog.jsonb_build_object('enabled', true, 'staff', staff_nudges, 'member', member_nudges);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.casework_history_versions(p_case_id uuid)
 RETURNS TABLE(event_id text, kind text, at timestamp with time zone, actor_user_id uuid, details jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 'version:' || v.id, 'fields'::text, v.at, v.actor,
    pg_catalog.jsonb_build_object('table', v.record_table, 'op', v.op, 'changes', changes.value)
  from private.casework_record_versions v
  cross join lateral (
    select pg_catalog.jsonb_object_agg(k.key, pg_catalog.jsonb_build_object(
      'old', v.old_row -> k.key, 'new', v.new_row -> k.key)) value
    from (select pg_catalog.jsonb_object_keys(coalesce(v.old_row, '{}'::jsonb) || coalesce(v.new_row, '{}'::jsonb)) key) k
    where (v.old_row -> k.key) is distinct from (v.new_row -> k.key)
      and k.key <> all(array['updated_at','encrypted_content','encryption_version','idempotency_key'])
      -- #16131: words typed beside the case ask who can open it. What happened, when, by whom and with what
      -- status stays in the history; the reason of an access decision stays with who may take one.
      and case
        when v.record_table = 'casework_entity_links' and k.key = any(array['relationship','note'])
          then (select private.case_words_open(p_case_id)) and (coalesce(v.new_row, v.old_row) ->> 'target_case_id' is null
            or private.case_words_open((coalesce(v.new_row, v.old_row) ->> 'target_case_id')::uuid))
        when (v.record_table = 'casework_alerts' and k.key = 'message')
          or (v.record_table = 'casework_alert_acknowledgements' and k.key = 'note')
          or (v.record_table = 'casework_deadline_extensions' and k.key = any(array['reason','decision_note']))
          then (select private.case_words_open(p_case_id))
        when (v.record_table = 'casework_access_grants' and k.key = 'reason')
          or (v.record_table = 'member_cases' and k.key = 'restriction_reason')
          then (select private.case_words_open(p_case_id)) or (select private.casework_may_manage_case_access(p_case_id))
        else true end
      and ((select private.casework_staff_can_access(p_case_id))
        or (v.record_table = 'member_cases' and k.key = 'deadline')
        or (v.record_table = 'casework_deadlines' and k.key = any(array['label','kind','due_at','status']))
        or (v.record_table = 'casework_deadline_extensions' and k.key = any(array['previous_due_at','requested_due_at','status','decided_at'])))
  ) changes
  where v.case_id = p_case_id and private.mfa_satisfied()
    and (select private.casework_can_read(p_case_id)) and changes.value is not null
    and (
      v.record_table = any(array['member_cases','casework_deadlines','casework_deadline_extensions'])
      or ((select private.casework_staff_can_access(p_case_id)) and (
        v.record_table = any(array['casework_strength_analyses','casework_checklists','casework_checklist_items',
          'casework_alerts','casework_alert_acknowledgements'])
        or (v.record_table = any(array['casework_management_entries','casework_management_addenda','casework_retaliation_reports'])
          and private.member_has_chapter_staff_grant(v.chapter_id, array['steward','coordinator','advisor','admin','vp'])
          and (select private.case_words_open(p_case_id)))
        or (v.record_table = any(array['casework_intake_drafts','casework_reminders'])
          and coalesce(v.new_row, v.old_row) ->> 'owner_user_id' = auth.uid()::text
          and (v.record_table <> 'casework_intake_drafts' or (private.member_has_chapter_staff_grant(v.chapter_id, array['steward','coordinator','advisor','admin','vp'])
            and (v.old_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v.old_row ->> 'chapter_id', (v.old_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
            and (v.old_row ->> 'case_id' is null or private.casework_staff_can_access((v.old_row ->> 'case_id')::uuid))
            and (v.new_row ->> 'member_user_id' is null or private.chapter_staff_member_allowed(v.new_row ->> 'chapter_id', (v.new_row ->> 'member_user_id')::uuid, array['steward','coordinator','advisor','admin','vp']))
            and (v.new_row ->> 'case_id' is null or private.casework_staff_can_access((v.new_row ->> 'case_id')::uuid)))))
        or (v.record_table = 'casework_access_grants' and (
          coalesce(v.new_row, v.old_row) ->> 'grantee_user_id' = auth.uid()::text
          or exists (select 1 from public.member_cases c where c.id = p_case_id
            and (c.steward_user_id = auth.uid() or c.coordinator_user_id = auth.uid()
              or private.has_organization_role(c.organization_id, array['advisor','admin','vp'])))))
        or (v.record_table = 'casework_entity_links'
          and (v.old_row ->> 'target_case_id' is null or private.casework_staff_can_access((v.old_row ->> 'target_case_id')::uuid))
          and (v.new_row ->> 'target_case_id' is null or private.casework_staff_can_access((v.new_row ->> 'target_case_id')::uuid)))
      ))
    );
$function$;

CREATE OR REPLACE FUNCTION private.casework_retaliation_flag_json(p_flag public.casework_retaliation_flags, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'id', p_flag.id,
    'caseId', p_flag.case_id,
    'timeZone', coalesce(p_flag.time_zone, private.record_time_zone(p_flag.organization_id, p_flag.chapter_id, null)),
    'source', p_flag.source,
    'incidentOn', p_flag.incident_on,
    'ulpDeadline', case when p_enabled then p_flag.ulp_deadline end,
    'daysLeft', case when p_enabled then p_flag.ulp_deadline - private.local_day(coalesce(p_flag.time_zone, private.record_time_zone(p_flag.organization_id, p_flag.chapter_id, null))) end,
    'windowDays', p_flag.ulp_window_days,
    'status', p_flag.status,
    -- #16131: the note's words ask who can open the case.
    'note', case when private.case_words_open(p_flag.case_id) then p_flag.note end,
    'noteWithheld', p_flag.note is not null and not private.case_words_open(p_flag.case_id),
    'reviewedAt', p_flag.reviewed_at,
    'warningSentAt', p_flag.warning_sent_at,
    'urgentSentAt', p_flag.urgent_sent_at,
    'createdAt', p_flag.created_at,
    'adverseKind', p_flag.adverse_kind,
    'protectedActivityOn', p_flag.protected_activity_on,
    'daysBetween', p_flag.days_between,
    'confidence', p_flag.confidence,
    'priorDisciplineCount', p_flag.prior_discipline_count,
    'staffNotifiedAt', p_flag.staff_notified_at,
    'windowBasis', p_flag.ulp_window_basis,
    'windowSource', (
      select r.provenance
      from private.reference_ulp_limitation_periods r
      where p_flag.ulp_window_basis = 'jurisdiction:' || r.jurisdiction),
    'protectedActivityCategory', p_flag.protected_activity_category,
    'safetyDeadline', case when p_enabled then p_flag.safety_deadline end,
    'safetyDaysLeft', case when p_enabled then p_flag.safety_deadline - private.local_day(coalesce(p_flag.time_zone, private.record_time_zone(p_flag.organization_id, p_flag.chapter_id, null))) end);
$function$;

CREATE OR REPLACE FUNCTION private.casework_information_request_json(p_request public.casework_information_requests)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_catalog.jsonb_build_object(
    'id', p_request.id,
    'caseId', p_request.case_id,
    'asked', p_request.asked,
    'sentOn', p_request.sent_on,
    'dueOn', p_request.due_on,
    'timeZone', p_request.time_zone,
    'status', p_request.status,
    'overdue', p_request.status = 'open' and p_request.due_on < private.local_day(p_request.time_zone, pg_catalog.now()),
    -- #16131: the answer's words and the files' names ask who can open the case.
    'responseNote', case when private.case_words_open(p_request.case_id) then p_request.response_note end,
    'answerWithheld', p_request.status = 'answered' and not private.case_words_open(p_request.case_id),
    'answeredOn', p_request.answered_on,
    'createdAt', p_request.created_at,
    'files', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', file.id, 'name', file.filename) order by link.linked_at, file.id)
        from public.casework_information_request_files link
        join public.member_case_files file on file.id = link.file_id
       where link.request_id = p_request.id
         and private.case_words_open(p_request.case_id)
         and file.removal_requested_at is null
         and file.archived_at is null
    ), '[]'::jsonb));
$function$;

CREATE OR REPLACE FUNCTION private.case_signals_staff_organization(p_selected_hat text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  hat text := coalesce(nullif(pg_catalog.btrim(coalesce(p_selected_hat, '')), ''), '');
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  org := private.mi1_require_selected_organization();
  if hat not in ('steward', 'coordinator') then
    raise exception 'staff hat required' using errcode = '42501';
  end if;
  if not (
    private.has_organization_role(org, array[hat])
    or exists (
      select 1 from public.chapters c
      where c.organization_id = org and private.member_has_chapter_staff_grant(c.id, array[hat])
    )
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return org;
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
    select c.id, c.user_id, c.chapter_id, c.reference, c.step, c.steward_user_id, c.deadline as case_deadline, c.time_zone,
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
      'staleContact', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'stale_contact'),
      'missingEvidence', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'missing_evidence'),
      'weakStrength', (select pg_catalog.count(*) from ranked where item ->> 'kind' = 'weak_strength')
    ),
    'settings', pg_catalog.jsonb_build_object('staleContactDays', stale_days, 'evidenceDays', evidence_days, 'weakStrengthBelow', weak_below)
  ) into items;
  return items;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_institutional_records_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ctx record;
begin
  select * into ctx from private.institutional_context(false);
  return (
    -- The selected chapter and caller are fixed for this read. Compute the
    -- existing scoped permission once per container and per relevant member.
    with chapter_rows as materialized (
      select r
      from public.chapter_records r
      where r.chapter_id = ctx.chapter_id and r.archived_at is null
    ), containers as (
      select distinct (c.r).access_unit_id as unit_id, (c.r).access_committee_id as committee_id
      from chapter_rows c
    ), permissions as materialized (
      select pg_catalog.jsonb_build_array(ctx.chapter_id, c.unit_id, c.committee_id)::text as key,
        private.chapter_record_manageable(ctx.chapter_id, c.unit_id, c.committee_id) as manageable
      from containers c
    ), visible_records as materialized (
      select c.r, permission.manageable
      from chapter_rows c
      cross join lateral (select (c.r).*) r
      join permissions permission
        on permission.key = pg_catalog.jsonb_build_array(r.chapter_id, r.access_unit_id, r.access_committee_id)::text
      where (r.record_type <> 'member_contact' or coalesce((((select private.chapter_records_scope_memo('broad-staff')) ->> r.chapter_id))::boolean, (private.member_has_chapter_role(r.chapter_id, array['steward','coordinator','advisor','admin','vp']) or private.chapter_organization_role_allowed(r.chapter_id, array['steward','coordinator','advisor','admin','vp']))) or private.chapter_member_contact_container_allowed(r.chapter_id, r.access_unit_id, r.access_committee_id))
        and ((r.access_unit_id is null and r.access_committee_id is null) or coalesce((((select private.chapter_records_scope_memo('manageable')) ->> pg_catalog.jsonb_build_array(r.chapter_id, r.access_unit_id, r.access_committee_id)::text))::boolean, permission.manageable) or (((r.access_unit_id is null and r.access_committee_id is null) or coalesce((((select private.chapter_records_scope_memo('container')) ->> pg_catalog.jsonb_build_array(r.chapter_id, r.access_unit_id, r.access_committee_id)::text))::boolean, (permission.manageable or private.chapter_scope_member_allowed(r.chapter_id, r.access_unit_id, r.access_committee_id, (select auth.uid()))))) and (coalesce((((select private.chapter_records_scope_memo('broad-staff')) ->> r.chapter_id))::boolean, (private.member_has_chapter_role(r.chapter_id, array['steward','coordinator','advisor','admin','vp']) or private.chapter_organization_role_allowed(r.chapter_id, array['steward','coordinator','advisor','admin','vp']))) or (private.chapter_record_publication(r.record_type)='chapter_members' and r.lifecycle_status='published' and r.visibility='chapter'))))
        and (private.chapter_record_publication(r.record_type)='chapter_members' or private.can_read_chapter_contact_record(ctx.chapter_id))
        and ((private.chapter_record_publication(r.record_type)='chapter_members' and permission.manageable) or private.can_read_chapter_contact_record(ctx.chapter_id) or (r.lifecycle_status='published' and r.visibility='chapter' and private.chapter_record_publication(r.record_type)='chapter_members' and private.chapter_scope_member_allowed(r.chapter_id,r.access_unit_id,r.access_committee_id,(select auth.uid()))))
    ), attendance_rows as materialized (
      select a.*, p.full_name
      from visible_records r
      join public.meeting_attendance a on a.record_id = (r.r).id
      join public.member_profiles p on p.id = a.user_id
      where r.manageable
    ), roster_rows as materialized (
      select p.id, p.full_name
      from public.member_chapter_memberships cm
      join public.member_profiles p on p.id = cm.user_id
      where ctx.staff and cm.chapter_id = ctx.chapter_id and cm.status = 'active'
    ), relevant_members as (
      select a.user_id from attendance_rows a
      union
      select r.id from roster_rows r
    ), allowed_members as materialized (
      select m.user_id
      from private.chapter_records_member_permissions(ctx.chapter_id, array(select r.user_id from relevant_members r)) m
      where m.allowed
    )
    select pg_catalog.jsonb_build_object(
    'canManage', ctx.staff,
    'chapterId',ctx.chapter_id,'organizationId',ctx.organization_id,
    'canContacts', private.can_read_chapter_contact_record(ctx.chapter_id),
    'canManageUnscoped', private.chapter_record_manageable(ctx.chapter_id,null,null),
    'recordScopes', case when private.member_pin_session_restricted() then '[]'::jsonb else public.get_chapter_office_access()->'scopes' end,
    'canExport', private.has_organization_role(ctx.organization_id, array['admin','vp']),
    'records', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(visible.r) || pg_catalog.jsonb_build_object(
        'canManage', visible.manageable,
        'versions', case when visible.manageable then coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(v) order by v.version desc) from public.chapter_record_versions v where v.record_id = r.id and (v.record_type <> 'member_contact' or private.can_read_chapter_contact_record(v.chapter_id)) and (v.record_type <> 'member_contact' or coalesce((((select private.chapter_records_scope_memo('broad-staff')) ->> v.chapter_id))::boolean, (private.member_has_chapter_role(v.chapter_id, array['steward','coordinator','advisor','admin','vp']) or private.chapter_organization_role_allowed(v.chapter_id, array['steward','coordinator','advisor','admin','vp']))) or (v.access_scope_captured and private.chapter_member_contact_container_allowed(v.chapter_id, v.access_unit_id, v.access_committee_id)))), '[]'::jsonb) else '[]'::jsonb end,
        'attendance', case when visible.manageable then coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', a.user_id, 'status', a.attendance_status) order by a.full_name) from attendance_rows a join allowed_members m using (user_id) where a.record_id = r.id), '[]'::jsonb) else '[]'::jsonb end,
        'dispatch', case when visible.manageable then coalesce((select pg_catalog.jsonb_build_object('delivered', pg_catalog.count(*) filter (where d.status = 'delivered'), 'failed', pg_catalog.count(*) filter (where d.status = 'failed')) from public.meeting_minutes_dispatches d where d.record_id = r.id and d.version = r.version), pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0)) else pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0) end
      ) order by r.pinned_at desc nulls last, r.occurred_at desc, r.id)
      from visible_records visible
      cross join lateral (select (visible.r).*) r
    ), '[]'::jsonb),
    'contacts', case when private.can_read_chapter_contact_record(ctx.chapter_id) then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('subjectName', p.full_name) || private.contact_entry_json(l) order by l.occurred_at desc, l.id)
      from public.chapter_contact_log l
      left join public.member_profiles p on p.id = l.subject_user_id
      where l.organization_id = ctx.organization_id and l.chapter_id = ctx.chapter_id and l.archived_at is null and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
    ), '[]'::jsonb) else '[]'::jsonb end,
    'roster', case when ctx.staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', p.id, 'name', p.full_name) order by p.full_name)
      from roster_rows p
      join allowed_members m on m.user_id = p.id
    ), '[]'::jsonb) else '[]'::jsonb end,
    'exportRuns', case when private.has_organization_role(ctx.organization_id, array['admin','vp']) then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(e) order by e.created_at desc)
      from (select * from public.organization_data_export_runs where organization_id = ctx.organization_id order by created_at desc limit 20) e
    ), '[]'::jsonb) else '[]'::jsonb end
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_archived_chapter_contacts(p_expected_chapter text, p_expected_organization uuid, p_offset integer DEFAULT 0, p_limit integer DEFAULT 26)
 RETURNS TABLE(kind text, id uuid, record_type text, contact_kind text, channel text, title text, body text, outcome text, occurred_at timestamp with time zone, follow_up_at timestamp with time zone, subject_name text, visibility text, pinned_at timestamp with time zone, gap_note text, version integer, access_unit_id uuid, access_committee_id uuid, archived_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  ctx record;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(false);
  if (p_expected_chapter, p_expected_organization) is distinct from (ctx.chapter_id, ctx.organization_id) then
    raise exception 'chapter context changed' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit < 1 or p_limit > 101 then
    raise exception 'invalid archive page' using errcode = '22023';
  end if;
  -- Both kinds need the chapter's contact-record reader, as both writes do.
  if not private.can_read_chapter_contact_record(ctx.chapter_id) then
    return;
  end if;

  return query
    -- Plain rows, so PostgREST returns each entry as its own object.
    select archived.kind, archived.id, archived.record_type, archived.contact_kind,
      archived.channel, archived.title, archived.body, archived.outcome,
      archived.occurred_at, archived.follow_up_at, archived.subject_name,
      archived.visibility, archived.pinned_at, archived.gap_note, archived.version,
      archived.access_unit_id, archived.access_committee_id, archived.archived_at
    from (
      select 'contact'::text as kind, l.id::uuid as id, null::text as record_type,
        l.contact_kind::text as contact_kind, l.channel::text as channel,
        -- #16131: no title and no body means the entry's text is withheld.
        (entry.v ->> 'purpose')::text as title, (entry.v ->> 'summary')::text as body, (entry.v ->> 'outcome')::text as outcome,
        l.occurred_at::timestamptz as occurred_at, l.follow_up_at::timestamptz as follow_up_at,
        case when entry.v ? 'subjectName' then null else p.full_name end::text as subject_name, null::text as visibility,
        null::timestamptz as pinned_at, null::text as gap_note, null::integer as version,
        null::uuid as access_unit_id, null::uuid as access_committee_id,
        l.archived_at::timestamptz as archived_at
      from public.chapter_contact_log l
      cross join lateral (select private.contact_entry_json(l) as v) entry
      left join public.member_profiles p on p.id = l.subject_user_id
      where l.organization_id = ctx.organization_id and l.chapter_id = ctx.chapter_id
        and l.archived_at is not null
        -- The restore runs under institutional_context(true): a contact
        -- reader without the chapter staff grant or records office is not
        -- shown entries it could not restore.
        and ctx.staff
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
      union all
      select 'record'::text, r.id::uuid, r.record_type::text, null::text, null::text,
        r.title::text, r.body::text, null::text, r.occurred_at::timestamptz,
        null::timestamptz, null::text, r.visibility::text, r.pinned_at::timestamptz,
        r.gap_note::text, r.version::integer, r.access_unit_id::uuid,
        r.access_committee_id::uuid, r.archived_at::timestamptz
      from public.chapter_records r
      where r.chapter_id = ctx.chapter_id
        and r.record_type in ('management_contact', 'member_contact')
        and r.archived_at is not null
        and private.chapter_record_manageable(r.chapter_id, r.access_unit_id, r.access_committee_id)
        and (r.record_type <> 'member_contact'
          or private.member_has_chapter_role(r.chapter_id, array['steward','coordinator','advisor','admin','vp'])
          or private.chapter_organization_role_allowed(r.chapter_id, array['steward','coordinator','advisor','admin','vp'])
          or private.chapter_member_contact_container_allowed(r.chapter_id, r.access_unit_id, r.access_committee_id))
    ) archived
    order by archived.archived_at desc, archived.id desc
    offset p_offset limit p_limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_member_contact_log(p_member_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := auth.uid();
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
begin
  perform private.member_pin_require_full_session();
  if caller is null or org is null or not coalesce(private.mfa_satisfied(), false) then
    raise exception 'contact access required' using errcode = '42501';
  end if;
  -- The member's own history reads empty: they are never one of its readers.
  if p_member_id is null or p_member_id = caller then
    return pg_catalog.jsonb_build_object('canLog', false, 'contacts', '[]'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object(
    -- Whether a new entry for this member may be saved in the caller's current
    -- chapter, as public.save_chapter_contact_log would decide it.
    'canLog', chapter is not null
      and coalesce(private.member_has_chapter_staff_grant(chapter, array['steward','coordinator','advisor','admin','vp'])
        or private.chapter_office_role_present(chapter, 'records'), false)
      and coalesce(private.chapter_contact_entry_allowed(chapter, p_member_id, null), false)
      and exists (select 1 from public.member_chapter_memberships cm
        where cm.chapter_id = chapter and cm.user_id = p_member_id and cm.status = 'active'),
    'contacts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', l.id, 'chapterId', l.chapter_id, 'occurredAt', l.occurred_at, 'channel', l.channel,
        'purpose', entry.v ->> 'purpose', 'summary', entry.v ->> 'summary', 'outcome', entry.v ->> 'outcome', 'followUpAt', l.follow_up_at,
        'textWithheld', coalesce((entry.v ->> 'textWithheld')::boolean, false),
        -- A withheld entry of a restricted or hidden-identity case does not say which case it is.
        'caseId', case when not entry.v ? 'subjectName' then l.case_id end,
        'caseReference', case when not entry.v ? 'subjectName' then c.reference end,
        -- #14793: the linked workplace issue, only to a reader of that issue.
        'workplaceIssueId', issue.id, 'workplaceIssueTitle', issue.title,
        'byYou', l.created_by = caller, 'authorName', a.full_name
      ) order by l.occurred_at desc, l.id)
      from public.chapter_contact_log l
      cross join lateral (select private.contact_entry_json(l) as v) entry
      left join public.member_profiles a on a.id = l.created_by
      left join public.member_cases c on c.id = l.case_id
      left join public.member_intake_reports issue on issue.id = l.workplace_issue_id
        and issue.chapter_id = chapter
        and public.member_has_role(array['steward','coordinator'])
        and private.intake_report_in_caller_scope(issue.reporter_id, issue.chapter_id)
      where l.subject_user_id = p_member_id
        and l.organization_id = org
        and l.archived_at is null
        and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
    ), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_chapter_contact_log(p_contact_id uuid, p_contact_kind text, p_channel text, p_purpose text, p_summary text, p_outcome text, p_occurred_at timestamp with time zone, p_follow_up_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_subject_user_id uuid DEFAULT NULL::uuid, p_case_id uuid DEFAULT NULL::uuid, p_task_id uuid DEFAULT NULL::uuid, p_archive boolean DEFAULT false, p_workplace_issue_id uuid DEFAULT NULL::uuid, p_expected jsonb DEFAULT NULL::jsonb)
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
     or p_occurred_at is null or (p_follow_up_at is not null and p_follow_up_at < p_occurred_at) then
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
        archived_at = case when p_archive then pg_catalog.now() else null end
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

CREATE OR REPLACE FUNCTION public.restore_chapter_contact_log(p_contact_id uuid, p_expected_chapter text, p_expected_organization uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ctx record;
  pre public.chapter_contact_log%rowtype;
  saved public.chapter_contact_log%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(true);
  if (p_expected_chapter, p_expected_organization) is distinct from (ctx.chapter_id, ctx.organization_id) then
    raise exception 'chapter context changed' using errcode = '42501';
  end if;
  if not private.can_read_chapter_contact_record(ctx.chapter_id) then
    raise exception 'contact access required' using errcode = '42501';
  end if;

  select * into pre
  from public.chapter_contact_log l
  where l.id = p_contact_id
    and l.organization_id = ctx.organization_id
    and l.chapter_id = ctx.chapter_id
    and private.chapter_contact_entry_allowed(l.chapter_id, l.subject_user_id, l.case_id)
  for update;
  if pre.id is null then
    raise exception 'contact log not found' using errcode = 'P0002';
  end if;
  if pre.archived_at is null then
    raise exception 'contact log is not archived' using errcode = 'PT409';
  end if;

  update public.chapter_contact_log l set
    archived_at = null,
    updated_by = ctx.caller_id,
    updated_at = pg_catalog.now()
  where l.id = pre.id
  returning * into saved;

  -- The same history an unarchiving save_chapter_contact_log writes: the
  -- state before the change as the next version, then the audit action.
  insert into public.chapter_contact_log_versions (
    contact_id, chapter_id, version, subject_user_id, contact_kind, channel, purpose, summary,
    outcome, occurred_at, follow_up_at, case_id, task_id, archived_at, changed_by, changed_at,
    workplace_issue_id
  ) values (
    pre.id, pre.chapter_id,
    (select coalesce(max(v.version), 0) + 1 from public.chapter_contact_log_versions v where v.contact_id = pre.id),
    pre.subject_user_id, pre.contact_kind, pre.channel, pre.purpose, pre.summary, pre.outcome,
    pre.occurred_at, pre.follow_up_at, pre.case_id, pre.task_id, pre.archived_at,
    ctx.caller_id, pg_catalog.now(), pre.workplace_issue_id
  );
  insert into private.chapter_contact_log_audit (contact_id, actor_id, action, created_at)
  values (saved.id, ctx.caller_id, 'unarchived', pg_catalog.now());

  return private.contact_entry_json(saved);
end;
$function$;

CREATE OR REPLACE FUNCTION public.request_filtered_organization_export(p_domains text[], p_format text DEFAULT 'csv'::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  ctx record;
  clean_domains text[];
  rows jsonb;
  total integer;
  receipt uuid;
  expires timestamptz := pg_catalog.now() + interval '15 minutes';
  prior public.organization_data_export_runs%rowtype;
  recent_requests integer;
begin
  select * into ctx from private.institutional_context(true);
  if not private.organization_is_union(ctx.organization_id) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  if not private.has_organization_role(ctx.organization_id, array['admin','vp']) then
    raise exception 'organization export role required' using errcode = '42501';
  end if;
  delete from public.organization_data_export_runs
  where organization_id = ctx.organization_id and expires_at <= pg_catalog.now();
  select pg_catalog.array_agg(domain order by domain) into clean_domains
  from (
    select distinct pg_catalog.btrim(value) as domain
    from pg_catalog.unnest(coalesce(p_domains, '{}'::text[])) value
  ) selected
  where domain = any(array['members','cases','tasks','minutes','timeline','contacts']::text[]);
  if p_format not in ('csv','json','xlsx')
     or (p_format = 'xlsx' and not private.organization_feature_enabled(ctx.organization_id, 'features.analytics.filtered_export_xlsx'))
     or pg_catalog.cardinality(clean_domains) not between 1 and 6
     or pg_catalog.cardinality(clean_domains) <> pg_catalog.cardinality(p_domains)
     or (p_from is not null and p_to is not null and p_from > p_to) then
    raise exception 'invalid export request' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('filtered-export:' || ctx.organization_id::text, 509)
  );
  if p_idempotency_key is not null then
    select * into prior from public.organization_data_export_runs r
    where r.organization_id = ctx.organization_id and r.requested_by = ctx.caller_id
      and r.idempotency_key = p_idempotency_key and r.expires_at > pg_catalog.now();
    -- A pre-release receipt must not bypass the INSERT trigger by
    -- recomputing today's rows with yesterday's idempotency key.
    if prior.id is not null and private.two_person_rule_on(ctx.organization_id) then
      raise exception 'second admin approval required' using errcode = '42501', hint = 'admin-approval-required';
    end if;
    if prior.id is not null and (
      prior.format <> p_format or prior.domains <> clean_domains
      or prior.filters <> pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('from', p_from, 'to', p_to))
    ) then
      raise exception 'invalid export request' using errcode = '22023';
    end if;
  end if;
  if prior.id is null then
    select pg_catalog.count(*)::integer into recent_requests
    from public.organization_audit_events e
    where e.organization_id = ctx.organization_id
      and e.event_type = 'organization_export_completed'
      and e.metadata->>'exportType' = 'filtered'
      and e.created_at > pg_catalog.now() - interval '1 hour';
    -- 30 filtered export requests per organization per rolling hour.
    if recent_requests >= 30 then
      raise exception 'export request limit reached: 30 per hour' using errcode = '54000';
    end if;
  end if;

  with export_rows as (
    select 'members'::text as domain, p.created_at as occurred_at,
      pg_catalog.jsonb_build_object(
        'memberId', p.id, 'name', p.full_name, 'memberSince', p.member_since,
        'chapterId', membership.chapter_id
      ) as values
    from public.member_profiles p
    join lateral (
      select cm.chapter_id
      from public.member_chapter_memberships cm
      join public.chapters c on c.id = cm.chapter_id
      where cm.user_id = p.id and cm.status = 'active' and c.organization_id = ctx.organization_id
      order by cm.chapter_id
      limit 1
    ) membership on true
    where 'members' = any(clean_domains)
    union all
    -- A case belongs to its own organization and chapter, never to the
    -- member's current profile placement. Restricted cases are exported only
    -- when the exporter may read them under the casework access rule.
    select 'cases', c.updated_at,
      pg_catalog.jsonb_build_object(
        'caseId', c.id, 'reference', c.reference,
        -- #16131: a restricted case or one with a hidden identity leaves with its
        -- reference and the neutral row line, never its title, status,
        -- deadline or member.
        'title', case when private.case_leaves_neutral(c.id) then private.case_row_line(c.organization_id, c.case_type, c.step) else c.title end,
        'type', c.case_type, 'step', c.step,
        'status', case when not private.case_leaves_neutral(c.id) then c.status end,
        'deadline', case when not private.case_leaves_neutral(c.id) then c.deadline end,
        'memberId', case when not private.case_leaves_neutral(c.id) then c.user_id end,
        'chapterId', c.chapter_id
      )
    from public.member_cases c
    where 'cases' = any(clean_domains) and c.organization_id = ctx.organization_id
      and (not c.is_restricted or private.casework_staff_can_access(c.id))
    union all
    select 'tasks', t.updated_at,
      pg_catalog.jsonb_build_object(
        'taskId', t.id, 'title', t.title, 'status', t.status, 'priority', t.priority,
        'workstream', t.workstream, 'dueDate', t.due_date, 'progress', t.progress,
        'blocked', t.blocked, 'chapterId', t.chapter_id
      )
    from public.chapter_tasks t join public.chapters ch on ch.id = t.chapter_id
    where 'tasks' = any(clean_domains) and ch.organization_id = ctx.organization_id
      and t.deleted_at is null
    union all
    select 'minutes', r.occurred_at,
      pg_catalog.jsonb_build_object(
        'recordId', r.id, 'title', r.title, 'occurredAt', r.occurred_at,
        'status', r.lifecycle_status, 'visibility', r.visibility, 'version', r.version,
        'chapterId', r.chapter_id
      )
    from public.chapter_records r join public.chapters ch on ch.id = r.chapter_id
    where 'minutes' = any(clean_domains) and ch.organization_id = ctx.organization_id
      and r.record_type = 'minutes' and r.archived_at is null
    union all
    select 'timeline', r.occurred_at,
      pg_catalog.jsonb_build_object(
        'recordId', r.id, 'type', r.record_type, 'title', r.title, 'body', r.body,
        'occurredAt', r.occurred_at, 'status', r.lifecycle_status,
        'visibility', r.visibility, 'version', r.version, 'pinned', r.pinned_at is not null,
        'gapNote', r.gap_note, 'chapterId', r.chapter_id
      )
    from public.chapter_records r join public.chapters ch on ch.id = r.chapter_id
    where 'timeline' = any(clean_domains) and ch.organization_id = ctx.organization_id
      and r.record_type in ('decision','milestone') and r.archived_at is null
    union all
    select 'contacts', l.occurred_at,
      pg_catalog.jsonb_build_object(
        'contactId', l.id, 'kind', l.contact_kind, 'channel', l.channel,
        -- Words tied to a case ask who can open it; those of a restricted or
        -- hidden-identity case never leave, nor whom they are about.
        'purpose', case when shown.words then l.purpose end, 'summary', case when shown.words then l.summary end,
        'outcome', case when shown.words then l.outcome end,
        'occurredAt', l.occurred_at, 'followUpAt', l.follow_up_at,
        'subjectMemberId', case when not shown.neutral then l.subject_user_id end, 'caseId', l.case_id, 'taskId', l.task_id,
        'chapterId', l.chapter_id
      )
    from public.chapter_contact_log l
    cross join lateral (select coalesce(private.case_leaves_neutral(l.case_id), false) as neutral) about
    cross join lateral (select about.neutral, l.case_id is null or (not about.neutral and private.case_words_open(l.case_id)) as words) shown
    where 'contacts' = any(clean_domains) and l.organization_id = ctx.organization_id and l.archived_at is null
  ), bounded as (
    select * from export_rows
    where (p_from is null or occurred_at >= p_from)
      and (p_to is null or occurred_at <= p_to)
    order by occurred_at desc, domain, values::text
    limit 10001
  )
  select pg_catalog.count(*)::integer,
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('domain', domain, 'occurredAt', occurred_at, 'values', values) order by occurred_at desc, domain), '[]'::jsonb)
  into total, rows from bounded;

  if total > 10000 then
    raise exception 'export exceeds 10000 rows; narrow the date range or domains' using errcode = '54000';
  end if;

  if prior.id is not null then
    receipt := prior.id;
    expires := prior.expires_at;
  else
  insert into public.organization_data_export_runs (
    organization_id, requested_by, format, domains, filters, row_count, expires_at, idempotency_key
  ) values (
    ctx.organization_id, ctx.caller_id, p_format, clean_domains,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('from', p_from, 'to', p_to)),
    total, expires, p_idempotency_key
  ) returning id into receipt;

  perform private.mi1_w2_write_audit(
    ctx.organization_id,
    'organization_export_completed',
    pg_catalog.jsonb_build_object(
      'exportType', 'filtered',
      'exportFormat', p_format,
      'rowCount', total,
      'status', 'completed'
    )
  );
  end if;

  return pg_catalog.jsonb_build_object(
    'receiptId', receipt, 'format', p_format, 'domains', clean_domains,
    'rowCount', total, 'expiresAt', expires, 'rows', rows
  );
end;
end;
$function$;

-- Refresh only the reviewed hashes of what is changed here, and enter the five
-- helpers a reviewed function now reaches for the first time. They only read.
insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind='function' and table_name='' and schema_name in ('public','private')
  and pg_catalog.split_part(object_name,'(',1) in (
    'case_signals_staff_organization',
    'case_words_open',
    'casework_acknowledge_alert',
    'casework_add_management_addendum',
    'casework_advance_step',
    'casework_apply_macro',
    'casework_bulk_update_cases',
    'casework_create_alert',
    'casework_create_deadline',
    'casework_decide_deadline_extension',
    'casework_flag_retaliation_incident',
    'casework_history_versions',
    'casework_information_request_json',
    'casework_link_cases',
    'casework_log_information_request',
    'casework_log_management_behavior',
    'casework_record_case_export',
    'casework_record_information_response',
    'casework_rename_case',
    'casework_request_deadline_extension',
    'casework_retaliation_flag_json',
    'casework_review_retaliation_flag',
    'casework_review_retaliation_pattern',
    'casework_scan_retaliation_patterns',
    'casework_score_case',
    'casework_set_checklist_item',
    'casework_set_deadline_status',
    'casework_sync_case_filing_deadlines',
    'casework_withdraw_information_request',
    'chapter_case_readable',
    'chapter_grievance_steward_scope',
    'engagement_user_in_organization',
    'get_case_queue_next_actions',
    'get_compass_nudges',
    'get_institutional_records_workspace',
    'list_archived_chapter_contacts',
    'list_case_steward_emails',
    'list_member_contact_log',
    'list_steward_email_intakes',
    'member_case_row_visible',
    'request_filtered_organization_export',
    'restore_chapter_contact_log',
    'save_chapter_contact_log',
    'sensitive_pattern_source')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
do $inventory$
begin
  if exists(select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;

-- The row rules of twelve tables, last, so that their locks are held briefly. The
-- inventory above does not cover row rules, and nothing before this line locks a
-- table. All twelve are taken together, in short tries; when they stay busy the
-- whole file is undone.
do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  loop
    begin
      lock table public.casework_retaliation_reports,
        public.casework_management_entries,
        public.casework_management_addenda,
        public.casework_information_requests,
        public.casework_information_request_files,
        public.casework_alerts,
        public.casework_alert_acknowledgements,
        public.casework_deadline_extensions,
        public.casework_entity_links,
        public.chapter_contact_log_versions,
        public.coordinator_case_audit,
        public.casework_retaliation_patterns
        in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available or deadlock_detected then
      if pg_catalog.clock_timestamp() >= give_up then
        raise exception 'the tables stayed busy for 8 seconds; nothing was changed, apply the file again' using errcode = 'UGLK1';
      end if;
    end;
    perform pg_catalog.pg_sleep(0.02 + 0.08 * pg_catalog.random());
  end loop;
end;
$lock$;

alter policy casework_information_requests_select on public.casework_information_requests using (
  (private.casework_can_read(case_id) OR private.casework_staff_can_read(case_id)) AND private.case_words_open(case_id)
);
comment on policy casework_information_requests_select on public.casework_information_requests is '#16131: words written about a case are read by who may read the case and can open its window.';
alter policy casework_information_request_files_select on public.casework_information_request_files using (
  (private.casework_can_read(case_id) OR private.casework_staff_can_read(case_id)) AND private.case_words_open(case_id)
);
comment on policy casework_information_request_files_select on public.casework_information_request_files is '#16131: words written about a case are read by who may read the case and can open its window.';
alter policy casework_alerts_read on public.casework_alerts using (
  private.casework_staff_can_read(case_id) AND private.case_words_open(case_id)
);
comment on policy casework_alerts_read on public.casework_alerts is '#16131: words written about a case are read by who may read the case and can open its window.';
alter policy casework_alert_acknowledgements_read on public.casework_alert_acknowledgements using (
  (EXISTS ( SELECT 1
   FROM public.casework_alerts a
  WHERE ((a.id = casework_alert_acknowledgements.alert_id) AND (a.organization_id = casework_alert_acknowledgements.organization_id) AND private.casework_staff_can_read(a.case_id) AND private.case_words_open(a.case_id))))
);
comment on policy casework_alert_acknowledgements_read on public.casework_alert_acknowledgements is '#16131: words written about a case are read by who may read the case and can open its window.';
alter policy casework_deadline_extensions_read on public.casework_deadline_extensions using (
  ((EXISTS ( SELECT 1
   FROM public.casework_deadlines d
  WHERE ((d.id = casework_deadline_extensions.deadline_id) AND (d.organization_id = casework_deadline_extensions.organization_id) AND private.casework_can_read(d.case_id) AND private.case_words_open(d.case_id)))) OR ((deadline_id IS NULL) AND private.account_lifecycle_retained_case_scope_allows('deadline_extension'::text, (id)::text, NULL::text)))
);
comment on policy casework_deadline_extensions_read on public.casework_deadline_extensions is '#16131: words written about a case are read by who may read the case and can open its window.';
alter policy casework_entity_links_read on public.casework_entity_links using (
  (private.casework_staff_can_read(source_case_id) AND ((target_case_id IS NULL) OR private.casework_staff_can_read(target_case_id))) AND private.case_words_open(source_case_id) AND ((target_case_id IS NULL) OR private.case_words_open(target_case_id))
);
comment on policy casework_entity_links_read on public.casework_entity_links is '#16131: words written about a case are read by who may read the case and can open its window.';
alter policy chapter_contact_log_versions_staff_read on public.chapter_contact_log_versions using (
  private.chapter_contact_entry_allowed(chapter_id, subject_user_id, case_id) AND private.contact_version_open(contact_id, case_id)
);
comment on policy chapter_contact_log_versions_staff_read on public.chapter_contact_log_versions is '#16131: a saved version of a contact log entry tied to a case is read by who may read the entry and can open the case.';
alter policy coordinator_case_audit_select_coordinator on public.coordinator_case_audit using (
  ((private.coordinator_covers_case_id(case_id) AND (EXISTS ( SELECT 1
   FROM public.member_cases c
  WHERE (c.id = coordinator_case_audit.case_id)))) OR ((action = 'case_updated'::text) AND (before_value ? 'articles'::text) AND (after_value ? 'articles'::text) AND ((before_value -> 'articles'::text) IS DISTINCT FROM (after_value -> 'articles'::text)) AND (NOT ((before_value - 'articles'::text) IS DISTINCT FROM (after_value - 'articles'::text))) AND private.casework_staff_can_access(case_id) AND private.case_words_open(case_id)))
);
comment on policy coordinator_case_audit_select_coordinator on public.coordinator_case_audit is 'The coordinator of that case (private.coordinator_covers_case_id, #15854) reads its change trail while the case row is visible to them. An article-only change is read by who can open the case (#16131): the reason beside it is typed. Restrictive MFA still applies.';
alter policy casework_retaliation_reports_read on public.casework_retaliation_reports using (
  ((reporter_user_id = ( SELECT auth.uid() AS uid)) OR (private.member_has_chapter_staff_grant(chapter_id, ARRAY['steward'::text, 'coordinator'::text, 'advisor'::text, 'admin'::text, 'vp'::text]) AND (((case_id IS NOT NULL) AND private.casework_staff_can_read(case_id) AND private.case_words_open(case_id)) OR ((case_id IS NULL) AND COALESCE(private.account_lifecycle_retained_case_scope_allows('retaliation_report'::text, (id)::text, chapter_id), (private.member_has_chapter_role(chapter_id,array['steward','coordinator','advisor','admin','vp']) or private.chapter_staff_member_allowed(chapter_id, reporter_user_id, array['steward','coordinator','advisor','admin','vp'])))))))
);
comment on policy casework_retaliation_reports_read on public.casework_retaliation_reports is '#16131: words written about a case are read by staff who may read the case and can open its window; rows without a case keep their former rule.';
alter policy casework_management_entries_staff on public.casework_management_entries using (
  (private.member_has_chapter_staff_grant(chapter_id, ARRAY['steward'::text, 'coordinator'::text, 'advisor'::text, 'admin'::text, 'vp'::text]) AND (((case_id IS NOT NULL) AND private.casework_staff_can_read(case_id) AND private.case_words_open(case_id)) OR ((case_id IS NULL) AND COALESCE(private.account_lifecycle_retained_case_scope_allows('management_entry'::text, (id)::text, chapter_id), true))))
);
comment on policy casework_management_entries_staff on public.casework_management_entries is '#16131: words written about a case are read by staff who may read the case and can open its window; rows without a case keep their former rule.';
alter policy casework_management_addenda_staff on public.casework_management_addenda using (
  (EXISTS ( SELECT 1
   from public.casework_management_entries entry
  WHERE ((entry.id = casework_management_addenda.entry_id) AND (entry.organization_id = casework_management_addenda.organization_id) AND private.member_has_chapter_staff_grant(entry.chapter_id, ARRAY['steward'::text, 'coordinator'::text, 'advisor'::text, 'admin'::text, 'vp'::text]) AND (((entry.case_id IS NOT NULL) AND private.casework_staff_can_read(entry.case_id) AND private.case_words_open(entry.case_id)) OR ((entry.case_id IS NULL) AND COALESCE(private.account_lifecycle_retained_case_scope_allows('management_entry'::text, (entry.id)::text, entry.chapter_id), true))))))
);
comment on policy casework_management_addenda_staff on public.casework_management_addenda is '#16131: words written about a case are read by staff who may read the case and can open its window; rows without a case keep their former rule.';
alter policy casework_retaliation_patterns_staff on public.casework_retaliation_patterns using (
  ((chapter_id is not null and private.member_has_chapter_role(chapter_id, array['coordinator','advisor','admin','vp'])) or private.has_organization_role(organization_id, array['coordinator','advisor','admin','vp']))
  and private.retaliation_pattern_open(id)
);
comment on policy casework_retaliation_patterns_staff on public.casework_retaliation_patterns is '#16131: every report in the pattern must be readable to the caller; the role alone is not enough.';

notify pgrst, 'reload schema';
commit;
