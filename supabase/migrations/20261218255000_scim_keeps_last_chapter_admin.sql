-- #14933 (gate follow-up list of #14660 and #14875), its database lines, in
-- one migration:
--
-- Line 3, the SCIM half (UX-UNIONGROUND-LAST-ADMIN-REFUSALS-SAY-WHY-20261219,
-- gate findings r1o1 and r2o1 on #14964). The chapter last-Admin guard
-- (z97_chapter_keeps_an_admin, 20261218238000) refuses at commit. A SCIM
-- deprovision of a chapter's only live Admin got that refusal after
-- scim_delete_user or scim_upsert_user had returned, so the whole
-- deprovision rolled back and the identity provider got a generic 400.
-- - private.scim_revoke_organization_membership now checks, before changing
--   anything and right after its last-organization-Admin check, whether the
--   person is the only live Admin (an Admin row with an active membership)
--   of a chapter of this organization, and answers 'last_chapter_admin'.
--   Chapters of other organizations are not weighed: they are not touched.
--   The guard stays the backstop for a race the check cannot see.
-- - private.scim_reconcile_user records that answer as provisioning_state
--   'needs_admin' with state_reason 'last_chapter_admin', and keeps the
--   directory row active, as the account still is, so a provider that
--   compares its state with a GET sends the deprovision again. The
--   membership, roles and sessions stay as they were (live invitations for
--   the address in this organization are revoked first, as in every
--   deprovision). scim_delete_user returns {deleted: false, reason} (as it
--   was built to) and api/scim.js answers 409 saying why. The next
--   deprovision from the provider completes once the chapter has another
--   live Admin. The last-organization-Admin refusal is unchanged.
-- - public.scim_users.scim_users_state_reason admits 'last_chapter_admin'.
--
-- Line 4 (TEST-UNIONGROUND-CHAPTER-LAST-ADMIN-GUARD-EDGE-CASES-20261219) and
-- line 7 (TEST-UNIONGROUND-DIRECTORY-EXPORT-DB-TEST-SWITCH-RELEASE-NOT-IN-FINALLY-20261220)
-- are test changes only.
--
-- Line 6 (BUG-UNIONGROUND-PRE-MIGRATION-IMPORT-SHARED-PHONE-AFTER-PROFILE-SAVE-REACHES-LATER-LOCAL-20261220)
-- adds no second backfill pass of 20261218236000: nothing on the database
-- can tell whether a member's save after an import changed the phone or its
-- sharing. member_profile_details keeps no history or created_at, no audit
-- trigger watches it, and the learning journal records a save only for
-- staff while their organization's learning period runs. Crediting the
-- import from the current values alone could later withdraw a sharing the
-- member chose. The gap is pinned in tests/member-import-phone-db.test.js.
--
-- Locks: this migration writes no member_profile_details row and takes no
-- message-lifecycle lock. It takes ACCESS EXCLUSIVE on public.scim_users for
-- the constraint swap (one scan of that table to validate) and replaces two
-- functions; it runs neither.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.scim_revoke_organization_membership(uuid,uuid)'::regprocedure))
    is distinct from 'cf6686c1a45a5123d7a15fc3d03b9a95' then
    raise exception 'unreviewed predecessor: private.scim_revoke_organization_membership(uuid, uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.scim_reconcile_user(uuid,text)'::regprocedure))
    is distinct from '3261e89580e5ce3ce741135558450580' then
    raise exception 'unreviewed predecessor: private.scim_reconcile_user(uuid, text)' using errcode = '55000';
  end if;
  if (select pg_catalog.array_agg(reason.m[1] order by reason.m[1])
      from pg_catalog.pg_constraint con,
        pg_catalog.regexp_matches(pg_catalog.pg_get_constraintdef(con.oid), '''([a-z_]+)''', 'g') reason(m)
      where con.conrelid = 'public.scim_users'::regclass and con.conname = 'scim_users_state_reason')
    is distinct from array['account_in_other_organization', 'invited_elsewhere', 'last_organization_admin',
      'no_default_chapter', 'user_name_changed']::text[] then
    raise exception 'unreviewed predecessor: public.scim_users.scim_users_state_reason' using errcode = '55000';
  end if;
end;
$predecessor$;

alter table public.scim_users drop constraint scim_users_state_reason;
alter table public.scim_users add constraint scim_users_state_reason check (state_reason is null or state_reason in (
  'account_in_other_organization', 'invited_elsewhere', 'last_chapter_admin', 'last_organization_admin',
  'no_default_chapter', 'user_name_changed'));

CREATE OR REPLACE FUNCTION private.scim_revoke_organization_membership(p_organization_id uuid, p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform pg_catalog.pg_advisory_xact_lock(509, 701);
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
declare
  chapter_row record;
  replacement_chapter text;
  revoked_chapters integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || p_organization_id::text, 509));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || p_user_id::text, 0));

  if not exists (
    select 1 from public.organization_memberships om
    where om.organization_id = p_organization_id and om.user_id = p_user_id
  ) then
    -- An unlinked address in another tenant grants no authority over its sessions.
    return 'not_member';
  end if;

  if exists (select 1 from public.organization_memberships m
       where m.organization_id = p_organization_id and m.user_id = p_user_id and m.status = 'active')
     and exists (
       select 1 from public.organization_role_grants g
       where g.organization_id = p_organization_id and g.user_id = p_user_id and g.role = 'admin'
     )
     and (
       select pg_catalog.count(*) from public.organization_role_grants g
       join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
       where g.organization_id = p_organization_id and g.role = 'admin'
     ) <= 1 then
    return 'last_organization_admin';
  end if;

  -- #14933: the only live Admin of a chapter of this organization is kept,
  -- before anything changes (z97_chapter_keeps_an_admin would refuse the
  -- removal at commit). Taking the guard's own per-chapter locks, in chapter
  -- order, serialises this check with a commit-time check of the same
  -- chapter; the guard stays the backstop.
  for chapter_row in
    select r.chapter_id
    from public.member_role_chapters r
    join public.chapters c on c.id = r.chapter_id
    where r.user_id = p_user_id and r.role = 'admin' and c.organization_id = p_organization_id
    order by r.chapter_id
  loop
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('chapter-last-admin:' || chapter_row.chapter_id, 509));
  end loop;
  if exists (
    select 1
    from public.member_role_chapters r
    join public.member_chapter_memberships m
      on m.user_id = r.user_id and m.chapter_id = r.chapter_id and m.status = 'active'
    join public.chapters c on c.id = r.chapter_id
    where r.user_id = p_user_id and r.role = 'admin' and c.organization_id = p_organization_id
      and not exists (
        select 1
        from public.member_role_chapters other_admin
        join public.member_chapter_memberships other_membership
          on other_membership.user_id = other_admin.user_id
         and other_membership.chapter_id = other_admin.chapter_id
         and other_membership.status = 'active'
        where other_admin.chapter_id = r.chapter_id and other_admin.role = 'admin'
          and other_admin.user_id <> p_user_id)
  ) then
    return 'last_chapter_admin';
  end if;

  for chapter_row in
    select m.chapter_id
    from public.member_chapter_memberships m
    join public.chapters c on c.id = m.chapter_id
    where m.user_id = p_user_id and m.status = 'active' and c.organization_id = p_organization_id
    order by m.chapter_id
  loop
    revoked_chapters := revoked_chapters + 1;
    update public.member_chapter_memberships
    set status = 'revoked', revoked_at = pg_catalog.clock_timestamp(), pinned = false
    where user_id = p_user_id and chapter_id = chapter_row.chapter_id and status = 'active';
    delete from public.member_role_chapters
    where user_id = p_user_id and chapter_id = chapter_row.chapter_id;
  end loop;

  -- #8311: drop or repoint a legacy role row whose chapter lost the role.
  perform private.reconcile_legacy_member_roles(p_user_id, null, p_organization_id);

  delete from public.organization_role_grants
  where organization_id = p_organization_id and user_id = p_user_id;
  delete from public.member_roles r
  where r.user_id = p_user_id and r.chapter_id is null
    and not exists (select 1 from public.organization_role_grants g
      join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id and m.status = 'active'
      where g.user_id = r.user_id and g.role = r.role);

  -- Auth's own statement trigger takes its bookkeeping lock after the graph gate.
  delete from auth.sessions where user_id = p_user_id;
  delete from private.member_pin_sessions where user_id = p_user_id;

  update public.organization_memberships
  set status = 'revoked', revoked_at = pg_catalog.clock_timestamp()
  where organization_id = p_organization_id and user_id = p_user_id and status = 'active';

  if exists (
    select 1 from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id
    where p.id = p_user_id and c.organization_id = p_organization_id
  ) then
    select m.chapter_id into replacement_chapter
    from public.member_chapter_memberships m
    where m.user_id = p_user_id and m.status = 'active'
    order by m.last_selected_at desc nulls last, m.joined_at, m.chapter_id
    limit 1;
    update public.member_profiles set chapter_id = replacement_chapter where id = p_user_id;
  end if;

  insert into public.organization_audit_ledger (
    organization_id, domain, event_type, action, actor_user_id,
    entity_type, entity_id, idempotency_key, metadata
  ) values (
    p_organization_id, 'membership', 'membership.scim_deprovisioned', 'revoke', null,
    'membership', p_user_id::text, extensions.gen_random_uuid(),
    pg_catalog.jsonb_build_object('organizationId', p_organization_id, 'userId', p_user_id,
      'status', 'revoked', 'reasonCode', 'scim_deprovision', 'count', revoked_chapters)
  );
  return 'revoked';
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.scim_reconcile_user(p_scim_user_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
declare
  scim_row public.scim_users%rowtype;
  account uuid;
  default_chapter text;
  mapped text;
  live_invitation public.member_invitations%rowtype;
  expired_row public.member_invitations%rowtype;
  invitation_row public.member_invitations%rowtype;
  profile_row public.member_profiles%rowtype;
  outcome text;
  clean_hash text;
  full_name text;
  first_name text;
  initials text;
  next_state text;
  next_reason text;
  result jsonb := '{"send": false}'::jsonb;
begin
  select * into scim_row from public.scim_users where id = p_scim_user_id for update;
  if not found then
    raise exception 'scim user not found' using errcode = 'P0002';
  end if;
  clean_hash := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-invitation-email:' || scim_row.user_name, 509));

  for expired_row in
    update public.member_invitations
    set status = 'expired', token_hash = null, failure_code = null
    where normalized_email = scim_row.user_name
      and status = 'pending'
      and expires_at <= pg_catalog.clock_timestamp()
    returning *
  loop
    perform private.audit_member_invitation(
      expired_row.id, expired_row.chapter_id, null, 'invite_expired',
      pg_catalog.jsonb_build_object('chapterId', expired_row.chapter_id,
        'deliveryVersion', expired_row.delivery_version, 'source', 'scim'));
  end loop;

  account := scim_row.auth_user_id;
  if account is null and scim_row.invitation_id is not null then
    select i.auth_user_id into account from public.member_invitations i
    where i.id = scim_row.invitation_id
      and i.chapter_id in (select c.id from public.chapters c where c.organization_id = scim_row.organization_id);
  end if;
  if account is null then
    select u.id into account from auth.users u
    where pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, ''))) = scim_row.user_name
      and u.deleted_at is null
    order by u.is_sso_user, u.created_at limit 1;
  end if;
  if account is not null then
    if not exists (select 1 from auth.users u where u.id = account and u.deleted_at is null) then
      raise exception 'scim bound account unavailable' using errcode = '23514';
    end if;
    if scim_row.auth_user_id is null and exists (
      select 1 from public.organization_memberships m
      where m.organization_id = scim_row.organization_id and m.user_id = account
    ) then
      update public.scim_users set auth_user_id = account where id = scim_row.id;
      scim_row.auth_user_id := account;
    end if;
  end if;

  if scim_row.active and scim_row.state_reason = 'user_name_changed'
     and (account is null or not exists (select 1 from auth.users u
       where u.id = account and pg_catalog.lower(pg_catalog.btrim(u.email)) = scim_row.user_name)) then
    -- Sticky until the member's sign-in address matches the new userName.
    return result;
  end if;

  if not scim_row.active then
    -- Deprovision: no live invitation for this address may remain in this
    -- organization, and the membership is revoked.
    perform private.scim_revoke_pending_invitations(scim_row.organization_id, scim_row.user_name);
    if account is null and (scim_row.state_reason = 'user_name_changed'
       or scim_row.provisioning_state in ('active', 'reactivation_invited')) then
      raise exception 'scim account binding unresolved' using errcode = '23514';
    end if;
    if account is not null then
      perform private.scim_revoke_pending_invitations(scim_row.organization_id,
        (select pg_catalog.lower(u.email) from auth.users u where u.id = account));
    end if;
    next_state := 'deprovisioned';
    next_reason := null;
    if account is not null then
      outcome := private.scim_revoke_organization_membership(scim_row.organization_id, account);
      if outcome = 'last_organization_admin' then
        raise exception 'last organization admin cannot be deprovisioned' using errcode = '23514';
      end if;
      if outcome = 'last_chapter_admin' then
        -- #14933: the membership, roles and sessions are unchanged, so the
        -- directory row stays active as the account is (the provider's next
        -- sync sees the difference and sends the deprovision again) and says
        -- why. The next deprovision completes once the chapter has another
        -- live Admin.
        update public.scim_users
        set active = true, provisioning_state = 'needs_admin', state_reason = 'last_chapter_admin'
        where id = scim_row.id;
        return result;
      end if;
      if exists (select 1 from public.organization_memberships m
        where m.organization_id = scim_row.organization_id and m.user_id = account and m.status = 'active') then
        raise exception 'scim account deprovisioning incomplete' using errcode = '23514';
      end if;
    end if;
    update public.scim_users
    set provisioning_state = next_state, state_reason = next_reason
    where id = scim_row.id;
    return result;
  end if;

  if account is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('member-chapter:' || account::text, 0));
    if exists (
      select 1 from public.organization_memberships om
      where om.organization_id = scim_row.organization_id and om.user_id = account and om.status = 'active'
    ) then
      update public.scim_users set provisioning_state = 'active', state_reason = null where id = scim_row.id;
      return result;
    end if;
  end if;

  select i.* into live_invitation
  from public.member_invitations i
  where i.normalized_email = scim_row.user_name and i.status in ('pending', 'accepting')
  order by i.created_at desc
  limit 1;
  if found then
    if exists (
      select 1 from public.chapters c
      where c.id = live_invitation.chapter_id and c.organization_id = scim_row.organization_id
    ) then
      -- A matching id can be an adopted desk invitation. Require the retained
      -- SCIM issuance audit as well: deleting a desk inviter sets invited_by
      -- to null but must never transfer role ownership to the directory.
      if live_invitation.id = scim_row.invitation_id
         and live_invitation.status = 'pending'
         and live_invitation.kind = 'provision'
         and live_invitation.invited_by is null
         and exists (
           select 1 from public.member_invitation_audit a
           where a.invitation_id = live_invitation.id
             and a.chapter_id = live_invitation.chapter_id
             and a.action = 'invite_requested'
             and a.detail ->> 'source' = 'scim'
         ) then
        mapped := private.scim_mapped_role(scim_row.id);
        if live_invitation.initial_role is distinct from mapped then
          update public.member_invitations set initial_role = mapped where id = live_invitation.id;
        end if;
      end if;
      update public.scim_users
      set provisioning_state = case when live_invitation.kind = 'reactivation' then 'reactivation_invited' else 'invited' end,
          state_reason = null,
          invitation_id = live_invitation.id
      where id = scim_row.id;
    else
      update public.scim_users
      set provisioning_state = 'needs_admin', state_reason = 'invited_elsewhere'
      where id = scim_row.id;
    end if;
    return result;
  end if;

  default_chapter := private.scim_default_chapter(scim_row.organization_id);
  if default_chapter is null then
    update public.scim_users
    set provisioning_state = 'needs_admin', state_reason = 'no_default_chapter'
    where id = scim_row.id;
    return result;
  end if;

  if account is not null then
    -- Reactivation only for a REVOKED former member of this organization who
    -- is active nowhere (the 20260927100000 eligibility); anything else is an
    -- account this endpoint must not touch.
    select * into profile_row from public.member_profiles p where p.id = account;
    if profile_row.id is null
       or not exists (
         select 1 from public.organization_memberships om
         where om.organization_id = scim_row.organization_id and om.user_id = account and om.status = 'revoked')
       or exists (
         select 1 from public.organization_memberships other
         where other.user_id = account and other.status = 'active') then
      update public.scim_users
      set provisioning_state = 'needs_admin', state_reason = 'account_in_other_organization'
      where id = scim_row.id;
      return result;
    end if;
  end if;

  if clean_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invitation token required' using errcode = '22023';
  end if;
  if not private.auth_attempt_check('scim-invitations', scim_row.organization_id::text,
      private.organization_limit(scim_row.organization_id, 'limits.integrations.scim_invitations_per_day'),
      interval '1 day') then
    raise exception 'scim invitation limit' using errcode = 'P0001', detail = 'scim:invitation_limit';
  end if;

  if account is not null then
    insert into public.member_invitations
      (normalized_email, full_name, first_name, initials, chapter_id,
       initial_role, locale, token_hash, status, delivery_version, invited_by,
       expires_at, kind)
    values
      (scim_row.user_name, profile_row.full_name, profile_row.first_name, profile_row.initials, default_chapter,
       null, scim_row.locale, clean_hash, 'pending', 1, null,
       pg_catalog.clock_timestamp() + interval '15 minutes', 'reactivation')
    returning * into invitation_row;
    perform private.audit_member_invitation(
      invitation_row.id, default_chapter, null, 'reinvite_requested',
      pg_catalog.jsonb_build_object('chapterId', default_chapter, 'organizationId', scim_row.organization_id,
        'deliveryVersion', invitation_row.delivery_version, 'source', 'scim'));
    next_state := 'reactivation_invited';
  else
    full_name := coalesce(
      nullif(scim_row.display_name, ''),
      nullif(pg_catalog.btrim(coalesce(scim_row.given_name, '') || ' ' || coalesce(scim_row.family_name, '')), ''),
      pg_catalog.split_part(scim_row.user_name, '@', 1));
    if pg_catalog.char_length(full_name) < 2 then
      full_name := pg_catalog.rpad(full_name, 2, '.');
    end if;
    full_name := pg_catalog.left(full_name, 120);
    first_name := pg_catalog.left(coalesce(nullif(scim_row.given_name, ''),
      (pg_catalog.regexp_split_to_array(full_name, '[[:space:]]+'))[1]), 80);
    initials := pg_catalog.upper(
      pg_catalog.left(first_name, 1)
      || coalesce(pg_catalog.left(nullif(scim_row.family_name, ''), 1), ''));
    mapped := private.scim_mapped_role(scim_row.id);
    insert into public.member_invitations
      (normalized_email, full_name, first_name, initials, chapter_id,
       initial_role, locale, token_hash, status, delivery_version, invited_by,
       expires_at, kind)
    values
      (scim_row.user_name, full_name, first_name, initials, default_chapter,
       mapped, scim_row.locale, clean_hash, 'pending', 1, null,
       pg_catalog.clock_timestamp() + interval '15 minutes', 'provision')
    returning * into invitation_row;
    perform private.audit_member_invitation(
      invitation_row.id, default_chapter, null, 'invite_requested',
      pg_catalog.jsonb_build_object('chapterId', default_chapter, 'initialRole', mapped,
        'locale', scim_row.locale, 'deliveryVersion', invitation_row.delivery_version, 'source', 'scim'));
    next_state := 'invited';
  end if;

  update public.scim_users
  set provisioning_state = next_state, state_reason = null, invitation_id = invitation_row.id
  where id = scim_row.id;

  return pg_catalog.jsonb_build_object(
    'send', true,
    'invitationId', invitation_row.id,
    'deliveryVersion', invitation_row.delivery_version,
    'email', invitation_row.normalized_email,
    'locale', invitation_row.locale
  );
end;
end;
$function$;

notify pgrst, 'reload schema';
commit;
