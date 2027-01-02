-- Undo of 20261221067132_steward_finds_approved_forms (#16025). No data is lost: the file adds one read and replaces two functions.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare changed text;
begin
  select pg_catalog.string_agg(expected.name, ', ') into changed
  from (values
    ('private.member_form_actor_scope_and_identity_allowed', '9b6b6c82517d0eaee2991ad616cf6106'),
    ('public.get_form_filing_payload', '5a5aaa3257ba8e2ade9431b9a2529e6a'),
    ('public.list_approved_member_forms', '894903b8a154c8a66e41f43cc2b7365a')
  ) expected(name, source_md5)
  where not exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname || '.' || p.proname = expected.name and pg_catalog.md5(p.prosrc) = expected.source_md5);
  if changed is not null then
    raise exception 'Official copy functions are not the ones this file replaces: %', changed using errcode = '55000';
  end if;
end;
$check$;

drop function public.list_approved_member_forms(text, timestamptz, uuid, integer);
delete from private.account_lifecycle_trigger_review
where kind = 'function' and schema_name = 'public' and object_name like 'list_approved_member_forms(%';

CREATE OR REPLACE FUNCTION private.member_form_actor_scope_and_identity_allowed(p_actor uuid, p_form public.member_forms)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_actor is not null and (p_form.user_id=p_actor or (
    -- #15944: the member's chapter in the form's own union.
    private.actor_role_covers_member(p_actor,private.member_chapter_in_union(p_form.user_id,
      private.item_union(p_form.user_id,p_form.organization_id,coalesce(p_form.submitted_at,p_form.created_at))),'steward',p_form.user_id,p_form.template_key in ('grievance','alliance_grievance'))
    and (p_form.case_id is null or exists(select 1 from public.member_cases c
      where c.id=p_form.case_id and private.actor_case_scope_and_identity_allowed(p_actor,c)
        and private.actor_role_covers_member(p_actor,c.chapter_id,'steward',c.user_id,true)))));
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
    and f.artifact_digest is not null
    and (f.user_id = p_user_id or exists (
      select 1 from public.member_roles r
      where r.user_id = p_user_id
        and r.role = 'steward'
        and (r.chapter_id is null or r.chapter_id = private.member_chapter_in_union(f.user_id,
          private.item_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))))
    ));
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
    and f.artifact_digest is not null
    and (f.user_id = p_user_id or exists (
      select 1 from public.member_roles r
      where r.user_id = p_user_id
        and r.role = 'steward'
         and (r.chapter_id is null or r.chapter_id = private.member_chapter_in_union(f.user_id,
          private.item_union(f.user_id, f.organization_id, coalesce(f.submitted_at, f.created_at))))
     ));
  if payload is null then raise exception 'filing unavailable' using errcode = '22023'; end if;
  return payload;
end
$function$;

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select s.kind,s.schema_name,s.table_name,s.object_name,s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name || '.' || pg_catalog.split_part(s.object_name,'(',1) in (
    'private.member_form_actor_scope_and_identity_allowed',
    'public.get_form_filing_payload')
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
