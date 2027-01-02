-- REQ-UNIONGROUND-CHAPTER-ROSTER-DELEGATE-20261217 (#14531): a chapter office,
-- the roster officer, that sends plain roster invitations into its own chapter
-- and reads and exports that chapter's directory (directory fields only, never
-- email or unshared fields project decision), without administrator access.
--
-- Only an organization administrator or the chapter's administrator grants or
-- revokes it (never a chapter President), and only from a full session at
-- aal2 with a second factor. The holder uses it only from the same kind of
-- session, in the chapter they have selected, while the organization switch
-- features.member_invitations.roster_office is on. The switch is held
-- (release_at = 'infinity'): it ships off everywhere until the owner releases
-- it after the January 2027 hold on legal text ends (project decision
-- 1455-14531-roster-delegate-attendance-none). While held, nothing can be
-- granted and no holder passes. Member operations imports
-- (stage_member_operations_import and its batch commands), the invitation list,
-- resend, revoke and ad hoc invitations stay as they are.
--
-- The directory CSV names every staff role in both languages: the grievance
-- coordinator (#14537) and the three chapter offices were missing or printed
-- their keys.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_member_chapter_role(uuid,text,text,boolean)'::regprocedure))
      is distinct from '1681f1cfad95cbc020932db9d0e50306'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_member_directory_access()'::regprocedure))
      is distinct from 'a47888845bb2cd66b82a2111929f09b1'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_admin_member_directory(text,text,uuid,integer)'::regprocedure))
      is distinct from '9336a039ee5f1adbd3ca2030c667a8d2'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.export_member_directory_csv(uuid,text,text)'::regprocedure))
      is distinct from '4cd46c40b4c0ce5e35ff7e30ab14207d'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_my_app_feedback_context(uuid,text,text)'::regprocedure))
      is distinct from '2465c597b40adae0f70c8a2426a704a7'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('private.learning_undo_chapter_role(text,jsonb)'::regprocedure))
      is distinct from '10ebaca8e4c7d3e9477e5b33e087f374'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('private.learning_undo_chapter_membership(text,jsonb)'::regprocedure))
      is distinct from 'e97825851e45aed9c6d0ce2b0b238446' then
    raise exception 'Unreviewed roster officer predecessor' using errcode = '55000';
  end if;
  if (select pg_catalog.pg_get_constraintdef(c.oid) from pg_catalog.pg_constraint c
      where c.conrelid = 'public.member_roles'::regclass and c.conname = 'member_roles_role_check')
      is distinct from 'CHECK ((role = ANY (ARRAY[''steward''::text, ''organizer''::text, ''coordinator''::text, ''regional_rep''::text, ''advisor''::text, ''admin''::text, ''vp''::text, ''secretary''::text, ''records''::text, ''treasurer''::text])))'
    or (select pg_catalog.pg_get_constraintdef(c.oid) from pg_catalog.pg_constraint c
      where c.conrelid = 'public.member_role_chapters'::regclass and c.conname = 'member_role_chapters_role_check')
      is distinct from 'CHECK ((role = ANY (ARRAY[''steward''::text, ''organizer''::text, ''coordinator''::text, ''regional_rep''::text, ''advisor''::text, ''admin''::text, ''vp''::text, ''secretary''::text, ''records''::text, ''treasurer''::text])))'
    or (select pg_catalog.pg_get_constraintdef(c.oid) from pg_catalog.pg_constraint c
      where c.conrelid = 'private.app_feedback'::regclass and c.conname = 'app_feedback_role_check')
      is distinct from 'CHECK ((role = ANY (ARRAY[''member''::text, ''steward''::text, ''organizer''::text, ''coordinator''::text, ''regional_rep''::text, ''advisor''::text, ''admin''::text, ''vp''::text, ''secretary''::text, ''records''::text, ''treasurer''::text])))'
    or exists (select 1 from public.platform_setting_definitions where key = 'features.member_invitations.roster_office') then
    raise exception 'Unreviewed roster officer role surface' using errcode = '55000';
  end if;
end;
$preflight$;

-- 1. The role. It joins the chapter roles only; no capability row, scope or
--    organization grant names it, so no other path grants it.
alter table public.member_roles drop constraint member_roles_role_check,
  add constraint member_roles_role_check check (role = any (array['steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp', 'secretary', 'records', 'treasurer', 'roster']));
alter table public.member_role_chapters drop constraint member_role_chapters_role_check,
  add constraint member_role_chapters_role_check check (role = any (array['steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp', 'secretary', 'records', 'treasurer', 'roster']));

-- 2. The held organization switch (docs/contracts/staged-feature-releases.md).
insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.member_invitations.roster_office', 'boolean', 'Chapter roster officer',
   'Let organization and chapter administrators name a roster officer who sends plain roster invitations into their own chapter and reads and exports that chapter''s directory, without administrator access.',
   'true', null, null, null, 2687, 'security', true, true, 'infinity');

-- 3. Session and holder checks.
create function private.roster_office_session()
returns boolean language sql stable security definer set search_path = ''
as $function$
  -- A full session (not a restricted PIN session) at aal2 with a verified
  -- second factor; mfa_satisfied alone admits aal1 where policy allows it.
  select (select auth.uid()) is not null
    and not private.member_pin_session_restricted()
    and private.mfa_satisfied()
    and coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
    and private.has_second_factor((select auth.uid()));
$function$;
revoke all on function private.roster_office_session() from public, anon, authenticated, service_role;

create function private.chapter_roster_office_holder(p_organization_id uuid, p_chapter_id text)
returns boolean language sql stable security definer set search_path = ''
as $function$
  -- The caller holds the roster office in the chapter they have selected, in
  -- an active membership of that chapter and its organization, while the
  -- organization's switch is on (off while held).
  select p_organization_id is not null and p_chapter_id is not null
    and private.roster_office_session()
    and p_chapter_id = private.current_member_chapter()
    and p_organization_id = private.current_member_organization()
    and exists (select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = p_organization_id)
    and private.organization_feature_enabled(p_organization_id, 'features.member_invitations.roster_office')
    and private.member_has_chapter_role(p_chapter_id, array['roster']);
$function$;
revoke all on function private.chapter_roster_office_holder(uuid, text) from public, anon, authenticated, service_role;


-- 4. Granting and revoking the office.
create or replace function public.set_member_chapter_role(p_user_id uuid, p_chapter_id text, p_role text, p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid(),p_user_id],array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target_org uuid;
  org_admin boolean;
  role_key text := p_user_id::text || ':' || p_role || ':' || p_chapter_id;
  before_state jsonb;
  role_rows integer := 0;
  changed boolean := false;
begin
  if caller is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('steward', 'organizer', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp', 'secretary', 'records', 'treasurer', 'roster') then
    raise exception 'unknown role' using errcode = '22023';
  end if;
  select c.organization_id into target_org
  from public.chapters c
  where c.id = p_chapter_id;
  if target_org is null then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  -- #14531: the roster office is granted and revoked only from a full session
  -- at aal2 with a second factor, and granted only while its switch is on
  -- (held means it does not exist).
  if p_role = 'roster' then
    perform private.member_pin_require_full_session();
    if not private.roster_office_session() then
      raise exception 'second factor required' using errcode = '42501';
    end if;
    if coalesce(p_enabled, false)
       and not private.organization_feature_enabled(target_org, 'features.member_invitations.roster_office') then
      raise exception 'unknown role' using errcode = '22023';
    end if;
  end if;

  if p_role='regional_rep' then
    perform private.require_region_manager(target_org,p_role);
    if p_user_id=caller or p_enabled is null then
      raise exception 'another active member required' using errcode='42501';
    end if;
  end if;
  -- Reject implausible callers without letting them wait on an admin lock.
  org_admin := (private.has_organization_role(target_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(target_org, array['advisor'])));
  if not org_admin and p_chapter_id is distinct from private.current_member_chapter() then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if not org_admin and not (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp']))) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || target_org::text, 509));

  -- All authoritative authorization and target-membership checks occur after
  -- the tenant authorization lock. This prevents a queued chapter-admin grant
  -- from restoring authority revoked by the transaction ahead of it.
  org_admin := (private.has_organization_role(target_org, array['admin']) or (p_role='regional_rep' and private.has_organization_role(target_org, array['advisor'])));
  if not org_admin and p_chapter_id is distinct from private.current_member_chapter() then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if not org_admin and not (private.member_has_chapter_role(p_chapter_id, array['admin']) or (p_role in ('secretary','records','treasurer') and private.member_has_chapter_role(p_chapter_id,array['vp']))) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.member_chapter_memberships m
    where m.user_id = p_user_id and m.chapter_id = p_chapter_id and m.status = 'active'
  ) then
    raise exception 'active chapter membership required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_memberships om
    where om.user_id = p_user_id and om.organization_id = target_org and om.status = 'active'
  ) then
    raise exception 'active organization membership required' using errcode = '22023';
  end if;
  if p_role='steward' and coalesce(p_enabled,false) then
    raise exception 'steward requires an explicit chapter unit; use set_member_access_role' using errcode='22023';
  end if;
  before_state := private.learning_membership_state('public.member_role_chapters', role_key);

  if coalesce(p_enabled, false) then
    insert into public.member_roles (user_id, role, granted_by, chapter_id)
    values (p_user_id, p_role, caller, p_chapter_id)
    on conflict (user_id, role) do nothing;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
    values (p_user_id, p_role, p_chapter_id, caller)
    on conflict (user_id, role, chapter_id) do nothing;
    get diagnostics role_rows = row_count;
    changed := changed or role_rows > 0;
  else
    if p_role = 'admin' and p_user_id = caller and p_chapter_id = private.current_member_chapter() then
      raise exception 'an admin cannot remove the active admin role from this session' using errcode = '22023';
    end if;
    delete from public.member_role_chapters
    where user_id = p_user_id and role = p_role and chapter_id = p_chapter_id;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    -- #8311: drop or repoint a legacy role row whose chapter lost the role.
    perform private.reconcile_legacy_member_roles(p_user_id, p_role);
  end if;

  insert into public.member_admin_audit (actor, action, target_user, detail)
  values (caller, case when coalesce(p_enabled, false) then 'grant_role' else 'revoke_role' end,
    p_user_id, pg_catalog.jsonb_build_object('role', p_role, 'chapterId', p_chapter_id, 'changed', changed));
  if coalesce(pg_catalog.current_setting('sg.learning_role_scope_writer', true), '') <> '1' then
    if coalesce(p_enabled, false) then
      perform private.learning_membership_journal('chapter_role_grant', 'public.member_role_chapters', role_key, before_state);
    else
      perform private.learning_membership_journal('chapter_role_revoke', 'public.member_role_chapters', role_key, before_state);
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'userId', p_user_id, 'chapterId', p_chapter_id, 'role', p_role,
    'enabled', coalesce(p_enabled, false));
end;
end;
$function$;

-- 5. The roster officer reads and exports their own chapter's directory.
create or replace function public.get_member_directory_access()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  caller_org uuid := private.current_member_organization();
  caller_chapter text := private.current_member_chapter();
  scope text;
begin
  if (select auth.uid()) is null or caller_org is null or caller_chapter is null
     or not private.mfa_satisfied() then
    return pg_catalog.jsonb_build_object('canRead', false);
  end if;
  if private.has_organization_role(caller_org, array['admin']) then
    scope := 'organization';
  elsif private.member_has_chapter_role(caller_chapter, array['admin'])
     or private.member_directory_officer(caller_org, caller_chapter)
     or private.chapter_roster_office_holder(caller_org, caller_chapter) then
    scope := 'chapter';
  end if;
  return pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'canRead', scope is not null,
    'scope', scope,
    'chapterId', case when scope = 'chapter' then caller_chapter end));
end;
$function$;

create or replace function public.get_admin_member_directory(p_query text default null::text, p_after_name text default null::text, p_after_id uuid default null::uuid, p_limit integer default 25)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  caller_org uuid := private.current_mobile_staff_organization();
  caller_chapter text := private.current_member_chapter();
  org_admin boolean := private.has_organization_role(caller_org, array['admin']);
  needle text := pg_catalog.btrim(coalesce(p_query, ''));
  -- Unicode Combining Diacritical Marks (U+0300 through U+036F).
  diacritics constant text := '[' || pg_catalog.chr(768) || '-' || pg_catalog.chr(879) || ']';
  folded_needle text;
  cap integer := coalesce(p_limit, 25);
  result jsonb;
begin
  if caller is null or caller_org is null
     or not (org_admin
       or (caller_chapter is not null and (private.member_has_chapter_role(caller_chapter, array['admin'])
         or private.member_directory_officer(caller_org, caller_chapter)
         or private.chapter_roster_office_holder(caller_org, caller_chapter)))) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if cap < 1 or cap > 50 then
    raise exception 'limit out of range' using errcode = '22023';
  end if;
  if (p_after_name is null and p_after_id is not null)
     or (p_after_name is not null and p_after_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  -- Decompose accented letters before matching, without changing the name
  -- returned to the caller or used by keyset pagination.
  if needle <> '' then
    folded_needle := pg_catalog.regexp_replace(pg_catalog.normalize(needle, 'NFD'), diacritics, '', 'g');
    if least(pg_catalog.char_length(needle), pg_catalog.char_length(folded_needle)) < 2 then
      raise exception 'query too short' using errcode = '22023';
    end if;
    needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
      folded_needle, '\', '\\'), '%', '\%'), '_', '\_');
  end if;

  with candidates as materialized (
    select p.id, p.full_name, p.initials,
      p.member_since::integer as member_since_year,
      located.chapter_id, located.chapter_name, located.display_title,
      private.organization_member_roles(
        p.id, caller_org, case when org_admin then null else caller_chapter end
      ) as roles,
      -- Only the fields the member shared with administrators leave this row.
      case when d.details_visibility = 'admins' then d.pronouns end as shared_pronouns,
      case when d.details_visibility = 'admins' then d.job_title end as shared_job_title,
      case when d.details_visibility = 'admins' then d.worksite end as shared_worksite,
      case when d.details_visibility = 'admins' then d.shift end as shared_shift,
      case when d.details_visibility = 'admins' then d.classification end as shared_classification,
      case when d.phone_visibility = 'admins' then d.phone end as shared_phone
    from public.member_profiles p
    join public.organization_memberships om
      on om.user_id = p.id
     and om.organization_id = caller_org
     and om.status = 'active'
    join lateral (
      select c.id as chapter_id, c.name as chapter_name, cm.display_title
      from public.member_chapter_memberships cm
      join public.chapters c
        on c.id = cm.chapter_id
       and c.organization_id = caller_org
      where cm.user_id = p.id
        and cm.status = 'active'
        and (org_admin or c.id = caller_chapter)
      order by (c.id = p.chapter_id) desc, c.order_index, c.id
      limit 1
    ) located on true
    left join public.member_profile_details d on d.user_id = p.id
    where (needle = '' or pg_catalog.regexp_replace(pg_catalog.normalize(p.full_name, 'NFD'), diacritics, '', 'g')
        ilike '%' || needle || '%' escape '\')
      and (p_after_name is null or (p.full_name, p.id) > (p_after_name, p_after_id))
    order by p.full_name, p.id
    limit cap + 1
  ), page as (
    select * from candidates order by full_name, id limit cap
  )
  select pg_catalog.jsonb_build_object(
    -- The context these rows were read under; the export binds to it.
    'context', pg_catalog.jsonb_build_object('organizationId', caller_org, 'chapterId', caller_chapter),
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', s.id,
        'fullName', s.full_name,
        'initials', s.initials,
        'memberSince', s.member_since_year,
        'chapterId', s.chapter_id,
        'chapterName', s.chapter_name,
        'displayTitle', s.display_title,
        'displayTitleEditable', private.member_invitation_chapter_administrable(s.chapter_id),
        'roles', s.roles,
        'profileDetails', pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
          'pronouns', s.shared_pronouns,
          'jobTitle', s.shared_job_title,
          'worksite', s.shared_worksite,
          'shift', s.shared_shift, 'classification', s.shared_classification,
          'phone', s.shared_phone
        ))
      ) order by s.full_name, s.id)
      from page s
    ), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from candidates) > cap then (
      select pg_catalog.jsonb_build_object('name', s.full_name, 'id', s.id)
      from page s order by s.full_name desc, s.id desc limit 1
    ) else null end
  ) into result;
  return result;
end;
$function$;

create or replace function public.export_member_directory_csv(p_expected_org uuid, p_expected_chapter text, p_locale text default 'en'::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  export_payload jsonb;
  caller uuid;
  caller_org uuid;
  caller_chapter text;
  org_admin boolean;
  chapter_admin boolean;
  officer boolean;
  roster_office boolean;
  basis text;
  spanish boolean;
  total integer;
  lines text;
  header text;
  crlf text;
begin
  -- The audit write joins the case graph: take its lock before anything else.
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  caller := (select auth.uid());
  caller_org := private.current_member_organization();
  caller_chapter := private.current_member_chapter();
  org_admin := false;
  chapter_admin := false;
  officer := false;
  roster_office := false;
  spanish := p_locale = 'es';
  crlf := pg_catalog.chr(13) || pg_catalog.chr(10);
  perform private.member_pin_require_full_session();
  if not private.mfa_satisfied() then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_locale is null or not private.is_language(p_locale) then
    raise exception 'locale out of range' using errcode = '22023';
  end if;
  if caller is null or caller_org is null or caller_chapter is null then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  -- The page exports the directory it displayed: a chapter or organization
  -- switched since then (another tab) refuses rather than exporting another
  -- list under the old one.
  if caller_org is distinct from p_expected_org or caller_chapter is distinct from p_expected_chapter then
    raise exception 'directory context changed' using errcode = 'PT409';
  end if;
  -- The internal platform organization stays outside union exports
  -- (AGENTS.md; private.organization_export_dataset, 20261028080000).
  if not private.organization_is_union(caller_org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;
  org_admin := private.has_organization_role(caller_org, array['admin']);
  if not org_admin then
    chapter_admin := private.member_has_chapter_role(caller_chapter, array['admin']);
    if not chapter_admin then
      officer := private.member_directory_officer(caller_org, caller_chapter);
      if not officer then
        roster_office := private.chapter_roster_office_holder(caller_org, caller_chapter);
      end if;
    end if;
  end if;
  if not (org_admin or chapter_admin or officer or roster_office) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  basis := case
    when org_admin then 'organization_admin'
    when chapter_admin then 'chapter_admin'
    when roster_office then 'roster_office'
    when private.member_has_chapter_role(caller_chapter, array['vp']) then 'president'
    else 'secretary_treasurer'
  end;

  -- The same rows and fields as get_admin_member_directory, without paging.
  with visible as materialized (
    select p.id, p.full_name,
      p.member_since::integer as member_since_year,
      located.chapter_name, located.display_title,
      private.organization_member_roles(
        p.id, caller_org, case when org_admin then null else caller_chapter end
      ) as roles,
      -- Only the fields the member shared with administrators leave this row.
      case when d.details_visibility = 'admins' then d.pronouns end as shared_pronouns,
      case when d.details_visibility = 'admins' then d.job_title end as shared_job_title,
      case when d.details_visibility = 'admins' then d.worksite end as shared_worksite,
      case when d.details_visibility = 'admins' then d.shift end as shared_shift,
      case when d.details_visibility = 'admins' then d.classification end as shared_classification,
      case when d.phone_visibility = 'admins' then d.phone end as shared_phone
    from public.member_profiles p
    join public.organization_memberships om
      on om.user_id = p.id
     and om.organization_id = caller_org
     and om.status = 'active'
    join lateral (
      select c.id as chapter_id, c.name as chapter_name, cm.display_title
      from public.member_chapter_memberships cm
      join public.chapters c
        on c.id = cm.chapter_id
       and c.organization_id = caller_org
      where cm.user_id = p.id
        and cm.status = 'active'
        and (org_admin or c.id = caller_chapter)
      order by (c.id = p.chapter_id) desc, c.order_index, c.id
      limit 1
    ) located on true
    left join public.member_profile_details d on d.user_id = p.id
  )
  select pg_catalog.count(*)::integer,
    pg_catalog.string_agg(pg_catalog.concat_ws(',',
      private.member_directory_csv_cell(v.full_name),
      private.member_directory_csv_cell(v.member_since_year::text),
      private.member_directory_csv_cell(v.chapter_name),
      private.member_directory_csv_cell(v.display_title),
      private.member_directory_csv_cell((
        select pg_catalog.string_agg(case r.role
          when 'steward' then case when spanish then 'Delegado' else 'Steward' end
          when 'coordinator' then case when spanish then 'Coordinador/a de quejas' else 'Grievance coordinator' end
          when 'advisor' then case when spanish then 'Asesor' else 'Advisor' end
          when 'admin' then 'Admin'
          when 'vp' then case when spanish then 'Presidente' else 'President' end
          when 'secretary' then case when spanish then 'Secretario/a' else 'Secretary' end
          when 'records' then case when spanish then 'Solo registros' else 'Records only' end
          when 'treasurer' then case when spanish then 'Tesorero/a' else 'Treasurer' end
          when 'roster' then case when spanish then 'Encargado/a de la lista' else 'Roster officer' end
          else r.role end, '; ' order by r.role)
        from pg_catalog.jsonb_array_elements_text(v.roles) as r(role)
      )),
      private.member_directory_csv_cell(v.shared_pronouns),
      private.member_directory_csv_cell(v.shared_job_title),
      private.member_directory_csv_cell(v.shared_worksite),
      private.member_directory_csv_cell(v.shared_shift),
      private.member_directory_csv_cell(v.shared_classification),
      private.member_directory_csv_cell(v.shared_phone)
    ), crlf order by v.full_name, v.id)
  into total, lines
  from visible v;

  -- At most 5,000 rows in one file.
  if total > 5000 then
    raise exception 'export too large' using errcode = '54000';
  end if;

  header := case when spanish
    then 'Nombre completo,Miembro desde,Capítulo,Título de cargo,Funciones del personal,Pronombres,Puesto,Lugar de trabajo,Turno,Clasificación del puesto,Teléfono'
    else 'Full name,Member since,Chapter,Officer title,Staff roles,Pronouns,Job title,Worksite,Shift,Job classification,Phone'
  end;

  insert into public.organization_audit_ledger
    (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
  values (caller_org, 'exports', 'member_directory_export', 'export', caller,
    case when org_admin then 'organization' else 'chapter' end,
    case when org_admin then caller_org::text else caller_chapter end,
    extensions.gen_random_uuid(),
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'chapterId', case when org_admin then null else caller_chapter end,
      'count', total,
      'exportType', 'member_directory_csv',
      'role', basis)));

  export_payload := pg_catalog.jsonb_build_object(
    'csv', header || crlf || coalesce(lines || crlf, ''),
    'rowCount', total,
    'scope', case when org_admin then 'organization' else 'chapter' end,
    'chapterId', case when org_admin then null else caller_chapter end
  );
  -- Journal only after the complete, available response has been built.
  perform private.learning_journal_append('member_directory_export_request',
    'private.learning_export_calls', extensions.gen_random_uuid()::text);

  return export_payload;
end;
$function$;

-- 6. A roster officer's roster invitations go only through the server.
--    public.create_roster_member_invitation and record_member_invitation_delivery
--    are unchanged and stay administrator-only: a roster officer calling them
--    directly is refused, so no answer they can read says whether an address
--    has an account. api/admin-invitations.js first verifies the officer with
--    their own session (roster_officer_invitation_session), then creates and
--    records the invitation with the service role, answering 202 before the
--    email goes, as member-sent invitations are (#8171, #8767). Every row
--    counts against the officer's own hourly and daily allowance, in scopes
--    separate from the chapter's shared roster allowance (project decision,
--    project decision), with the
--    existing roster limit settings' values.
create function public.roster_officer_invitation_session()
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  chapter text := private.current_member_chapter();
  organization uuid := private.current_member_organization();
begin
  if (select auth.uid()) is null or not private.mfa_satisfied()
     or not private.chapter_roster_office_holder(organization, chapter) then
    raise exception 'roster officer required' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object('userId', (select auth.uid()), 'chapterId', chapter);
end;
$function$;
revoke all on function public.roster_officer_invitation_session() from public, anon, authenticated, service_role;
grant execute on function public.roster_officer_invitation_session() to authenticated;

create function public.create_roster_officer_invitation(p_actor uuid, p_chapter_id text, p_email text, p_full_name text, p_locale text, p_token_hash text)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[p_actor], array[]::uuid[]);
declare
  caller uuid := p_actor;
  caller_org uuid;
  office_chapter text;
  clean_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  clean_name text := pg_catalog.btrim(coalesce(p_full_name, ''));
  clean_locale text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_locale, '')));
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  name_parts text[];
  clean_first text;
  clean_initials text;
  invitation_row public.member_invitations%rowtype;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or caller is null then
    raise exception 'service role required' using errcode = '42501';
  end if;
  select c.organization_id into caller_org from public.chapters c where c.id = p_chapter_id;
  if caller_org is null then
    raise exception 'roster officer required' using errcode = '42501';
  end if;
  -- The role writers' tenant lock, then the member's chapter lock, so a
  -- revocation or a chapter change cannot pass under this send.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || caller_org::text, 509));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));
  -- The officer, from p_actor alone: the selected chapter is this chapter,
  -- with active memberships, the roster role there and the switch on.
  select p.chapter_id into office_chapter
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id and c.organization_id = caller_org
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    join public.member_chapter_memberships cm on cm.user_id = p.id and cm.chapter_id = c.id and cm.status = 'active'
    join public.organization_memberships om on om.organization_id = c.organization_id and om.user_id = p.id and om.status = 'active'
    join public.member_role_chapters rc on rc.user_id = p.id and rc.chapter_id = c.id and rc.role = 'roster'
   where p.id = caller;
  if office_chapter is distinct from p_chapter_id
     or not private.organization_feature_enabled(caller_org, 'features.member_invitations.roster_office') then
    raise exception 'roster officer required' using errcode = '42501';
  end if;

  -- Refused the same way for every address before anything is charged.
  name_parts := pg_catalog.regexp_split_to_array(clean_name, '[[:space:]]+');
  clean_first := name_parts[1];
  clean_initials := pg_catalog.upper(
    pg_catalog.left(clean_first, 1)
    || case when pg_catalog.array_length(name_parts, 1) > 1
       then pg_catalog.left(name_parts[pg_catalog.array_length(name_parts, 1)], 1)
       else '' end
  );
  if pg_catalog.char_length(clean_email) not between 3 and 254
     or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or pg_catalog.char_length(clean_name) not between 2 and 120
     or clean_name ~ '[[:cntrl:]]'
     or coalesce(pg_catalog.char_length(clean_first), 0) not between 1 and 80
     or coalesce(pg_catalog.char_length(clean_initials), 0) not between 1 and 4
     or clean_hash !~ '^[0-9a-f]{64}$'
     or not private.is_language(clean_locale) then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;

  -- Owner pick 1A: every row, an address already in use included, counts
  -- against the officer's own allowance, never the chapter's.
  if not private.consume_member_invitation_admin_limit('roster-officer:' || caller::text, 'roster-hour',
       private.organization_limit(caller_org, 'limits.security.invitation_roster_admin_hourly'), interval '1 hour') then
    perform private.member_invitation_limit_refusal('roster-officer:' || caller::text, 'roster-hour',
      'limits.security.invitation_roster_admin_hourly', interval '1 hour');
  end if;
  if not private.consume_member_invitation_admin_limit('roster-officer:' || caller::text, 'roster-day',
       private.organization_limit(caller_org, 'limits.security.invitation_roster_chapter_daily'), interval '1 day') then
    perform private.member_invitation_limit_refusal('roster-officer:' || caller::text, 'roster-day',
      'limits.security.invitation_roster_chapter_daily', interval '1 day');
  end if;
  -- The founding caps of an organization that has not cleared the signup
  -- boundary, exactly as the b20_unverified_organization_boundary trigger of
  -- 20261103163000 counts them, before any answer that depends on the address.
  if not private.organization_clears_signup_boundary(caller_org)
     and ((select pg_catalog.count(*)
             from public.member_invitations i
             join public.chapters c on c.id = i.chapter_id
            where c.organization_id = caller_org
              and i.created_at > pg_catalog.now() - interval '24 hours') >= 20
          or (select pg_catalog.count(*)
                from public.member_invitations i
                join public.chapters c on c.id = i.chapter_id
               where c.organization_id = caller_org) >= 200) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-invitation-email:' || clean_email, 509));
  perform private.expire_member_invitation_email(clean_email);
  -- The officer's practice history, the same either way (#8767).
  perform private.learning_actor_journal('invitation_send', 'public.member_invitations',
    extensions.gen_random_uuid()::text, caller, caller_org);

  if exists (
    select 1 from auth.users u
    where pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, ''))) = clean_email
  ) or exists (
    select 1 from public.member_invitations i
    where i.normalized_email = clean_email and i.status in ('pending', 'accepting')
  ) then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     expires_at, kind, source)
  values
    (clean_email, clean_name, clean_first, clean_initials, office_chapter,
     null, clean_locale, clean_hash, 'pending', 1, caller,
     clock_timestamp() + interval '7 days', 'provision', 'roster')
  returning * into invitation_row;
  perform private.audit_member_invitation(
    invitation_row.id, office_chapter, caller, 'invite_requested',
    pg_catalog.jsonb_build_object('chapterId', office_chapter,
      'initialRole', null, 'locale', clean_locale, 'source', 'roster',
      'sender', 'roster_officer', 'deliveryVersion', invitation_row.delivery_version));

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', invitation_row.id,
    'deliveryVersion', invitation_row.delivery_version,
    'expiresAt', invitation_row.expires_at,
    'source', 'roster');
end;
end;
$function$;
revoke all on function public.create_roster_officer_invitation(uuid, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.create_roster_officer_invitation(uuid, text, text, text, text, text) to service_role;

create function public.record_roster_officer_invitation_delivery(p_actor uuid, p_invitation_id uuid, p_delivery_version integer, p_outcome text)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[p_actor], array[]::uuid[]);
declare
  caller uuid := p_actor;
  invitation_row public.member_invitations%rowtype;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' or caller is null then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_outcome not in ('sent', 'failed') then
    raise exception 'invalid delivery outcome' using errcode = '22023';
  end if;
  select * into invitation_row
    from public.member_invitations
   where id = p_invitation_id and source = 'roster' and invited_by = caller
     and initial_role is null and replaces_id is null and delivery_version = p_delivery_version
  for update;
  if not found or invitation_row.status <> 'pending' then
    return pg_catalog.jsonb_build_object('recorded', false);
  end if;
  if p_outcome = 'sent' then
    update public.member_invitations set sent_at = clock_timestamp() where id = invitation_row.id;
    perform private.audit_member_invitation(
      invitation_row.id, invitation_row.chapter_id, caller, 'invite_sent',
      pg_catalog.jsonb_build_object('chapterId', invitation_row.chapter_id,
        'deliveryVersion', invitation_row.delivery_version, 'source', 'roster'));
  else
    update public.member_invitations
       set status = 'delivery_failed', token_hash = null,
           expires_at = clock_timestamp(), failure_code = 'provider_unavailable'
     where id = invitation_row.id;
    perform private.audit_member_invitation(
      invitation_row.id, invitation_row.chapter_id, caller, 'invite_delivery_failed',
      pg_catalog.jsonb_build_object('chapterId', invitation_row.chapter_id,
        'deliveryVersion', invitation_row.delivery_version,
        'failureClass', 'provider_unavailable', 'source', 'roster'));
  end if;
  return pg_catalog.jsonb_build_object('recorded', true);
end;
end;
$function$;
revoke all on function public.record_roster_officer_invitation_delivery(uuid, uuid, integer, text) from public, anon, authenticated, service_role;
grant execute on function public.record_roster_officer_invitation_delivery(uuid, uuid, integer, text) to service_role;

-- 7. App feedback from the roster officer's acting role: the context check
--    and the stored row name the same roles.
alter table private.app_feedback drop constraint app_feedback_role_check,
  add constraint app_feedback_role_check
  check (role in ('member','steward','organizer','coordinator','regional_rep','advisor','admin','vp','secretary','records','treasurer','roster'));
create or replace function public.get_my_app_feedback_context(p_organization_id uuid default null::uuid, p_chapter_id text default null::text, p_role text default 'member'::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  organization uuid;
  union_name text;
  reply_name text;
  reply_email text;
begin
  caller := private.app_feedback_sender_caller();
  if not coalesce((select r.enabled from private.app_feedback_release r where r.singleton), false) then
    return pg_catalog.jsonb_build_object('released', false);
  end if;
  perform private.lock_case_graph_read();
  organization := coalesce(p_organization_id, private.current_mobile_staff_organization());
  if organization is null or not private.is_organization_member(organization)
    or p_role is null or p_role not in ('member','steward','organizer','coordinator','regional_rep','advisor','admin','vp','secretary','records','treasurer','roster') then
    raise exception 'active organization and role required' using errcode = '42501';
  end if;
  if p_role <> 'member' and not (
    private.has_organization_role(organization, array[p_role])
    or (p_chapter_id is not null and exists (
      select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = organization
    ) and private.member_has_chapter_role(p_chapter_id, array[p_role]))
  ) then
    raise exception 'active organization and role required' using errcode = '42501';
  end if;
  select o.name into union_name from public.organizations o where o.id = organization and o.status = 'active';
  if coalesce(pg_catalog.length(pg_catalog.btrim(union_name)), 0) not between 1 and 200 then
    raise exception 'organization context unavailable' using errcode = '22023';
  end if;
  select nullif(pg_catalog.btrim(p.full_name), '') into reply_name from public.member_profiles p where p.id = caller;
  select nullif(pg_catalog.btrim(u.email), '') into reply_email from auth.users u where u.id = caller;
  return pg_catalog.jsonb_build_object('released', true, 'context', pg_catalog.jsonb_build_object(
    'role', p_role, 'union', union_name, 'replyName', reply_name, 'replyEmail', reply_email));
end;
$function$;

-- 8. A learning-period Undo of naming or removing a roster officer.
create or replace function private.learning_undo_chapter_role(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target text := p_entry ->> 'target_id';
  member uuid := pg_catalog.split_part(p_entry ->> 'target_id', ':', 1)::uuid;
  role_name text := pg_catalog.split_part(p_entry ->> 'target_id', ':', 2);
  chapter text := pg_catalog.split_part(p_entry ->> 'target_id', ':', 3);
  image jsonb := p_entry -> 'before_image';
  wanted boolean := (p_entry -> 'before_image' ->> 'granted')::boolean;
  wanted_unit uuid := (p_entry -> 'before_image' ->> 'unit_id')::uuid;
  wanted_committee uuid := (p_entry -> 'before_image' ->> 'committee_id')::uuid;
  chapter_org uuid;
  org_admin boolean;
  current_state jsonb;
  role_rows integer := 0;
  changed boolean := false;
begin
  select c.organization_id into chapter_org from public.chapters c where c.id = chapter;
  if p_mode = 'lock' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || chapter_org::text, 509));
    return null;
  elsif p_mode = 'state' then
    return private.learning_membership_state('public.member_role_chapters', target);
  elsif p_mode = 'before' then
    return image;
  end if;
  current_state := private.learning_membership_state('public.member_role_chapters', target);
  if p_mode = 'check' then
    org_admin := private.has_organization_role(chapter_org, array['admin']);
    if chapter_org is null or chapter_org is distinct from private.current_mobile_staff_organization()
       or (not org_admin and (chapter is distinct from private.current_member_chapter()
         or not (private.member_has_chapter_role(chapter, array['admin'])
           or (role_name in ('secretary', 'records', 'treasurer') and private.member_has_chapter_role(chapter, array['vp']))))) then
      raise exception 'you can no longer change this role' using errcode = '42501';
    end if;
    -- #14531 (owner pick 3A, project decision): naming or removing
    -- a roster officer is undone only under the checks of the grant and the
    -- removal: a full session at aal2 with a second factor, and the switch on.
    if role_name = 'roster' then
      perform private.member_pin_require_full_session();
      if not private.roster_office_session() then
        raise exception 'second factor required' using errcode = '42501';
      end if;
      if not private.organization_feature_enabled(chapter_org, 'features.member_invitations.roster_office') then
        raise exception 'roster office unavailable' using errcode = '42501';
      end if;
    end if;
    -- A scope is set or cleared only by someone who may scope roles today.
    if (wanted_unit is not null or wanted_committee is not null
        or current_state ->> 'unit_id' is not null or current_state ->> 'committee_id' is not null)
       and not (private.has_organization_role(chapter_org, array['admin']) or private.chapter_access_leadership(chapter)) then
      raise exception 'chapter leadership required' using errcode = '42501';
    end if;
    if wanted then
      if not exists (select 1 from public.member_chapter_memberships m
          where m.user_id = member and m.chapter_id = chapter and m.status = 'active')
         or not exists (select 1 from public.organization_memberships om
          where om.user_id = member and om.organization_id = chapter_org and om.status = 'active') then
        raise exception 'active chapter membership required' using errcode = '22023';
      end if;
      if (wanted_unit is not null and not exists (select 1 from private.chapter_units u where u.id = wanted_unit and u.chapter_id = chapter))
         or (wanted_committee is not null and not exists (select 1 from private.chapter_committees k where k.id = wanted_committee and k.chapter_id = chapter)) then
        raise exception 'role scope no longer exists' using errcode = '22023';
      end if;
      -- #7663: a steward is restored only with exactly one chapter unit; a
      -- before-image recorded with none (or a committee) cannot be put back.
      if role_name = 'steward' and (wanted_unit is null or wanted_committee is not null) then
        raise exception 'steward access requires a chapter and unit' using errcode = '22023';
      end if;
    elsif role_name = 'admin' and member = caller and chapter = private.current_member_chapter() then
      raise exception 'an admin cannot remove the active admin role from this session' using errcode = '22023';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if wanted then
    insert into public.member_roles (user_id, role, granted_by, chapter_id)
    values (member, role_name, caller, chapter)
    on conflict (user_id, role) do nothing;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
    values (member, role_name, chapter, caller)
    on conflict (user_id, role, chapter_id) do nothing;
    get diagnostics role_rows = row_count;
    changed := changed or role_rows > 0;
    if wanted_unit is not null or wanted_committee is not null then
      insert into private.chapter_role_scopes (user_id, chapter_id, role, unit_id, committee_id)
      values (member, chapter, role_name, wanted_unit, wanted_committee)
      on conflict (user_id, chapter_id, role) do update set unit_id = excluded.unit_id, committee_id = excluded.committee_id;
    else
      delete from private.chapter_role_scopes s where s.user_id = member and s.chapter_id = chapter and s.role = role_name;
    end if;
  else
    delete from public.member_role_chapters rc
    where rc.user_id = member and rc.role = role_name and rc.chapter_id = chapter;
    get diagnostics role_rows = row_count;
    changed := role_rows > 0;
    -- #8311: repoint a legacy row that named this chapter to one that still
    -- holds the role, or drop it, as the forward revoke does.
    perform private.reconcile_legacy_member_roles(member, role_name);
  end if;
  insert into public.member_admin_audit (actor, action, target_user, detail)
  values (caller,
    case when wanted is distinct from (current_state ->> 'granted')::boolean
      then case when wanted then 'grant_role' else 'revoke_role' end else 'role_scope_updated' end,
    member,
    pg_catalog.jsonb_build_object('role', role_name, 'chapterId', chapter, 'unitId', wanted_unit,
      'committeeId', wanted_committee, 'learningUndo', true, 'changed', changed));
  insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
  values (chapter_org, case when wanted then 'organization_role_granted' else 'organization_role_revoked' end, caller,
    extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('organizationId', chapter_org::text, 'chapterId', chapter, 'userId', member::text,
      'role', role_name, 'action', 'learning_undo', 'entityId', p_entry ->> 'id'));
  return null;
end;
end;
$function$;

-- 8b. Undoing a chapter removal puts a roster officer back only under the same checks.
create or replace function private.learning_undo_chapter_membership(p_mode text, p_entry jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  target text := p_entry ->> 'target_id';
  part text := pg_catalog.split_part(p_entry ->> 'target_id', ':', 1);
  member uuid := pg_catalog.split_part(p_entry ->> 'target_id', ':', 2)::uuid;
  chapter text := pg_catalog.split_part(p_entry ->> 'target_id', ':', 3);
  image jsonb := p_entry -> 'before_image';
  chapter_org uuid;
  org_admin boolean;
  can_assign boolean;
  previous_title text;
  previous_office text;
  replacement_chapter text;
  item jsonb;
begin
  select c.organization_id into chapter_org from public.chapters c where c.id = chapter;
  if p_mode = 'lock' then
    -- The forward paths' lock order: tenant, then member, then the row.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-role:' || chapter_org::text, 509));
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member-chapter:' || member::text, 0));
    perform 1 from public.member_chapter_memberships m where m.user_id = member and m.chapter_id = chapter for update;
    return null;
  elsif p_mode = 'state' then
    return private.learning_membership_state('public.member_chapter_memberships', target);
  elsif p_mode = 'before' then
    return image;
  elsif p_mode = 'check' then
    if chapter_org is null or chapter_org is distinct from private.current_mobile_staff_organization() then
      raise exception 'you can no longer change this membership' using errcode = '42501';
    end if;
    if part = 'm' then
      -- grant_ and revoke_member_chapter_membership's rule.
      org_admin := private.has_organization_role(chapter_org, array['admin']);
      if not org_admin and (chapter is distinct from private.current_member_chapter()
          or not private.member_has_chapter_role(chapter, array['admin'])) then
        raise exception 'you can no longer change this membership' using errcode = '42501';
      end if;
      if image ->> 'status' = 'active' then
        -- Putting a removed chapter back never re-admits someone who has
        -- left the organization since; that takes an invitation.
        if not exists (select 1 from public.organization_memberships om
            where om.organization_id = chapter_org and om.user_id = member and om.status = 'active') then
          raise exception 'active organization membership required' using errcode = '22023';
        end if;
        for item in select value from pg_catalog.jsonb_array_elements(coalesce(image -> 'roles', '[]'::jsonb)) loop
          -- #14531 (gate r4o1): putting a chapter back that held the roster
          -- office puts the office back only under its own checks.
          if item ->> 'role' = 'roster' then
            perform private.member_pin_require_full_session();
            if not private.roster_office_session() then
              raise exception 'second factor required' using errcode = '42501';
            end if;
            if not private.organization_feature_enabled(chapter_org, 'features.member_invitations.roster_office') then
              raise exception 'roster office unavailable' using errcode = '42501';
            end if;
          end if;
          if (item ->> 'unit_id' is not null or item ->> 'committee_id' is not null)
             and not (org_admin or private.chapter_access_leadership(chapter)) then
            raise exception 'chapter leadership required' using errcode = '42501';
          end if;
          if (item ->> 'unit_id' is not null and not exists (select 1 from private.chapter_units u
                where u.id = (item ->> 'unit_id')::uuid and u.chapter_id = chapter))
             or (item ->> 'committee_id' is not null and not exists (select 1 from private.chapter_committees k
                where k.id = (item ->> 'committee_id')::uuid and k.chapter_id = chapter)) then
            raise exception 'role scope no longer exists' using errcode = '22023';
          end if;
        end loop;
        -- The pin and budget office come back under the rule that let this
        -- person take them away (revoke_member_chapter_membership's, above).
      elsif not exists (select 1 from public.member_chapter_memberships m
                join public.chapters c on c.id = m.chapter_id
                where m.user_id = member and m.chapter_id <> chapter and m.status = 'active' and c.organization_id = chapter_org) then
        -- Taking back someone's only chapter would leave an organization
        -- member with no chapter; that is a removal from the organization,
        -- which only revoke_member_chapter_membership does, and is permanent.
        raise exception 'this is their only chapter; remove them from it instead' using errcode = '22023';
      elsif exists (select 1 from public.organization_role_grants g
                where g.organization_id = chapter_org and g.user_id = member and g.role = 'admin')
            and not exists (select 1 from public.member_chapter_memberships m
                join public.chapters c on c.id = m.chapter_id
                where m.user_id = member and m.chapter_id <> chapter and m.status = 'active' and c.organization_id = chapter_org)
            and (select pg_catalog.count(*) from public.organization_role_grants g
                where g.organization_id = chapter_org and g.role = 'admin') <= 1 then
        raise exception 'cannot remove the last organization admin' using errcode = '22023';
      end if;
      return null;
    end if;
    if not exists (select 1 from public.member_chapter_memberships m
        where m.user_id = member and m.chapter_id = chapter and m.status = 'active') then
      raise exception 'membership not found' using errcode = '22023';
    end if;
    if part = 'p' then
      if member is distinct from caller or not private.mfa_satisfied() then
        raise exception 'authentication required' using errcode = '42501';
      end if;
    elsif part = 't' then
      if not private.mfa_satisfied() or not private.member_invitation_chapter_administrable(chapter) then
        raise exception 'admin role required' using errcode = '42501';
      end if;
    elsif part = 'o' then
      select ctx.can_assign into can_assign
      from private.chapter_budget_context(private.current_member_organization(), chapter) ctx;
      if not coalesce(can_assign, false) or not exists (select 1 from public.organization_memberships om
          where om.user_id = member and om.organization_id = chapter_org and om.status = 'active') then
        raise exception 'chapter admin required' using errcode = '42501';
      end if;
    else
      raise exception 'invalid learning target' using errcode = '22023';
    end if;
    return null;
  elsif p_mode <> 'apply' then
    raise exception 'invalid learning undo dispatch' using errcode = '22023';
  end if;

  if part = 'm' and image ->> 'status' = 'active' then
    update public.member_chapter_memberships m
    set status = 'active', revoked_at = null, pinned = coalesce((image ->> 'pinned')::boolean, false),
        budget_office = image ->> 'budget_office'
    where m.user_id = member and m.chapter_id = chapter and m.status = 'revoked';
    for item in select value from pg_catalog.jsonb_array_elements(coalesce(image -> 'roles', '[]'::jsonb)) loop
      insert into public.member_roles (user_id, role, granted_by, chapter_id)
      values (member, item ->> 'role', caller, chapter)
      on conflict (user_id, role) do nothing;
      insert into public.member_role_chapters (user_id, role, chapter_id, granted_by)
      values (member, item ->> 'role', chapter, caller)
      on conflict (user_id, role, chapter_id) do nothing;
      if item ->> 'unit_id' is not null or item ->> 'committee_id' is not null then
        insert into private.chapter_role_scopes (user_id, chapter_id, role, unit_id, committee_id)
        values (member, chapter, item ->> 'role', (item ->> 'unit_id')::uuid, (item ->> 'committee_id')::uuid)
        on conflict (user_id, chapter_id, role) do update set unit_id = excluded.unit_id, committee_id = excluded.committee_id;
      end if;
    end loop;
    insert into public.member_admin_audit (actor, action, target_user, detail)
    values (caller, 'grant_chapter_membership', member,
      pg_catalog.jsonb_build_object('chapterId', chapter, 'learningUndo', true,
        'roles', (select coalesce(pg_catalog.jsonb_agg(r ->> 'role'), '[]'::jsonb)
                  from pg_catalog.jsonb_array_elements(coalesce(image -> 'roles', '[]'::jsonb)) r)));
    insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
    values (chapter_org, 'organization_membership_granted', caller, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('organizationId', chapter_org::text, 'chapterId', chapter, 'userId', member::text,
        'action', 'learning_undo', 'entityId', p_entry ->> 'id'));
  elsif part = 'm' then
    -- Taking a granted chapter back: the same steps as a removal that leaves
    -- the person in the organization. Their selected chapter moves if needed.
    if exists (select 1 from public.member_profiles p where p.id = member and p.chapter_id = chapter) then
      select m.chapter_id into replacement_chapter
      from public.member_chapter_memberships m
      join public.chapters c on c.id = m.chapter_id and c.organization_id = chapter_org
      where m.user_id = member and m.chapter_id <> chapter and m.status = 'active'
      order by m.last_selected_at desc nulls last, m.joined_at, m.chapter_id
      limit 1;
    end if;
    insert into public.member_admin_audit (actor, action, target_user, detail)
    values (caller, 'revoke_chapter_membership', member,
      pg_catalog.jsonb_build_object('chapterId', chapter, 'replacementChapterId', replacement_chapter, 'learningUndo', true));
    update public.member_chapter_memberships m
    set status = 'revoked', revoked_at = pg_catalog.clock_timestamp(), pinned = false
    where m.user_id = member and m.chapter_id = chapter and m.status = 'active';
    -- revoke_member_chapter_membership's role cleanup, unchanged.
    delete from public.member_role_chapters
    where user_id = member and chapter_id = chapter;
    -- #8311: drop or repoint a legacy role row whose chapter lost the role.
    perform private.reconcile_legacy_member_roles(member);
    update public.member_profiles p set chapter_id = replacement_chapter
    where p.id = member and p.chapter_id = chapter;
    insert into public.organization_audit_events (organization_id, event_type, actor_user_id, idempotency_key, metadata)
    values (chapter_org, 'organization_membership_revoked', caller, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('organizationId', chapter_org::text, 'chapterId', chapter, 'userId', member::text,
        'action', 'learning_undo', 'entityId', p_entry ->> 'id'));
  elsif part = 'p' then
    update public.member_chapter_memberships m set pinned = coalesce((image ->> 'pinned')::boolean, false)
    where m.user_id = member and m.chapter_id = chapter and m.status = 'active';
  elsif part = 't' then
    select m.display_title into previous_title from public.member_chapter_memberships m
    where m.user_id = member and m.chapter_id = chapter and m.status = 'active';
    update public.member_chapter_memberships m set display_title = image ->> 'display_title'
    where m.user_id = member and m.chapter_id = chapter and m.status = 'active';
    insert into public.member_admin_audit (actor, action, target_user, detail)
    values (caller, 'set_chapter_display_title', member,
      pg_catalog.jsonb_build_object('chapterId', chapter, 'title', image ->> 'display_title',
        'previousTitle', previous_title, 'learningUndo', true));
  elsif part = 'o' then
    select m.budget_office into previous_office from public.member_chapter_memberships m
    where m.user_id = member and m.chapter_id = chapter and m.status = 'active';
    update public.member_chapter_memberships m set budget_office = image ->> 'budget_office'
    where m.user_id = member and m.chapter_id = chapter and m.status = 'active';
    insert into public.organization_audit_ledger
      (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
    values (chapter_org, 'administration', 'chapter_budget_office',
      case when image ->> 'budget_office' is null then 'revoke' else 'grant' end,
      caller, 'membership', member::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('chapterId', chapter, 'fromRole', previous_office, 'toRole', image ->> 'budget_office'));
  end if;
  return null;
end;
end;
$function$;

-- 9. Who holds the office, and whom it can be given to, for the
--    administrators who grant it. Names only, never an address.
create function public.get_chapter_roster_office(p_chapter_id text, p_query text default '')
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  target_org uuid;
  enabled boolean;
  needle text := pg_catalog.btrim(coalesce(p_query, ''));
begin
  select c.organization_id into target_org from public.chapters c where c.id = p_chapter_id;
  if (select auth.uid()) is null or target_org is null or not private.mfa_satisfied()
     or target_org is distinct from private.current_member_organization()
     or not (private.has_organization_role(target_org, array['admin'])
       or (p_chapter_id = private.current_member_chapter()
         and private.member_has_chapter_role(p_chapter_id, array['admin']))) then
    raise exception 'chapter outside admin scope' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if not private.roster_office_session() then
    raise exception 'second factor required' using errcode = '42501';
  end if;
  -- While the switch is off (held, or turned off by the organization) the
  -- office cannot be granted, so only people still holding it are listed,
  -- for an administrator to remove them.
  enabled := private.organization_feature_enabled(target_org, 'features.member_invitations.roster_office');
  if pg_catalog.char_length(needle) > 120 then
    raise exception 'invalid query' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  return pg_catalog.jsonb_build_object(
    'chapterId', p_chapter_id,
    'enabled', enabled,
    'holders', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', h.user_id, 'name', h.full_name) order by h.full_name, h.user_id)
      from (
        select rc.user_id, p.full_name
        from public.member_role_chapters rc
        join public.member_profiles p on p.id = rc.user_id
        join public.member_chapter_memberships m on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
        join public.organization_memberships om on om.user_id = rc.user_id and om.organization_id = target_org and om.status = 'active'
        where rc.chapter_id = p_chapter_id and rc.role = 'roster'
        order by p.full_name, rc.user_id
        limit 100
      ) h), '[]'::jsonb),
    'members', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', c.user_id, 'name', c.full_name) order by c.full_name, c.user_id)
      from (
        select m.user_id, p.full_name
        from public.member_chapter_memberships m
        join public.member_profiles p on p.id = m.user_id
        join public.organization_memberships om on om.user_id = m.user_id and om.organization_id = target_org and om.status = 'active'
        where enabled and m.chapter_id = p_chapter_id and m.status = 'active'
          and not exists (select 1 from public.member_role_chapters rc
            where rc.user_id = m.user_id and rc.chapter_id = p_chapter_id and rc.role = 'roster')
          and (needle = '' or p.full_name ilike '%' || needle || '%' escape '\')
        order by p.full_name, m.user_id
        limit 25
      ) c), '[]'::jsonb));
end;
$function$;
revoke all on function public.get_chapter_roster_office(text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_chapter_roster_office(text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
