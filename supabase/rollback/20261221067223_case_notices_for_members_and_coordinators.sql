-- #15867, #15900 rollback: restore the functions as they were and remove the
-- notice functions and their texts. Notices already sent stay readable.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('private.steward_add_case_note_once(uuid,text,date)', 'c78d66b40bce1992ffeeda5e54a45b36'),
    ('private.coordinator_add_case_note_once(uuid,text)', '3d01204156649b4e47b9226818bf4012'),
    ('public.casework_add_case_note(uuid,text,uuid[])', '9a48b4f24fec1b15307c80a6c4b0bc0f'),
    ('public.casework_advance_step(uuid,text,text,text,uuid)', 'eae835664fecfa9388fb697ed91ee708'),
    ('public.casework_bulk_update_cases(uuid[],text,text,text,uuid)', 'd3e1bb68b856696054dd9a4889551966'),
    ('public.casework_take_back_step(uuid,uuid,text)', '8f89244b7a9fda962e0fafeeabceb460'),
    ('public.casework_apply_macro(uuid,uuid[],uuid)', 'b05281367b75e5998a245c4a2d628cd9'),
    ('public.initiate_member_handoff(uuid,uuid,text,uuid)', '602576152d7a0eb2936a2da20c54a15e'),
    ('private.mi1_w2_resolve_handoff(uuid,text)', '6e4e0994a6a42f546a147598b9a082eb'),
    ('private.merge_case_member_notices(uuid)', 'da0fa8447e2bcee663c01df916a68487'),
    ('private.notify_case_member(uuid,text)', '73f8b384126217eb56821801c9192e30'),
    ('private.notify_member_handoff(uuid)', '882635a8ba8b67dc89419bbca6ebdad2'),
    ('public.create_member_case(text,date,text,text)', 'e5bd0f60ddad18065b13979ab09a0d15'),
    ('private.notify_case_opened(uuid)', '49639d61f8205f79f00ea9f381f94263'),
    ('private.notify_new_case(uuid)', '7ea6859faa382c0c15e50d39bfefb692'),
    ('private.notify_new_case_reader(uuid,public.member_cases,text)', 'd0f23c7fa6d1fc8d2a54593596c7f1ea')
  ) v(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(reviewed.signature)) is distinct from reviewed.digest then
      raise exception 'unreviewed successor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

create or replace function private.steward_add_case_note_once(p_case_id uuid, p_body text, p_occurred_on date)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid;
  v_case public.member_cases%rowtype;
  v_body text;
  v_today date;
  v_on date;
  v_inserted public.member_case_updates%rowtype;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[p_case_id]);
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied()
     or not public.member_has_role(array['steward']) then
    raise exception 'steward role and MFA required' using errcode = '42501';
  end if;
  select c.* into v_case from public.member_cases c where c.id = p_case_id for update;
  -- Only the case's own steward, and only while they still hold staff
  -- authority in the case's own chapter and organization
  -- (private.casework_staff_can_access): a steward whose membership there was
  -- revoked keeps the assignment row but not the case. Any other case
  -- collapses to one refusal.
  if not found or v_case.steward_user_id is distinct from caller
     or not private.casework_staff_can_access(v_case.id) then
    raise exception 'case not found or not yours' using errcode = '42501';
  end if;
  v_body := pg_catalog.btrim(coalesce(p_body, ''));
  if pg_catalog.char_length(v_body) not between 1 and 4000 then
    raise exception 'note must be 1-4000 characters' using errcode = '22023';
  end if;
  -- Today on the case's own zone; the session's current_date is the UTC day.
  v_today := private.local_day(v_case.time_zone, pg_catalog.now());
  v_on := coalesce(p_occurred_on, v_today);
  if v_on < v_today - 3650 or v_on > v_today + 1 then
    raise exception 'note date out of range' using errcode = '22023';
  end if;

  insert into public.member_case_updates(case_id, user_id, body, occurred_on)
  values (v_case.id, v_case.user_id, v_body, v_on)
  returning * into v_inserted;

  insert into public.casework_audit_events(
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, caller,
    'note_added', 'case_update', v_inserted.id,
    pg_catalog.jsonb_build_object('occurredOn', v_on, 'by', 'steward'));

  perform private.learning_journal_append('case_note_add', 'public.member_case_updates', v_inserted.id::text, null,
    private.learning_fingerprint(private.learning_case_note_state(v_inserted.id)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'id', v_inserted.id, 'caseId', v_inserted.case_id, 'body', v_inserted.body,
    'occurredOn', v_inserted.occurred_on, 'createdAt', v_inserted.created_at);
end;
end;
$function$;
revoke all on function private.steward_add_case_note_once(uuid,text,date) from public, anon, authenticated, service_role;

create or replace function private.coordinator_add_case_note_once(p_case_id uuid, p_body text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare c public.member_cases%rowtype; clean_body text := btrim(coalesce(p_body,'')); inserted public.member_case_updates%rowtype;
begin
  c := private.coordinator_case_for_update(p_case_id);
  if char_length(clean_body) not between 1 and 4000 then raise exception 'note must be 1-4000 characters' using errcode = '22023'; end if;
  insert into public.member_case_updates(case_id,user_id,body) values(c.id,c.user_id,clean_body) returning * into inserted;
  insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,after_value)
  values(c.id,c.user_id,(select auth.uid()),'note_added',jsonb_build_object('updateId',inserted.id,'body',inserted.body));
  perform private.learning_journal_append('case_note_add', 'public.member_case_updates', inserted.id::text, null,
    private.learning_fingerprint(private.learning_case_note_state(inserted.id)), null, '{}'::jsonb);
  return jsonb_build_object('id',inserted.id,'caseId',inserted.case_id,'body',inserted.body,'createdAt',inserted.created_at);
end;
end;
$function$;
revoke all on function private.coordinator_add_case_note_once(uuid,text) from public, anon, authenticated, service_role;

create or replace function public.casework_add_case_note(p_case_id uuid, p_body text, p_mention_ids uuid[] default '{}'::uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_case public.member_cases%rowtype;
  v_chapter text;
  v_body text;
  v_mentions uuid[];
  v_mention_count integer;
  v_inserted public.member_case_updates%rowtype;
  v_actor text;
  v_recipient uuid;
begin
  -- Case graph gate first, before any declaration initializer, authorization
  -- read or row acquisition: this routine writes member_case_updates and
  -- member_notifications, both of which sit inside the account/case graph.
  perform private.lock_case_graph(array[(select auth.uid())], array[p_case_id]);
  v_body := pg_catalog.btrim(coalesce(p_body, ''));
  v_case := private.coordinator_case_for_update(p_case_id);
  if pg_catalog.char_length(v_body) not between 1 and 4000 then
    raise exception 'note must be 1-4000 characters' using errcode = '22023';
  end if;

  -- Self-mentions are dropped rather than rejected: a coordinator typing their
  -- own name is not an error, it is just not a notification.
  select pg_catalog.array_agg(distinct candidate.id) into v_mentions
  from pg_catalog.unnest(coalesce(p_mention_ids, '{}'::uuid[])) as candidate(id)
  where candidate.id is not null and candidate.id <> (select auth.uid());
  v_mentions := coalesce(v_mentions, '{}'::uuid[]);
  v_mention_count := coalesce(pg_catalog.array_length(v_mentions, 1), 0);
  if v_mention_count > 10 then
    raise exception 'a note mentions at most 10 people' using errcode = '22023';
  end if;

  -- #8311: the case's own stored chapter, never its owner's selected one.
  v_chapter := v_case.chapter_id;
  if exists (
    select 1
    from pg_catalog.unnest(v_mentions) as mention(id)
    where not exists (
      select 1
      where private.chapter_staff_roles(mention.id, v_chapter) && array['steward', 'coordinator']
        and private.case_note_mention_scope_and_identity_allowed(mention.id, v_case)
    )
  ) then
    raise exception 'mentioned person is outside the case chapter' using errcode = '23514';
  end if;

  insert into public.member_case_updates(case_id, user_id, body, mentioned_user_ids)
  values (v_case.id, v_case.user_id, v_body, v_mentions)
  returning * into v_inserted;

  insert into public.coordinator_case_audit(case_id, user_id, actor_id, action, after_value)
  values (v_case.id, v_case.user_id, (select auth.uid()), 'note_added',
    pg_catalog.jsonb_build_object('updateId', v_inserted.id, 'body', v_inserted.body, 'mentionCount', v_mention_count));

  insert into public.casework_audit_events(
    organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
    'note_added', 'case_update', v_inserted.id,
    pg_catalog.jsonb_build_object('mentionCount', v_mention_count));

  if v_mention_count > 0 then
    select coalesce(p.full_name, 'A staff member') into v_actor
    from public.member_profiles p where p.id = (select auth.uid());
    foreach v_recipient in array v_mentions loop
      perform private.notify_member(v_recipient, 'case.note.mention',
        pg_catalog.jsonb_build_object('name', coalesce(v_actor, 'A staff member')), 'cases');
    end loop;
    insert into public.casework_audit_events(
      organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()),
      'note_mentioned', 'case_update', v_inserted.id,
      pg_catalog.jsonb_build_object('mentionCount', v_mention_count));
  end if;

  perform private.learning_journal_append('case_note_add', 'public.member_case_updates', v_inserted.id::text, null,
    private.learning_fingerprint(private.learning_case_note_state(v_inserted.id)), null, '{}'::jsonb);
  return pg_catalog.jsonb_build_object(
    'id', v_inserted.id, 'caseId', v_inserted.case_id, 'body', v_inserted.body,
    'mentionedUserIds', pg_catalog.to_jsonb(v_mentions), 'createdAt', v_inserted.created_at);
end;
end;
$function$;
revoke all on function public.casework_add_case_note(uuid,text,uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.casework_add_case_note(uuid,text,uuid[]) to authenticated;

create or replace function public.casework_advance_step(p_case_id uuid, p_expected_step text, p_next_step text, p_outcome text, p_idempotency_key uuid)
returns public.casework_step_transitions language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare v_case public.member_cases%rowtype; v_transition public.casework_step_transitions%rowtype; v_template public.casework_checklist_templates%rowtype; v_checklist_id uuid; v_procedure uuid; v_current public.casework_procedure_steps%rowtype; v_next public.casework_procedure_steps%rowtype; v_start timestamptz; v_due timestamptz; v_incident text; v_deadline_id uuid;
  v_zone text;
begin
  perform private.casework_require_mfa();
  if not private.casework_staff_can_access(p_case_id) then raise exception 'case not found' using errcode = 'P0002'; end if;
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
  if v_procedure is null and (char_length(btrim(p_next_step)) not between 2 and 100 or p_next_step = p_expected_step) then raise exception 'invalid next step' using errcode = '22023'; end if;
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
  return v_transition;
end;

end;
$function$;
revoke all on function public.casework_advance_step(uuid,text,text,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.casework_advance_step(uuid,text,text,text,uuid) to authenticated;

create or replace function public.casework_bulk_update_cases(p_case_ids uuid[], p_expected_status text, p_next_status text, p_next_step text, p_idempotency_key uuid)
returns integer language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare learning_parent uuid; v_count integer; v_org_count integer; v_case record;
begin
  perform private.casework_require_mfa();
  if coalesce(pg_catalog.array_length(p_case_ids, 1), 0) not between 1 and 100 then raise exception 'select 1 to 100 cases' using errcode = '22023'; end if;
  if p_next_status is not null and p_next_status not in ('active','resolved') then raise exception 'invalid status' using errcode = '22023'; end if;
  select pg_catalog.count(*), pg_catalog.count(distinct organization_id) into v_count, v_org_count
  from public.member_cases c where c.id = any(p_case_ids) and private.casework_staff_can_access(c.id);
  if v_count <> pg_catalog.array_length(p_case_ids, 1) or v_org_count <> 1 then raise exception 'case selection is not authorized' using errcode = 'P0002'; end if;
  perform 1 from public.member_cases c where c.id = any(p_case_ids) order by c.id for update;
  if exists (select 1 from public.member_cases c where c.id = any(p_case_ids) and c.status <> p_expected_status) then raise exception 'case status changed' using errcode = 'PT409'; end if;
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
  return v_count;
end;
end;
$function$;
revoke all on function public.casework_bulk_update_cases(uuid[],text,text,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.casework_bulk_update_cases(uuid[],text,text,text,uuid) to authenticated;

create or replace function public.casework_take_back_step(p_case_id uuid, p_transition_id uuid, p_reason text)
returns public.casework_step_transitions language plpgsql volatile security definer set search_path = '' as $function$
declare
  v_case public.member_cases%rowtype;
  v_back public.casework_step_transitions%rowtype;
  v_reason text;
  v_deadline public.casework_deadlines%rowtype;
  v_restored uuid[];
  m record;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  if (select auth.uid()) is null or private.casework_staff_can_access(p_case_id) is not true then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  v_reason := pg_catalog.btrim(coalesce(p_reason, ''));
  if p_transition_id is null or pg_catalog.char_length(v_reason) not between 3 and 900 then
    raise exception 'reason must be 3-900 characters' using errcode = '22023';
  end if;
  select * into v_case from public.member_cases where id = p_case_id;
  -- The order of casework_advance_step: the procedure, then the case.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('casework-procedure:' || v_case.organization_id::text, 0));
  select * into v_case from public.member_cases where id = p_case_id for update;
  -- The move taken back is the key of the one that takes it back: a repeated
  -- request finds its own answer, and a move is never taken back twice.
  select * into v_back from public.casework_step_transitions x
    where x.case_id = v_case.id and x.transitioned_by = (select auth.uid())
      and x.idempotency_key = p_transition_id and x.outcome = 'Taken back: ' || v_reason;
  if found then return v_back; end if;
  select * into m from private.casework_last_move(p_case_id);
  if m.state = 'not_allowed' then
    raise exception 'only a coordinator or the steward who made the move can take it back' using errcode = '42501';
  end if;
  if m.transition_id is distinct from p_transition_id or m.state = 'not_a_move' then
    raise exception 'case step changed' using errcode = 'PT409';
  end if;
  case m.state
    when 'closed' then raise exception 'case is closed' using errcode = '22023';
    when 'step_gone' then raise exception 'earlier step is no longer in the procedure' using errcode = '22023';
    when 'worked' then raise exception 'work has been done on this step' using errcode = '22023';
    else null;
  end case;

  insert into public.casework_step_transitions
    (case_id, organization_id, chapter_id, from_step, to_step, outcome, transitioned_by, idempotency_key, procedure_transaction_id)
  values (v_case.id, v_case.organization_id, v_case.chapter_id, m.to_step, m.from_step,
    'Taken back: ' || v_reason, (select auth.uid()), p_transition_id, pg_catalog.pg_current_xact_id())
  returning * into v_back;
  delete from public.casework_deadlines d where d.id = m.deadline_id returning * into v_deadline;
  -- Items first: the case history then holds them before their checklist, the
  -- order in which the learning period's undo can put both back.
  delete from public.casework_checklist_items i where i.checklist_id = m.checklist_id;
  delete from public.casework_checklists k where k.id = m.checklist_id;
  -- An earlier step's deadline settled after the move is as it stood at the
  -- move: the status before the first decision a person made since. Only the
  -- sweep marks one missed; every other decision was a person's, also one whose
  -- account is gone.
  with settled as (
    select distinct on (v.record_id) v.record_id, v.old_row ->> 'status' as status
    from private.casework_record_versions v
    where v.case_id = v_case.id and v.id > m.move_version
      and v.record_table = 'casework_deadlines' and v.op = 'UPDATE' and v.new_row ->> 'kind' = 'procedure'
      and (v.actor is not null or v.new_row ->> 'status' is distinct from 'missed')
      and v.old_row ->> 'status' is distinct from v.new_row ->> 'status'
    order by v.record_id, v.id
  ), put_back as (
    update public.casework_deadlines d set status = settled.status, updated_at = pg_catalog.now()
    from settled
    where d.id::text = settled.record_id and d.case_id = v_case.id and d.status is distinct from settled.status
    returning d.id
  )
  select pg_catalog.array_agg(put_back.id order by put_back.id) into v_restored from put_back;
  update public.member_cases set step = m.from_step, updated_at = pg_catalog.now() where id = v_case.id;
  insert into public.casework_audit_events
    (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'step_taken_back', 'step_transition', v_back.id,
    pg_catalog.jsonb_build_object('fromStep', m.to_step, 'toStep', m.from_step, 'takenBackTransitionId', p_transition_id,
      'withdrawnDeadlineId', v_deadline.id, 'withdrawnDueAt', v_deadline.due_at, 'withdrawnChecklistId', m.checklist_id,
      'restoredDeadlineIds', pg_catalog.to_jsonb(coalesce(v_restored, array[]::uuid[]))));
  perform private.learning_casework_journal('casework_step_take_back', p_case_id);
  return v_back;
end;
$function$;
revoke all on function public.casework_take_back_step(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.casework_take_back_step(uuid,uuid,text) to authenticated;

create or replace function public.casework_apply_macro(p_macro_id uuid, p_case_ids uuid[], p_idempotency_key uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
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
    and private.casework_staff_can_access(c.id);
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

  return pg_catalog.jsonb_build_object(
    'macroId', v_macro.id,
    'caseCount', pg_catalog.array_length(p_case_ids, 1),
    'actionsApplied', v_applied,
    'actionsSkipped', v_skipped);
end;
$function$;
revoke all on function public.casework_apply_macro(uuid,uuid[],uuid) from public, anon, authenticated, service_role;
grant execute on function public.casework_apply_macro(uuid,uuid[],uuid) to authenticated;

create or replace function public.initiate_member_handoff(p_member_user_id uuid, p_to_steward_id uuid, p_note text, p_idempotency_key uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  chapter text := private.current_member_chapter();
  existing public.member_handoffs%rowtype;
  created uuid;
  current_steward uuid;
  hourly integer;
  daily integer;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  if not private.mi1_w2_handoff_can_initiate(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_member_user_id is null or p_to_steward_id is null or p_idempotency_key is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_member_user_id = p_to_steward_id then
    raise exception 'A member cannot be handed off to themselves.' using errcode = '22023';
  end if;
  -- A handoff writes chapter_id, so it still needs a selected chapter. Say that
  -- instead of reusing the opaque refusal a foreign chapter gets: after the
  -- workspace load was widened to chapterless staff, the generic message read
  -- as the whole desk failing again.
  if chapter is null then
    raise exception 'A handoff records a chapter. Select a chapter before transferring responsibility for a member.'
      using errcode = '42501';
  end if;
  if not private.mi1_w2_same_org_chapter(org, chapter) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.organization_memberships m
    where m.organization_id = org and m.user_id = p_member_user_id and m.status = 'active'
  ) or not exists (
    select 1 from public.member_chapter_memberships cm
    where cm.user_id = p_member_user_id and cm.chapter_id = chapter and cm.status = 'active'
  ) then raise exception 'not found' using errcode = 'P0002'; end if;
  -- #15783: checked again here, because the role can end after the search.
  -- One refusal for everyone who may not receive it, the caller included.
  if p_to_steward_id = (select auth.uid()) or not exists (
    select 1 from private.member_handoff_stewards(org, chapter) receiver
    where receiver.steward_id = p_to_steward_id
  ) then raise exception 'not found' using errcode = 'P0002'; end if;
  select pg_catalog.count(*) into hourly from public.member_handoffs h
  where h.organization_id = org and h.initiated_by = (select auth.uid())
    and h.created_at >= pg_catalog.now() - interval '1 hour';
  select pg_catalog.count(*) into daily from public.member_handoffs h
  where h.organization_id = org and h.initiated_by = (select auth.uid())
    and h.created_at >= pg_catalog.now() - interval '1 day';
  if hourly >= 20 or daily >= 80 then
    raise exception 'handoff rate limit exceeded' using errcode = '54000';
  end if;
  select * into existing
  from public.member_handoffs
  where organization_id = org and idempotency_key = p_idempotency_key;
  if found then
    if existing.member_user_id is distinct from p_member_user_id
       or existing.to_steward_id is distinct from p_to_steward_id
       or existing.initiated_by is distinct from (select auth.uid())
       or existing.note is distinct from nullif(pg_catalog.btrim(coalesce(p_note, '')), '') then
      raise exception 'That idempotency key already started a different handoff.' using errcode = 'P0001';
    end if;
    return pg_catalog.jsonb_build_object('id', existing.id, 'status', existing.status, 'kind', 'reuse');
  end if;
  perform 1 from public.member_handoffs
  where organization_id = org and chapter_id = chapter
    and member_user_id = p_member_user_id and status = 'pending';
  if found then raise exception 'This member already has a pending handoff.' using errcode = 'P0001'; end if;
  select r.steward_user_id into current_steward
  from public.member_steward_relationships r
  where r.organization_id = org and r.chapter_id = chapter and r.member_user_id = p_member_user_id;
  insert into public.member_handoffs (
    organization_id, chapter_id, member_user_id, from_steward_id, to_steward_id,
    initiated_by, note, idempotency_key, status
  ) values (
    org, chapter, p_member_user_id, current_steward, p_to_steward_id,
    (select auth.uid()), nullif(pg_catalog.btrim(coalesce(p_note, '')), ''), p_idempotency_key, 'pending'
  ) returning id into created;
  perform private.mi1_w2_write_audit(org, 'member_handoff_initiated', pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', chapter, 'userId', p_member_user_id,
    'status', 'pending', 'handoffId', created,
    'fromStewardId', current_steward, 'toStewardId', p_to_steward_id
  ));
  return pg_catalog.jsonb_build_object('id', created, 'status', 'pending', 'kind', 'initiate');
end;
end;
$function$;
revoke all on function public.initiate_member_handoff(uuid,uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.initiate_member_handoff(uuid,uuid,text,uuid) to authenticated;

create or replace function private.mi1_w2_resolve_handoff(p_handoff_id uuid, p_action text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_w2_selected_organization();
  handoff public.member_handoffs%rowtype;
  actor uuid := (select auth.uid());
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  -- A missing handoff and one the caller may not see get the same refusal,
  -- and no lock is taken on a handoff the caller may not see (#8914): read
  -- and check without a lock, then lock and check again.
  select * into handoff from public.member_handoffs where id = p_handoff_id;
  if not found
     or handoff.organization_id is distinct from org
     or not private.mi1_w2_handoff_visible(org, handoff) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select * into handoff from public.member_handoffs where id = p_handoff_id for update;
  if not found
     or handoff.organization_id is distinct from org
     or not private.mi1_w2_handoff_visible(org, handoff) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_action in ('acknowledged', 'declined') and handoff.to_steward_id is distinct from actor then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_action = 'cancelled'
     and handoff.initiated_by is distinct from actor
     and not private.mi1_w2_handoff_can_oversee(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if handoff.status = p_action then
    return pg_catalog.jsonb_build_object('id', handoff.id, 'status', handoff.status, 'kind', 'reuse');
  end if;
  if handoff.status <> 'pending' then
    raise exception 'This handoff is no longer pending.' using errcode = 'P0001';
  end if;
  -- #15783: a receiver whose Steward role, chapter or account ended while the
  -- handoff waited no longer takes the member over, and taking a member over
  -- needs the second factor staff need. Declining gives nothing and stays open.
  if p_action = 'acknowledged' and (
    not exists (
      select 1 from private.member_handoff_stewards(org, handoff.chapter_id) receiver
      where receiver.steward_id = actor
    )
    or (private.staff_mfa_required(org) and not private.has_second_factor(actor))
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  update public.member_handoffs
  set status = p_action,
      acknowledged_at = case when p_action = 'acknowledged' then pg_catalog.now() else null end,
      resolved_at = pg_catalog.now()
  where id = handoff.id;
  if p_action = 'acknowledged' then
    insert into public.member_steward_relationships (
      organization_id, chapter_id, member_user_id, steward_user_id
    ) values (
      org, handoff.chapter_id, handoff.member_user_id, handoff.to_steward_id
    )
    on conflict (organization_id, chapter_id, member_user_id) do update
      set steward_user_id = excluded.steward_user_id,
          updated_at = pg_catalog.now();
  end if;
  -- The locked pending -> acknowledged transition owns the notice. A reuse
  -- returned above, and a failed insert rolls back the relationship as well.
  -- Recipient and scope come from the authorized handoff, never the browser.
  if p_action = 'acknowledged' then
    insert into public.member_notifications
      (user_id, title, body, kind, copy_key, source_chapter_id, organization_id)
    -- The copy catalogue requires a body. This single-line event instead
    -- writes its fixed localized title here, without inventing a second line.
    select handoff.member_user_id,
           case when recipient.language = 'es' then 'Cambió tu delegado' else 'Your steward changed' end,
           '', 'general', 'member_support.steward_changed',
           handoff.chapter_id, handoff.organization_id
    from public.member_profiles recipient
    where recipient.id = handoff.member_user_id;
  end if;
  perform private.mi1_w2_write_audit(org, 'member_handoff_' || p_action, pg_catalog.jsonb_build_object(
    'organizationId', org, 'chapterId', handoff.chapter_id,
    'userId', handoff.member_user_id, 'status', p_action,
    'handoffId', handoff.id, 'fromStewardId', handoff.from_steward_id,
    'toStewardId', handoff.to_steward_id
  ));
  return pg_catalog.jsonb_build_object('id', handoff.id, 'status', p_action, 'kind', p_action);
end;
end;
$function$;
revoke all on function private.mi1_w2_resolve_handoff(uuid,text) from public, anon, authenticated, service_role;

create or replace function public.create_member_case(p_title text, p_deadline date, p_case_type text, p_articles text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller         uuid := (select auth.uid());
  clean_title    text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_articles text := pg_catalog.btrim(coalesce(p_articles, ''));
  ref            text;
  new_case       uuid;
  attempts       integer := 0;
  akey           text;
  awarded        integer;
  today          date;
  case_org       uuid;
  intake_date_raw text;
  intake_date    date;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  -- Bounds are raised, never truncated. A grievance is a legal document; a
  -- server that quietly clips the member's account of what happened at 200
  -- characters is worse than one that refuses and says why.
  if pg_catalog.char_length(clean_title) < 1 then
    raise exception 'case title is required' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_title) > 200 then
    raise exception 'case title too long (200 characters max)' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_articles) > 500 then
    raise exception 'contract articles too long (500 characters max)' using errcode = '22023';
  end if;

  perform 1 from public.member_profiles p where p.id=caller for update of p;
  case_org := private.member_organization_for(caller);
  if case_org is null then
    raise exception 'case owner requires a current organization chapter' using errcode = '23514';
  end if;
  if (p_case_type in ('Account shut off', 'Legal threat')
      and not private.organization_feature_enabled(case_org, 'features.cases.shut_off_and_legal_threat'))
     or not exists (
       select 1 from public.organization_case_types t
       where t.organization_id = case_org and t.type_key = p_case_type and t.active
     ) then
    raise exception 'invalid case type' using errcode = '22023';
  end if;

  today := private.local_day(private.record_time_zone(case_org, private.current_member_chapter()), pg_catalog.now());
  -- Deadlines drive the member's Today screen and the steward deadline board.
  -- +/- 10 years is generous for a real contractual deadline and still keeps a
  -- fat-fingered year 0202 or 20260 out of every downstream sort.
  if p_deadline is not null
     and (p_deadline < today - 3650 or p_deadline > today + 3650) then
    raise exception 'deadline out of range' using errcode = '22023';
  end if;

  -- Bounded retry rather than a uniqueness pre-check: the check-then-insert
  -- race is exactly the duplicate this migration exists to remove. 5 attempts
  -- over a 100000-value space is astronomically more than enough; exhausting
  -- it means something is badly wrong and the caller gets a clean error rather
  -- than a hung loop.
  loop
    attempts := attempts + 1;
    ref := 'GR-' || pg_catalog.to_char(now(), 'YYYY') || '-' || private.member_case_suffix();
    begin
      insert into public.member_cases (user_id, organization_id, chapter_id, reference, title, deadline, case_type, articles, step)
      values (caller, case_org, private.current_member_chapter(), ref, clean_title, p_deadline, p_case_type, clean_articles, 'Intake')
      returning id into new_case;
      exit;
    exception when unique_violation then
      if attempts >= 5 then
        raise exception 'could not allocate a case reference' using errcode = '23505';
      end if;
    end;
  end loop;

  if p_case_type in ('Account shut off', 'Legal threat') then
    intake_date_raw := nullif(pg_catalog.current_setting('app.case_intake_incident_date', true), '');
    perform pg_catalog.set_config('app.case_intake_incident_date', '', true);
    if intake_date_raw ~ '^\d{4}-\d{2}-\d{2}$' then
      intake_date := intake_date_raw::date;
    end if;
    perform private.start_case_type_retaliation_clock(new_case, coalesce(intake_date, today), null);
  end if;

  akey := 'case-' || ref;
  insert into public.member_action_log (user_id, action_key, action_kind)
  values (caller, akey, 'case')
  on conflict (user_id, action_key) do nothing;

  -- 'case' is capped at 3/week; read the real award, not the rule.
  select e.points into awarded
  from public.member_point_events e
  where e.user_id = caller and e.action_key = akey;

  perform private.learning_case_journal('case_create', new_case, null);
  return pg_catalog.jsonb_build_object(
    'caseId', new_case, 'chapterId', private.current_member_chapter(),
    'reference', ref,
    'awardedPoints', coalesce(awarded, 0));
end;
end;
$function$;
revoke all on function public.create_member_case(text,date,text,text) from public, anon, authenticated, service_role;
grant execute on function public.create_member_case(text,date,text,text) to authenticated;

create or replace function private.notify_case_opened(p_case_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  opened public.member_cases%rowtype;
begin
  select c.* into opened from public.member_cases c where c.id = p_case_id;
  if not found then return; end if;
  if opened.user_id is distinct from (select auth.uid())
     and private.casework_reminder_owner_can_read(opened.user_id, opened.id) then
    perform private.notify_member(opened.user_id, 'case.member.opened', '{}'::jsonb, 'cases');
  end if;
  -- The member has their one notice; this one is for whoever holds the case.
  perform private.notify_case_assignments(pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'caseId', opened.id, 'before', '{}'::jsonb,
    'after', pg_catalog.jsonb_build_object('stewardUserId', opened.steward_user_id, 'coordinatorUserId', opened.coordinator_user_id))),
    array[opened.user_id]);
end;
end;
$function$;
revoke all on function private.notify_case_opened(uuid) from public, anon, authenticated, service_role;

drop function private.notify_new_case(uuid) restrict;
drop function private.notify_new_case_reader(uuid,public.member_cases,text) restrict;
drop function private.notify_member_handoff(uuid) restrict;
drop function private.notify_case_member(uuid,text) restrict;
drop function private.merge_case_member_notices(uuid) restrict;
delete from private.notification_copy where key in (
  'case.member.note', 'case.member.step', 'case.member.changes', 'member_handoff.offered', 'member_handoff.accepted', 'member_handoff.declined',
  'case.queue.new', 'case.queue.new.other_chapter', 'case.waiting.new', 'case.waiting.new.other_chapter'
);

-- Refresh only the reviewed bodies that a lifecycle trigger can reach.
delete from private.account_lifecycle_trigger_review
  where kind = 'function' and schema_name = 'private'
    and (object_name like 'merge_case_member_notices(%' or object_name like 'notify_case_member(%' or object_name like 'notify_member_handoff(%'
      or object_name like 'notify_new_case%');
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s where s.kind = 'function'
  and (s.schema_name, pg_catalog.split_part(s.object_name, '(', 1)) in (
    ('private', 'merge_case_member_notices'),
    ('private', 'notify_case_member'),
    ('private', 'notify_member_handoff'),
    ('private', 'steward_add_case_note_once'),
    ('private', 'coordinator_add_case_note_once'),
    ('public', 'casework_add_case_note'),
    ('public', 'casework_advance_step'),
    ('public', 'casework_bulk_update_cases'),
    ('public', 'casework_take_back_step'),
    ('public', 'casework_apply_macro'),
    ('public', 'initiate_member_handoff'),
    ('private', 'mi1_w2_resolve_handoff'),
    ('public', 'create_member_case'),
    ('private', 'notify_case_opened')
  ) on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete lifecycle review';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
