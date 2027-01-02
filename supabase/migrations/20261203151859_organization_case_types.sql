-- REQ-UNIONGROUND-CASE-TYPES-ARE-ONE-FIXED-LIST-OF-SIX-20261122, Part A (#9496)
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(
    'public.create_member_case(text,date,text,text)'
  ))) is distinct from '90f74f3b3678cf0b674e14267fb697f7' then
    raise exception 'unreviewed predecessor: public.create_member_case' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(
    'public.open_member_case(uuid,text,text,text,date,text,date,text,text,boolean)'
  ))) is distinct from 'ec94b0639bfed919126ba388249ff030' then
    raise exception 'unreviewed predecessor: public.open_member_case' using errcode = '55000';
  end if;
end;
$predecessors$;

-- Take the common write lock before locking catalog relations for DDL.
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

-- #9496, Part A: organization-owned case keys, with starter keys matching
-- the strings current web, phone, exports and Pulse already read.

create table public.organization_case_types (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  type_key text not null check (type_key = pg_catalog.btrim(type_key) and pg_catalog.char_length(type_key) between 1 and 100),
  label_en text not null check (pg_catalog.char_length(pg_catalog.btrim(label_en)) between 1 and 100),
  label_es text not null check (pg_catalog.char_length(pg_catalog.btrim(label_es)) between 1 and 100),
  active boolean not null default true,
  primary key (organization_id, type_key)
);

comment on table public.organization_case_types is
  'Organization case catalog. Inactive types remain readable for existing cases; only active keys are accepted by case intake.';
comment on column public.organization_case_types.type_key is
  'Stable case_type value. Labels may change without changing the key used by cases, procedures or saved filters.';

alter table public.organization_case_types enable row level security;
revoke all on table public.organization_case_types from public, anon, authenticated, service_role;
grant select on table public.organization_case_types to authenticated, service_role;

create policy organization_case_types_member_read on public.organization_case_types
  for select to authenticated
  using (organization_id = (select private.current_member_organization()));
comment on policy organization_case_types_member_read on public.organization_case_types is
  'Members read the catalog for their active organization. Inactive keys stay visible for historical case labels.';

create policy mfa_assurance on public.organization_case_types
  as restrictive for all to authenticated
  using ((select private.mfa_satisfied()))
  with check ((select private.mfa_satisfied()));
comment on policy mfa_assurance on public.organization_case_types is
  'Organization catalog reads require the same session assurance as other member tables.';

create function private.default_organization_case_types()
returns table(type_key text, label_en text, label_es text)
language sql immutable set search_path = ''
as $function$
  values
    ('Discipline', 'Discipline', 'Disciplina'),
    ('Scheduling', 'Scheduling', 'Horarios'),
    ('Telework', 'Telework', 'Teletrabajo'),
    ('Safety', 'Safety', 'Seguridad'),
    ('Pay', 'Pay', 'Salario'),
    ('Other', 'Other', 'Otro')
$function$;
revoke all on function private.default_organization_case_types() from public, anon, authenticated, service_role;

create function private.seed_new_organization_case_types()
returns trigger
language plpgsql security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  insert into public.organization_case_types (organization_id, type_key, label_en, label_es)
  select new.id, d.type_key, d.label_en, d.label_es
  from private.default_organization_case_types() d;
  return null;
end;
$function$;
revoke all on function private.seed_new_organization_case_types() from public, anon, authenticated, service_role;

-- Install the trigger before taking the backfill snapshot. Its table lock
-- serializes this transaction against inserts into organizations.
create trigger organization_case_types_seed_after_insert
after insert on public.organizations
for each row execute function private.seed_new_organization_case_types();

insert into public.organization_case_types (organization_id, type_key, label_en, label_es)
select o.id, d.type_key, d.label_en, d.label_es
from public.organizations o
cross join private.default_organization_case_types() d;

-- Organization children participate in the same write graph as their parent,
-- including an organization delete's cascade and future catalog edits.
create trigger a00_case_graph_lock before insert or update or delete on public.organization_case_types
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on public.organization_case_types
for each row execute function private.lock_case_graph_row_keys('', '');

CREATE OR REPLACE FUNCTION public.create_member_case(p_title text, p_deadline date, p_case_type text, p_articles text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  case_org := private.member_organization_for(caller);
  if case_org is null then
    raise exception 'case owner requires a current organization chapter' using errcode = '23514';
  end if;
  if not exists (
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
      insert into public.member_cases (user_id, organization_id, reference, title, deadline, case_type, articles, step)
      values (caller, case_org, ref, clean_title, p_deadline, p_case_type, clean_articles, 'Intake')
      returning id into new_case;
      exit;
    exception when unique_violation then
      if attempts >= 5 then
        raise exception 'could not allocate a case reference' using errcode = '23505';
      end if;
    end;
  end loop;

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
    'caseId', new_case,
    'reference', ref,
    'awardedPoints', coalesce(awarded, 0));
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.open_member_case(p_member_id uuid, p_title text, p_case_type text, p_articles text, p_deadline date, p_description text, p_incident_date date, p_remedy_sought text, p_filing_status text, p_assign_self boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
begin
  perform private.lock_message_lifecycle();
declare
  caller uuid;
  clean_title text;
  clean_articles text;
  clean_description text;
  clean_remedy text;
  steward_scope boolean;
  assign boolean;
  steward_label text;
  actor_label text;
  created jsonb;
  ref text;
  new_case uuid;
  attempts integer;
  today date;
  case_org uuid;
begin
  caller := (select auth.uid());
  -- The intake's member: the named one, or the caller filing their own.
  case_org := private.member_organization_for(coalesce(p_member_id, caller));
  today := private.local_day(private.record_time_zone(case_org,
    (select p.chapter_id from public.member_profiles p where p.id = coalesce(p_member_id, caller))), pg_catalog.now());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  clean_description := nullif(pg_catalog.btrim(coalesce(p_description, '')), '');
  clean_remedy := nullif(pg_catalog.btrim(coalesce(p_remedy_sought, '')), '');
  -- Bounds are raised, never clipped, as in public.create_member_case.
  if pg_catalog.char_length(clean_description) > 10000 then
    raise exception 'case description too long (10000 characters max)' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_remedy) > 2000 then
    raise exception 'remedy sought too long (2000 characters max)' using errcode = '22023';
  end if;
  if p_filing_status is not null and p_filing_status not in ('informal', 'filed') then
    raise exception 'invalid filing status' using errcode = '22023';
  end if;
  if p_incident_date is not null
     and (p_incident_date < today - 3650 or p_incident_date > today + 1) then
    raise exception 'incident date out of range' using errcode = '22023';
  end if;

  -- The member's own intake keeps every rule, reference and award of
  -- public.create_member_case and adds the details to that same row.
  if p_member_id is null or p_member_id = caller then
    created := public.create_member_case(p_title, p_deadline, p_case_type, p_articles);
    update public.member_cases set
      description = clean_description,
      incident_date = p_incident_date,
      remedy_sought = clean_remedy,
      filing_status = p_filing_status
    where id = (created->>'caseId')::uuid and user_id = caller;
    -- The details are a later step on the case create_member_case journalled,
    -- so undoing the case undoes both, newest first.
    perform private.learning_case_journal('case_edit', (created->>'caseId')::uuid, null);
    return created || pg_catalog.jsonb_build_object('assigned', false);
  end if;

  -- A case opened for another member: staff in the member's scope only.
  if not public.member_has_role(array['steward', 'coordinator', 'admin']) then
    raise exception 'steward, coordinator or admin role required' using errcode = '42501';
  end if;
  steward_scope := private.chapter_case_intake_role_allows(p_member_id, 'steward');
  if not (steward_scope
          or private.chapter_case_intake_role_allows(p_member_id, 'coordinator')
          or private.chapter_case_intake_role_allows(p_member_id, 'admin')) then
    raise exception 'member outside your scope' using errcode = '42501';
  end if;

  clean_title := pg_catalog.btrim(coalesce(p_title, ''));
  clean_articles := pg_catalog.btrim(coalesce(p_articles, ''));
  if pg_catalog.char_length(clean_title) < 1 then
    raise exception 'case title is required' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_title) > 200 then
    raise exception 'case title too long (200 characters max)' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_articles) > 500 then
    raise exception 'contract articles too long (500 characters max)' using errcode = '22023';
  end if;
  if case_org is null then
    raise exception 'case owner requires a current organization chapter' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.organization_case_types t
    where t.organization_id = case_org and t.type_key = p_case_type and t.active
  ) then
    raise exception 'invalid case type' using errcode = '22023';
  end if;
  if p_deadline is not null
     and (p_deadline < today - 3650 or p_deadline > today + 3650) then
    raise exception 'deadline out of range' using errcode = '22023';
  end if;

  -- A steward who opens the case is its steward, so it is on their caseload.
  assign := coalesce(p_assign_self, true) and steward_scope;
  if assign then
    select p.full_name into steward_label from public.member_profiles p where p.id = caller;
  end if;

  attempts := 0;
  loop
    attempts := attempts + 1;
    ref := 'GR-' || pg_catalog.to_char(pg_catalog.now(), 'YYYY') || '-' || private.member_case_suffix();
    begin
      insert into public.member_cases (
        user_id, organization_id, reference, title, deadline, case_type, articles, step,
        description, incident_date, remedy_sought, filing_status,
        steward_user_id, steward_name, assigned_at)
      values (
        p_member_id, case_org, ref, clean_title, p_deadline, p_case_type, clean_articles, 'Intake',
        clean_description, p_incident_date, clean_remedy, p_filing_status,
        case when assign then caller end,
        case when assign then coalesce(steward_label, 'Steward') end,
        case when assign then pg_catalog.now() end)
      returning id into new_case;
      exit;
    exception when unique_violation then
      if attempts >= 5 then
        raise exception 'could not allocate a case reference' using errcode = '23505';
      end if;
    end;
  end loop;

  if assign then
    actor_label := coalesce(steward_label, 'Staff member');
    insert into public.member_case_assignment_audit
      (case_id, actor_id, actor_name, before_assignment, after_assignment)
    values (new_case, caller, actor_label,
      pg_catalog.jsonb_build_object('stewardUserId', null, 'stewardName', null,
        'coordinatorUserId', null, 'coordinatorName', null),
      pg_catalog.jsonb_build_object('stewardUserId', caller, 'stewardName', coalesce(steward_label, 'Steward'),
        'coordinatorUserId', null, 'coordinatorName', null));
  end if;

  perform private.learning_case_journal('case_create', new_case, null);
  return pg_catalog.jsonb_build_object('caseId', new_case, 'reference', ref, 'assigned', assign);
end;
end;
end;
$function$;

-- Register only the new trigger surface and its two private helpers.
do $trigger_review$
declare
  reviewed integer;
begin
  insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
  select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() s
  where (s.kind = 'trigger' and s.schema_name = 'public' and (
    (s.table_name = 'organizations' and s.object_name = 'organization_case_types_seed_after_insert')
    or (s.table_name = 'organization_case_types' and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
  )) or (s.kind = 'function' and s.schema_name = 'private' and s.table_name = ''
    and s.object_name in ('seed_new_organization_case_types()', 'default_organization_case_types()'));
  get diagnostics reviewed = row_count;
  if reviewed <> 5 then
    raise exception 'unexpected organization case type trigger inventory: % objects', reviewed;
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after #9496';
  end if;
end;
$trigger_review$;

notify pgrst, 'reload schema';

commit;
