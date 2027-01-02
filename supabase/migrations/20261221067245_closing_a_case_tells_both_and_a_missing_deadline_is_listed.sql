-- Two issues in one file, in two parts that share no function: #16618, then #16621.
--
-- BUG-UNIONGROUND-GRIEVANCE-CLOSES-WITH-NOBODY-TOLD-20261228 (#16618)
--
-- A case could be closed without telling its member or its Steward: only Record
-- outcome sent a notice, and only to the member. Every way staff close or reopen a
-- case now tells both, one notice each for a save, in the transaction that changes
-- it: the status save, the same save with an earlier deadline, Record outcome, one
-- press over several cases, a macro, and the undo of a practice change. A member's
-- own edit (public.update_my_member_case) is only possible on a case nobody holds.
--
-- private.tell_case_status_change is the one writer. It asks whether the person may
-- open the case, never tells whoever saves, and answers for each case what happened
-- to the member and to the Steward, so that the page can say it. The texts name no
-- person, case or content; private.notify_member applies the person's language, and
-- their choices, quiet hours and channels stay where they are. An outcome written on a
-- case that was closed before is not a second closing: it has a text of its own.
--
-- Each of the five saves gets a second form with what the page showed: the version of
-- the case, the versions of several, or the state in which a closing question was read
-- (public.casework_get_macro_state). It is compared under the case lock; an older one is
-- refused with PT409 and nothing is written or sent. The first forms stay for the
-- phones and pages in use; the second ones have no defaults, so no call fits both. public.open_case_notice finds the case behind a notice.
--
-- No table, trigger, index or policy changes; nothing is locked but the functions.
-- Works on the preparation of 20261221067238 and on that file as it is: the notice
-- writer is called by the same four arguments. Before any later file that replaces
-- public.casework_apply_macro (#16347 does too: see its order note).
--
-- BUG-UNIONGROUND-CASE-OPENED-FROM-A-FORM-HAS-NO-DEADLINE-AND-NOBODY-IS-TOLD-20261228 (#16621)
--
-- An open case with no running deadline appeared nowhere in "What to do next", so its
-- filing date could pass unseen. public.get_case_queue_next_actions now lists it for its
-- Steward and for its Grievance coordinator (kind no_deadline) until a date is recorded
-- or somebody who works the case says that none applies. Nothing guesses a date.
--
-- That word is one row in the case's history (event deadline_decided on the case, with
-- decision none_applies or none_applies_withdrawn, and the step it was said on): no new
-- table, no changed check, no lock. It can be taken back, and it ends by itself when a
-- date is recorded, on the case or beside it, or the case is on another step.
-- Rollback: supabase/rollback/20261221067245_closing_a_case_tells_both_and_a_missing_deadline_is_listed.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- #16618 ----------------------------------------------------------------
do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.coordinator_update_case(uuid,text,text,date,text,text)', '387796e2ec05ee766d99bc6e2c9739f4'),
    ('public.coordinator_move_case_deadline_earlier(uuid,date,date,text,text,text)', 'bbc27a17d931e44c78c5ea8aeeb2c671'),
    ('public.coordinator_record_case_outcome(uuid,text,text)', '9dde1009d07396da779ead6ecce4df41'),
    ('public.casework_bulk_update_cases(uuid[],text,text,text,uuid)', '7fb024ea5dc9b0e91900c0d4d7744dbb'),
    ('public.casework_apply_macro(uuid,uuid[],uuid)', '0926582942b85a94949ccc8847a01753'),
    ('private.learning_undo_case(text,jsonb)', 'f8033b10789e265727ec366769d14273')
  ) v(signature, digest) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and pg_catalog.md5(p.prosrc) = reviewed.digest
        and p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner::pg_catalog.regrole::text = 'postgres') then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
  for reviewed in select * from (values
    ('private.tell_case_status_change(jsonb,uuid[])'),
    ('private.tell_case_status_undone(uuid,jsonb)'),
    ('private.require_case_version(uuid,timestamptz)'),
    ('private.casework_macro_state(uuid,uuid[])'),
    ('private.casework_change_cases(uuid[],text,text,text,uuid,jsonb,boolean)'),
    ('public.casework_get_macro_state(uuid,uuid[])'),
    ('public.open_case_notice(uuid)'),
    ('public.coordinator_update_case(uuid,timestamptz,text,text,date,text,text)'),
    ('public.coordinator_move_case_deadline_earlier(uuid,timestamptz,date,date,text,text,text)'),
    ('public.coordinator_record_case_outcome(uuid,timestamptz,text,text)'),
    ('public.casework_bulk_update_cases(uuid[],text,text,text,uuid,jsonb)'),
    ('public.casework_apply_macro(uuid,uuid[],uuid,text)')
  ) v(signature) loop
    if pg_catalog.to_regprocedure(reviewed.signature) is not null then
      raise exception 'already installed: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

insert into private.notification_copy (key, lang, title, body) values
  ('case.member.closed', 'en', 'Your case was closed', 'Open My cases to see it. Any deadline on it keeps running.'),
  ('case.member.closed', 'es', 'Tu caso se cerró', 'Abre Mis casos para verlo. Si tiene plazos, siguen corriendo.'),
  ('case.member.closed.several', 'en', 'Several of your cases were closed', 'Open My cases to see them. Any deadline on them keeps running.'),
  ('case.member.closed.several', 'es', 'Se cerraron varios de tus casos', 'Abre Mis casos para verlos. Si tienen plazos, siguen corriendo.'),
  ('case.member.reopened', 'en', 'Your case is open again', 'Open My cases to see where it stands.'),
  ('case.member.reopened', 'es', 'Tu caso está abierto de nuevo', 'Abre Mis casos para ver en qué punto está.'),
  ('case.member.reopened.several', 'en', 'Several of your cases are open again', 'Open My cases to see where they stand.'),
  ('case.member.reopened.several', 'es', 'Varios de tus casos están abiertos de nuevo', 'Abre Mis casos para ver en qué punto están.'),
  ('case.member.outcome', 'en', 'There is news about how your case ended', 'Open My cases to read it.'),
  ('case.member.outcome', 'es', 'Hay novedades sobre cómo terminó tu caso', 'Abre Mis casos para leerlas.'),
  ('case.steward.closed', 'en', 'A case assigned to you was closed', 'Open the Casework desk to see it. Any deadline on it keeps running.'),
  ('case.steward.closed', 'es', 'Se cerró un caso que tienes asignado', 'Abre el Escritorio de casos para verlo. Si tiene plazos, siguen corriendo.'),
  ('case.steward.closed.several', 'en', 'Several cases assigned to you were closed', 'Open the Casework desk to see them. Any deadline on them keeps running.'),
  ('case.steward.closed.several', 'es', 'Se cerraron varios casos que tienes asignados', 'Abre el Escritorio de casos para verlos. Si tienen plazos, siguen corriendo.'),
  ('case.steward.reopened', 'en', 'A case assigned to you is open again', 'Open the Casework desk to see it.'),
  ('case.steward.reopened', 'es', 'Un caso que tienes asignado está abierto de nuevo', 'Abre el Escritorio de casos para verlo.'),
  ('case.steward.reopened.several', 'en', 'Several cases assigned to you are open again', 'Open the Casework desk to see them.'),
  ('case.steward.reopened.several', 'es', 'Varios casos que tienes asignados están abiertos de nuevo', 'Abre el Escritorio de casos para verlos.')
on conflict (key, lang) do update set title = excluded.title, body = excluded.body;

create function private.tell_case_status_change(p_changes jsonb, p_touched uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  parts jsonb;
  reader record;
  notice_key text;
  stored boolean;
  answers jsonb := '{}'::jsonb;
begin
  if coalesce(pg_catalog.jsonb_array_length(p_changes), 0) = 0 then
    return '[]'::jsonb;
  end if;
  -- One row for each part a person has in a change. A Steward whose own case it is
  -- has the member's notice already. An outcome written on a case that was closed
  -- before is no closing: only the member hears of it.
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('caseId', c.id, 'change', item ->> 'change', 'part', who.part, 'person', who.person,
      'may', who.person is distinct from actor and private.casework_reminder_owner_can_read(who.person, c.id)))
  into parts
  from pg_catalog.jsonb_array_elements(p_changes) item
  join public.member_cases c on c.id = (item ->> 'caseId')::uuid
  cross join lateral (values ('member', c.user_id), ('steward', c.steward_user_id)) who(part, person)
  where who.person is not null
    and (who.part = 'member' or (item ->> 'change' <> 'outcome' and who.person is distinct from c.user_id));

  -- One notice for each person, part and kind of change, however many cases it is about.
  for reader in
    select (p ->> 'person')::uuid as person, p ->> 'part' as part, p ->> 'change' as change, pg_catalog.count(*) as cases
    from pg_catalog.jsonb_array_elements(parts) p where (p ->> 'may')::boolean
    group by 1, 2, 3 order by 2, 3, 1
  loop
    notice_key := case
      when reader.change = 'outcome' then 'case.member.outcome'
      when reader.change = 'resolved' and reader.part = 'member' and reader.cases = 1 then 'case.resolved'
      else 'case.' || reader.part || case reader.change when 'reopened' then '.reopened' else '.closed' end
        || case when reader.cases > 1 then '.several' else '' end end;
    perform private.notify_member(reader.person, notice_key, '{}'::jsonb, 'cases');
    -- A notice can be dropped without saying so: report only one that is stored.
    stored := exists (select 1 from public.member_notifications n
      where n.user_id = reader.person and n.copy_key = notice_key and n.created_at = pg_catalog.now());
    -- #15867: a member reads one notice about one save. This one stands for the note,
    -- the step and the change of Steward beside it, unless one of those is about
    -- another case of theirs whose status stayed as it was.
    if stored and reader.part = 'member' and not exists (
      select 1 from public.member_cases c where c.id = any(p_touched) and c.user_id = reader.person
        and not exists (select 1 from pg_catalog.jsonb_array_elements(p_changes) item where (item ->> 'caseId')::uuid = c.id)
    ) then
      delete from public.member_notifications n
      where p_touched is not null and n.user_id = reader.person and n.created_at = pg_catalog.now() and n.kind = 'cases'
        -- case.steward_first comes with #15796.
        and n.copy_key in ('case.steward_changed', 'case.steward_first', 'case.member.note', 'case.member.step', 'case.member.changes');
    end if;
    answers := answers || pg_catalog.jsonb_build_object(reader.person::text || reader.part || reader.change, stored);
  end loop;

  return (
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('caseId', c.id, 'change', item ->> 'change',
      'member', case when c.user_id is not distinct from actor then 'self'
        when coalesce((answers ->> (c.user_id::text || 'member' || (item ->> 'change')))::boolean, false) and said.member_may then 'told' else 'not_told' end,
      'steward', case when item ->> 'change' = 'outcome' then null
        when c.steward_user_id is null then case when pg_catalog.btrim(coalesce(c.steward_name, '')) = '' then 'none' else 'not_told' end
        when c.steward_user_id is not distinct from actor then 'self'
        when c.steward_user_id is not distinct from c.user_id then 'member'
        when coalesce((answers ->> (c.steward_user_id::text || 'steward' || (item ->> 'change')))::boolean, false) and said.steward_may then 'told' else 'not_told' end)
      order by place)
    from pg_catalog.jsonb_array_elements(p_changes) with ordinality given(item, place)
    join public.member_cases c on c.id = (item ->> 'caseId')::uuid
    cross join lateral (
      select coalesce(pg_catalog.bool_or((p ->> 'may')::boolean) filter (where p ->> 'part' = 'member'), false) as member_may,
        coalesce(pg_catalog.bool_or((p ->> 'may')::boolean) filter (where p ->> 'part' = 'steward'), false) as steward_may
      from pg_catalog.jsonb_array_elements(parts) p where (p ->> 'caseId')::uuid = c.id
    ) said);
end;
end;
$function$;
revoke all on function private.tell_case_status_change(jsonb,uuid[]) from public, anon, authenticated, service_role;
comment on function private.tell_case_status_change(jsonb,uuid[]) is
  '#16618: the one writer of closing and reopening notices. Told: the member of the case and its assigned Steward, one notice each for a save, only while they may open the case, never whoever saves. Answers per case what happened to each: told (the notice is stored), not_told, self, none (no Steward) or member (the Steward is the member).';

create function private.tell_case_status_undone(p_case_id uuid, p_entry jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  chain uuid[];
  stood text;
  stands text;
  last_entry uuid;
  reader record;
  notice_key text;
begin
  select pg_catalog.array_agg(entry::uuid) into chain
  from pg_catalog.jsonb_array_elements_text(coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)) entry;
  -- The changes of this case that the undo takes back, from its immutable versions.
  select (pg_catalog.array_agg(v.new_row ->> 'status' order by v.id desc))[1], (pg_catalog.array_agg(v.old_row ->> 'status' order by v.id))[1],
    (pg_catalog.array_agg(j.id order by v.id))[1]
  into stood, stands, last_entry
  from private.learning_action_journal j
  join private.casework_record_versions v on v.id = j.before_ref and v.case_id = p_case_id and v.record_table = 'member_cases' and v.op = 'UPDATE'
  where j.id = any(chain) and j.action_kind = 'case_edit' and j.target_table = 'public.member_cases' and j.target_id = p_case_id::text;
  -- Said once, by the entry that is taken back last, and only when the case ends
  -- in another status than it had. A case whose creation is undone as well is gone.
  if last_entry is distinct from (p_entry ->> 'id')::uuid or stood is not distinct from stands
    or exists (select 1 from private.learning_action_journal j where j.id = any(chain) and j.action_kind = 'case_create' and j.target_id = p_case_id::text) then
    return;
  end if;
  for reader in
    -- Every case that this undo brings back to the same status, gone ones left out.
    with undone as materialized (
      select v.case_id,
        pg_catalog.array_agg((v.new_row ->> 'updated_at')::timestamptz) filter (where v.new_row ->> 'status' is distinct from v.old_row ->> 'status') as changed_at
      from private.learning_action_journal j
      join private.casework_record_versions v on v.id = j.before_ref and v.case_id::text = j.target_id and v.record_table = 'member_cases' and v.op = 'UPDATE'
      where j.id = any(chain) and j.action_kind = 'case_edit' and j.target_table = 'public.member_cases'
        and not exists (select 1 from private.learning_action_journal made where made.id = any(chain) and made.action_kind = 'case_create' and made.target_id = j.target_id)
      group by v.case_id
      having (pg_catalog.array_agg(v.old_row ->> 'status' order by v.id))[1] = stands
        and (pg_catalog.array_agg(v.new_row ->> 'status' order by v.id desc))[1] <> stands
    ), heard as not materialized (
      select undone.case_id, who.part, who.person
      from undone join public.member_cases c on c.id = undone.case_id
      cross join lateral (values ('member', c.user_id), ('steward', c.steward_user_id)) who(part, person)
      where who.person is distinct from actor
        and (who.part = 'member' or who.person is distinct from c.user_id)
        -- Only somebody who heard of the change that is taken back.
        and exists (select 1 from public.member_notifications n where n.user_id = who.person and n.created_at = any(undone.changed_at)
          and case who.part when 'member' then n.copy_key = 'case.resolved' or n.copy_key like 'case.member.closed%' or n.copy_key like 'case.member.reopened%'
            else n.copy_key like 'case.steward.closed%' or n.copy_key like 'case.steward.reopened%' end)
        and private.casework_reminder_owner_can_read(who.person, c.id)
    )
    -- Several cases of this person, whatever else the same undo takes back.
    select heard.part, heard.person, exists (select 1 from heard other
      where other.person = heard.person and other.part = heard.part and other.case_id <> heard.case_id) as several
    from heard where heard.case_id = p_case_id
  loop
    notice_key := case when reader.part = 'member' and stands = 'active' then 'case.reopened'
      else 'case.' || reader.part || case stands when 'active' then '.reopened' else '.closed' end || case when reader.several then '.several' else '' end end;
    -- The outcome's own undo may have told the member already, and one undo of a
    -- bulk change comes here once for each case.
    if not exists (select 1 from public.member_notifications n
      where n.user_id = reader.person and n.copy_key = notice_key and n.created_at = pg_catalog.now()) then
      perform private.notify_member(reader.person, notice_key, '{}'::jsonb, 'cases');
    end if;
  end loop;
end;
end;
$function$;
revoke all on function private.tell_case_status_undone(uuid,jsonb) from public, anon, authenticated, service_role;
comment on function private.tell_case_status_undone(uuid,jsonb) is
  '#16618: a learning-period undo that reopens or closes a case again tells whoever was told of the change it takes back, once for the undo, and says "several" only to somebody with several of these cases.';

create function private.require_case_version(p_case_id uuid, p_expected_updated_at timestamptz)
returns void language plpgsql volatile security definer set search_path = '' as $function$
declare
  current_version timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_expected_updated_at is null then
    raise exception 'expected version required' using errcode = '22023';
  end if;
  -- Compared for whoever may save the case: the shared staff rule, or the rule of
  -- private.coordinator_case_for_update, which also lets a coordinator without a post in
  -- the case's chapter save (a case without an organization, a member who left the union,
  -- a share). Whoever may not save gets the refusal of the save itself, never this one.
  select c.updated_at into current_version from public.member_cases c
  where c.id = p_case_id and (private.casework_staff_can_access(c.id)
    or (private.coordinator_covers_case(c) and private.member_case_visible_to_caller(c.id))) for update of c;
  if found and current_version is distinct from p_expected_updated_at then
    raise exception 'case changed' using errcode = 'PT409';
  end if;
end;
$function$;
revoke all on function private.require_case_version(uuid,timestamptz) from public, anon, authenticated, service_role;
comment on function private.require_case_version(uuid,timestamptz) is
  '#16618: under the case lock, refuses (PT409 case changed) a save from a page that showed an older version of the case, for everybody who may save it.';

create function private.casework_macro_state(p_macro_id uuid, p_case_ids uuid[])
returns text language sql stable security definer set search_path = '' as $function$
  -- Everything the question before a closing macro shows: the macro itself, each
  -- case's status and every deadline that still runs on it.
  select pg_catalog.md5(pg_catalog.jsonb_build_array(
    (select pg_catalog.jsonb_build_array(m.name, m.actions, m.active, m.chapter_id) from public.casework_macros m where m.id = p_macro_id),
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(c.id, c.status, c.deadline, c.time_zone) order by c.id)
      from public.member_cases c where c.id = any(p_case_ids)),
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(d.id, d.status, d.due_at, d.kind, d.label, d.time_zone) order by d.id)
      from public.casework_deadlines d where d.case_id = any(p_case_ids) and d.status in ('active', 'extended', 'missed')),
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(f.id, f.status, f.incident_on, f.ulp_deadline) order by f.id)
      from public.casework_retaliation_flags f where f.case_id = any(p_case_ids) and f.status in ('open', 'confirmed'))
  )::text);
$function$;
revoke all on function private.casework_macro_state(uuid,uuid[]) from public, anon, authenticated, service_role;
comment on function private.casework_macro_state(uuid,uuid[]) is
  '#16618: a fingerprint of what the question before a closing macro shows.';

create function private.casework_change_cases(p_case_ids uuid[], p_expected_status text, p_next_status text, p_next_step text, p_idempotency_key uuid, p_expected_versions jsonb, p_tell boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare learning_parent uuid; v_count integer; v_org_count integer; v_case record; moved uuid[]; status_changes jsonb; told jsonb := '[]'::jsonb;
begin
  perform private.casework_require_mfa();
  if coalesce(pg_catalog.array_length(p_case_ids, 1), 0) not between 1 and 100 then raise exception 'select 1 to 100 cases' using errcode = '22023'; end if;
  if p_next_status is not null and p_next_status not in ('active','resolved') then raise exception 'invalid status' using errcode = '22023'; end if;
  select pg_catalog.count(*), pg_catalog.count(distinct organization_id) into v_count, v_org_count
  from public.member_cases c where c.id = any(p_case_ids) and private.casework_staff_can_change(c.id);
  if v_count <> pg_catalog.array_length(p_case_ids, 1) or v_org_count <> 1 then raise exception 'case selection is not authorized' using errcode = 'P0002'; end if;
  perform 1 from public.member_cases c where c.id = any(p_case_ids) order by c.id for update;
  if exists (select 1 from public.member_cases c where c.id = any(p_case_ids) and c.status <> p_expected_status) then raise exception 'case status changed' using errcode = 'PT409'; end if;
  -- #16618: a page sends the version of each case it showed. The rows are locked
  -- above, so nobody can change one between this check and the write.
  if p_expected_versions is not null and exists (select 1 from public.member_cases c where c.id = any(p_case_ids)
      and p_expected_versions ? c.id::text and c.updated_at is distinct from (p_expected_versions ->> c.id::text)::timestamptz) then
    raise exception 'case changed' using errcode = 'PT409';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('caseId', c.id,
    'change', case p_next_status when 'resolved' then 'closed' else 'reopened' end) order by c.id), '[]'::jsonb)
  into status_changes from public.member_cases c
  where c.id = any(p_case_ids) and p_next_status is not null and c.status is distinct from p_next_status;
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
  -- #16618: one closing notice for the member and one for the Steward, whatever else
  -- this save did. A macro asks for them itself, once, after its last action.
  if p_tell then
    told := private.tell_case_status_change(status_changes, p_case_ids);
  end if;
  return pg_catalog.jsonb_build_object('count', v_count, 'told', told);
end;
end;
$function$;
revoke all on function private.casework_change_cases(uuid[],text,text,text,uuid,jsonb,boolean) from public, anon, authenticated, service_role;
comment on function private.casework_change_cases(uuid[],text,text,text,uuid,jsonb,boolean) is
  '#16618: the body of public.casework_bulk_update_cases, which answers with who was told. A macro asks it to tell nobody and tells them once itself.';

create function public.casework_get_macro_state(p_macro_id uuid, p_case_ids uuid[])
returns text language plpgsql stable security definer set search_path = '' as $function$
declare
  org uuid;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if coalesce(pg_catalog.array_length(p_case_ids, 1), 0) not between 1 and 100 then
    raise exception 'select 1 to 100 cases' using errcode = '22023';
  end if;
  org := (select private.current_mobile_staff_organization());
  -- The same people and cases as public.casework_apply_macro.
  if not private.has_organization_role(org, array['coordinator', 'admin', 'vp'])
    or not exists (select 1 from public.casework_macros m where m.id = p_macro_id and m.organization_id = org and m.active
      and private.casework_macro_audience(m.organization_id, m.chapter_id, false)) then
    raise exception 'macro not found' using errcode = 'P0002';
  end if;
  if (select pg_catalog.count(*) from public.member_cases c
      where c.id = any(p_case_ids) and c.organization_id = org and private.casework_staff_can_change(c.id)) <> pg_catalog.array_length(p_case_ids, 1) then
    raise exception 'case selection is not authorized' using errcode = 'P0002';
  end if;
  return private.casework_macro_state(p_macro_id, p_case_ids);
end;
$function$;
revoke all on function public.casework_get_macro_state(uuid,uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.casework_get_macro_state(uuid,uuid[]) to authenticated;
comment on function public.casework_get_macro_state(uuid,uuid[]) is
  '#16618: the state a closing question was read in. public.casework_apply_macro takes it back and refuses when anything in it changed.';

create function public.open_case_notice(p_notification_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  caller uuid := (select auth.uid());
  told_at timestamptz;
  about jsonb;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select n.created_at into told_at from public.member_notifications n
  where n.id = p_notification_id and n.user_id = caller
    and n.copy_key in ('case.resolved', 'case.reopened', 'case.member.closed', 'case.member.closed.several', 'case.member.reopened', 'case.member.reopened.several', 'case.member.outcome', 'case.steward.closed', 'case.steward.closed.several', 'case.steward.reopened', 'case.steward.reopened.several');
  if not found then
    return null;
  end if;
  -- The notice names no case. The case whose status changed, or whose outcome was
  -- written, in the save that sent it is the one it is about. Who may no longer
  -- open that case, or was told about several, gets no case back.
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('caseId', c.id, 'part', case when c.user_id = caller then 'member' else 'steward' end))
  into about
  from public.member_cases c
  where (c.user_id = caller or c.steward_user_id = caller) and c.learning_undone_at is null
    and (exists (select 1 from private.casework_record_versions v
        where v.case_id = c.id and v.record_table = 'member_cases' and v.op = 'UPDATE'
          and v.at >= told_at and v.at < told_at + interval '10 minutes'
          and (v.new_row ->> 'updated_at')::timestamptz = told_at
          and v.new_row ->> 'status' is distinct from v.old_row ->> 'status')
      or exists (select 1 from public.member_case_outcomes o where o.case_id = c.id and o.updated_at = told_at))
    and private.chapter_case_readable(c);
  return case when pg_catalog.jsonb_array_length(about) = 1 then about -> 0 end;
end;
$function$;
revoke all on function public.open_case_notice(uuid) from public, anon, authenticated, service_role;
grant execute on function public.open_case_notice(uuid) to authenticated;
comment on function public.open_case_notice(uuid) is
  '#16618: the case that the readers own closing, reopening or outcome notice is about, while they may still open it. Null for several cases, a lost access or somebody elses notice.';

create function public.coordinator_update_case(p_case_id uuid, p_expected_updated_at timestamptz, p_status text, p_step text,
  p_deadline date, p_reason text, p_articles text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  perform private.require_case_version(p_case_id, p_expected_updated_at);
  return public.coordinator_update_case(p_case_id => p_case_id, p_status => p_status, p_step => p_step,
    p_deadline => p_deadline, p_reason => p_reason, p_articles => p_articles);
end;
$function$;
revoke all on function public.coordinator_update_case(uuid,timestamptz,text,text,date,text,text) from public, anon, authenticated, service_role;
grant execute on function public.coordinator_update_case(uuid,timestamptz,text,text,date,text,text) to authenticated;
comment on function public.coordinator_update_case(uuid,timestamptz,text,text,date,text,text) is
  '#16618: public.coordinator_update_case for the version of the case the page showed.';

create function public.coordinator_move_case_deadline_earlier(p_case_id uuid, p_expected_updated_at timestamptz, p_expected_deadline date, p_deadline date, p_reason text,
  p_status text, p_articles text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  perform private.require_case_version(p_case_id, p_expected_updated_at);
  return public.coordinator_move_case_deadline_earlier(p_case_id => p_case_id, p_expected_deadline => p_expected_deadline,
    p_deadline => p_deadline, p_reason => p_reason, p_status => p_status, p_articles => p_articles);
end;
$function$;
revoke all on function public.coordinator_move_case_deadline_earlier(uuid,timestamptz,date,date,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.coordinator_move_case_deadline_earlier(uuid,timestamptz,date,date,text,text,text) to authenticated;
comment on function public.coordinator_move_case_deadline_earlier(uuid,timestamptz,date,date,text,text,text) is
  '#16618: public.coordinator_move_case_deadline_earlier for the version of the case the page showed.';

create function public.coordinator_record_case_outcome(p_case_id uuid, p_expected_updated_at timestamptz, p_outcome text, p_summary text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  perform private.require_case_version(p_case_id, p_expected_updated_at);
  return public.coordinator_record_case_outcome(p_case_id => p_case_id, p_outcome => p_outcome, p_summary => p_summary);
end;
$function$;
revoke all on function public.coordinator_record_case_outcome(uuid,timestamptz,text,text) from public, anon, authenticated, service_role;
grant execute on function public.coordinator_record_case_outcome(uuid,timestamptz,text,text) to authenticated;
comment on function public.coordinator_record_case_outcome(uuid,timestamptz,text,text) is
  '#16618: public.coordinator_record_case_outcome for the version of the case the page showed.';

create function public.casework_bulk_update_cases(p_case_ids uuid[], p_expected_status text, p_next_status text, p_next_step text, p_idempotency_key uuid, p_expected_versions jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  return private.casework_change_cases(p_case_ids, p_expected_status, p_next_status, p_next_step, p_idempotency_key,
    coalesce(p_expected_versions, '{}'::jsonb), true);
end;
$function$;
revoke all on function public.casework_bulk_update_cases(uuid[],text,text,text,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.casework_bulk_update_cases(uuid[],text,text,text,uuid,jsonb) to authenticated;
comment on function public.casework_bulk_update_cases(uuid[],text,text,text,uuid,jsonb) is
  '#16618: public.casework_bulk_update_cases for the versions the page showed ({case id: updated_at}); answers with the count and who was told.';

create function public.casework_apply_macro(p_macro_id uuid, p_case_ids uuid[], p_idempotency_key uuid, p_expected_state text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[(select auth.uid())], p_case_ids);
  perform private.casework_require_mfa();
  perform 1 from public.member_cases c where c.id = any(p_case_ids) and private.casework_staff_can_change(c.id) order by c.id for update;
  -- Who may not see the macro or a case gets that refusal, never this one.
  if public.casework_get_macro_state(p_macro_id, p_case_ids) is distinct from p_expected_state then
    raise exception 'macro cases changed' using errcode = 'PT409';
  end if;
  return public.casework_apply_macro(p_macro_id, p_case_ids, p_idempotency_key);
end;
$function$;
revoke all on function public.casework_apply_macro(uuid,uuid[],uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.casework_apply_macro(uuid,uuid[],uuid,text) to authenticated;
comment on function public.casework_apply_macro(uuid,uuid[],uuid,text) is
  '#16618: public.casework_apply_macro for the state the closing question was read in.';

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

create or replace function public.coordinator_move_case_deadline_earlier(
  p_case_id uuid, p_expected_deadline date, p_deadline date, p_reason text,
  p_status text default null, p_articles text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  old_case public.member_cases%rowtype;
  changed public.member_cases%rowtype;
  clean_reason text;
  clean_articles text;
  article_before jsonb;
  article_after jsonb;
  told jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  -- Set here: no declaration works out a value before the case lock is taken.
  told := '[]'::jsonb;
  perform private.casework_require_mfa();
  -- The one rule for who may change a case's deadline, and its row lock.
  old_case := private.coordinator_case_for_update(p_case_id);
  clean_reason := pg_catalog.btrim(coalesce(p_reason, ''));
  if pg_catalog.char_length(clean_reason) not between 1 and 1000 then
    raise exception 'reason must be 1-1000 characters' using errcode = '22023';
  end if;
  if p_deadline is null then
    raise exception 'deadline may not be cleared' using errcode = '22023';
  end if;
  if not pg_catalog.isfinite(p_deadline) then
    raise exception 'invalid deadline' using errcode = '22023';
  end if;
  -- The person confirmed a move from the date they saw. Any other date on the
  -- case now, earlier or later, is one they have not seen.
  if old_case.deadline is distinct from p_expected_deadline then
    raise exception 'case deadline changed' using errcode = 'PT409';
  end if;
  if old_case.deadline is null or p_deadline >= old_case.deadline then
    raise exception 'deadline is not earlier' using errcode = '22023';
  end if;
  if p_status is not null and p_status not in ('active', 'resolved') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  clean_articles := case when p_articles is null then old_case.articles else pg_catalog.btrim(p_articles) end;
  if p_articles is not null and pg_catalog.char_length(clean_articles) > 500 then
    raise exception 'contract articles too long (500 characters max)' using errcode = '22023';
  end if;
  update public.member_cases
    set status = coalesce(p_status, old_case.status), deadline = p_deadline, articles = clean_articles
    where id = old_case.id returning * into changed;
  article_before := '{}'::jsonb;
  article_after := '{}'::jsonb;
  if old_case.articles is distinct from changed.articles then
    article_before := pg_catalog.jsonb_build_object('articles', old_case.articles);
    article_after := pg_catalog.jsonb_build_object('articles', changed.articles);
  end if;
  insert into public.coordinator_case_audit(case_id, user_id, actor_id, action, before_value, after_value, reason)
  values (old_case.id, old_case.user_id, (select auth.uid()), 'case_updated',
    pg_catalog.jsonb_build_object('status', old_case.status, 'step', old_case.step, 'deadline', old_case.deadline) || article_before,
    pg_catalog.jsonb_build_object('status', changed.status, 'step', changed.step, 'deadline', changed.deadline) || article_after,
    clean_reason);
  perform private.learning_case_journal('case_edit', changed.id, null);
  -- #16618: closing or reopening a case tells its member and its Steward.
  if changed.status is distinct from old_case.status then
    told := private.tell_case_status_change(
      pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('caseId', changed.id,
        'change', case changed.status when 'resolved' then 'closed' else 'reopened' end)), null);
  end if;
  return pg_catalog.jsonb_build_object('id', changed.id, 'status', changed.status, 'step', changed.step,
    'deadline', changed.deadline, 'articles', changed.articles, 'told', told);
end;
$function$;

create or replace function public.coordinator_record_case_outcome(p_case_id uuid, p_outcome text, p_summary text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare told jsonb := '[]'::jsonb; learning_parent uuid; learning_image jsonb; c public.member_cases%rowtype; prior public.member_case_outcomes%rowtype; saved public.member_case_outcomes%rowtype; clean_summary text := btrim(coalesce(p_summary,''));
begin
  c := private.coordinator_case_for_update(p_case_id);
  if p_outcome not in ('upheld','settled','withdrawn','denied','other') then raise exception 'invalid outcome' using errcode='22023'; end if;
  if char_length(clean_summary) not between 1 and 4000 then raise exception 'summary must be 1-4000 characters' using errcode='22023'; end if;
  select * into prior from public.member_case_outcomes where case_id=c.id;
  insert into public.member_case_outcomes(case_id,user_id,outcome,summary,recorded_by)
  values(c.id,c.user_id,p_outcome,clean_summary,(select auth.uid()))
  on conflict(case_id) do update set outcome=excluded.outcome,summary=excluded.summary,recorded_by=excluded.recorded_by,updated_at=now()
  returning * into saved;
  update public.member_cases set status='resolved' where id=c.id;
  -- One action: the status change is the parent, the outcome its child.
  learning_parent := private.learning_case_journal('case_edit', c.id, null);
  learning_image := case when prior.case_id is null then '{"existed": false}'::jsonb
    else pg_catalog.jsonb_build_object('existed', true, 'outcome', prior.outcome, 'summary', prior.summary, 'recorded_by', prior.recorded_by) end;
  -- The journal bounds a before-image by bytes (16,384); an earlier summary
  -- that does not fit keeps this outcome as recorded rather than block it.
  if pg_catalog.octet_length(learning_image::text) <= 16384 then
    perform private.learning_journal_append('case_outcome', 'public.member_case_outcomes', c.id::text, learning_parent,
      private.learning_fingerprint(private.learning_case_outcome_state(c.id)), null, learning_image);
  else
    perform private.learning_journal_append('case_outcome_kept', 'public.member_case_outcomes', c.id::text, learning_parent);
    -- The status change is the same action: keep it too, so the action is
    -- refused as a whole rather than partly undone.
    update private.learning_action_journal j
    set state = 'kept', kept_at = pg_catalog.clock_timestamp(), before_image = null, version = j.version + 1
    where j.id = learning_parent and j.state = 'active';
  end if;
  insert into public.coordinator_case_audit(case_id,user_id,actor_id,action,before_value,after_value)
  values(c.id,c.user_id,(select auth.uid()),'outcome_recorded',
    case when prior.case_id is null then null else jsonb_build_object('outcome',prior.outcome,'summary',prior.summary) end,
    jsonb_build_object('outcome',saved.outcome,'summary',saved.summary,'status','resolved'));
  -- #16618: this call closes the case (c is the row as it stood before the
  -- update, so a reopened case tells again), or it changes the outcome of a case
  -- that was closed already. The first tells the member and the Steward; the
  -- second is not a closing and tells the member that there is an outcome. A
  -- repeated press with the same outcome and summary sends nothing.
  if c.status is distinct from 'resolved' then
    told := private.tell_case_status_change(jsonb_build_array(jsonb_build_object('caseId', c.id, 'change', 'resolved')), null);
  elsif prior.case_id is null or prior.outcome is distinct from saved.outcome or prior.summary is distinct from saved.summary then
    told := private.tell_case_status_change(jsonb_build_array(jsonb_build_object('caseId', c.id, 'change', 'outcome')), null);
  end if;
  return jsonb_build_object('caseId',saved.case_id,'outcome',saved.outcome,'summary',saved.summary,'recordedAt',saved.recorded_at,'updatedAt',saved.updated_at,'told',told);
end;
end;
$$;

create or replace function public.casework_bulk_update_cases(p_case_ids uuid[], p_expected_status text, p_next_status text, p_next_step text, p_idempotency_key uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.casework_require_mfa();
  return (private.casework_change_cases(p_case_ids, p_expected_status, p_next_status, p_next_step, p_idempotency_key, null, true) ->> 'count')::integer;
end;
$function$;

create or replace function public.casework_apply_macro(p_macro_id uuid, p_case_ids uuid[], p_idempotency_key uuid)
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
  v_statuses jsonb;
  v_told jsonb;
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

  -- #16618: what the whole macro does to a case's status decides who is told, so a
  -- macro that closes and reopens a case in one press tells nobody.
  select pg_catalog.jsonb_object_agg(c.id::text, c.status) into v_statuses
  from public.member_cases c where c.id = any(p_case_ids);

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
          perform private.casework_change_cases(
            array[v_case.id], v_case.status, v_action->>'status', null, v_key, null, false);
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

create or replace function private.learning_undo_case(p_mode text, p_entry jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target uuid := (p_entry ->> 'target_id')::uuid;
  case_row public.member_cases%rowtype;
  earlier jsonb;
  blocking_file text;
begin
  if p_mode = 'lock' then
    perform 1 from public.member_cases c where c.id = target for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_case_state(target);
  elsif p_mode = 'before' then
    if p_entry ->> 'action_kind' = 'case_create' then return null; end if;
    return private.learning_case_state_from(
      (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  end if;
  select c.* into case_row from public.member_cases c where c.id = target;
  if p_mode = 'check' then
    -- Today's rule for changing the case: its owner, or staff who can work on it.
    if case_row.id is null or not private.mfa_satisfied() or not (
        (case_row.user_id = caller and private.chapter_case_readable(case_row))
        or private.casework_staff_can_access(case_row.id)
        -- Whoever opened the case at intake may undo that, under the same
        -- intake rule open_member_case applies, assigned or not.
        or (p_entry ->> 'action_kind' = 'case_create' and (
          private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
          or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')))) then
      raise exception 'you can no longer change this case' using errcode = '42501';
    end if;
    -- Undoing a member's own edit is still the member changing status,
    -- deadline and step: refused once a steward, a coordinator or an
    -- organization procedure holds the case, as update_my_member_case refuses
    -- the edit itself (#7980). Staff who can work on the case keep their undo,
    -- and so does an undo whose chain also undoes the caller's own creation of
    -- this case: the case goes as a whole, under the case_create checks below.
    if p_entry ->> 'action_kind' = 'case_edit' and not private.casework_staff_can_access(case_row.id)
       and not exists (
         select 1 from private.learning_action_journal created
         where created.id::text in (select pg_catalog.jsonb_array_elements_text(coalesce(p_entry -> 'chain_entry_ids', '[]'::jsonb)))
           and created.action_kind = 'case_create'
           and created.target_table = 'public.member_cases'
           and created.target_id = target::text
           and created.actor_user_id = caller)
       and private.member_case_managed(case_row) then
      raise exception 'case is managed by its representative' using errcode = '42501';
    end if;
    -- A step this edit moved cannot go back by hand once a procedure governs
    -- the case: the procedure's own transition is the only way to move it.
    -- The step is the one the newer undos in this chain leave (projected).
    if p_entry ->> 'action_kind' = 'case_edit'
       and coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) is distinct from (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)
       and private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null
       -- A step the caller's own transition moved goes back by the reverse
       -- transition (20261104123000); any other step change still does not.
       and not exists (select 1 from public.casework_step_transitions st
         where st.case_id = target and st.to_step = coalesce(p_entry -> 'projected_state' ->> 'step', case_row.step) and st.transitioned_by = caller
           and st.from_step = (select v.old_row ->> 'step' from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint)) then
      raise exception 'this case now follows a procedure; move its step there' using errcode = '55000';
    end if;
    -- #13080: another person's archived upload blocks undoing the case's
    -- creation (20261206104190), because the case would go and the file
    -- with it, where no restore reaches. The refusal keeps its message and
    -- names the file in its detail.
    if p_entry ->> 'action_kind' = 'case_create' then
      select f.filename into blocking_file from public.member_case_files f
        where f.case_id = target and f.removal_requested_at is null
          and f.archived_at is not null and f.uploaded_by is distinct from caller
        order by f.archived_at, f.id limit 1;
      if blocking_file is not null then
        raise exception 'someone else has changed this since' using errcode = 'PT409',
          detail = pg_catalog.format('archived file: %s', blocking_file);
      end if;
    end if;
    -- Opening a case is undone only while nobody else has worked on it:
    -- no one else's note, contact, file, outcome, audited action or change
    -- in its history.
    if p_entry ->> 'action_kind' = 'case_create' and (
        exists (select 1 from public.member_case_updates u
          where u.case_id = target and u.learning_undone_at is null and u.author_user_id is distinct from caller)
        or exists (select 1 from public.member_case_files f
          where f.case_id = target and f.removal_requested_at is null and f.uploaded_by is distinct from caller)
        or exists (select 1 from public.member_case_outcomes o where o.case_id = target and o.recorded_by is distinct from caller)
        or exists (select 1 from public.member_case_contacts k where k.case_id = target and k.coordinator_id is distinct from caller)
        or exists (select 1 from public.coordinator_case_audit a where a.case_id = target and a.actor_id is distinct from caller)
        -- A President's review and a steward's identity-privacy decision
        -- leave no case history row, so they are checked here (#7000 r2s2, r2g1).
        or exists (select 1 from public.member_vp_case_reviews r where r.case_id = target and r.reviewed_by is distinct from caller)
        -- An administrator's Action Lab action on the case (#7000 r3s3).
        or exists (select 1 from public.organization_object_action_runs a
          where a.target_kind = 'member_case' and a.target_id = target and a.actor_user_id is distinct from caller)
        or exists (select 1 from public.member_admin_audit a
          where a.action = 'grievance_identity_visibility_updated' and a.detail ->> 'caseId' = target::text
            and a.actor is distinct from caller)
        or exists (select 1 from private.casework_record_versions v
          where v.case_id = target and v.actor is not null and v.actor is distinct from caller)) then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    -- Conversion also changed a staff-managed report. Changing the task or
    -- case alone is insufficient: recheck convert_member_intake_report's
    -- current role and same-chapter readable-profile predicate before any
    -- restoring write. An ordinary creation carries no report image.
    if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is not null
       and (not public.member_has_role(array['steward', 'coordinator'])
         or not exists (
           select 1 from public.member_intake_reports r
           join public.member_profiles p on p.id = caller
           where r.id = (p_entry -> 'before_image' -> 'intake_report' ->> 'id')::uuid
             and p.chapter_id = r.chapter_id
             -- #12830: and convert's unit scope.
             and private.intake_owner_in_actor_scope(caller, r.reporter_id, r.chapter_id))) then
      raise exception 'intake staff role required' using errcode = '42501';
    end if;
    if p_entry ->> 'action_kind' = 'case_create' then
      -- Ordinary staff intake uses open_member_case's current predicate.
      -- Conversion, import and approved forms have their own gates instead;
      -- none acquires an unrelated intake requirement from this handler.
      if p_entry -> 'before_image' -> 'intake_report' ->> 'id' is null
         and not exists (select 1 from public.member_forms f where f.case_id = target)
         and not exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and case_row.user_id is distinct from caller
         and not (private.chapter_case_intake_role_allows(case_row.user_id, 'steward')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'coordinator')
           or private.chapter_case_intake_role_allows(case_row.user_id, 'admin')) then
        raise exception 'case intake authority required' using errcode = '42501';
      end if;
      -- Freeing an approved form is open_form_as_case's steward-only action,
      -- even when an admin or coordinator could otherwise open a case.
      -- Evaluate the unlinked form the forward writer saw, without changing
      -- its stored row: linked-case readability is not form-opening authority.
      if exists (select 1 from public.member_forms f where f.case_id = target)
         and (not public.member_has_role(array['steward']) or exists (
           select 1 from public.member_forms f where f.case_id = target
             and (f.user_id = caller or not private.member_form_scope_and_identity_allowed(
                 pg_catalog.jsonb_populate_record(f, '{"case_id": null}'::jsonb))
               or not private.steward_reads_form(f.id)
               or not public.staff_can_see_user(f.user_id, 'steward')))) then
        raise exception 'steward role and form scope required' using errcode = '42501';
      end if;
      -- Import children retain the parent's provenance. A broad case role
      -- must not stand in for the import writer's current organization admin.
      if exists (select 1 from private.learning_action_journal j
           where j.id = (p_entry ->> 'parent_entry_id')::uuid and j.action_kind = 'case_operations_import')
         and private.require_member_operations_admin() is distinct from case_row.organization_id then
        raise exception 'admin role required' using errcode = '42501';
      end if;
    end if;
    -- A report the record was converted from must still stand as conversion
    -- left it; anyone's later triage refuses the undo.
    if not private.learning_intake_report_unchanged(p_entry -> 'before_image' -> 'intake_report') then
      raise exception 'someone else has changed this since' using errcode = 'PT409';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;
  -- #12684: an undo erases practice data, so no frozen Casework week of the
  -- organization keeps counting it; each reader's next read recomputes the
  -- weeks under the live guard. The exclusive graph lock is already held.
  delete from private.pulse_casework_frozen_weeks w where w.organization_id = case_row.organization_id;

  if p_entry ->> 'action_kind' = 'case_create' then
    update public.member_cases c set learning_undone_at = pg_catalog.clock_timestamp()
    where c.id = target and c.learning_undone_at is null;
    -- A form the case was opened from can be opened as a case again.
    update public.member_forms f set case_id = null, updated_at = pg_catalog.now() where f.case_id = target;
    -- An intake report converted into the case goes back to how it stood.
    perform private.learning_restore_intake_report(p_entry -> 'before_image' -> 'intake_report');
    return null;
  end if;
  earlier := private.learning_case_state_from(
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  if earlier is null then
    raise exception 'this practice action can no longer be undone' using errcode = '55000';
  end if;
  perform private.restore_case_deadline_zone('member_cases', target,
    (select v.old_row from private.casework_record_versions v where v.id = (p_entry ->> 'before_ref')::bigint));
  update public.member_cases c
  set title = earlier ->> 'title', deadline = (earlier ->> 'deadline')::date, case_type = earlier ->> 'case_type',
      articles = earlier ->> 'articles', status = earlier ->> 'status', description = earlier ->> 'description',
      filing_status = earlier ->> 'filing_status', incident_date = (earlier ->> 'incident_date')::date,
      remedy_sought = earlier ->> 'remedy_sought'
  where c.id = target;
  -- An unused restore never outlives its statement.
  perform pg_catalog.set_config('unionground.case_deadline_zone_restore', '', true);
  -- The step guard fires only on a real change; a step the edit did not
  -- move is left alone.
  if case_row.step is distinct from earlier ->> 'step' then
    if private.casework_resolve_procedure(case_row.organization_id, case_row.chapter_id, case_row.case_type) is not null then
      perform private.learning_reverse_transition(target, case_row.step, earlier ->> 'step');
    end if;
    update public.member_cases c set step = earlier ->> 'step' where c.id = target;
  end if;
  -- #16618: whoever was told that the case closed or reopened hears that it was undone.
  perform private.tell_case_status_undone(target, p_entry);
  return null;
end;
end;
$function$;

-- #16621 ----------------------------------------------------------------
do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.get_case_queue_next_actions(text,integer)', '9ec71801245020c141dbf014e726ef5c')
  ) v(signature, digest) loop
    if not exists (select 1 from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(reviewed.signature) and pg_catalog.md5(p.prosrc) = reviewed.digest
        and p.prosecdef and p.proconfig = array['search_path=""'] and p.proowner::pg_catalog.regrole::text = 'postgres') then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
  for reviewed in select * from (values
    ('private.case_no_deadline_applies(uuid)'),
    ('public.casework_get_no_deadline(uuid)'),
    ('public.casework_set_no_deadline(uuid,boolean)')
  ) v(signature) loop
    if pg_catalog.to_regprocedure(reviewed.signature) is not null then
      raise exception 'already installed: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end;
$preflight$;

create function private.case_no_deadline_applies(p_case_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  -- The last word counts, and it was about the case as it then stood: a date on the case
  -- itself or one recorded beside it since, or another step, which has a time limit of its
  -- own, ends it. It can only be said while the case has no date, so any date is a later one.
  select coalesce((
    select said.metadata ->> 'decision' = 'none_applies'
      and c.deadline is null and c.step is not distinct from said.metadata ->> 'step'
      -- Also a date on the case that was taken off again: a member or an undo can do that.
      and not exists (select 1 from private.casework_record_versions v where v.case_id = p_case_id and v.record_table = 'member_cases'
        and v.op = 'UPDATE' and v.at > said.created_at and v.new_row ->> 'deadline' is distinct from v.old_row ->> 'deadline')
      and not exists (select 1 from public.casework_deadlines d where d.case_id = p_case_id and d.created_at > said.created_at)
      and not exists (select 1 from public.casework_step_transitions s where s.case_id = p_case_id and s.created_at > said.created_at)
    from public.casework_audit_events said join public.member_cases c on c.id = said.case_id
    where said.case_id = p_case_id and said.event_type = 'deadline_decided' and said.entity_type = 'case' and said.entity_id = p_case_id
    order by said.created_at desc, said.id desc limit 1), false);
$function$;
revoke all on function private.case_no_deadline_applies(uuid) from public, anon, authenticated, service_role;
comment on function private.case_no_deadline_applies(uuid) is
  '#16621: whether somebody said that no deadline applies to the case as it stands: the last such word in its history, until it is taken back, a date is recorded, on the case or beside it, or the case is on another step.';

create function public.casework_get_no_deadline(p_case_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.casework_staff_can_read(p_case_id) then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  return pg_catalog.jsonb_build_object('caseId', p_case_id, 'noneApplies', private.case_no_deadline_applies(p_case_id));
end;
$function$;
revoke all on function public.casework_get_no_deadline(uuid) from public, anon, authenticated, service_role;
grant execute on function public.casework_get_no_deadline(uuid) to authenticated;
comment on function public.casework_get_no_deadline(uuid) is
  '#16621: whether somebody said that no deadline applies to this case. Read by the staff who can read the case.';

create function public.casework_set_no_deadline(p_case_id uuid, p_none_applies boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  v_case public.member_cases%rowtype;
  v_changes boolean;
begin
  perform private.lock_case_graph(array[auth.uid()], array[p_case_id]);
  perform private.casework_require_mfa();
  if p_none_applies is null then
    raise exception 'say whether a deadline applies' using errcode = '22023';
  end if;
  select c.* into v_case from public.member_cases c
  where c.id = p_case_id and private.casework_staff_can_change(c.id) for update of c;
  if not found then
    raise exception 'case not found' using errcode = 'P0002';
  end if;
  if v_case.status is distinct from 'active' then
    raise exception 'case is closed' using errcode = 'PT409';
  end if;
  -- Somebody recorded a date meanwhile: it stays, and nobody says that none applies.
  if p_none_applies and exists (select 1 from private.case_next_deadline(v_case.id, v_case.deadline, v_case.time_zone)) then
    raise exception 'case has a deadline' using errcode = 'PT409';
  end if;
  v_changes := private.case_no_deadline_applies(v_case.id) is distinct from p_none_applies;
  if v_changes then
    insert into public.casework_audit_events(
      organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
    values (v_case.organization_id, v_case.chapter_id, v_case.id, (select auth.uid()), 'deadline_decided', 'case', v_case.id,
      pg_catalog.jsonb_build_object('decision', case when p_none_applies then 'none_applies' else 'none_applies_withdrawn' end,
        'step', v_case.step));
  end if;
  return pg_catalog.jsonb_build_object('caseId', v_case.id, 'noneApplies', p_none_applies, 'changed', v_changes);
end;
end;
$function$;
revoke all on function public.casework_set_no_deadline(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.casework_set_no_deadline(uuid,boolean) to authenticated;
comment on function public.casework_set_no_deadline(uuid,boolean) is
  '#16621: whoever works the case says that no deadline applies, or takes that back. Kept in the case history with the person, the time and the step; refused while a date runs on the case.';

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

notify pgrst, 'reload schema';
commit;
