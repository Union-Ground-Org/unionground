-- #12411 (saved form drafts line): a member's own draft, discarded, is
-- archived instead of deleted. Its answers, signature, attachments, co-signer
-- invitations and steward shares stay, and the author can list it and restore
-- it as a draft.
--
-- An archived draft has status 'archived' and an archived_at stamp. Every
-- writer already requires status draft or returned, so nothing saves, signs,
-- submits, shares or attaches to it. The one-open-draft index covers only
-- draft and returned, so the author can start a new draft of the same form.
-- New restrictive policies keep archived rows, and the co-signer invitations
-- on them, away from everyone but their author. Four functions that read
-- forms without that status filter learn the new status:
-- - the co-sign preview and response refuse an archived draft;
-- - the points trigger never counts it as a filed form;
-- - the admin chapter form states leave it out.
--
-- A restore checks the author again: their own archived row, a signed-in
-- session with a second factor, the form's organization is the one they
-- belong to now, an active membership of the chapter the draft was started
-- in, and no other open draft of the same form. It returns the row to draft
-- and changes nothing else.
--
-- A discard that the per-unit settings trigger refuses (a draft stamped with
-- a chapter or unit its author has left, once per-unit settings are
-- released) deletes the draft as before.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

alter table public.member_forms drop constraint member_forms_status_check;
alter table public.member_forms
  add constraint member_forms_status_check
    check (status in ('draft', 'submitted', 'in_review', 'approved', 'returned', 'archived')),
  add column archived_at timestamptz,
  add constraint member_forms_archive_stamp
    check ((status = 'archived') = (archived_at is not null));

create index member_forms_author_archive_idx
  on public.member_forms (user_id, archived_at desc, id desc)
  where status = 'archived';

-- Only the author ever reads an archived draft: not a co-signer, a steward it
-- was shared with, or any staff reader.
create policy member_forms_archived_author_only on public.member_forms
  as restrictive for select to authenticated
  using (status <> 'archived' or user_id = (select auth.uid()));
comment on policy member_forms_archived_author_only on public.member_forms is
  '#12411: an archived form draft is read by its author only, never by a co-signer, a steward it was shared with, or staff.';

-- Co-signer invitations stay with an archived draft for a restore, but no
-- one except the draft's author reads them meanwhile: an invitee would see a
-- request they could neither preview nor answer. The helper reads the form
-- row as definer, so the form itself stays private to its author.
create function private.member_form_is_archived(p_form_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (select 1 from public.member_forms f where f.id = p_form_id and f.status = 'archived');
$function$;
revoke all on function private.member_form_is_archived(uuid) from public, anon, authenticated, service_role;
grant execute on function private.member_form_is_archived(uuid) to authenticated;

create policy member_form_cosigners_archived_author_only on public.member_form_cosigners
  as restrictive for select to authenticated
  using (public.form_is_owned_by_caller(form_id) or not private.member_form_is_archived(form_id));
comment on policy member_form_cosigners_archived_author_only on public.member_form_cosigners is
  '#12411: co-signer invitations on an archived form draft are read by the draft''s author only, until it is restored.';

CREATE OR REPLACE FUNCTION public.discard_form_draft(p_form_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  rec record;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.lock_member_form(p_form_id);
  select id, user_id, status, submitted_at, case_id into rec
    from public.member_forms where id = p_form_id for update;
  -- Someone else's form, a missing one and one that was ever submitted
  -- (submitted, in review, approved or returned) are refused alike.
  if not found or rec.user_id <> caller or rec.status <> 'draft'
     or rec.submitted_at is not null or rec.case_id is not null then
    raise exception 'form not found' using errcode = '22023';
  end if;
  if exists (select 1 from public.member_form_files
             where form_id = p_form_id
               and (confirmed_at is null or deletion_requested_at is not null)) then
    raise exception 'wait for every attachment to finish' using errcode = '22023';
  end if;
  -- #12411: the draft is archived, not deleted. Signatures, co-signer
  -- invitations, attachments and steward shares stay with it for a restore.
  begin
    update public.member_forms
      set status = 'archived', archived_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.now()
      where id = p_form_id and user_id = caller and status = 'draft';
  exception when insufficient_privilege then
    -- With per-unit settings released, the row's unit trigger refuses any
    -- update of a draft stamped with a chapter or unit its author has left.
    -- Such a draft could not be restored there either, so the discard
    -- deletes it as it always did rather than leave it holding the slot.
    delete from public.member_forms where id = p_form_id and user_id = caller and status = 'draft';
    return pg_catalog.jsonb_build_object('formId', p_form_id, 'discarded', true, 'archived', false);
  end;
  return pg_catalog.jsonb_build_object('formId', p_form_id, 'discarded', true, 'archived', true);
end;
end
$function$;

create function public.list_my_archived_member_forms(
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;
  -- The author's own archived drafts in the organization they belong to now
  -- (and their drafts from before organizations), newest first, 50 a page.
  -- Names only: the template and its version, the step reached and when it
  -- was archived. A sealed draft's answers never leave the database here.
  return (
    with candidates as materialized (
      select f.id, f.template_key, f.template_version, f.step, f.archived_at
      from public.member_forms f
      where f.user_id = caller and f.status = 'archived'
        and (f.organization_id is null or f.organization_id = org)
        and (p_before is null or (f.archived_at, f.id) < (p_before, p_before_id))
      order by f.archived_at desc, f.id desc limit 51
    ), page as (
      select * from candidates order by archived_at desc, id desc limit 50
    )
    select pg_catalog.jsonb_build_object(
      'forms', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', id, 'templateKey', template_key, 'templateVersion', template_version,
          'step', step, 'archivedAt', archived_at
        ) order by archived_at desc, id desc), '[]'::jsonb) from page),
      'nextCursor', case when (select pg_catalog.count(*) from candidates) > 50 then (
        select pg_catalog.jsonb_build_object('before', archived_at, 'id', id)
        from page order by archived_at, id limit 1
      ) end
    )
  );
end;
$function$;

create function public.restore_member_form_draft(p_form_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  template text;
  rec record;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select f.template_key into template from public.member_forms f
    where f.id = p_form_id and f.user_id = caller and f.status = 'archived';
  if template is null then
    raise exception 'form not found' using errcode = '22023';
  end if;
  -- The lock every save of this form takes, then the form lock: a save that
  -- would open a new draft of the same form cannot race the restore.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-form-' || caller::text || '-' || template, 509));
  perform private.lock_member_form(p_form_id);
  select f.id, f.user_id, f.status, f.template_key, f.organization_id, f.settings_scope into rec
    from public.member_forms f where f.id = p_form_id for update;
  if not found or rec.user_id <> caller or rec.status <> 'archived' or rec.template_key <> template then
    raise exception 'form not found' using errcode = '22023';
  end if;
  -- Authority, checked again: the draft belongs to the organization the
  -- author is a member of now (or to no organization), and a draft started
  -- in a chapter needs the author's active membership of that chapter.
  if (rec.organization_id is not null and rec.organization_id is distinct from org)
     or (rec.settings_scope ? 'chapterId' and not exists (
       select 1 from public.member_chapter_memberships m
       where m.user_id = caller and m.chapter_id = rec.settings_scope ->> 'chapterId' and m.status = 'active')) then
    raise exception 'form restore not authorized' using errcode = '42501';
  end if;
  if exists (select 1 from public.member_forms f
             where f.user_id = caller and f.template_key = rec.template_key
               and f.status in ('draft', 'returned') and f.id <> rec.id) then
    raise exception 'another draft of this form is open' using errcode = '22023', detail = 'form_draft_open';
  end if;
  update public.member_forms
    set status = 'draft', archived_at = null, updated_at = pg_catalog.now()
    where id = rec.id and user_id = caller and status = 'archived';
  return pg_catalog.jsonb_build_object('formId', rec.id, 'restored', true);
end;
end
$function$;

revoke all on function public.list_my_archived_member_forms(timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.restore_member_form_draft(uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_my_archived_member_forms(timestamptz, uuid) to authenticated;
grant execute on function public.restore_member_form_draft(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.cosign_invite_preview(p_form_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  caller_email text := pg_catalog.lower(coalesce((select auth.email()), ''));
  inv record;
  frec record;
  filer_name text;
begin
  -- Assurance term added (REQ-UG-DEFINER-MFA-AUDIT): pre-accept disclosure of filer name + summary; the guard precedes every read.
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select id, status into inv
    from public.member_form_cosigners
    where form_id = p_form_id
      and status in ('invited','reaffirm_needed','accepted')
      -- #12411: an archived draft shows nobody its answers until it is restored.
      and not exists (select 1 from public.member_forms f where f.id = p_form_id and f.status = 'archived')
      and (cosigner_user_id = caller or (caller_email <> '' and invited_email = caller_email))
    order by invited_at desc limit 1;
  if inv.id is null then
    raise exception 'no co-sign invitation for you on this form' using errcode='22023';
  end if;

  -- One statement, one snapshot (#8703): the review digest is taken with the
  -- answers the summary comes from, so a save committed while the preview
  -- runs can never pair this summary with a later version's digest.
  -- form_content_digest is STABLE and so reads with this statement's snapshot.
  select f.user_id, f.template_key, f.answers,
         private.form_content_digest(f.id) as content_digest
    into frec
    from public.member_forms f where f.id = p_form_id;
  select full_name into filer_name from public.member_profiles where id = frec.user_id;

  -- reviewDigest (#8703): names the version this preview was taken from (read
  -- above with the answers), keyed so it cannot be recomputed from guessed
  -- answers; respond_to_cosign compares it under the form lock.
  return pg_catalog.jsonb_build_object(
    'formId', p_form_id,
    'template', frec.template_key,
    'inviteStatus', inv.status,
    'summary', pg_catalog.left(coalesce(frec.answers->>'summary',''), 500),
    'filerName', coalesce(nullif(pg_catalog.btrim(coalesce(filer_name,'')),''), 'A member'),
    'reviewDigest', private.cosign_review_digest(inv.id, frec.content_digest)
  );
end;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.respond_to_cosign(p_form_id uuid, p_accept boolean, p_strokes jsonb, p_consent boolean, p_typed_name text DEFAULT NULL::text, p_expected_digest text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_email text := pg_catalog.lower(coalesce((select auth.email()), ''));
  inv record;
  new_status text;
  current_digest text;
  signed_time timestamptz;
  signed_digest text;
  signed_kind text := 'drawn';
  signed_name text;
  material jsonb := p_strokes;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_accept and p_consent is distinct from true then
    raise exception 'signature consent required' using errcode = '22023';
  end if;
  if p_accept then
    if p_typed_name is null then
      perform private.validate_form_signature_strokes(p_strokes);
    elsif p_strokes is not null then
      raise exception 'sign by drawing or by typing your name, not both' using errcode = '22023';
    else
      signed_name := private.normalize_form_typed_signature(p_typed_name);
      signed_kind := 'typed';
      material := pg_catalog.jsonb_build_object('kind', 'typed', 'name', signed_name);
    end if;
  end if;

  perform private.lock_member_form(p_form_id);
  select c.*, f.status as form_status into inv
    from public.member_form_cosigners c
    join public.member_forms f on f.id = c.form_id
    where c.form_id = p_form_id
      and f.status <> 'approved'
      -- #12411: an archived draft takes no co-signature until it is restored.
      and f.status <> 'archived'
      and c.status in ('invited', 'reaffirm_needed')
      and (c.cosigner_user_id = caller
        or (caller_email <> '' and c.invited_email = caller_email))
    order by c.invited_at desc for update of c limit 1;
  if inv.id is null then
    raise exception 'no pending co-sign invitation for you on this form' using errcode = '22023';
  end if;

  new_status := case when p_accept then 'accepted' else 'declined' end;
  if p_accept then
    current_digest := private.form_content_digest(p_form_id);
    -- The version the co-signer's preview was taken from (#8703), compared
    -- under the form lock before anything is stored.
    if p_expected_digest is not null
       and p_expected_digest is distinct from private.cosign_review_digest(inv.id, current_digest) then
      raise exception 'form changed since the co-sign preview' using errcode = 'PT409',
        detail = 'cosign_changed_since_preview';
    end if;
    signed_time := now();
    signed_digest := private.form_signature_digest(current_digest, inv.id, material);
    insert into private.member_form_signatures (
      form_id, signer_kind, signer_user_id, cosigner_id, strokes, signature_kind,
      typed_name, content_digest, signature_digest, consented_at
    ) values (
      p_form_id, 'cosigner', caller, inv.id, material, signed_kind,
      signed_name, current_digest, signed_digest, signed_time
    )
    on conflict (form_id, signer_kind, signer_user_id) do update set
      cosigner_id = excluded.cosigner_id, strokes = excluded.strokes,
      signature_kind = excluded.signature_kind, typed_name = excluded.typed_name,
      content_digest = excluded.content_digest,
      signature_digest = excluded.signature_digest,
      consented_at = excluded.consented_at, created_at = now();
  else
    delete from private.member_form_signatures
      where form_id = p_form_id and signer_kind = 'cosigner' and signer_user_id = caller;
  end if;
  update public.member_form_cosigners
    set status = new_status,
        cosigner_user_id = case when p_accept then caller else cosigner_user_id end,
        responded_at = now(), signed_at = signed_time, signature_digest = signed_digest
    where id = inv.id;
  if p_accept then
    perform private.notify_member(inv.invited_by, 'cosign.accepted', '{}'::jsonb, 'forms');
  end if;
  return pg_catalog.jsonb_build_object(
    'status', new_status, 'signedAt', signed_time,
    'signatureKind', case when p_accept then signed_kind end,
    'signatureDigest', signed_digest);
end;
end;
$function$
;

-- private.award_member_points() is not re-created: this edition retired the
-- points economy (20261014003000) and dropped the function and its trigger.


CREATE OR REPLACE FUNCTION public.get_admin_chapter_form_states(p_chapter_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  chapter_org uuid;
  privacy_floor integer;
  small_state boolean;
  states jsonb;
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select c.organization_id into chapter_org from public.chapters c where c.id = p_chapter_id;
  -- One refusal for a chapter that does not exist, sits in another or the
  -- platform organization, or that the caller does not administer.
  if chapter_org is null
     or chapter_org is distinct from private.current_mobile_staff_organization()
     or not private.organization_is_union(chapter_org)
     or (private.staff_mfa_required(chapter_org) and not private.has_second_factor(caller))
     or not (private.has_organization_role(chapter_org, array['admin'])
       or private.member_has_chapter_role(p_chapter_id, array['admin'])) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  privacy_floor := private.organization_limit(chapter_org, 'limits.analytics.anonymity_floor');
  with latest as (
    select f.status, f.user_id
    from public.member_forms f
    join public.member_profiles p on p.id = f.user_id
    where p.chapter_id = p_chapter_id
      -- #12411: a draft its author archived is not one of the chapter's forms.
      and f.status <> 'archived'
    order by f.updated_at desc, f.id
    limit 100
  ), grouped as (
    select l.status, pg_catalog.count(*)::integer as forms, pg_catalog.count(distinct l.user_id)::integer as people
    from latest l
    group by l.status
  )
  select coalesce(pg_catalog.bool_or(g.people < privacy_floor), false),
    coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('status', g.status, 'count', g.forms) order by g.status), '[]'::jsonb)
  into small_state, states
  from grouped g;
  if small_state or privacy_floor is null then
    return pg_catalog.jsonb_build_object('withheld', true, 'states', null, 'privacyFloor', privacy_floor);
  end if;
  -- The floor this count was checked against, so the phone can confirm it is
  -- the floor its own scope reads reported (ledger 367).
  return pg_catalog.jsonb_build_object('withheld', false, 'states', states, 'privacyFloor', privacy_floor);
end;
$function$
;


-- Refresh the existing account-lifecycle review receipts of the functions
-- replaced here, without creating new exceptions.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.discard_form_draft(uuid)'::regprocedure,
     'public.cosign_invite_preview(uuid)'::regprocedure,
     'public.respond_to_cosign(uuid, boolean, jsonb, boolean, text, text)'::regprocedure,
     'public.get_admin_chapter_form_states(text)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

notify pgrst, 'reload schema';

commit;
