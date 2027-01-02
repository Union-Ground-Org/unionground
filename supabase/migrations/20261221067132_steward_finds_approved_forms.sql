-- UX-UNIONGROUND-STEWARD-CANNOT-FIND-AN-APPROVED-FORM-AGAIN-20261224 (#16025).
--
-- 1. public.list_approved_member_forms: a Steward finds an approved form again. A line is shown when both checks of
--    the official copy (/api/form-filing) say yes; this file has no rule of its own about who that is. It names the
--    form, the member, the approval and the date of the signature. No answers, no note, no drawing.
-- 2. The second check of the official copy asked public.member_roles, which names one chapter for each person and
--    role. A Steward of two chapters, or one who covers through a group, passed the first check and was refused
--    by the second. It now asks for the coverage itself.
--
-- No table, column, index or row is changed. Runs after 20261221067050 (#15944), whose texts it replaces.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.name, ', ') into changed
  from (values
    ('private.member_form_actor_scope_and_identity_allowed', '2d17d5aaf0c0603d0a0c055481bb72e9'),
    ('public.get_form_filing_payload', 'a153b15bc5cb3dfc824acc18544a6ab6')
  ) expected(name, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname || '.' || p.proname = expected.name and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'Official copy predecessor changed: %', changed using errcode = '55000';
  end if;
end;
$check$;

CREATE OR REPLACE FUNCTION private.member_form_actor_scope_and_identity_allowed(p_actor uuid, p_form public.member_forms)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- #16025: the twin of public.can_access_form_filing for a named Steward, whose session is not here to ask. The
  -- Steward covers the member in the form's own union: in the chapter that stands for the member there or, by a
  -- unit, a committee or a group, in any chapter the member belongs to. The Steward has that union open. A form of
  -- a case also asks for one of the ways that rule reads a case: it is theirs, its chapter opened its cases to
  -- Stewards, or they are a coordinator too.
  select p_actor is not null and (p_form.user_id=p_actor or exists(
    select 1 from (select item.organization_id,private.member_chapter_in_union(p_form.user_id,item.organization_id) as chapter_id
      from (select private.item_union(p_form.user_id,p_form.organization_id,coalesce(p_form.submitted_at,p_form.created_at)) as organization_id) item) standing
    where exists(select 1 from public.member_profiles actor
        join public.chapters opened on opened.id=actor.chapter_id and opened.organization_id=standing.organization_id
        join public.member_chapter_memberships own on own.user_id=actor.id and own.chapter_id=opened.id and own.status='active'
        where actor.id=p_actor)
      and exists(select 1 from public.member_chapter_memberships member
        join public.chapters home on home.id=member.chapter_id and home.organization_id=standing.organization_id
        where member.user_id=p_form.user_id and member.status='active'
          and (member.chapter_id=standing.chapter_id
            or exists(select 1 from private.steward_assignment_scopes(p_actor,member.chapter_id) scope
              where scope.role='steward' and not scope.legacy_chapter_coverage)
            or private.group_anchor_covers(p_actor,'steward',member.chapter_id,p_form.user_id))
          and private.actor_role_covers_member(p_actor,member.chapter_id,'steward',p_form.user_id,false))
      and case when p_form.case_id is null
        then p_form.template_key not in ('grievance','alliance_grievance')
          or private.actor_role_covers_member(p_actor,standing.chapter_id,'steward',p_form.user_id,true)
        else exists(select 1 from public.member_cases c
          where c.id=p_form.case_id and private.actor_case_scope_and_identity_allowed(p_actor,c)
            and (c.steward_user_id=p_actor
              or (private.actor_role_covers_member(p_actor,c.chapter_id,'steward',c.user_id,true)
                and ((not c.is_restricted and exists(select 1 from private.chapter_access_policies policy
                    where policy.chapter_id=c.chapter_id and policy.steward_grievances))
                  or exists(select 1 from private.effective_chapter_roles held where held.user_id=p_actor and held.role='coordinator')
                  or exists(select 1 from public.organization_role_grants held where held.user_id=p_actor and held.role='coordinator')
                  or exists(select 1 from private.organization_group_steward_roots held where held.user_id=p_actor and held.role='coordinator'))))) end));
$function$;

CREATE OR REPLACE FUNCTION public.get_form_filing_payload(p_form_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  payload jsonb;
  rec record;
  current_digest text;
  filer_digest text;
  revalidated_digest text;
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  select f.*, p.chapter_id as owner_chapter into rec
  from (select scope_form.* from public.member_forms scope_form where private.member_form_actor_scope_and_identity_allowed(p_user_id,scope_form)) f
  left join public.member_profiles p on p.id = f.user_id
  where p_user_id is not null
    and f.id = p_form_id
    and f.status = 'approved'
    and f.artifact_digest is not null;
  if not found then raise exception 'filing unavailable' using errcode = '22023'; end if;

  current_digest := private.form_content_digest(p_form_id);
  select s.signature_digest into filer_digest
  from private.member_form_signatures s
  where s.form_id = p_form_id
    and s.signer_kind = 'filer'
    and s.signer_user_id = rec.user_id
    and s.content_digest = current_digest
    and s.signature_digest = rec.filer_signature_digest
    and s.signature_digest = private.form_signature_digest(
      current_digest, rec.user_id, s.strokes);
  -- A template that is not a signed statement may have been approved
  -- unsigned; the artifact digest below still binds whichever it was.
  if current_digest is null
     or rec.content_digest is distinct from current_digest
     or (filer_digest is null and private.form_template_requires_signature(rec.template_key)) then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.member_form_cosigners c
    where c.form_id = p_form_id and c.status = 'accepted'
      and (c.signature_digest is null or not exists (
        select 1 from private.member_form_signatures s
        where s.cosigner_id = c.id
          and s.signer_kind = 'cosigner'
          and s.signature_digest = c.signature_digest
          and s.content_digest = current_digest
          and s.signature_digest = private.form_signature_digest(
            current_digest, c.id, s.strokes)
      ))
  ) then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.member_form_files ff
    where ff.form_id = p_form_id and ff.confirmed_at is not null
      and ff.deletion_requested_at is null and ff.archived_at is null
      and not private.private_upload_is_current(ff.bucket_id, ff.object_name)
  ) then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;
  revalidated_digest := private.form_artifact_digest(
    p_form_id, current_digest, filer_digest, rec.review_note,
    rec.artifact_approved_by, rec.artifact_approved_at);
  if rec.artifact_digest is distinct from revalidated_digest then
    raise exception 'filing integrity check failed' using errcode = '22023';
  end if;

  select pg_catalog.jsonb_build_object(
    'form', pg_catalog.to_jsonb(f),
    'template', pg_catalog.to_jsonb(t),
    'filer', pg_catalog.jsonb_build_object('id', p.id, 'name', p.full_name),
    'filerSignature', (select pg_catalog.jsonb_build_object(
      'strokes', s.strokes, 'signedAt', s.consented_at,
      'signatureDigest', s.signature_digest)
      from private.member_form_signatures s
      where s.form_id = f.id and s.signer_kind = 'filer'
        and s.signature_digest = f.filer_signature_digest
        and s.content_digest = f.content_digest),
    'cosigners', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', c.id, 'email', c.invited_email, 'status', c.status,
      'signedAt', c.signed_at, 'signatureDigest', c.signature_digest,
      'strokes', cs.strokes)
      order by c.invited_at, c.id)
      from public.member_form_cosigners c
      left join private.member_form_signatures cs on cs.cosigner_id = c.id
        and cs.signature_digest = c.signature_digest
        and cs.content_digest = f.content_digest
      where c.form_id = f.id), '[]'::jsonb),
    'attachments', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(ff)
      order by ff.created_at, ff.id) from public.member_form_files ff
      where ff.form_id = f.id and ff.confirmed_at is not null and ff.archived_at is null
        and private.private_upload_is_current(ff.bucket_id, ff.object_name)), '[]'::jsonb),
    'approval', pg_catalog.jsonb_build_object(
      'approvedBy', f.artifact_approved_by, 'approvedAt', f.artifact_approved_at,
      'reviewerName', rp.full_name, 'note', f.review_note,
      'artifactDigest', f.artifact_digest)
  ) into payload
  from (select scope_form.* from public.member_forms scope_form where private.member_form_actor_scope_and_identity_allowed(p_user_id,scope_form)) f
  join public.form_templates t on t.key = f.template_key and t.version = f.template_version
  left join public.member_profiles p on p.id = f.user_id
  left join public.member_profiles rp on rp.id = f.artifact_approved_by
  where p_user_id is not null
    and f.id = p_form_id
    and f.status = 'approved'
    and f.artifact_digest is not null;
  if payload is null then raise exception 'filing unavailable' using errcode = '22023'; end if;
  return payload;
end
$function$;

create function public.list_approved_member_forms(
  p_search text default null, p_before_approved timestamptz default null, p_before_id uuid default null, p_limit integer default 50
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid;
  page_limit integer := least(greatest(coalesce(p_limit, 50), 1), 50);
  needle text := nullif(pg_catalog.btrim(coalesce(p_search, '')), '');
  pattern text;
  covered uuid[];
  candidate record;
  looked integer := 0;
  page uuid[] := array[]::uuid[];
  at_approved timestamptz;
  at_id uuid;
  more boolean := false;
  items jsonb;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if (p_before_approved is null) <> (p_before_id is null) or pg_catalog.char_length(needle) > 100 then
    raise exception 'invalid page' using errcode = '22023';
  end if;
  org := private.current_member_organization();
  pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  -- Only to look at fewer forms. Whether a form is shown, the two checks of the official copy say.
  covered := array(select visible.id from private.steward_item_member_ids() visible(id)) || caller;
  for candidate in
    select f.id, f.artifact_approved_at as approved_at
    from public.member_forms f
    where f.user_id = any(covered) and f.status = 'approved' and f.artifact_digest is not null and f.artifact_approved_at is not null
      and (f.organization_id is null or f.organization_id = org)
      and (p_before_id is null or (f.artifact_approved_at, f.id) < (p_before_approved, p_before_id))
      and (pattern is null or exists (select 1 from public.member_profiles p where p.id = f.user_id and p.full_name ilike pattern))
    order by f.artifact_approved_at desc, f.id desc
  loop
    -- At most 200 forms are asked about in one call. A page can then be short, or empty, and still have a next one.
    if pg_catalog.cardinality(page) = page_limit or looked = 200 then more := true; exit; end if;
    looked := looked + 1;
    at_approved := candidate.approved_at;
    at_id := candidate.id;
    if public.can_access_form_filing(candidate.id) and exists (select 1 from public.member_forms f
        where f.id = candidate.id and private.member_form_actor_scope_and_identity_allowed(caller, f)
          -- The caller's own form too belongs to one union, and this list is the open union's.
          and private.item_in_open_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))) then
      page := page || candidate.id;
    end if;
  end loop;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', f.id, 'userId', f.user_id, 'memberName', member.full_name, 'memberInitials', member.initials,
      'templateKey', f.template_key, 'templateVersion', f.template_version,
      'templateScope', pg_catalog.to_jsonb(f)->>'template_scope',
      'approvedAt', f.artifact_approved_at, 'approvedByName', approver.full_name,
      -- The signature the official copy prints, and only its date.
      'signedAt', (select s.consented_at from private.member_form_signatures s
        where s.form_id = f.id and s.signer_kind = 'filer' and s.signer_user_id = f.user_id
          and s.signature_digest = f.filer_signature_digest and s.content_digest = f.content_digest))
      order by f.artifact_approved_at desc, f.id desc), '[]'::jsonb) into items
  from public.member_forms f
  left join public.member_profiles member on member.id = f.user_id
  left join public.member_profiles approver on approver.id = f.artifact_approved_by
  where f.id = any(page);
  return pg_catalog.jsonb_build_object('items', items,
    'next', case when more then pg_catalog.jsonb_build_object('approvedAt', at_approved, 'id', at_id) end);
end;
$function$;
revoke all on function public.list_approved_member_forms(text, timestamptz, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_approved_member_forms(text, timestamptz, uuid, integer) to authenticated;
comment on function public.list_approved_member_forms(text, timestamptz, uuid, integer) is
  'Steward: the approved forms whose official copy the caller can open, newest approval first: name of the form, member, approval and signing date. No answers, no note, no signature (#16025).';

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name || '.' || pg_catalog.split_part(s.object_name,'(',1) in (
    'private.member_form_actor_scope_and_identity_allowed',
    'public.get_form_filing_payload',
    'public.list_approved_member_forms')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
