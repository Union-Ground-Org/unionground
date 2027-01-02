-- Budget office loses directory export.
begin;
set local lock_timeout = '5s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.export_member_directory_csv(uuid, text, text)'::regprocedure))
    is distinct from '5be86ffa9af48073778e85805abe7b1d' then
    raise exception 'unreviewed predecessor: public.export_member_directory_csv (expects 20261218221000)';
  end if;
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef('public.get_member_directory_access()'::regprocedure),
      'private.chapter_roster_office_holder(caller_org, caller_chapter)') = 0 then
    raise exception 'unreviewed predecessor: public.get_member_directory_access (expects 20261218221000)';
  end if;
end;
$predecessor$;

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
  can_export boolean := false;
begin
  if (select auth.uid()) is null or caller_org is null or caller_chapter is null
     or not private.mfa_satisfied() then
    return pg_catalog.jsonb_build_object('canRead', false);
  end if;
  if private.has_organization_role(caller_org, array['admin']) then
    scope := 'organization';
    can_export := true;
  elsif private.member_has_chapter_role(caller_chapter, array['admin'])
     or private.chapter_roster_office_holder(caller_org, caller_chapter) then
    scope := 'chapter';
    can_export := true;
  elsif private.member_directory_officer(caller_org, caller_chapter) then
    -- #14657 (owner pick 25A): the Secretary-Treasurer budget office still
    -- reads its chapter's directory but no longer exports it; the chapter
    -- President keeps the export.
    scope := 'chapter';
    can_export := private.member_has_chapter_role(caller_chapter, array['vp']);
  end if;
  return pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'canRead', scope is not null,
    'canExport', case when scope is not null then can_export end,
    'scope', scope,
    'chapterId', case when scope = 'chapter' then caller_chapter end));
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
      -- #14657 (owner pick 25A): of the two offices member_directory_officer
      -- admits, only the chapter President exports; the Secretary-Treasurer
      -- budget office reads the directory but exports nothing.
      officer := private.member_directory_officer(caller_org, caller_chapter)
        and private.member_has_chapter_role(caller_chapter, array['vp']);
      if not officer then
        roster_office := private.chapter_roster_office_holder(caller_org, caller_chapter);
      end if;
    end if;
  end if;
  if not (org_admin or chapter_admin or officer or roster_office) then
    if private.member_directory_officer(caller_org, caller_chapter) then
      raise exception 'Only admins, the chapter President and the chapter roster officer can export the member directory.'
        using errcode = '42501', hint = 'directory-export-not-for-budget-office';
    end if;
    raise exception 'admin role required' using errcode = '42501';
  end if;
  basis := case
    when org_admin then 'organization_admin'
    when chapter_admin then 'chapter_admin'
    when roster_office then 'roster_office'
    else 'president'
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

commit;
