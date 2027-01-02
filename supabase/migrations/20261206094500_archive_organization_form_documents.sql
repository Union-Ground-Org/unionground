-- REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411), line
-- "Organization form documents (retire_organization_form_document): a
-- restorable archive distinct from retirement and publication".
--
-- Before this, an organization administrator's "Stop offering" set the form
-- inactive with no list and no way back. A same-title import also retires the
-- previous version; that is version history, not removal.
--
-- 1. private.organization_form_documents gains archived_at. An archived row
--    is never active. A row retired only because a newer version replaced it
--    keeps archived_at null, so retirement and archive stay separate.
-- 2. public.retire_organization_form_document(uuid) keeps its signature and
--    checks and now archives: the row stays, inactive, with archived_at set.
-- 3. public.list_archived_organization_form_documents(...) lists the
--    caller's organization's archived forms, newest first, a page at a time,
--    to its administrators only (MFA, full session). It returns no bodies.
-- 4. public.restore_organization_form_document(uuid) rechecks the same
--    authority and offers the same row again: same id, version, digest and
--    body. It never creates a version, never retires another form and sends
--    nothing. When another form with the same title is offered, it refuses
--    (23505) and changes nothing.
-- 5. Forms stopped by hand before this migration are archived in place
--    (archived_at = retired_at); versions replaced by an import are not.
-- Member reads (list_organization_form_documents, get_organization_form_document)
-- already return only active rows, so archived forms stay out of member
-- views and pickers without a change.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.retire_organization_form_document(uuid)'::regprocedure))
    is distinct from '598d3097e57f29346748ce9c0fb3a229' then
    raise exception 'unreviewed predecessor: public.retire_organization_form_document';
  end if;
end;
$review$;

alter table private.organization_form_documents
  add column archived_at timestamptz,
  add constraint organization_form_documents_archived_check
    check (archived_at is null or not active);

create index organization_form_documents_archive_page_idx
  on private.organization_form_documents (organization_id, archived_at desc, id desc)
  where archived_at is not null;

-- Forms an administrator stopped offering before this migration become
-- restorable too. A version a newer import replaced
-- was retired in that import's own transaction, so its retired_at equals the
-- next version's accepted_at; every other inactive row was stopped by hand.
-- tests/organization-form-documents-db.test.js runs this exact statement.
-- backfill:start
update private.organization_form_documents d
  set archived_at = d.retired_at
  where not d.active and d.archived_at is null and d.retired_at is not null
    and not exists (
      select 1 from private.organization_form_documents newer
      where newer.organization_id = d.organization_id
        and pg_catalog.lower(newer.title) = pg_catalog.lower(d.title)
        and newer.version > d.version
        and newer.accepted_at = d.retired_at
    );
-- backfill:end

create or replace function public.retire_organization_form_document(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  org := private.current_mobile_staff_organization();
  if caller is null or org is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization administrator and MFA required' using errcode = '42501';
  end if;
  -- #12411: archive, not retire. The row and its body stay for a restore.
  update private.organization_form_documents d
    set active = false, retired_at = pg_catalog.now(), archived_at = pg_catalog.now()
    where d.id = p_id and d.organization_id = org and d.active;
  if not found then
    raise exception 'organization form not found' using errcode = 'P0002';
  end if;
  return pg_catalog.jsonb_build_object('id', p_id, 'active', false, 'archived', true);
end;
$function$;

create function public.list_archived_organization_form_documents(
  p_after_archived_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid;
  cap integer := greatest(1, least(coalesce(p_limit, 50), 200));
  result jsonb;
begin
  perform private.member_pin_require_full_session();
  org := private.current_mobile_staff_organization();
  if (select auth.uid()) is null or org is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization administrator and MFA required' using errcode = '42501';
  end if;
  if (p_after_archived_at is null) <> (p_after_id is null) then
    raise exception 'invalid cursor' using errcode = '22023';
  end if;

  with page as materialized (
    select d.id, d.title, d.form_key, d.version, d.cleared_field_count, d.archived_at,
      exists (
        select 1 from private.organization_form_documents live
        where live.organization_id = d.organization_id and live.active
          and pg_catalog.lower(live.title) = pg_catalog.lower(d.title)
      ) as title_in_use
    from private.organization_form_documents d
    where d.organization_id = org and d.archived_at is not null
      and (p_after_archived_at is null or (d.archived_at, d.id) < (p_after_archived_at, p_after_id))
    order by d.archived_at desc, d.id desc
    limit cap + 1
  )
  select pg_catalog.jsonb_build_object(
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', p.id,
          'title', p.title,
          'formKey', p.form_key,
          'version', p.version,
          'clearedFieldCount', p.cleared_field_count,
          'archivedAt', p.archived_at,
          'titleInUse', p.title_in_use)
        order by p.archived_at desc, p.id desc)
      from (select * from page order by archived_at desc, id desc limit cap) p
    ), '[]'::jsonb),
    'nextCursor', case when (select pg_catalog.count(*) from page) > cap then (
      select pg_catalog.jsonb_build_object('afterArchivedAt', p.archived_at, 'afterId', p.id)
      from page p order by p.archived_at desc, p.id desc offset cap - 1 limit 1
    ) end
  ) into result;
  return result;
end;
$function$;

create function public.restore_organization_form_document(p_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  org uuid;
  target record;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  org := private.current_mobile_staff_organization();
  if caller is null or org is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization administrator and MFA required' using errcode = '42501';
  end if;
  select d.id, d.title, d.version into target
    from private.organization_form_documents d
    where d.id = p_id and d.organization_id = org and d.archived_at is not null;
  if not found then
    raise exception 'organization form not found' using errcode = 'P0002';
  end if;
  -- The same lock a same-title import takes, so a restore and an import of
  -- that title never both end up offered.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-form-document-' || org::text || '-' || pg_catalog.lower(target.title), 509));
  if exists (
    select 1 from private.organization_form_documents live
    where live.organization_id = org and live.active
      and pg_catalog.lower(live.title) = pg_catalog.lower(target.title)
  ) then
    raise exception 'another form with this title is offered' using errcode = '23505';
  end if;
  update private.organization_form_documents d
    set active = true, retired_at = null, archived_at = null
    where d.id = target.id and d.organization_id = org and d.archived_at is not null;
  if not found then
    raise exception 'organization form not found' using errcode = 'P0002';
  end if;
  return pg_catalog.jsonb_build_object('id', target.id, 'version', target.version, 'active', true);
end;
$function$;

revoke all on function public.list_archived_organization_form_documents(timestamptz, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.restore_organization_form_document(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_organization_form_documents(timestamptz, uuid, integer) to authenticated;
grant execute on function public.restore_organization_form_document(uuid) to authenticated;

comment on column private.organization_form_documents.archived_at is
  '#12411: when an administrator stopped offering the form. Null for active rows and for versions retired by a newer import.';
comment on function public.retire_organization_form_document(uuid) is
  'Organization administrator (MFA) stops offering one of the organization''s HTML forms. Since #12411 the form is archived and can be restored.';
comment on function public.list_archived_organization_form_documents(timestamptz, uuid, integer) is
  '#12411: the caller''s organization''s archived HTML forms, newest first, for its administrators (MFA). No document bodies.';
comment on function public.restore_organization_form_document(uuid) is
  '#12411: organization administrator (MFA) offers an archived HTML form again: same row and version, no new version, nothing sent. Refuses while another form with that title is offered.';

notify pgrst, 'reload schema';

commit;
