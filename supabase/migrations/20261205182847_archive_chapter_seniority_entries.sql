-- #11120: preserve a seniority entry's original ID, date and question history
-- when staff remove it from the active roster. Keep the legacy RPC signature.
begin;
set local lock_timeout = '5s';

-- Keep the installed unit-bound authorization this archive builds on.
do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_chapter_seniority(text,date,uuid,integer)'::regprocedure))
    is distinct from 'e6d2ff555a037dff72d42186185a13c9' then
    raise exception 'unreviewed predecessor: public.list_chapter_seniority';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.search_chapter_seniority_members(text,text)'::regprocedure))
    is distinct from 'ff4ded73ceffe9384960bcb15fd76e7d' then
    raise exception 'unreviewed predecessor: public.search_chapter_seniority_members';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.save_chapter_seniority_entry(text,uuid,date,text,text)'::regprocedure))
    is distinct from '549e646c229cdd7c1c9d40a055dd46c7' then
    raise exception 'unreviewed predecessor: public.save_chapter_seniority_entry';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.delete_chapter_seniority_entry(uuid)'::regprocedure))
    is distinct from '90bebb1848348ebfb9cbc7eb69ad57a6' then
    raise exception 'unreviewed predecessor: public.delete_chapter_seniority_entry';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.answer_chapter_seniority_question(uuid,text)'::regprocedure))
    is distinct from '289545a5c31621f341c65674b99a00eb' then
    raise exception 'unreviewed predecessor: public.answer_chapter_seniority_question';
  end if;
end;
$review$;

alter table private.chapter_seniority_entries
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users(id) on delete set null;

create index chapter_seniority_entries_archive_page_idx
  on private.chapter_seniority_entries (chapter_id, archived_at desc, id desc)
  where archived_at is not null;

create or replace trigger z99_case_graph_keys
before insert or update or delete on private.chapter_seniority_entries
for each row execute function private.lock_case_graph_row_keys('{archived_by},{user_id}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values (
  'private', 'chapter_seniority_entries', 'archived_by',
  'not_applicable', 'excluded_with_reason', 'auth_user_fk',
  'Archive attribution belongs to the chapter seniority record; erasure clears the actor reference.'
);

create function private.set_chapter_seniority_entry_archived(p_entry_id uuid, p_archived boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
declare
  target private.chapter_seniority_entries%rowtype;
begin
  select * into target from private.chapter_seniority_entries entry where entry.id = p_entry_id;
  if not found or not coalesce(private.seniority_staff_can_manage(target.chapter_id), false)
    or not coalesce(
      private.chapter_seniority_member_allowed(target.chapter_id, target.user_id)
      or private.member_has_chapter_role(target.chapter_id, array['steward','coordinator'])
      or private.chapter_organization_role_allowed(target.chapter_id, array['steward','coordinator']), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_archived = (target.archived_at is not null) then return; end if;
  perform private.lock_case_graph(array[target.user_id, target.archived_by], array[]::uuid[]);
  update private.chapter_seniority_entries
  set archived_at = case when p_archived then pg_catalog.now() end,
      archived_by = case when p_archived then auth.uid() end,
      updated_at = pg_catalog.now()
  where id = target.id;
end;
end;
$$;

revoke all on function private.set_chapter_seniority_entry_archived(uuid, boolean) from public, anon, authenticated, service_role;

create or replace function public.delete_chapter_seniority_entry(p_entry_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform private.set_chapter_seniority_entry_archived(p_entry_id, true);
  return pg_catalog.jsonb_build_object('deleted', true, 'archived', true);
end;
$$;

create function public.archive_chapter_seniority_entry(p_entry_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform private.set_chapter_seniority_entry_archived(p_entry_id, true);
  return pg_catalog.jsonb_build_object('archived', true);
end;
$$;

create function public.restore_chapter_seniority_entry(p_entry_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if not coalesce(private.mfa_satisfied(), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  perform private.set_chapter_seniority_entry_archived(p_entry_id, false);
  return pg_catalog.jsonb_build_object('restored', true);
end;
$$;

create function public.list_archived_chapter_seniority(
  p_chapter_id text,
  p_after_archived_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  cap integer := greatest(1, least(coalesce(p_limit, 50), 200));
  broad_scope boolean;
  result jsonb;
begin
  perform private.member_pin_require_full_session();
  if not coalesce(private.seniority_staff_can_manage(p_chapter_id), false) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if (p_after_archived_at is null) <> (p_after_id is null) then
    raise exception 'invalid cursor' using errcode = '22023';
  end if;
  broad_scope := private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
                 or private.chapter_organization_role_allowed(p_chapter_id, array['steward','coordinator']);

  with page as materialized (
    select e.id, e.seniority_date, e.archived_at, e.classification,
      coalesce(nullif(pg_catalog.btrim(profile.full_name), ''), 'Member') as name
    from private.chapter_seniority_entries e
    left join public.member_profiles profile on profile.id = e.user_id
    where e.chapter_id = p_chapter_id and e.archived_at is not null
      and (broad_scope or private.chapter_seniority_member_allowed(e.chapter_id, e.user_id))
      and (p_after_archived_at is null or (e.archived_at, e.id) < (p_after_archived_at, p_after_id))
    order by e.archived_at desc, e.id desc
    limit cap + 1
  )
  -- unitScoped tells a unit-limited steward that archives of members outside
  -- their units are listed and restored by chapter-wide staff.
  select pg_catalog.jsonb_build_object(
    'unitScoped', not coalesce(broad_scope, false),
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'name', p.name, 'seniorityDate', p.seniority_date, 'classification', p.classification
      ) order by p.archived_at desc, p.id desc)
      from (select * from page order by archived_at desc, id desc limit cap) p
    ), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
      select pg_catalog.jsonb_build_object('afterArchivedAt', p.archived_at, 'afterId', p.id)
      from page p order by p.archived_at desc, p.id desc offset cap - 1 limit 1
    ) end
  ) into result;
  return result;
end;
$$;

revoke all on function public.archive_chapter_seniority_entry(uuid) from public, anon, authenticated, service_role;
revoke all on function public.restore_chapter_seniority_entry(uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_archived_chapter_seniority(text, timestamptz, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.archive_chapter_seniority_entry(uuid) to authenticated;
grant execute on function public.restore_chapter_seniority_entry(uuid) to authenticated;
grant execute on function public.list_archived_chapter_seniority(text, timestamptz, uuid, integer) to authenticated;

-- Active seniority reads, rankings, questions and imports exclude archived entries.
create or replace function public.list_chapter_seniority(p_chapter_id text, p_after_date date DEFAULT NULL::date, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  cap integer := greatest(1, least(coalesce(p_limit, 50), 200));
  result jsonb;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if (p_after_date is null) <> (p_after_id is null) then
    raise exception 'invalid cursor' using errcode = '22023';
  end if;

  with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])

    union
    select retained.user_id from private.chapter_seniority_entries retained
    where retained.chapter_id=p_chapter_id and retained.archived_at is null
      and private.seniority_staff_can_manage(p_chapter_id)
      and (private.member_has_chapter_role(p_chapter_id,array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator']))
), page as materialized (
    select e.*, profile.full_name,
      (select pg_catalog.count(*) from private.chapter_seniority_entries earlier
        where earlier.chapter_id = e.chapter_id and earlier.archived_at is null
          and (earlier.seniority_date, earlier.id) < (e.seniority_date, e.id))::integer + 1 as position
    from private.chapter_seniority_entries e
    left join public.member_profiles profile on profile.id = e.user_id
    where e.chapter_id = p_chapter_id and e.archived_at is null
      and e.user_id in (select user_id from permitted_members)
      and (p_after_date is null or (e.seniority_date, e.id) > (p_after_date, p_after_id))
    order by e.seniority_date, e.id
    limit cap + 1
  )
  select pg_catalog.jsonb_build_object(
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id,
        'userId', p.user_id,
        'name', coalesce(nullif(pg_catalog.btrim(coalesce(p.full_name, '')), ''), 'Member'),
        'position', p.position,
        'seniorityDate', p.seniority_date,
        'classification', p.classification,
        'tieBreakNote', p.tie_break_note,
        'question', case when p.question_status is null then null else pg_catalog.jsonb_build_object(
          'status', p.question_status, 'note', p.question_note, 'askedAt', p.questioned_at,
          'answer', p.answer_note, 'answeredAt', p.answered_at) end
      ) order by p.seniority_date, p.id)
      from (select * from page order by seniority_date, id limit cap) p
    ), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
      select pg_catalog.jsonb_build_object('afterDate', last_row.seniority_date, 'afterId', last_row.id)
      from (select seniority_date, id from page order by seniority_date, id offset cap - 1 limit 1) last_row
    ) end,
    'openQuestions', (select pg_catalog.count(*)::integer from private.chapter_seniority_entries q
      where q.chapter_id = p_chapter_id and q.archived_at is null and q.question_status = 'open'
        and q.user_id in (select user_id from permitted_members))
  ) into result;
  return result;
end;
end;
$function$;

create or replace function public.search_chapter_seniority_members(p_chapter_id text, p_query text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  needle text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_query, '')));
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) > 80 then
    raise exception 'query too long' using errcode = '22023';
  end if;
  return coalesce((
    with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
)
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'userId', found.user_id, 'name', found.name, 'listed', found.listed) order by found.name, found.user_id)
    from (
      select membership.user_id,
        coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member') as name,
        exists (select 1 from private.chapter_seniority_entries e
          where e.chapter_id = p_chapter_id and e.user_id = membership.user_id and e.archived_at is null) as listed
      from public.member_chapter_memberships membership
      join public.member_profiles profile on profile.id = membership.user_id
      where membership.chapter_id = p_chapter_id
        and membership.status = 'active'
        and private.seniority_chapter_member(p_chapter_id, membership.user_id)
        and membership.user_id in (select user_id from permitted_members)
        and (needle = '' or pg_catalog.strpos(pg_catalog.lower(coalesce(profile.full_name, '')), needle) > 0)
      order by 2, 1
      limit 25
    ) found
  ), '[]'::jsonb);
end;
end;
$function$;

create or replace function public.save_chapter_seniority_entry(p_chapter_id text, p_user_id uuid, p_seniority_date date, p_classification text DEFAULT NULL::text, p_tie_break_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid(), p_user_id], array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  entry_id uuid;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if not (private.chapter_seniority_member_allowed(p_chapter_id, p_user_id)
    or private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
    or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id is null or p_seniority_date is null
     or not private.seniority_chapter_member(p_chapter_id, p_user_id) then
    raise exception 'member of this chapter required' using errcode = '22023', detail = 'seniority_member_required';
  end if;

  insert into private.chapter_seniority_entries as e
    (organization_id, chapter_id, user_id, seniority_date, classification, tie_break_note)
  select chapter.organization_id, chapter.id, p_user_id, p_seniority_date,
    nullif(pg_catalog.btrim(coalesce(p_classification, '')), ''),
    nullif(pg_catalog.btrim(coalesce(p_tie_break_note, '')), '')
  from public.chapters chapter where chapter.id = p_chapter_id
  on conflict (chapter_id, user_id) do update set
    seniority_date = excluded.seniority_date,
    classification = excluded.classification,
    tie_break_note = excluded.tie_break_note,
    updated_at = pg_catalog.now()
  where e.archived_at is null
  returning e.id into entry_id;
  if entry_id is null then
    raise exception 'seniority entry is archived' using errcode = '22023', detail = 'seniority_entry_archived';
  end if;

  return pg_catalog.jsonb_build_object('id', entry_id);
end;
end;
$function$;

create or replace function public.import_chapter_seniority(p_chapter_id text, p_rows jsonb, p_apply boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if p_apply is true and private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  result jsonb;
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'between 1 and 500 rows are required' using errcode = '22023', detail = 'seniority_import_size';
  end if;

  with permitted_members as materialized (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
), source as (
    select item.ordinality::integer as row_number,
      pg_catalog.lower(pg_catalog.btrim(coalesce(item.value ->> 'email', ''))) as email,
      coalesce(item.value ->> 'seniorityDate', '') as raw_date,
      nullif(pg_catalog.left(pg_catalog.btrim(coalesce(item.value ->> 'classification', '')), 120), '') as classification,
      nullif(pg_catalog.left(pg_catalog.btrim(coalesce(item.value ->> 'tieBreakNote', '')), 300), '') as tie_break_note
    from pg_catalog.jsonb_array_elements(p_rows) with ordinality as item(value, ordinality)
  ), dated as (
    select source.*, private.regional_import_date(source.raw_date, o.regional_date_order) as seniority_date
    from source
    join public.chapters c on c.id = p_chapter_id
    join public.organizations o on o.id = c.organization_id
  ), members as (
    -- Active members of this chapter of its organization, by sign-in email.
    select account.id, pg_catalog.lower(account.email) as email, profile.full_name
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    join auth.users account on account.id = membership.user_id
    join public.member_profiles profile on profile.id = membership.user_id
    where membership.chapter_id = p_chapter_id
      and membership.status = 'active'
      and account.id in (select user_id from permitted_members)
  ), matched as (
    select dated.*, members.id as user_id, members.full_name as name,
      pg_catalog.row_number() over (partition by members.id order by dated.row_number) as copy
    from dated
    left join members on members.email = dated.email and dated.email <> ''
  ), judged as (
    select matched.*,
      case
        when matched.seniority_date is null then 'invalid_date'
        when matched.user_id is null then 'no_member'
        when matched.copy > 1 then 'duplicate'
        when exists (select 1 from private.chapter_seniority_entries entry
          where entry.chapter_id = p_chapter_id and entry.user_id = matched.user_id
            and entry.archived_at is not null) then 'archived'
        else 'ready'
      end as outcome
    from matched
  ), saved as (
    insert into private.chapter_seniority_entries as e
      (organization_id, chapter_id, user_id, seniority_date, classification, tie_break_note)
    select chapter.organization_id, chapter.id, judged.user_id, judged.seniority_date, judged.classification, judged.tie_break_note
    from judged
    join public.chapters chapter on chapter.id = p_chapter_id
    where coalesce(p_apply, false) and judged.outcome = 'ready'
    on conflict (chapter_id, user_id) do update set
      seniority_date = excluded.seniority_date,
      classification = excluded.classification,
      tie_break_note = excluded.tie_break_note,
      updated_at = pg_catalog.now()
    where e.archived_at is null
    returning 1
  )
  select pg_catalog.jsonb_build_object(
    'applied', coalesce(p_apply, false),
    'saved', (select pg_catalog.count(*)::integer from saved),
    'rows', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'row', judged.row_number,
      'outcome', judged.outcome,
      'userId', case when judged.outcome in ('ready', 'duplicate', 'archived') then judged.user_id end,
      'name', case when judged.outcome in ('ready', 'duplicate', 'archived') then judged.name end,
      'seniorityDate', judged.seniority_date,
      'classification', judged.classification
    ) order by judged.row_number) from judged), '[]'::jsonb)
  ) into result;
  return result;
end;
end;
$function$;

create or replace function public.answer_chapter_seniority_question(p_entry_id uuid, p_answer text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid(), (select e.user_id from private.chapter_seniority_entries e where e.id = p_entry_id)], array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  target private.chapter_seniority_entries%rowtype;
  clean text := nullif(pg_catalog.btrim(coalesce(p_answer, '')), '');
begin
  select * into target from private.chapter_seniority_entries e where e.id = p_entry_id and e.archived_at is null;
  if not found or not private.seniority_staff_can_manage(target.chapter_id)
    or not (private.chapter_seniority_member_allowed(target.chapter_id, target.user_id) or private.member_has_chapter_role(target.chapter_id,array['steward','coordinator']) or private.chapter_organization_role_allowed(target.chapter_id,array['steward','coordinator'])) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if target.question_status is distinct from 'open' then
    raise exception 'no open question' using errcode = '22023', detail = 'seniority_no_open_question';
  end if;
  if clean is null or pg_catalog.char_length(clean) > 1000 then
    raise exception 'answer must be between 1 and 1000 characters' using errcode = '22023';
  end if;
  update private.chapter_seniority_entries e
  set question_status = 'answered', answer_note = clean, answered_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where e.id = target.id;
  return pg_catalog.jsonb_build_object('id', target.id, 'status', 'answered');
end;
end;
$function$;

create or replace function public.question_my_seniority_entry(p_entry_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  clean text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  entry_id uuid;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if clean is null or pg_catalog.char_length(clean) > 1000 then
    raise exception 'question must be between 1 and 1000 characters' using errcode = '22023';
  end if;
  -- Only the member's own entry; a new question replaces an answered one.
  update private.chapter_seniority_entries e
  set question_status = 'open', question_note = clean, questioned_at = pg_catalog.now(),
      answer_note = null, answered_at = null, updated_at = pg_catalog.now()
  where e.id = p_entry_id and e.user_id = caller and e.archived_at is null
    and e.organization_id = private.current_member_organization()
  returning e.id into entry_id;
  if entry_id is null then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  return pg_catalog.jsonb_build_object('id', entry_id, 'status', 'open');
end;
end;
$function$;

create or replace function private.chapter_bid_passed_over_count(p_bid_id uuid, p_award text)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  -- The more senior bidders of this bid's round who asked for p_award and did
  -- not get what they asked for. A strictly earlier seniority date is more
  -- senior; a listed bidder is more senior than an unlisted one; the same date
  -- is a tie and never counts.
  select pg_catalog.count(*)::integer
  from private.chapter_bid_entries mine
  join private.chapter_bid_windows w on w.id = mine.window_id
  left join private.chapter_seniority_entries my_entry
    on my_entry.chapter_id = w.chapter_id and my_entry.user_id = mine.user_id and my_entry.archived_at is null
  join private.chapter_bid_entries other
    on other.window_id = mine.window_id and other.id <> mine.id
  join private.chapter_seniority_entries their_entry
    on their_entry.chapter_id = w.chapter_id and their_entry.user_id = other.user_id and their_entry.archived_at is null
  where mine.id = p_bid_id
    and nullif(pg_catalog.btrim(coalesce(p_award, '')), '') is not null
    and pg_catalog.lower(pg_catalog.btrim(other.choice)) = pg_catalog.lower(pg_catalog.btrim(p_award))
    and (my_entry.id is null or their_entry.seniority_date < my_entry.seniority_date)
    and (other.award is null
      or pg_catalog.lower(pg_catalog.btrim(other.award)) <> pg_catalog.lower(pg_catalog.btrim(other.choice)))
$function$;

create or replace function public.list_chapter_bid_windows(p_chapter_id text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  cap integer := greatest(1, least(coalesce(p_limit, 20), 50));
  skip integer := greatest(0, least(coalesce(p_offset, 0), 10000));
  total integer;
  result jsonb;
  permitted_member_ids uuid[];
begin
  if not private.seniority_staff_can_manage(p_chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select coalesce(pg_catalog.array_agg(member.user_id),'{}'::uuid[]) into permitted_member_ids
  from (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = p_chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(p_chapter_id)
      and (
        private.member_has_chapter_role(p_chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(p_chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),p_chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(p_chapter_id, array['coordinator'])
) member;

  select pg_catalog.count(*)::integer into total from private.chapter_bid_windows w where w.chapter_id = p_chapter_id;

  select pg_catalog.jsonb_build_object(
    'total', total,
    'nextOffset', case when skip + cap < total then skip + cap end,
    'windows', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', w.id,
      'subject', w.subject,
      'opensAt', w.opens_at,
      'closesAt', w.closes_at,
      'status', w.status,
      'postedAt', w.posted_at,
      'bidCount', (select pg_catalog.count(*)::integer from private.chapter_bid_entries counted where counted.window_id = w.id and counted.user_id = any(permitted_member_ids)),
      -- The 500 most senior bids beside each bidder's place on the seniority
      -- list (a bidder with no entry sorts last); bidCount says how many there are.
      'bids', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', b.id,
          'userId', b.user_id,
          'name', coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member'),
          'choice', b.choice,
          'award', b.award,
          'awardedAt', b.awarded_at,
          'seniorityDate', b.seniority_date,
          'classification', b.classification,
          'awardReason', b.award_reason,
          'postedAward', b.posted_award,
          'correctedAt', b.award_corrected_at,
          'passedOver', private.chapter_bid_passed_over_count(b.id, b.award)
        ) order by b.seniority_date nulls last, b.entry_id nulls last, b.recorded_at, b.id)
        from (
          select x.*, entry.seniority_date, entry.classification, entry.id as entry_id
          from private.chapter_bid_entries x
          left join private.chapter_seniority_entries entry on entry.chapter_id = w.chapter_id and entry.user_id = x.user_id and entry.archived_at is null
          where x.window_id = w.id and x.user_id = any(permitted_member_ids)
          order by entry.seniority_date nulls last, entry.id nulls last, x.recorded_at, x.id
          limit 500
        ) b
        left join public.member_profiles profile on profile.id = b.user_id
      ), '[]'::jsonb)
    ) order by w.closes_at desc, w.id), '[]'::jsonb)
  ) into result
  from (
    select * from private.chapter_bid_windows page
    where page.chapter_id = p_chapter_id
    order by page.closes_at desc, page.id
    limit cap offset skip
  ) w;
  return result;
end;
end;
$function$;

create or replace function public.list_chapter_bid_window_bids(p_window_id uuid, p_offset integer DEFAULT 0, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  target private.chapter_bid_windows%rowtype;
  cap integer := greatest(1, least(coalesce(p_limit, 100), 500));
  -- No upper bound on the offset: every bid of a window stays reachable
  -- (gate r2s3). nextOffset is computed only below the total, so it cannot
  -- overflow.
  skip integer := greatest(0, coalesce(p_offset, 0));
  total integer;
  page jsonb;
  permitted_member_ids uuid[];
begin
  select * into target from private.chapter_bid_windows w where w.id = p_window_id;
  if not found or not private.seniority_staff_can_manage(target.chapter_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select coalesce(pg_catalog.array_agg(member.user_id),'{}'::uuid[]) into permitted_member_ids
  from (
    select membership.user_id
    from public.member_chapter_memberships membership
    join public.chapters chapter on chapter.id = membership.chapter_id
    join public.organization_memberships organization_membership
      on organization_membership.user_id = membership.user_id
     and organization_membership.organization_id = chapter.organization_id
     and organization_membership.status = 'active'
    where membership.chapter_id = target.chapter_id and membership.status = 'active'
      and private.seniority_staff_can_manage(target.chapter_id)
      and (
        private.member_has_chapter_role(target.chapter_id, array['steward','coordinator'])
        or private.chapter_organization_role_allowed(target.chapter_id,array['steward','coordinator'])
        or (private.has_organization_role((select private.current_mobile_staff_organization()),array['steward'])
          and private.organization_steward_scope_allows((select auth.uid()),target.chapter_id,membership.user_id))
      )
    union
    select member.user_id from private.staff_visible_member_ids('steward') member(user_id)
      where private.member_has_chapter_staff_grant(target.chapter_id, array['steward'])
    union
    select member.user_id from private.staff_visible_member_ids('coordinator') member(user_id)
      where private.member_has_chapter_staff_grant(target.chapter_id, array['coordinator'])
) member;

  select pg_catalog.count(*)::integer into total from private.chapter_bid_entries counted where counted.window_id = target.id and counted.user_id = any(permitted_member_ids);

  -- The order and fields of list_chapter_bid_windows' first 500, so page
  -- offset 500 continues exactly where that list stops.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', b.id,
      'userId', b.user_id,
      'name', coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member'),
      'choice', b.choice,
      'award', b.award,
      'awardedAt', b.awarded_at,
      'seniorityDate', b.seniority_date,
      'classification', b.classification,
      'awardReason', b.award_reason,
      'postedAward', b.posted_award,
      'correctedAt', b.award_corrected_at,
      'passedOver', private.chapter_bid_passed_over_count(b.id, b.award)
    ) order by b.seniority_date nulls last, b.entry_id nulls last, b.recorded_at, b.id), '[]'::jsonb)
  into page
  from (
    select x.*, entry.seniority_date, entry.classification, entry.id as entry_id
    from private.chapter_bid_entries x
    left join private.chapter_seniority_entries entry on entry.chapter_id = target.chapter_id and entry.user_id = x.user_id and entry.archived_at is null
    where x.window_id = target.id and x.user_id = any(permitted_member_ids)
    order by entry.seniority_date nulls last, entry.id nulls last, x.recorded_at, x.id
    limit cap offset skip
  ) b
  left join public.member_profiles profile on profile.id = b.user_id;

  return pg_catalog.jsonb_build_object(
    'windowId', target.id,
    'total', total,
    'nextOffset', case when skip::bigint + cap < total then skip + cap end,
    'bids', page
  );
end;
end;
$function$;

create or replace function private.member_chapter_bid_rows(
  p_window_id uuid, p_caller uuid, p_style text, p_posted boolean, p_offset integer, p_limit integer)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with target as (
    select w.chapter_id from private.chapter_bid_windows w where w.id = p_window_id
  ), ranked as materialized (
    select e.id, e.user_id, e.seniority_date,
      (pg_catalog.rank() over (order by e.seniority_date))::integer as place,
      (pg_catalog.count(*) over (partition by e.seniority_date))::integer as same_date
    from private.chapter_seniority_entries e
    join target on target.chapter_id = e.chapter_id
    where e.archived_at is null
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'key', x.id,
    'isMe', x.user_id = p_caller,
    'name', case when x.user_id = p_caller
      then coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member')
      else private.seniority_member_display_name(profile.full_name, p_style) end,
    'place', x.place,
    'tied', x.same_date > 1,
    'choice', x.choice,
    'award', case when p_posted then x.award end,
    'awardReason', case when p_posted then x.award_reason end,
    'postedAward', case when p_posted then x.posted_award end,
    'correctedAt', case when p_posted then x.award_corrected_at end,
    'passedOver', case when p_posted then private.chapter_bid_passed_over_count(x.id, x.award) else 0 end
  ) order by x.seniority_date nulls last, x.entry_id nulls last, x.recorded_at, x.id), '[]'::jsonb)
  from (
    select b.*, r.seniority_date, r.place, r.same_date, r.id as entry_id
    from private.chapter_bid_entries b
    left join ranked r on r.user_id = b.user_id
    where b.window_id = p_window_id
    order by r.seniority_date nulls last, r.id nulls last, b.recorded_at, b.id
    offset greatest(0, coalesce(p_offset, 0))
    limit greatest(1, least(coalesce(p_limit, 100), 500))
  ) x
  left join public.member_profiles profile on profile.id = x.user_id
$function$;

create or replace function public.list_member_chapter_seniority(
  p_chapter_id text,
  p_after_date date default null,
  p_after_id uuid default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  cap integer := greatest(1, least(coalesce(p_limit, 100), 200));
  chapter_row public.chapters%rowtype;
  style text;
  result jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into chapter_row from public.chapters c
  where c.id = p_chapter_id and c.organization_id = private.current_member_organization();
  if not found or not private.seniority_chapter_member(p_chapter_id, caller) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if (p_after_date is null) <> (p_after_id is null) then
    raise exception 'invalid cursor' using errcode = '22023';
  end if;
  style := coalesce(private.organization_setting_text(chapter_row.organization_id, 'limits.casework.seniority_member_names'), 'full');

  -- A place is one more than the members with a strictly earlier date, so the
  -- same date shares a place and reads as a tie.
  with ranked as materialized (
    select e.id, e.user_id, e.seniority_date, e.classification,
      (pg_catalog.rank() over (order by e.seniority_date))::integer as place,
      (pg_catalog.count(*) over (partition by e.seniority_date))::integer as same_date
    from private.chapter_seniority_entries e
    where e.chapter_id = p_chapter_id and e.archived_at is null
  ), page as materialized (
    select r.* from ranked r
    where p_after_date is null or (r.seniority_date, r.id) > (p_after_date, p_after_id)
    order by r.seniority_date, r.id
    limit cap + 1
  )
  select pg_catalog.jsonb_build_object(
    'chapterId', chapter_row.id,
    'chapterName', chapter_row.name,
    'nameStyle', style,
    'total', (select pg_catalog.count(*)::integer from ranked),
    'me', (select pg_catalog.jsonb_build_object('place', r.place, 'tied', r.same_date > 1,
        'seniorityDate', r.seniority_date, 'classification', r.classification)
      from ranked r where r.user_id = caller),
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'key', p.id,
        'isMe', p.user_id = caller,
        'name', case when p.user_id = caller
          then coalesce(nullif(pg_catalog.btrim(coalesce(profile.full_name, '')), ''), 'Member')
          else private.seniority_member_display_name(profile.full_name, style) end,
        'place', p.place,
        'tied', p.same_date > 1,
        'seniorityDate', p.seniority_date,
        'classification', p.classification
      ) order by p.seniority_date, p.id)
      from (select * from page order by seniority_date, id limit cap) p
      left join public.member_profiles profile on profile.id = p.user_id
    ), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
      select pg_catalog.jsonb_build_object('afterDate', last_row.seniority_date, 'afterId', last_row.id)
      from (select seniority_date, id from page order by seniority_date, id offset cap - 1 limit 1) last_row
    ) end
  ) into result;
  return result;
end;
end;
$function$;

create or replace function public.list_member_chapter_bid_windows(
  p_chapter_id text,
  p_limit integer default 10,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  cap integer := greatest(1, least(coalesce(p_limit, 10), 20));
  skip integer := greatest(0, coalesce(p_offset, 0));
  chapter_row public.chapters%rowtype;
  style text;
  shown text;
  total integer;
  result jsonb;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into chapter_row from public.chapters c
  where c.id = p_chapter_id and c.organization_id = private.current_member_organization();
  if not found or not private.seniority_chapter_member(p_chapter_id, caller) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  style := coalesce(private.organization_setting_text(chapter_row.organization_id, 'limits.casework.seniority_member_names'), 'full');
  shown := coalesce(private.organization_setting_text(chapter_row.organization_id, 'limits.casework.bid_results_shown'), 'after_close');
  select pg_catalog.count(*)::integer into total from private.chapter_bid_windows w where w.chapter_id = p_chapter_id;

  -- Bids show while the round is open only when the organization chose so,
  -- and always once it closes; a cancelled round shows none. Awards, their
  -- reasons and corrections show once the round is posted (marked awarded).
  with ranked as materialized (
    select e.id, e.user_id, e.seniority_date,
      (pg_catalog.rank() over (order by e.seniority_date))::integer as place,
      (pg_catalog.count(*) over (partition by e.seniority_date))::integer as same_date
    from private.chapter_seniority_entries e
    where e.chapter_id = p_chapter_id and e.archived_at is null
  ), page as materialized (
    select w.*,
      (w.status <> 'cancelled' and (w.status = 'awarded' or pg_catalog.now() >= w.closes_at
        or (shown = 'while_open' and pg_catalog.now() >= w.opens_at))) as bids_visible,
      w.status = 'awarded' as posted
    from private.chapter_bid_windows w
    where w.chapter_id = p_chapter_id
    order by w.closes_at desc, w.id
    limit cap offset skip
  )
  select pg_catalog.jsonb_build_object(
    'nameStyle', style,
    'resultsShown', shown,
    'total', total,
    'nextOffset', case when skip::bigint + cap < total then skip + cap end,
    'windows', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', w.id,
        'subject', w.subject,
        'opensAt', w.opens_at,
        'closesAt', w.closes_at,
        'status', w.status,
        'postedAt', case when w.posted then coalesce(w.posted_at, w.updated_at) end,
        'bidsVisible', w.bids_visible,
        'bidCount', (select pg_catalog.count(*)::integer from private.chapter_bid_entries counted where counted.window_id = w.id),
        'mine', (
          select pg_catalog.jsonb_build_object(
            'choice', b.choice,
            'place', r.place,
            'tied', r.same_date > 1,
            'award', case when w.posted then b.award end,
            'awardReason', case when w.posted then b.award_reason end,
            'postedAward', case when w.posted then b.posted_award end,
            'correctedAt', case when w.posted then b.award_corrected_at end,
            -- Who was given what this member asked for, by place on the list.
            'choiceWentTo', case when w.posted then coalesce((
              select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                'isMe', winner.user_id = caller,
                'name', case when winner.user_id = caller
                  then coalesce(nullif(pg_catalog.btrim(coalesce(winner_profile.full_name, '')), ''), 'Member')
                  else private.seniority_member_display_name(winner_profile.full_name, style) end,
                'place', winner_rank.place,
                'tied', winner_rank.same_date > 1,
                'awardReason', winner.award_reason
              ) order by winner_rank.seniority_date nulls last, winner_rank.id nulls last, winner.id)
              from (
                -- Gate round 1 (r2g3): at most 20 named, the ones lower on the
                -- list than the member first (those are the ones that need a
                -- reason), then by seniority; choiceWentToCount says how many.
                select o.* from private.chapter_bid_entries o
                left join ranked o_rank on o_rank.user_id = o.user_id
                where o.window_id = w.id and o.award is not null
                  and pg_catalog.lower(pg_catalog.btrim(o.award)) = pg_catalog.lower(pg_catalog.btrim(b.choice))
                order by case when r.seniority_date is not null
                    and (o_rank.seniority_date is null or o_rank.seniority_date > r.seniority_date) then 0 else 1 end,
                  o_rank.seniority_date nulls last, o_rank.id nulls last, o.id
                limit 20
              ) winner
              left join ranked winner_rank on winner_rank.user_id = winner.user_id
              left join public.member_profiles winner_profile on winner_profile.id = winner.user_id
            ), '[]'::jsonb) end,
            'choiceWentToCount', case when w.posted then (
              select pg_catalog.count(*)::integer from private.chapter_bid_entries o
              where o.window_id = w.id and o.award is not null
                and pg_catalog.lower(pg_catalog.btrim(o.award)) = pg_catalog.lower(pg_catalog.btrim(b.choice))
            ) end,
            -- How many of them are strictly higher on the list than the
            -- member (a tie, or two members off the list, is neither).
            'choiceWentToAboveCount', case when w.posted then (
              select pg_catalog.count(*)::integer from private.chapter_bid_entries o
              join ranked o_rank on o_rank.user_id = o.user_id
              where o.window_id = w.id and o.award is not null
                and pg_catalog.lower(pg_catalog.btrim(o.award)) = pg_catalog.lower(pg_catalog.btrim(b.choice))
                and (r.seniority_date is null or o_rank.seniority_date < r.seniority_date)
            ) end
          )
          from private.chapter_bid_entries b
          left join ranked r on r.user_id = b.user_id
          where b.window_id = w.id and b.user_id = caller
        ),
        -- The 500 most senior bids, in the staff order; bidCount says how many there are.
        'bids', case when w.bids_visible then private.member_chapter_bid_rows(w.id, caller, style, w.posted, 0, 500) else '[]'::jsonb end
      ) order by w.closes_at desc, w.id)
      from page w
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
end;
$function$;

create or replace function public.get_my_seniority()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  if caller is null or not private.mfa_satisfied() or org is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'entries', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', e.id,
        'chapterId', e.chapter_id,
        'chapterName', chapter.name,
        'seniorityDate', e.seniority_date,
        'classification', e.classification,
        'tieBreakNote', e.tie_break_note,
        'question', case when e.question_status is null then null else pg_catalog.jsonb_build_object(
          'status', e.question_status, 'note', e.question_note, 'askedAt', e.questioned_at,
          'answer', e.answer_note, 'answeredAt', e.answered_at) end
      ) order by chapter.name, e.id)
      from private.chapter_seniority_entries e
      join public.chapters chapter on chapter.id = e.chapter_id
      where e.user_id = caller and e.organization_id = org and e.archived_at is null
    ), '[]'::jsonb),
    'bids', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', b.id,
        'chapterId', w.chapter_id,
        'subject', w.subject,
        'closesAt', w.closes_at,
        'status', w.status,
        'choice', b.choice,
        'award', b.award
      ) order by w.closes_at desc, b.id)
      from (select * from private.chapter_bid_entries mine where mine.user_id = caller order by mine.recorded_at desc limit 50) b
      join private.chapter_bid_windows w on w.id = b.window_id and w.organization_id = org
    ), '[]'::jsonb),
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'chapterId', chapter.id,
        'chapterName', chapter.name
      ) order by chapter.name, chapter.id)
      from public.member_chapter_memberships membership
      join public.chapters chapter on chapter.id = membership.chapter_id
      where membership.user_id = caller
        and membership.status = 'active'
        and chapter.organization_id = org
        and private.seniority_chapter_member(chapter.id, caller)
        and (exists (select 1 from private.chapter_seniority_entries e where e.chapter_id = chapter.id and e.archived_at is null)
          or exists (select 1 from private.chapter_bid_windows w where w.chapter_id = chapter.id))
    ), '[]'::jsonb)
  );
end;
end;
$function$;

create or replace function private.account_lifecycle_export_chapter_seniority_entries(p_caller uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', t.id, 'organization_id', t.organization_id, 'chapter_id', t.chapter_id, 'user_id', t.user_id,
    'seniority_date', t.seniority_date, 'classification', t.classification, 'tie_break_note', t.tie_break_note,
    'question_note', t.question_note, 'question_status', t.question_status, 'questioned_at', t.questioned_at,
    'answer_note', t.answer_note, 'answered_at', t.answered_at,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'archived_at', t.archived_at) order by t.created_at, t.id), '[]'::jsonb)
  from private.chapter_seniority_entries t where t.user_id = p_caller;
$$;

insert into private.account_lifecycle_trigger_review
  (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and schema_name = 'private'
    and table_name = 'chapter_seniority_entries' and object_name = 'z99_case_graph_keys')
  or (kind = 'function' and schema_name = 'private' and pg_catalog.split_part(object_name, '(', 1) in (
    'set_chapter_seniority_entry_archived', 'account_lifecycle_export_chapter_seniority_entries',
    'chapter_bid_passed_over_count', 'member_chapter_bid_rows'
  ))
  or (kind = 'function' and schema_name = 'public' and pg_catalog.split_part(object_name, '(', 1) in (
    'archive_chapter_seniority_entry', 'delete_chapter_seniority_entry', 'list_archived_chapter_seniority',
    'restore_chapter_seniority_entry', 'list_chapter_seniority', 'search_chapter_seniority_members',
    'save_chapter_seniority_entry', 'import_chapter_seniority', 'answer_chapter_seniority_question',
    'question_my_seniority_entry', 'list_chapter_bid_windows', 'list_chapter_bid_window_bids',
    'list_member_chapter_seniority', 'list_member_chapter_bid_windows', 'get_my_seniority'
  ))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;
