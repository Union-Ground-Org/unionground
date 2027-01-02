-- Shared demo case writes server refusal.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.to_regprocedure('private.is_shared_demo_persona_user(uuid)') is null then
    raise exception 'shared demo persona predicate is missing' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.record_member_access_event(uuid,uuid,text,text,text)'::regprocedure)) is distinct from '7dbb350c252c751b896752c0e35e2c95' then
    raise exception 'unreviewed predecessor: public.record_member_access_event(uuid,uuid,text,text,text)' using errcode = '55000';
  end if;
end;
$predecessor$;

create function private.guard_shared_demo_case_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor uuid := (select auth.uid());
  row_data jsonb;
  target_case uuid;
  case_owner uuid;
begin
  if actor is null
     or coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') = 'on'
     or not private.is_shared_demo_persona_user(actor) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- The row as it stood: an update or delete is judged by the case it was on.
  row_data := pg_catalog.to_jsonb(case when tg_op = 'INSERT' then new else old end);
  target_case := case tg_table_name
    when 'member_cases' then (row_data ->> 'id')::uuid
    when 'casework_entity_links' then (row_data ->> 'source_case_id')::uuid
    when 'casework_alert_acknowledgements' then (select p.case_id from public.casework_alerts p where p.id = (row_data ->> 'alert_id')::uuid)
    when 'casework_checklist_items' then (select p.case_id from public.casework_checklists p where p.id = (row_data ->> 'checklist_id')::uuid)
    when 'casework_deadline_extensions' then (select p.case_id from public.casework_deadlines p where p.id = (row_data ->> 'deadline_id')::uuid)
    when 'casework_management_addenda' then (select p.case_id from public.casework_management_entries p where p.id = (row_data ->> 'entry_id')::uuid)
    else (row_data ->> 'case_id')::uuid
  end;
  if tg_table_name = 'member_cases' then
    case_owner := (row_data ->> 'user_id')::uuid;
  else
    select c.user_id into case_owner from public.member_cases c where c.id = target_case;
  end if;
  -- A retaliation report not yet on a case belongs to the member who made it.
  if case_owner is null and tg_table_name = 'casework_retaliation_reports' then
    case_owner := (row_data ->> 'reporter_user_id')::uuid;
  end if;
  -- A member persona's own case stays theirs to work, as on the website.
  if case_owner is not null and case_owner = actor then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'shared demo case writes are practice only'
    using errcode = '42501', hint = 'shared-demo-practice-only';
end;
$function$;
revoke all on function private.guard_shared_demo_case_write() from public, anon, authenticated, service_role;
comment on function private.guard_shared_demo_case_write() is
  'Refuses a shared SAMPLE persona''s write to another member''s case (the case row and its notes, contacts, outcomes, step transitions, deadlines and extensions, alerts and acknowledgements, reminders, checklists and items, access grants, retaliation flags, strength scores, management log, case links, leadership reviews, retaliation reports, intake drafts and retaliation patterns) with 42501 shared-demo-practice-only; operator maintenance is the seed and scrub escape hatch (#14734).';

create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.member_cases
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.member_case_updates
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.member_case_contacts
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.member_case_outcomes
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_step_transitions
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_deadlines
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_alerts
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_reminders
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_checklists
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_access_grants
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_retaliation_flags
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_strength_analyses
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_management_entries
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.member_vp_case_reviews
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_retaliation_reports
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_intake_drafts
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_alert_acknowledgements
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_checklist_items
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_deadline_extensions
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_management_addenda
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_entity_links
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_management_people
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_retaliation_patterns
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_retaliation_pattern_notes
  for each row execute function private.guard_shared_demo_case_write();
create trigger a01_guard_shared_demo_case_write
  before insert or update or delete on public.casework_retaliation_pattern_reports
  for each row execute function private.guard_shared_demo_case_write();

-- public.record_member_access_event(uuid,uuid,text,text,text): a shared persona's case entry is answered as recorded and kept out of the database.
CREATE OR REPLACE FUNCTION public.record_member_access_event(p_expected_organization_id uuid, p_subject_user_id uuid, p_action text, p_entity_type text, p_entity_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.mi1_require_expected_selected_organization(p_expected_organization_id);
  caller uuid := (select auth.uid());
  selected_chapter text := private.current_member_chapter();
  role text;
  saved public.member_access_events%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not (
    private.has_organization_role(
      org,
      array['steward', 'coordinator', 'advisor', 'admin', 'vp']
    )
    or (
      selected_chapter is not null
      and exists (
        select 1
        from public.chapters chapter
        where chapter.id = selected_chapter
          and chapter.organization_id = org
      )
      and private.member_has_chapter_staff_grant(
        selected_chapter,
        array['steward', 'coordinator', 'advisor', 'admin', 'vp']
      )
    )
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_subject_user_id is null or p_subject_user_id is not distinct from caller then
    raise exception 'cannot record self access' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('viewed_profile', 'viewed_case', 'updated_profile', 'updated_case') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  if p_entity_type is null or p_entity_type not in ('member', 'case') then
    raise exception 'invalid entity' using errcode = '22023';
  end if;
  if (p_action in ('viewed_profile', 'updated_profile') and p_entity_type <> 'member')
    or (p_action in ('viewed_case', 'updated_case') and p_entity_type <> 'case')
    or (p_entity_id is not null and pg_catalog.char_length(p_entity_id) not between 1 and 80)
    or (p_entity_type = 'case' and p_entity_id is null)
  then
    raise exception 'invalid entity' using errcode = '22023';
  end if;
  if not exists (
    select 1
    from public.organization_memberships membership
    where membership.organization_id = org
      and membership.user_id = p_subject_user_id
      and membership.status = 'active'
  ) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select hat.role into role
  from (
    select r.role
    from public.organization_role_grants r
    where r.organization_id = org
      and r.user_id = caller
    union
    select rc.role
    from public.member_role_chapters rc
    join public.chapters chapter
      on chapter.id = rc.chapter_id
     and chapter.organization_id = org
    join public.member_chapter_memberships m
      on m.user_id = rc.user_id
     and m.chapter_id = rc.chapter_id
     and m.status = 'active'
    where rc.user_id = caller
      and rc.chapter_id = selected_chapter
  ) hat
  where hat.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    and public.staff_can_see_user(p_subject_user_id, hat.role)
  order by case hat.role
    when 'admin' then 1
    when 'vp' then 2
    when 'coordinator' then 3
    when 'advisor' then 4
    when 'steward' then 5
    else 6
  end
  limit 1;
  if role is null then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- #14734: a shared SAMPLE demo persona's case entry stays in the visit, as
  -- the website's desks already keep it. The checks above still ran; answer
  -- as recorded and write nothing (no entry, no tenant audit row), so the
  -- shared account's history gains nothing and a released phone build, which
  -- opens a case only after its entry answers, still opens the seeded case.
  if p_entity_type = 'case' and private.is_shared_demo_persona_user(caller) then
    return pg_catalog.jsonb_build_object('ok', true, 'id', null, 'organizationId', org, 'practice', true);
  end if;
  -- #14598: a staff case write records its own updated_case entry in the
  -- write's transaction. A released phone build still sends one after the
  -- write; answer it with the entry already on record instead of a second.
  if p_action = 'updated_case' then
    select e.* into saved
    from public.member_access_events e
    where e.organization_id = org
      and e.subject_user_id = p_subject_user_id
      and e.actor_user_id = caller
      and e.action = 'updated_case'
      and e.entity_type = 'case'
      and e.entity_id = nullif(p_entity_id, '')
      and e.occurred_at > pg_catalog.now() - interval '10 minutes'
    order by e.occurred_at desc
    limit 1;
    if saved.id is not null then
      return pg_catalog.jsonb_build_object('ok', true, 'id', saved.id, 'organizationId', org);
    end if;
  end if;
  insert into public.member_access_events (
    organization_id, subject_user_id, actor_user_id, actor_role, action, entity_type, entity_id
  ) values (
    org, p_subject_user_id, caller, role, p_action, p_entity_type, nullif(p_entity_id, '')
  )
  returning * into saved;
  perform private.mi1_write_tenant_audit(org, 'member_access_recorded', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'userId', p_subject_user_id,
    'action', p_action,
    'entityType', p_entity_type,
    'entityId', nullif(p_entity_id, '')
  ));
  return pg_catalog.jsonb_build_object('ok', true, 'id', saved.id, 'organizationId', org);
end;
end;
$function$;

-- Review the new triggers and their function; an unreviewed dependency
-- blocks account deletion.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and object_name = 'a01_guard_shared_demo_case_write' and schema_name = 'public' and table_name in (
        'member_cases',
        'member_case_updates',
        'member_case_contacts',
        'member_case_outcomes',
        'casework_step_transitions',
        'casework_deadlines',
        'casework_alerts',
        'casework_reminders',
        'casework_checklists',
        'casework_access_grants',
        'casework_retaliation_flags',
        'casework_strength_analyses',
        'casework_management_entries',
        'member_vp_case_reviews',
        'casework_retaliation_reports',
        'casework_intake_drafts',
        'casework_alert_acknowledgements',
        'casework_checklist_items',
        'casework_deadline_extensions',
        'casework_management_addenda',
        'casework_entity_links',
        'casework_management_people',
        'casework_retaliation_patterns',
        'casework_retaliation_pattern_notes',
        'casework_retaliation_pattern_reports'))
   or (kind = 'function' and schema_name = 'private' and object_name in (
        'guard_shared_demo_case_write()',
        'is_shared_demo_persona_user(p_user uuid)',
        'is_shared_demo_persona_email(p_email text)'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_shared_demo_case_write_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the shared demo case guard: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
       from private.account_lifecycle_referential_action_trigger_issues() i);
  end if;
end;
$assert_shared_demo_case_write_lifecycle$;

notify pgrst, 'reload schema';
commit;
