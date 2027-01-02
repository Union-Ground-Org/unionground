-- REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122 (#9520), database
-- step A of three (plan approved by the maintainers, Sun Dec 6, 2026).
--
-- The project decision ("languages as a list"): the code
-- takes its languages from one list that the database, web, phone and API all
-- read. The list is src/lib/languages.js. The database cannot import it, so
-- this migration keeps a checked mirror of it: private.languages, seeded with
-- exactly the shipped English and Spanish (a root test pins the two to the
-- same codes in the same order). No third language is added.
--
-- This step:
--   1. private.languages and private.is_language(text).
--   2. The column checks that named the pair become foreign keys to the
--      registry, each added NOT VALID and then validated, so no row is
--      rewritten. They come last in the transaction, because dropping a check
--      locks its table until COMMIT.
--   3. The functions that refused any code outside the pair ask the registry
--      instead. Each is recreated from its current definition; only the pair
--      test changes, and every error text stays as it was. is_language is
--      STRICT, so a null code behaves exactly as `null not in ('en','es')`
--      did (null, which never refused on its own).
--   4. Per-language content storage, write path only: one table of
--      translations, filled from the `_es` columns by inserts only (no
--      UPDATE of any existing row in the source tables; tooling ledger 1141),
--      and kept equal to them by an AFTER trigger on each source table.
--      Readers keep reading the `_es` columns until step B moves them, table
--      by table; step C drops the columns once supported store builds and the
--      web and API read the rows.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- 1. The registry ----------------------------------------------------------

create table private.languages (
  code text primary key check (code ~ '^[a-z]{2,3}$'),
  position smallint not null unique check (position > 0)
);

revoke all on table private.languages from public, anon, authenticated, service_role;

insert into private.languages (code, position) values ('en', 1), ('es', 2);

-- The member profile language references this table, so it joins the
-- messaging closure and takes the same first statement lock as every table
-- there (tests/message-preservation-db.test.js).
create trigger message_lifecycle_statement before insert or update or delete on private.languages
  for each statement execute function private.lock_message_lifecycle_statement();

create function private.is_language(p_code text)
returns boolean
language sql
stable
strict
security definer
set search_path = ''
as $function$
  select exists (select 1 from private.languages where code = p_code);
$function$;

revoke all on function private.is_language(text) from public, anon, authenticated, service_role;


-- 3. Refusals ask the registry -------------------------------------------------

-- Each function below is re-emitted from the definition this migration was
-- reviewed against. If the live source differs (a hotfix, a drift), stop
-- instead of replacing it.
do $guard$
declare
  reviewed constant jsonb := '{
    "private.organization_survey_translations(jsonb, jsonb)": "d071a948f1500a853813d1741018151e",
    "public.create_former_member_invitation(text, text, text, text)": "b6d32c3da35e1588fd5b1bbc6b722362",
    "public.create_member_sent_invitation(uuid, text, text, text, text)": "3088b9845ce90fc74df34294636fdb89",
    "public.create_organization_founder_invitation(text, text, text, text, text, uuid)": "f98f30165f56727d630a58131d39763b",
    "public.create_roster_member_invitation(text, text, text, text, text)": "36f681410846d1368aa3d46933fbfcc1",
    "public.export_member_directory_csv(uuid, text, text)": "12d86eff9f37ed0bd11a1cb6205cb12c",
    "public.get_casework_starter_procedure(text)": "38e7dde2cd131c5a5c57b7c223681959",
    "public.list_learning_content(text, text, text, integer, integer)": "263f16a291deac684fc70863bd66ded7",
    "public.list_my_platform_announcements(text, timestamp with time zone, uuid, integer)": "28a1bb6892e0af3dc149808b0857a7f7",
    "public.load_casework_starter_procedure(text, text)": "3a5cf5549f9b390bf360badfcd9c0e49",
    "public.publish_chapter_office_notice(text, text, text, text, uuid, uuid, uuid)": "fdd84d8cf0e47656e8121d7e3534da46",
    "public.publish_member_broadcast(text, text, text, text, uuid)": "e8004be5456d2a507d0c14008e914932",
    "public.request_partner_founder_invitation(text, text, text, uuid, text, text, text, uuid)": "a568ebce0596dc3f2d082caad21d7784",
    "public.request_public_interest_stop(text, text, text, text, text, text, text)": "59de2165f89ef1306535d5f73a2bfb26",
    "public.save_welcome_campaign_step(uuid, uuid, integer, integer, text, text, text, boolean, uuid)": "e3e225079deb5bc6c2824680b91facfa",
    "public.stop_public_interest(text, text, text, text, text, text)": "1a2f35802fd0ae1b8d26c8d816c2dca8",
    "public.submit_organization_claim(text, text, text, jsonb, jsonb, jsonb, text, text, uuid, uuid)": "c214501b3d5123513ec6f8d018d41e43",
    "public.submit_public_event_rsvp(text, text, text, text, text, text, text, text)": "49811947c99af1375397345f7e8d33d0",
    "public.validate_member_operations_import(uuid, uuid)": "117b80895aacd3aec494bb8a5d42f469"
  }'::jsonb;
  entry record;
begin
  for entry in select key, value from pg_catalog.jsonb_each_text(reviewed) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(entry.key)) is distinct from entry.value then
      raise exception 'unreviewed language predecessor: %', entry.key using errcode = '55000';
    end if;
  end loop;
end;
$guard$;

-- private.organization_survey_translations: current definition from 20261205183816_bilingual_organization_surveys.sql; only the pair test changes.
create or replace function private.organization_survey_translations(p_copy jsonb, p_limits jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  lang text;
  field text;
  field_limit integer;
  raw_text jsonb;
  clean_text text;
  localized jsonb;
  result jsonb := '{}'::jsonb;
begin
  if p_copy is null or p_copy = 'null'::jsonb then return result; end if;
  if pg_catalog.jsonb_typeof(p_copy) <> 'object' then
    raise exception 'invalid survey translation' using errcode = '22023';
  end if;
  foreach lang in array array(select code from private.languages order by position) loop
    continue when not (p_copy ? lang);
    if pg_catalog.jsonb_typeof(p_copy -> lang) <> 'object' then
      raise exception 'invalid survey translation' using errcode = '22023';
    end if;
    localized := '{}'::jsonb;
    for field, field_limit in
      select entry.key, entry.value::integer from pg_catalog.jsonb_each_text(p_limits) entry
    loop
      raw_text := p_copy -> lang -> field;
      continue when raw_text is null or raw_text = 'null'::jsonb;
      if pg_catalog.jsonb_typeof(raw_text) <> 'string' then
        raise exception 'invalid survey translation' using errcode = '22023';
      end if;
      clean_text := pg_catalog.btrim(raw_text #>> '{}');
      continue when clean_text = '';
      if pg_catalog.char_length(clean_text) > field_limit then
        raise exception 'invalid survey translation' using errcode = '22023';
      end if;
      localized := localized || pg_catalog.jsonb_build_object(field, clean_text);
    end loop;
    if localized <> '{}'::jsonb then
      result := result || pg_catalog.jsonb_build_object(lang, localized);
    end if;
  end loop;
  return result;
end;
$function$;

-- public.create_former_member_invitation: current definition from 20261121152742_invitation_expiry_system_maintenance.sql; only the pair test changes.
create or replace function public.create_former_member_invitation(p_email text, p_chapter_id text, p_locale text, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  -- The same desk gate as every other invitation write: a chapter admin of the
  -- selected chapter, resolved under the organization-role -> member lock
  -- order. The target chapter must then be one the caller administers in the
  -- selected organization, the same rule the list, delivery record, resend and
  -- revoke RPCs apply, so whoever can issue this invitation can also manage it.
  caller_chapter text := private.require_member_invitation_admin_chapter();
  clean_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  clean_locale text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_locale, '')));
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  target_org uuid;
  locked_org uuid;
  target_user uuid;
  prior_revoked_at timestamptz;
  profile_row public.member_profiles%rowtype;
  invitation_row public.member_invitations%rowtype;
begin
  -- Organization admin only, with the second factor every admin membership
  -- write demands. private.has_organization_role already carries the MFA
  -- step-up; the explicit check keeps the refusal the same when it is absent.
  if caller is null or not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  select c.organization_id into target_org
  from public.chapters c
  where c.id = p_chapter_id;
  if target_org is null or not private.has_organization_role(target_org, array['admin']) then
    raise exception 'organization admin role required' using errcode = '42501';
  end if;
  if caller_chapter is null
     or not private.member_invitation_chapter_administrable(p_chapter_id) then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;

  if pg_catalog.char_length(clean_email) not between 3 and 254
     or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or clean_hash !~ '^[0-9a-f]{64}$'
     or not private.is_language(clean_locale) then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;

  -- Count before the eligibility branches: an ineligible address must not be a
  -- free unbounded probing endpoint. Same persisted buckets as the ordinary
  -- invitation, so one admin's budget is one budget.
  if not private.consume_member_invitation_admin_limit(
    'admin:' || caller::text, 'create-hour', 10, interval '1 hour'
  ) or not private.consume_member_invitation_admin_limit(
    'chapter:' || p_chapter_id, 'chapter-day', 50, interval '1 day'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-role:' || target_org::text, 509));
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-invitation-email:' || clean_email, 509)
  );

  -- Re-derive and re-authorize under the tenant lock, as the grant and
  -- set_member_organization_role do: a request that queued behind a role
  -- revocation must not expire or issue invitations with the authority it had
  -- before the lock was granted.
  select c.organization_id into locked_org
  from public.chapters c
  where c.id = p_chapter_id;
  if locked_org is distinct from target_org
     or not private.mfa_satisfied()
     or not private.has_organization_role(target_org, array['admin']) then
    raise exception 'organization admin role required' using errcode = '42501';
  end if;

  perform private.expire_member_invitation_email(clean_email);

  -- Eligibility: exactly one live account owns the address, it has a profile,
  -- its membership in THIS organization is revoked, and it is active in no
  -- organization. Anything else (no account, never a member here, active
  -- here or elsewhere, a live invitation already out) returns the uniform
  -- accepted/no-send outcome and writes nothing.
  select u.id into target_user
  from auth.users u
  where pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, ''))) = clean_email
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= pg_catalog.clock_timestamp())
  order by u.created_at
  limit 1;
  if target_user is null then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || target_user::text, 0));
  select * into profile_row from public.member_profiles p where p.id = target_user;
  select om.revoked_at into prior_revoked_at
  from public.organization_memberships om
  where om.organization_id = target_org
    and om.user_id = target_user
    and om.status = 'revoked';
  if not found
     or profile_row.id is null
     or exists (
       select 1 from public.organization_memberships other
       where other.user_id = target_user and other.status = 'active'
     )
     or exists (
       select 1 from public.member_invitations i
       where i.normalized_email = clean_email and i.status in ('pending', 'accepting')
     ) then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     expires_at, kind)
  values
    (clean_email, profile_row.full_name, profile_row.first_name, profile_row.initials, p_chapter_id,
     null, clean_locale, clean_hash, 'pending', 1, caller,
     clock_timestamp() + interval '15 minutes', 'reactivation')
  returning * into invitation_row;
  perform private.learning_journal_append('invitation_send', 'public.member_invitations', invitation_row.id::text);

  perform private.audit_member_invitation(
    invitation_row.id, p_chapter_id, caller, 'reinvite_requested',
    pg_catalog.jsonb_build_object('chapterId', p_chapter_id,
      'organizationId', target_org, 'priorRevokedAt', prior_revoked_at,
      'locale', clean_locale, 'deliveryVersion', invitation_row.delivery_version)
  );

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', invitation_row.id,
    'deliveryVersion', invitation_row.delivery_version,
    'expiresAt', invitation_row.expires_at
  );
end;
end;
$function$;

-- public.create_member_sent_invitation: current definition from 20261121152742_invitation_expiry_system_maintenance.sql; only the pair test changes.
create or replace function public.create_member_sent_invitation(p_actor uuid, p_email text, p_full_name text, p_locale text, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[p_actor], array[]::uuid[]);
declare
  caller uuid := p_actor;
  caller_org uuid;
  home_chapter text;
  clean_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  clean_name text := pg_catalog.btrim(coalesce(p_full_name, ''));
  clean_locale text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_locale, '')));
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  name_parts text[];
  clean_first text;
  clean_initials text;
  invitation_row public.member_invitations%rowtype;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  -- The member's organization, exactly as private.current_member_organization()
  -- resolves it for their own session: an active organization, chapter
  -- membership and organization membership on the selected chapter.
  select c.organization_id into caller_org
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    join public.member_chapter_memberships cm on cm.user_id = p.id and cm.chapter_id = c.id and cm.status = 'active'
    join public.organization_memberships om on om.organization_id = c.organization_id and om.user_id = p.id and om.status = 'active'
   where p.id = caller and c.organization_id is not null;
  if caller is null or caller_org is null then
    raise exception 'member invitations not permitted' using errcode = '42501';
  end if;
  -- The home chapter cannot move under this call: the same per-member chapter
  -- lock every chapter change takes.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-chapter:' || caller::text, 0));
  select p.chapter_id into home_chapter
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id
   where p.id = caller and c.organization_id = caller_org;
  if home_chapter is null
     or not exists (
       select 1 from public.organization_memberships m
        where m.user_id = caller and m.organization_id = caller_org and m.status = 'active')
     or not private.organization_feature_enabled(caller_org, 'features.member_invitations.enabled') then
    raise exception 'member invitations not permitted' using errcode = '42501';
  end if;
  -- A brand-new account cannot invite at once, so no chain of fresh accounts
  -- can multiply itself.
  if not exists (
    select 1 from auth.users u
     where u.id = caller and u.created_at <= pg_catalog.clock_timestamp() - interval '7 days') then
    raise exception 'member invitations not permitted' using errcode = '42501';
  end if;

  -- Count before the duplicate and existing-account branches, as the admin
  -- path does, so this is never a free address probe.
  if not private.consume_member_invitation_admin_limit('member:' || caller::text, 'member-day',
       private.organization_limit(caller_org, 'limits.security.invitation_member_daily'), interval '1 day') then
    perform private.member_invitation_limit_refusal('member:' || caller::text, 'member-day',
      'limits.security.invitation_member_daily', interval '1 day');
  end if;
  if not private.consume_member_invitation_admin_limit('member:' || caller::text, 'member-month',
       private.organization_limit(caller_org, 'limits.security.invitation_member_monthly'), interval '30 days') then
    perform private.member_invitation_limit_refusal('member:' || caller::text, 'member-month',
      'limits.security.invitation_member_monthly', interval '30 days');
  end if;
  if not private.consume_member_invitation_admin_limit('member-chapter:' || home_chapter, 'chapter-day',
       private.organization_limit(caller_org, 'limits.security.invitation_chapter_daily'), interval '1 day') then
    perform private.member_invitation_limit_refusal('member-chapter:' || home_chapter, 'chapter-day',
      'limits.security.invitation_chapter_daily', interval '1 day');
  end if;

  name_parts := pg_catalog.regexp_split_to_array(clean_name, '[[:space:]]+');
  clean_first := name_parts[1];
  clean_initials := pg_catalog.upper(
    pg_catalog.left(clean_first, 1)
    || case when pg_catalog.array_length(name_parts, 1) > 1
       then pg_catalog.left(name_parts[pg_catalog.array_length(name_parts, 1)], 1)
       else '' end
  );
  -- Every value the insert would store is checked here, against the table's
  -- own constraints (first_name is 1 to 80 characters), before any answer that
  -- depends on the address: an unused address, an existing account and a live
  -- invitation get the same refusal for the same input (review final, r3s1).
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
  -- The founding caps of an organization that has not cleared the signup
  -- boundary (20 invitations in 24 hours, 200 in all), exactly as the
  -- b20_unverified_organization_boundary trigger of 20261103163000 counts
  -- them, checked here with the trigger's own refusal before any answer that
  -- depends on the address. Otherwise an unused address would reach the
  -- trigger and be refused while an existing account or a live invitation is
  -- accepted, so a member at a cap could tell which addresses are in use
  -- (review final r5s1).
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
    pg_catalog.hashtextextended('member-invitation-email:' || clean_email, 509)
  );

  perform private.expire_member_invitation_email(clean_email);

  -- The sending member's practice history (#8395), written before the branch
  -- on whether the address is in use and the same either way (#8767): the
  -- same kind, and a fresh target id that names no row, so the member's own
  -- history never tells an address with an account from a new one. Only the
  -- route's answer, also the same either way, follows.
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
    (clean_email, clean_name, clean_first, clean_initials, home_chapter,
     null, clean_locale, clean_hash, 'pending', 1, caller,
     clock_timestamp() + interval '15 minutes', 'provision', 'member')
  returning * into invitation_row;
  perform private.audit_member_invitation(
    invitation_row.id, home_chapter, caller, 'invite_requested',
    pg_catalog.jsonb_build_object('chapterId', home_chapter,
      'initialRole', null, 'locale', clean_locale, 'source', 'member',
      'deliveryVersion', invitation_row.delivery_version)
  );

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', invitation_row.id,
    'deliveryVersion', invitation_row.delivery_version,
    'expiresAt', invitation_row.expires_at
  );
end;
end;
$function$;

-- public.create_organization_founder_invitation: current definition from 20261202143041_international_document_contribution_and_day_first_names.sql; only the pair test changes.
CREATE OR REPLACE FUNCTION public.create_organization_founder_invitation(p_organization_name text, p_email text, p_full_name text, p_locale text, p_token_hash text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  clean_name text;
  clean_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  clean_full text := pg_catalog.btrim(coalesce(p_full_name, ''));
  clean_locale text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_locale, '')));
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  name_parts text[];
  clean_first text;
  clean_initials text;
  new_slug text;
  new_chapter text;
  org_id uuid;
  invitation_row public.member_invitations%rowtype;
  replay record;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_idempotency_key is null then
    raise exception 'idempotency key required' using errcode = '22023';
  end if;

  select l.event_type, l.organization_id,
         l.metadata ->> 'chapterId' as chapter_id,
         l.metadata ->> 'entityId' as invitation_id
    into replay
    from public.organization_audit_ledger l
   where l.idempotency_key = p_idempotency_key;
  if found then
    if replay.event_type = 'organization_founder_invited' then
      return pg_catalog.jsonb_build_object(
        'status', 'invited',
        'organizationId', replay.organization_id,
        'chapterId', replay.chapter_id,
        'invitationId', replay.invitation_id,
        'send', false,
        'idempotent', true);
    end if;
    raise exception 'idempotency key reused' using errcode = '22023';
  end if;

  -- The same organization-name rules as public.create_my_organization.
  clean_name := pg_catalog.btrim(pg_catalog.regexp_replace(
    pg_catalog.normalize(coalesce(p_organization_name, ''), 'NFKC'), '[[:space:]]+', ' ', 'g'));
  if pg_catalog.char_length(clean_name) not between 2 and 120
     or clean_name ~ '[[:cntrl:]]'
     or clean_name !~ '[[:alnum:]]'
     or clean_name ~ '[­͏؜ᅟᅠ឴឵᠋-᠏​-‏‪-‮⁠-⁯︀-️﻿]'
     or pg_catalog.strpos(clean_name, '@') > 0
     or pg_catalog.strpos(clean_name, '://') > 0 then
    raise exception 'invalid founder invitation' using errcode = '22023';
  end if;
  -- #9164: a name holding a phone number is refused with a detail the
  -- operator command reads, so it can say why in plain words.
  if pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(clean_name,
       '(^|[^0-9./-]|[^0-9][./-])((19|20)[0-9]{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])|(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])[-/.]((19|20)[0-9]{2}|[0-9]{2})|(1[3-9]|2[0-9]|3[01])[-/.](0?[1-9]|1[0-2])[-/.]((19|20)[0-9]{2}|[0-9]{2}))(?![-/.]?[0-9])', '\1|', 'g'),
       '(^|[^0-9[:space:]().+/_\u2010-\u2015\u2212\uFF0D-])([[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9]{4,5})([[:space:]]+|[[:space:]]*\()(19|20)[0-9]{2}(?![[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9])', '\1\2|', 'g'),
       '[[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]', '', 'g') ~ '[[:digit:]]{7,}' then
    raise exception 'invalid founder invitation' using errcode = '22023',
      detail = 'organization name holds a phone number';
  end if;

  -- The same invitee rules as public.create_member_invitation.
  if pg_catalog.char_length(clean_email) not between 3 and 254
     or clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or pg_catalog.char_length(clean_full) not between 2 and 120
     or clean_full ~ '[[:cntrl:]]'
     or clean_hash !~ '^[0-9a-f]{64}$'
     or not private.is_language(clean_locale) then
    raise exception 'invalid founder invitation' using errcode = '22023';
  end if;

  name_parts := pg_catalog.regexp_split_to_array(clean_full, '[[:space:]]+');
  clean_first := name_parts[1];
  clean_initials := pg_catalog.upper(
    pg_catalog.left(clean_first, 1)
    || case when pg_catalog.array_length(name_parts, 1) > 1
       then pg_catalog.left(name_parts[pg_catalog.array_length(name_parts, 1)], 1)
       else '' end
  );

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-invitation-email:' || clean_email, 509));
  -- As in create_member_invitation: a pending invitation past its expiry is
  -- expired first, because member_invitations_one_live_email_idx still
  -- counts it.
  perform private.expire_member_invitation_email(clean_email);

  -- A founder must be new to Union Ground: an existing account or a live
  -- invitation for the address refuses before anything is created.
  if exists (
    select 1 from auth.users u
    where pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, ''))) = clean_email
  ) or exists (
    select 1 from public.member_invitations i
    where i.normalized_email = clean_email
      and i.status in ('pending', 'accepting')
  ) then
    return pg_catalog.jsonb_build_object('status', 'email_unavailable');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('organization-name:' || pg_catalog.lower(clean_name), 509));
  if exists (
    select 1 from public.organizations o
    where pg_catalog.lower(o.name) = pg_catalog.lower(clean_name)
  ) then
    return pg_catalog.jsonb_build_object('status', 'name_unavailable');
  end if;

  new_slug := 'u-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
  new_chapter := 'c-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
  if exists (select 1 from public.organizations o where o.slug = new_slug)
     or exists (select 1 from public.chapters c where c.id = new_chapter or c.slug = new_chapter) then
    new_slug := 'u-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
    new_chapter := 'c-' || pg_catalog.substr(pg_catalog.encode(extensions.gen_random_bytes(8), 'hex'), 1, 10);
  end if;

  begin
    insert into public.organizations (slug, name, status, created_by)
    values (new_slug, clean_name, 'active', null)
    returning id into org_id;

    insert into public.org_security_policy (id, organization_id, require_staff_mfa, updated_by)
    values (true, org_id, true, null);

    insert into public.chapters (id, name, region, is_default, order_index, organization_id, slug)
    values (new_chapter, clean_name, null, true, 1, org_id, new_chapter);
  exception when unique_violation then
    return pg_catalog.jsonb_build_object('status', 'name_unavailable');
  end;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     expires_at, kind)
  values
    (clean_email, clean_full, clean_first, clean_initials, new_chapter,
     null, clean_locale, clean_hash, 'pending', 1, null,
     pg_catalog.clock_timestamp() + interval '15 minutes', 'founder')
  returning * into invitation_row;

  perform private.audit_member_invitation(
    invitation_row.id, new_chapter, null, 'invite_requested',
    pg_catalog.jsonb_build_object('chapterId', new_chapter,
      'kind', 'founder', 'locale', clean_locale,
      'deliveryVersion', invitation_row.delivery_version)
  );

  insert into public.organization_audit_ledger (
    organization_id, domain, event_type, action, actor_user_id,
    entity_type, entity_id, idempotency_key, metadata
  ) values (
    org_id, 'administration', 'organization_founder_invited', 'create', null,
    'organization', org_id::text, p_idempotency_key,
    pg_catalog.jsonb_build_object(
      'organizationId', org_id::text,
      'chapterId', new_chapter,
      'entityType', 'invitation',
      'entityId', invitation_row.id::text,
      'status', 'invited')
  );

  return pg_catalog.jsonb_build_object(
    'status', 'invited',
    'organizationId', org_id,
    'chapterId', new_chapter,
    'slug', new_slug,
    'invitationId', invitation_row.id,
    'deliveryVersion', invitation_row.delivery_version,
    'expiresAt', invitation_row.expires_at,
    'send', true,
    'idempotent', false);
end;
end;
$function$;

-- public.create_roster_member_invitation: current definition from 20261121152742_invitation_expiry_system_maintenance.sql; only the pair test changes.
CREATE OR REPLACE FUNCTION public.create_roster_member_invitation(p_email text, p_full_name text, p_chapter_id text, p_locale text, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.require_member_invitation_inviter_chapter();
  target_chapter text := pg_catalog.btrim(coalesce(p_chapter_id, ''));
  clean_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  clean_name text := pg_catalog.btrim(coalesce(p_full_name, ''));
  clean_locale text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_locale, '')));
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  organization uuid;
  name_parts text[];
  clean_first text;
  clean_initials text;
  invitation_row public.member_invitations%rowtype;
  refused_limit text;
  refused_scope text;
  refused_operation text;
  refused_window interval;
  day_retry timestamptz;
  refused_retry timestamptz;
begin
  -- Roster import is for chapter administrators only; a chapter President keeps
  -- the ad-hoc invitation and its limits.
  if caller is null or not private.member_has_chapter_role(caller_chapter, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if not private.member_invitation_chapter_administrable(target_chapter) then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;

  -- A malformed request is refused before any lookup or charge, the same way
  -- for every address. Validating after the account probe let an unknown
  -- address raise (rolling back its lookup charge) while an existing one
  -- answered 202, which is free probing.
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
     or pg_catalog.char_length(coalesce(clean_first, '')) not between 1 and 80
     or clean_hash !~ '^[0-9a-f]{64}$'
     or not private.is_language(clean_locale) then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;

  -- Every row is charged to the roster lookup throttle before any lookup can
  -- shape the answer, so the endpoint stays bounded for address probing
  -- (count-before-lookup, as in the ad-hoc create). An address that already
  -- has an account or a live invitation is then answered without touching the
  -- sending allowance, so re-sending a roster that lists current members, or
  -- people already invited, never exhausts it (owner ruling 20261021-2220,
  -- option b). A failed delivery is not a no-op: re-sending it creates a new
  -- invitation and email, and that counts as a send.
  organization := private.current_member_organization();
  if not private.consume_member_invitation_admin_limit(
    'admin:' || caller::text, 'roster-lookup-hour', private.organization_limit(organization, 'limits.security.invitation_roster_lookup_hourly'), interval '1 hour'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001',
      detail = pg_catalog.jsonb_build_object(
        'limit', 'limits.security.invitation_roster_lookup_hourly',
        'retryAt', private.member_invitation_limit_retry_at('admin:' || caller::text, 'roster-lookup-hour', interval '1 hour')
      )::text;
  end if;
  -- Everything after the lookup charge runs in one subtransaction. Only an
  -- unknown address reaches the sending charges, the expiry update and the
  -- insert, so any error there (a constraint, a reused token hash, an audit
  -- write) must not roll the charge back: it is caught here, only this block
  -- is undone, and a refusal is returned with the charge committed for every
  -- address.
  begin
  if exists (
    select 1 from auth.users u
    where pg_catalog.lower(pg_catalog.btrim(coalesce(u.email, ''))) = clean_email
  ) or exists (
    select 1 from public.member_invitations i
    where i.normalized_email = clean_email
      and (i.status = 'accepting' or (i.status = 'pending' and i.expires_at > clock_timestamp()))
  ) then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;

  -- The sending charges run in their own subtransaction. A refusal rolls back
  -- only roster-hour and roster-day; the lookup charge above stays committed,
  -- and the refusal is returned as a result (the API answers 429). A RAISE
  -- here would also undo the lookup charge, so once the sending allowance was
  -- spent an unknown address would cost nothing while an existing one cost a
  -- lookup: free probing for accounts.
  begin
    if not private.consume_member_invitation_admin_limit(
      'admin:' || caller::text, 'roster-hour', private.organization_limit(organization, 'limits.security.invitation_roster_admin_hourly'), interval '1 hour'
    ) then
      refused_limit := 'limits.security.invitation_roster_admin_hourly';
      refused_scope := 'admin:' || caller::text;
      refused_operation := 'roster-hour';
      refused_window := interval '1 hour';
    elsif not private.consume_member_invitation_admin_limit(
      'chapter:' || target_chapter, 'roster-day', private.organization_limit(organization, 'limits.security.invitation_roster_chapter_daily'), interval '1 day'
    ) then
      refused_limit := 'limits.security.invitation_roster_chapter_daily';
      refused_scope := 'chapter:' || target_chapter;
      refused_operation := 'roster-day';
      refused_window := interval '1 day';
    end if;
    -- An hourly stop while the chapter's daily window is also spent reports the
    -- later of the two, so the retry time is when sending can actually resume.
    if refused_operation = 'roster-hour' then
      select l.window_started_at + interval '1 day' into day_retry
      from private.member_invitation_admin_limits l
      where l.scope_key = 'chapter:' || target_chapter and l.operation = 'roster-day'
        and l.window_started_at + interval '1 day' > clock_timestamp()
        and l.request_count >= private.organization_limit(organization, 'limits.security.invitation_roster_chapter_daily');
      if day_retry is not null
         and day_retry > private.member_invitation_limit_retry_at(refused_scope, refused_operation, refused_window) then
        refused_limit := 'limits.security.invitation_roster_chapter_daily';
        refused_scope := 'chapter:' || target_chapter;
        refused_operation := 'roster-day';
        refused_window := interval '1 day';
      end if;
    end if;
    if refused_limit is not null then
      refused_retry := private.member_invitation_limit_retry_at(refused_scope, refused_operation, refused_window);
      raise exception 'invitation rate limited' using errcode = 'P0001';
    end if;
  exception when sqlstate 'P0001' then
    if refused_limit is null then
      raise;
    end if;
    return pg_catalog.jsonb_build_object(
      'accepted', false, 'send', false, 'rateLimited', true,
      'limit', refused_limit, 'retryAt', refused_retry);
  end;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-invitation-email:' || clean_email, 509)
  );

  perform private.expire_member_invitation_email(clean_email);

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
     expires_at, source)
  values
    (clean_email, clean_name, clean_first, clean_initials, target_chapter,
     null, clean_locale, clean_hash, 'pending', 1, caller,
     clock_timestamp() + interval '7 days', 'roster')
  returning * into invitation_row;
  perform private.learning_journal_append('invitation_send', 'public.member_invitations', invitation_row.id::text);

  perform private.audit_member_invitation(
    invitation_row.id, target_chapter, caller, 'invite_requested',
    pg_catalog.jsonb_build_object('chapterId', target_chapter,
      'initialRole', null, 'locale', clean_locale, 'source', 'roster',
      'deliveryVersion', invitation_row.delivery_version)
  );

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', invitation_row.id,
    'deliveryVersion', invitation_row.delivery_version,
    'expiresAt', invitation_row.expires_at,
    'source', 'roster'
  );
  exception when others then
    return pg_catalog.jsonb_build_object('accepted', false, 'send', false, 'unavailable', true);
  end;
end;
end;
$function$;

-- public.export_member_directory_csv: current definition from 20261106220000_conflict_refusals_not_retried.sql; only the pair test changes.
create or replace function public.export_member_directory_csv(
  p_expected_org uuid,
  p_expected_chapter text,
  p_locale text default 'en'
)
returns jsonb
language plpgsql
volatile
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
    end if;
  end if;
  if not (org_admin or chapter_admin or officer) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  basis := case
    when org_admin then 'organization_admin'
    when chapter_admin then 'chapter_admin'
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
          when 'coordinator' then case when spanish then 'Coordinador' else 'Coordinator' end
          when 'advisor' then case when spanish then 'Asesor' else 'Advisor' end
          when 'admin' then 'Admin'
          when 'vp' then case when spanish then 'Presidente' else 'President' end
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

-- public.get_casework_starter_procedure: current definition from 20261002159000_starter_procedure_and_new_member_items.sql; only the pair test changes.
create or replace function public.get_casework_starter_procedure(p_locale text default 'en')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_org uuid;
begin
  if p_locale is null or not private.is_language(p_locale) then
    raise exception 'invalid locale' using errcode = '22023';
  end if;
  v_org := private.casework_procedure_actor(false);
  return private.starter_procedure_template(p_locale) || pg_catalog.jsonb_build_object(
    'available', private.organization_feature_enabled(v_org, 'features.casework.starter_procedure_template'),
    'canLoad', private.has_organization_role(v_org, array['admin'])
  );
end;
$function$;

-- public.list_learning_content: current definition from 20261109060229_unit_stewards_join_chapter_collaboration.sql; only the pair test changes.
create or replace function public.list_learning_content(p_chapter_id text,p_locale text,p_kind text default null,p_offset integer default 0,p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare org uuid; policy jsonb; ids_o uuid[]; ids_c uuid[]; staff boolean; rows jsonb;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode='42501'; end if;
  org:=private.learning_context(p_chapter_id);
  if p_locale is null or not private.is_language(p_locale) or (p_kind is not null and p_kind not in ('quote','mini_lesson')) or p_offset is null or p_offset<0 or p_offset>10000 or p_limit is null or p_limit not between 1 and 100 then raise exception 'invalid content query' using errcode='22023'; end if;
  policy:=public.get_learning_policy(p_chapter_id);
  if not (policy->>'quotesEnabled')::boolean and not (policy->>'lessonsEnabled')::boolean then return jsonb_build_object('items','[]'::jsonb,'hasMore',false); end if;
  select selected_ids into ids_o from private.learning_policies where scope_key='organization:'||org::text;
  select selected_ids into ids_c from private.learning_policies where scope_key='chapter:'||p_chapter_id;
  staff:=private.has_organization_role(org,array['admin','vp','advisor','coordinator','steward']) or private.member_has_chapter_staff_grant(p_chapter_id,array['admin','vp','advisor','coordinator','steward']);
  select coalesce(jsonb_agg(page.item),'[]'::jsonb) into rows from (
    select private.learning_projection(r)-'provenance'-'review_note'-'rights_note'-'direction' item from private.learning_content r where
      r.status in ('published','scheduled') and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now())
      and r.payload->>'locale'=p_locale and r.payload->>'locale_state'='reviewed'
      and (p_kind is null or r.payload->>'kind'=p_kind)
      and ((r.payload->>'kind'='quote' and (policy->>'quotesEnabled')::boolean) or (r.payload->>'kind'='mini_lesson' and (policy->>'lessonsEnabled')::boolean))
      and (r.payload->>'audience'='all' or (r.payload->>'audience'='staff' and staff) or (r.payload->>'audience'='members' and not staff))
      and ((r.scope='platform' and ((r.payload->>'is_default')::boolean or r.id=any(ids_o) or r.id=any(ids_c))) or
        (r.organization_id=org and (r.scope='organization' or r.chapter_id=p_chapter_id)))
      and (ids_o is null or r.id=any(ids_o)) and (ids_c is null or r.id=any(ids_c))
    order by (r.payload->>'priority')::integer desc,r.id limit p_limit+1 offset p_offset
  ) page;
  return jsonb_build_object('items',case when jsonb_array_length(rows)>p_limit then rows-p_limit else rows end,'hasMore',jsonb_array_length(rows)>p_limit);
end; $$;

-- public.list_my_platform_announcements: current definition from 20261029141540_platform_announcements_backend.sql; only the pair test changes.
create or replace function public.list_my_platform_announcements(p_locale text,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare org uuid:=private.platform_announcement_context(false); items jsonb; gen bigint;
begin
 if p_locale is null or not private.is_language(p_locale) or p_limit is null or p_limit not between 1 and 50
  or (p_before is null)<>(p_before_id is null) then raise exception 'invalid platform update query' using errcode='22023'; end if;
 if exists(select 1 from private.platform_announcement_preferences where organization_id=org and user_id=auth.uid() and hidden) then return jsonb_build_object('items','[]'::jsonb,'hidden',true); end if;
 select generation into gen from private.platform_organization_follows where organization_id=org and revoked_at is null;
 select coalesce(jsonb_agg(x.item order by x.published_at desc,x.id desc),'[]') into items from (
  select d.id,d.published_at,jsonb_build_object('id',d.id,'announcementId',a.id,'revision',a.revision,
   'title',case when p_locale='es' then d.title_es else d.title_en end,
   'body',case when p_locale='es' then d.body_es else d.body_en end,'publishedAt',d.published_at,'expiresAt',d.expires_at) item
  from private.organization_platform_announcements d
  join private.platform_announcements a on a.id=d.announcement_id and a.revision=d.revision and a.organization_id=d.platform_organization_id
  join private.platform_organization_follows f on f.organization_id=d.organization_id and f.platform_organization_id=d.platform_organization_id and f.generation=d.generation
  where d.organization_id=org and d.generation=gen and f.revoked_at is null and not d.hidden
   and a.state='published' and a.expires_at>now() and d.expires_at>now()
   and a.organization_id=private.platform_announcement_platform(false)
   and (p_before is null or (d.published_at,d.id)<(p_before,p_before_id))
  order by d.published_at desc,d.id desc limit p_limit
 ) x;
 return jsonb_build_object('items',items,'hidden',false,'generation',gen);
end;
$function$;

-- public.load_casework_starter_procedure: current definition from 20261002159000_starter_procedure_and_new_member_items.sql; only the pair test changes.
create or replace function public.load_casework_starter_procedure(p_case_type text default null, p_locale text default 'en')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  v_org uuid;
  v_case_type text;
  v_template jsonb;
  v_procedure jsonb;
begin
  -- The manual-edit gate first (MFA, organization-wide procedure role), then
  -- the admin-only gate for this action.
  v_org := private.casework_procedure_actor(true);
  if not private.has_organization_role(v_org, array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(v_org, 'features.casework.starter_procedure_template') then
    raise exception 'starter procedure is switched off' using errcode = '55000';
  end if;
  if p_locale is null or not private.is_language(p_locale) then
    raise exception 'invalid locale' using errcode = '22023';
  end if;
  v_case_type := nullif(pg_catalog.btrim(coalesce(p_case_type, '')), '');
  if v_case_type is not null and pg_catalog.char_length(v_case_type) > 100 then
    raise exception 'invalid case type' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('casework-procedure:' || v_org::text, 0));
  -- Never overwrite: an organization-wide procedure for this case-type scope
  -- is edited, not replaced.
  if exists (
    select 1 from public.casework_procedures p
    where p.organization_id = v_org and p.active and p.chapter_id is null
      and p.case_type is not distinct from v_case_type
  ) then
    raise exception 'a procedure already exists for this scope' using errcode = '23505';
  end if;
  v_template := private.starter_procedure_template(p_locale);
  v_procedure := public.casework_save_procedure(null, null, v_case_type, v_template ->> 'name', v_template -> 'steps', null);
  insert into public.casework_audit_events (organization_id, chapter_id, case_id, actor_user_id, event_type, entity_type, entity_id, metadata)
  values (v_org, null, null, (select auth.uid()), 'procedure_starter_loaded', 'procedure', (v_procedure ->> 'id')::uuid,
    pg_catalog.jsonb_build_object('template', v_template ->> 'template', 'caseType', v_case_type, 'locale', p_locale,
      'steps', pg_catalog.jsonb_array_length(v_template -> 'steps')));
  return v_procedure;
end;

end;
$function$;

-- public.publish_chapter_office_notice: current definition from 20261119180000_notice_publish_idempotency_key.sql; only the pair test changes.
CREATE OR REPLACE FUNCTION public.publish_chapter_office_notice(p_chapter text, p_title text, p_body text, p_locale text DEFAULT 'en'::text, p_unit uuid DEFAULT NULL::uuid, p_committee uuid DEFAULT NULL::uuid, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  publisher_org uuid := private.current_member_organization();
  publisher_chapter text := private.current_member_chapter();
  clean_title text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  clean_locale text := coalesce(nullif(pg_catalog.btrim(coalesce(p_locale, '')), ''), 'en');
  clean_scope text := pg_catalog.lower(pg_catalog.btrim('chapter'));
  recent integer;
  new_id text;
  next_index integer;
  attempts integer := 0;
  sender_label text;
  request_payload jsonb;
  replayed jsonb;
  published jsonb;
begin
  if not private.mfa_satisfied() or private.member_pin_session_restricted() or p_chapter is distinct from publisher_chapter or not private.chapter_notice_scope_allowed(p_chapter,p_unit,p_committee) then raise exception 'chapter notice access required' using errcode='42501'; end if;
  if p_unit is not null and p_committee is not null then raise exception 'choose one notice scope' using errcode='22023'; end if;
  if caller is null then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if publisher_org is null or publisher_chapter is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.chapters c
    where c.id = publisher_chapter and c.organization_id = publisher_org
  ) then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if clean_scope not in ('chapter', 'organization') then
    raise exception 'audience_scope must be chapter or organization' using errcode = '22023';
  end if;
  if clean_scope = 'organization'
     and not private.has_organization_role(publisher_org, array['admin','vp']) then
    raise exception 'organization-wide steward role required' using errcode = '42501';
  end if;
  if clean_scope = 'chapter'
     and not private.chapter_notice_scope_allowed(p_chapter,p_unit,p_committee) then
    raise exception 'chapter steward role required' using errcode = '42501';
  end if;
  -- Members read the sender line. A steward keeps the existing sender; an
  -- admin or president who is not a steward in that scope posts as officers.
  sender_label := case
    when (clean_scope = 'organization' and private.has_organization_role(publisher_org, array['steward']))
      or (clean_scope = 'chapter' and private.member_has_chapter_staff_grant(publisher_chapter, array['steward']))
    then 'Chapter steward'
    else 'Union officers'
  end;

  if clean_title = '' or pg_catalog.char_length(clean_title) > 120 then
    raise exception 'title must be between 1 and 120 characters' using errcode = '22023';
  end if;
  if clean_title ~ '[[:cntrl:]]' then
    raise exception 'title contains unsupported control characters' using errcode = '22023';
  end if;
  if clean_body = '' or pg_catalog.char_length(clean_body) > 4000 then
    raise exception 'body must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if pg_catalog.regexp_replace(clean_body, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'body contains unsupported control characters' using errcode = '22023';
  end if;
  if not private.is_language(clean_locale) then
    raise exception 'locale must be en or es' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-broadcast-publish:' || caller::text, 509));

  -- #9220: one notice per client operation key. A retry after a lost reply
  -- carries its first try's key and gets that notice back instead of a second
  -- one; the lock above holds a retry behind a first try still in flight, so
  -- the receipt that try commits is read here. A repeat is not a new notice,
  -- so it is answered before the daily limit. No key keeps the old behaviour.
  if p_idempotency_key is not null then
    request_payload := pg_catalog.jsonb_build_object('title', clean_title, 'body', clean_body,
      'locale', clean_locale, 'scope', clean_scope, 'chapter', publisher_chapter,
      'unit', p_unit, 'committee', p_committee);
    replayed := private.member_operations_replay(publisher_org, 'publish_notice', p_idempotency_key, request_payload);
    if replayed is not null then
      return replayed;
    end if;
  end if;

  select count(*) into recent
  from public.member_broadcasts
  where created_by = caller
    and published_at >= now() - interval '24 hours';
  if recent >= 5 then
    raise exception 'broadcast limit reached: 5 per steward per day' using errcode = '54000';
  end if;

  loop
    begin
      new_id := 'bc-' || extensions.gen_random_uuid();
      select coalesce(min(order_index), 1) - 1 into next_index from public.member_broadcasts;
      insert into public.member_broadcasts (
        id, sender, title, body, published_at, order_index, created_by, locale,
        organization_id, chapter_id, audience_scope, access_unit_id, access_committee_id
      )
      values (
        new_id, sender_label, clean_title, clean_body, now(), next_index, caller, clean_locale,
        publisher_org, publisher_chapter, clean_scope, p_unit, p_committee
      );
      exit;
    exception when unique_violation then
      attempts := attempts + 1;
      if attempts >= 3 then
        raise;
      end if;
    end;
  end loop;

  published := pg_catalog.jsonb_build_object('broadcastId', new_id);
  if p_idempotency_key is not null then
    perform private.member_operations_store_receipt(publisher_org, 'publish_notice', p_idempotency_key, request_payload, published);
  end if;
  return published;
end;
end;
$function$;

-- public.publish_member_broadcast: current definition from 20261119180000_notice_publish_idempotency_key.sql; only the pair test changes.
CREATE OR REPLACE FUNCTION public.publish_member_broadcast(p_title text, p_body text, p_locale text DEFAULT 'en'::text, p_audience_scope text DEFAULT 'chapter'::text, p_idempotency_key uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  publisher_org uuid := private.current_member_organization();
  publisher_chapter text := private.current_member_chapter();
  clean_title text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''));
  clean_locale text := coalesce(nullif(pg_catalog.btrim(coalesce(p_locale, '')), ''), 'en');
  clean_scope text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_audience_scope, 'chapter')));
  recent integer;
  new_id text;
  next_index integer;
  attempts integer := 0;
  sender_label text;
  request_payload jsonb;
  replayed jsonb;
  published jsonb;
begin
  if caller is null then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if publisher_org is null or publisher_chapter is null then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.chapters c
    where c.id = publisher_chapter and c.organization_id = publisher_org
  ) then
    raise exception 'organization required' using errcode = '42501';
  end if;
  if clean_scope not in ('chapter', 'organization') then
    raise exception 'audience_scope must be chapter or organization' using errcode = '22023';
  end if;
  if clean_scope = 'organization'
     and not private.has_organization_role(publisher_org, array['admin','vp']) then
    raise exception 'organization-wide steward role required' using errcode = '42501';
  end if;
  if clean_scope = 'chapter'
     and not private.chapter_notice_scope_allowed(publisher_chapter,null,null) then
    raise exception 'chapter steward role required' using errcode = '42501';
  end if;
  -- Members read the sender line. A steward keeps the existing sender; an
  -- admin or president who is not a steward in that scope posts as officers.
  sender_label := case
    when (clean_scope = 'organization' and private.has_organization_role(publisher_org, array['steward']))
      or (clean_scope = 'chapter' and private.member_has_chapter_role(publisher_chapter, array['steward']))
    then 'Chapter steward'
    else 'Union officers'
  end;

  if clean_title = '' or pg_catalog.char_length(clean_title) > 120 then
    raise exception 'title must be between 1 and 120 characters' using errcode = '22023';
  end if;
  if clean_title ~ '[[:cntrl:]]' then
    raise exception 'title contains unsupported control characters' using errcode = '22023';
  end if;
  if clean_body = '' or pg_catalog.char_length(clean_body) > 4000 then
    raise exception 'body must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if pg_catalog.regexp_replace(clean_body, '[' || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(9) || ']', '', 'g') ~ '[[:cntrl:]]' then
    raise exception 'body contains unsupported control characters' using errcode = '22023';
  end if;
  if not private.is_language(clean_locale) then
    raise exception 'locale must be en or es' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member-broadcast-publish:' || caller::text, 509));

  -- #9220: one notice per client operation key. A retry after a lost reply
  -- carries its first try's key and gets that notice back instead of a second
  -- one; the lock above holds a retry behind a first try still in flight, so
  -- the receipt that try commits is read here. A repeat is not a new notice,
  -- so it is answered before the daily limit. No key keeps the old behaviour.
  if p_idempotency_key is not null then
    request_payload := pg_catalog.jsonb_build_object('title', clean_title, 'body', clean_body,
      'locale', clean_locale, 'scope', clean_scope, 'chapter', publisher_chapter,
      'unit', null, 'committee', null);
    replayed := private.member_operations_replay(publisher_org, 'publish_notice', p_idempotency_key, request_payload);
    if replayed is not null then
      return replayed;
    end if;
  end if;

  select count(*) into recent
  from public.member_broadcasts
  where created_by = caller
    and published_at >= now() - interval '24 hours';
  if recent >= 5 then
    raise exception 'broadcast limit reached: 5 per steward per day' using errcode = '54000';
  end if;

  loop
    begin
      new_id := 'bc-' || extensions.gen_random_uuid();
      select coalesce(min(order_index), 1) - 1 into next_index from public.member_broadcasts;
      insert into public.member_broadcasts (
        id, sender, title, body, published_at, order_index, created_by, locale,
        organization_id, chapter_id, audience_scope
      )
      values (
        new_id, sender_label, clean_title, clean_body, now(), next_index, caller, clean_locale,
        publisher_org, publisher_chapter, clean_scope
      );
      exit;
    exception when unique_violation then
      attempts := attempts + 1;
      if attempts >= 3 then
        raise;
      end if;
    end;
  end loop;

  published := pg_catalog.jsonb_build_object('broadcastId', new_id);
  if p_idempotency_key is not null then
    perform private.member_operations_store_receipt(publisher_org, 'publish_notice', p_idempotency_key, request_payload, published);
  end if;
  return published;
end;
end;
$function$;

-- public.request_partner_founder_invitation: current definition from 20261203094230_connected_send_scoped_receipts.sql; only the pair test changes.
CREATE OR REPLACE FUNCTION public.request_partner_founder_invitation(p_selected_hat text, p_chapter_id text, p_union_org_id text, p_offer_id uuid, p_contact_name text, p_contact_email text, p_locale text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  scope jsonb;
  org uuid;
  chapter text;
  office text;
  clean_name text;
  clean_email text;
  created private.chapter_partner_invitation_requests%rowtype;
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  office := nullif(pg_catalog.btrim(coalesce(p_union_org_id, '')), '');
  clean_name := pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_contact_name, ''), '[[:space:]]+', ' ', 'g'));
  clean_email := pg_catalog.lower(pg_catalog.btrim(coalesce(p_contact_email, '')));
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  scope := private.partner_offer_chapter(p_selected_hat, p_chapter_id, array['advisor','admin','vp'], true);
  org := (scope ->> 'organization')::uuid;
  chapter := scope ->> 'chapter';
  if p_idempotency_key is null or office is null or p_locale is null or not private.is_language(p_locale)
     or pg_catalog.char_length(clean_name) not between 2 and 120 or clean_name ~ '[[:cntrl:]<>]'
     or pg_catalog.char_length(clean_email) not between 3 and 254
     or clean_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;
  if not private.organization_clears_signup_boundary(org) then
    raise exception 'partner is not onboarded for two-sided requests' using errcode = '22023';
  end if;
  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from private.chapter_partner_invitation_requests used
    where used.idempotency_key = p_idempotency_key and used.organization_id = org and used.chapter_id = chapter and used.created_by = (select auth.uid())) then
    p_idempotency_key := private.scoped_operation_key('chapter-partner-invitation', org::text || ':' || chapter || ':' || (select auth.uid())::text, p_idempotency_key, org, (select auth.uid()));
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('chapter-partner-invitation:' || chapter, 509672));
  select * into created from private.chapter_partner_invitation_requests r where r.idempotency_key = p_idempotency_key and r.organization_id = org
    and r.chapter_id = chapter and r.created_by = (select auth.uid());
  if found then
    if created.chapter_id <> chapter or created.union_org_id <> office or created.created_by is distinct from (select auth.uid()) then
      raise exception 'idempotency key already used' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('id', created.id, 'status', created.status, 'idempotent', true);
  end if;
  if not private.partner_office_offerable(office) then
    raise exception 'office unavailable or already on the platform' using errcode = '22023';
  end if;
  if p_offer_id is not null and not exists (select 1 from private.chapter_handshake_offers o
      where o.id = p_offer_id and o.chapter_id = chapter and o.union_org_id = office and o.status = 'open') then
    raise exception 'offer unavailable' using errcode = '22023';
  end if;
  if exists (select 1 from private.chapter_partner_invitation_requests r
      where r.chapter_id = chapter and r.union_org_id = office and r.status = 'pending') then
    raise exception 'an invitation to this office is already waiting' using errcode = '23505';
  end if;
  if (select pg_catalog.count(*) from private.chapter_partner_invitation_requests r where r.chapter_id = chapter and r.status = 'pending') >= 5 then
    raise exception 'pending invitation limit reached' using errcode = '22023';
  end if;
  insert into private.chapter_partner_invitation_requests
    (organization_id, chapter_id, union_org_id, offer_id, contact_name, contact_email, locale, idempotency_key, created_by)
  values (org, chapter, office, p_offer_id, clean_name, clean_email, p_locale, p_idempotency_key, (select auth.uid()))
  returning * into created;
  perform private.chapter_connection_audit(org, chapter, 'chapter_partner_invitation_requested',
    pg_catalog.jsonb_build_object('entityType', 'chapter_partner_invitation_request', 'entityId', created.id, 'sourceKind', 'union_org', 'sourceId', office));
  return pg_catalog.jsonb_build_object('id', created.id, 'status', created.status, 'idempotent', false);
end;
$function$;

-- public.request_public_interest_stop: current definition from 20261113123500_bounded_cleanups_pick_rows_once.sql; only the pair test changes.
create or replace function public.request_public_interest_stop(
  p_email text,
  p_locale text,
  p_source text,
  p_website text,
  p_scope_hash text,
  p_email_scope_hash text,
  p_token_hash text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  moment timestamptz := clock_timestamp();
  network_allowed boolean;
  email_allowed boolean := false;
  payload_invalid boolean;
  pending boolean := false;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid rate scope' using errcode = '22023';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid confirmation token digest' using errcode = '22023';
  end if;

  if pg_catalog.btrim(coalesce(p_website, '')) <> '' then
    return pg_catalog.jsonb_build_object('accepted', true, 'pending', false);
  end if;

  network_allowed := private.consume_public_interest_submission_limit(
    p_scope_hash, 'stop-network-15m', 20, interval '15 minutes'
  );
  if network_allowed then
    email_allowed := private.consume_public_interest_submission_limit(
      p_email_scope_hash, 'stop-email-day', 3, interval '1 day'
    );
  end if;

  payload_invalid := char_length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or p_locale is null or not private.is_language(p_locale)
    or p_source is distinct from 'public-landing';

  if network_allowed and email_allowed and not payload_invalid then
    insert into private.public_interest_stop_confirmations (
      token_hash, normalized_email, locale, source, created_at, expires_at
    ) values (
      p_token_hash, normalized_email, p_locale, p_source, moment, moment + interval '24 hours'
    );
    pending := true;
  end if;

  with picked as materialized (
    select candidate.token_hash as row_key
    from private.public_interest_stop_confirmations as candidate
    where candidate.expires_at < moment
      and candidate.token_hash <> p_token_hash
    order by candidate.expires_at
    limit 200
    for update skip locked
  )
  delete from private.public_interest_stop_confirmations as stale
  where stale.token_hash in (select picked.row_key from picked);

  with picked as materialized (
    select candidate.ctid as row_key
    from private.public_interest_submission_limits as candidate
    where candidate.window_started_at < moment - interval '2 days'
      and candidate.scope_hash not in (p_scope_hash, p_email_scope_hash)
    order by candidate.window_started_at
    limit 200
    for update skip locked
  )
  delete from private.public_interest_submission_limits as stale
  where stale.ctid in (select picked.row_key from picked);

  return pg_catalog.jsonb_build_object(
    'accepted', network_allowed and email_allowed and not payload_invalid,
    'pending', pending
  );
end;
$$;

-- public.save_welcome_campaign_step: current definition from 20260925550500_welcome_campaign_mutation_audit.sql; only the pair test changes.
create or replace function public.save_welcome_campaign_step(
  p_campaign_id uuid,
  p_step_id uuid,
  p_position integer,
  p_delay_days integer,
  p_locale text,
  p_subject text,
  p_body text,
  p_active boolean,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.require_member_operations_admin();
  saved uuid;
  request_payload jsonb;
  prior jsonb;
  result jsonb;
begin
  if p_idempotency_key is null or p_position not between 0 and 50 or p_delay_days not between 0 and 365
     or not private.is_language(p_locale)
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_subject, ''))) not between 1 and 200
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_body, ''))) not between 1 and 10000
     or not exists (select 1 from public.organization_welcome_campaigns campaign where campaign.id = p_campaign_id and campaign.organization_id = org) then
    raise exception 'invalid welcome step' using errcode = '22023';
  end if;
  request_payload := pg_catalog.jsonb_build_object(
    'campaignId', p_campaign_id, 'stepId', p_step_id, 'position', p_position,
    'delayDays', p_delay_days, 'locale', p_locale,
    'subjectSha256', pg_catalog.encode(extensions.digest(p_subject, 'sha256'), 'hex'),
    'bodySha256', pg_catalog.encode(extensions.digest(p_body, 'sha256'), 'hex'),
    'active', coalesce(p_active, true)
  );
  prior := private.member_operations_replay(
    org, 'save_welcome_campaign_step', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  if p_step_id is null then
    insert into public.organization_welcome_campaign_steps (
      organization_id, campaign_id, position, delay_days, locale, subject, body, active
    ) values (org, p_campaign_id, p_position, p_delay_days, p_locale, pg_catalog.btrim(p_subject), pg_catalog.btrim(p_body), coalesce(p_active, true))
    returning id into saved;
  else
    update public.organization_welcome_campaign_steps set position = p_position, delay_days = p_delay_days,
      locale = p_locale, subject = pg_catalog.btrim(p_subject), body = pg_catalog.btrim(p_body),
      active = coalesce(p_active, true), updated_at = pg_catalog.now()
    where id = p_step_id and campaign_id = p_campaign_id and organization_id = org returning id into saved;
    if saved is null then raise exception 'not found' using errcode = 'P0002'; end if;
  end if;
  perform private.mi1_w2_write_audit(org, 'welcome_campaign_step_saved', pg_catalog.jsonb_build_object(
    'organizationId', org, 'campaignId', p_campaign_id,
    'entityType', 'welcome_campaign_step', 'entityId', saved,
    'action', case when p_step_id is null then 'created' else 'updated' end
  ));
  result := pg_catalog.jsonb_build_object('id', saved, 'campaignId', p_campaign_id);
  perform private.member_operations_store_receipt(
    org, 'save_welcome_campaign_step', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;

-- public.stop_public_interest: current definition from 20261121005701_intake_founder_invitation.sql; only the pair test changes.
create or replace function public.stop_public_interest(
  p_email text,
  p_locale text,
  p_source text,
  p_website text,
  p_scope_hash text,
  p_email_scope_hash text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  moment timestamptz := clock_timestamp();
  derived_suppression_scope_hash text;
  revoked_invitation record;
  network_allowed boolean;
  email_allowed boolean := false;
  payload_invalid boolean;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid rate scope' using errcode = '22023';
  end if;

  if pg_catalog.btrim(coalesce(p_website, '')) <> '' then
    return pg_catalog.jsonb_build_object('accepted', true);
  end if;

  network_allowed := private.consume_public_interest_submission_limit(
    p_scope_hash, 'stop-network-15m', 20, interval '15 minutes'
  );
  if network_allowed then
    email_allowed := private.consume_public_interest_submission_limit(
      p_email_scope_hash, 'stop-email-day', 3, interval '1 day'
    );
  end if;

  payload_invalid := char_length(normalized_email) > 254
    or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or p_locale is null or not private.is_language(p_locale)
    or p_source is distinct from 'public-landing';

  if network_allowed and email_allowed and not payload_invalid then
    perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
    derived_suppression_scope_hash := private.public_interest_suppression_scope(normalized_email);
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'public-interest-suppression:' || derived_suppression_scope_hash,
        509
      )
    );

    insert into private.public_interest_suppressions (
      suppression_scope_hash, source, locale, created_at, last_requested_at
    ) values (
      derived_suppression_scope_hash, p_source, p_locale, moment, moment
    )
    on conflict (suppression_scope_hash) do update
    set last_requested_at = excluded.last_requested_at;

    -- Revoke the retained intake-issued founder chain even if a previous stop
    -- already removed the intake row. Accepted/accepting accounts are untouched.
    for revoked_invitation in
    with recursive chain(id) as (
      select e.invitation_id
      from private.intake_review_events e
      join public.member_invitations issued on issued.id = e.invitation_id
      where issued.normalized_email = pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, ''))) and e.action = 'founder_invite'
      union
      select i.id from public.member_invitations i join chain c on i.replaces_id = c.id
    ), revoked as (
      update public.member_invitations i
      set status = 'revoked', token_hash = null, revoked_at = moment, failure_code = null
      where i.id in (select id from chain) and i.kind = 'founder' and i.invited_by is null
        and i.status in ('pending', 'delivery_failed', 'expired')
      returning i.id, i.chapter_id, i.delivery_version
    )
    select * from revoked
    loop
      perform private.audit_member_invitation(revoked_invitation.id, revoked_invitation.chapter_id, null, 'invite_revoked',
        pg_catalog.jsonb_build_object('chapterId', revoked_invitation.chapter_id,
          'deliveryVersion', revoked_invitation.delivery_version));
    end loop;

    delete from public.public_interest_submissions
    where email = normalized_email;
  end if;

  with picked as materialized (
    select candidate.ctid as row_key
    from private.public_interest_submission_limits as candidate
    where candidate.window_started_at < moment - interval '2 days'
      and candidate.scope_hash not in (p_scope_hash, p_email_scope_hash)
    order by candidate.window_started_at
    limit 200
    for update skip locked
  )
  delete from private.public_interest_submission_limits as stale
  where stale.ctid in (select picked.row_key from picked);

  return pg_catalog.jsonb_build_object(
    'accepted', network_allowed and email_allowed and not payload_invalid
  );
end;
$function$;

-- public.submit_organization_claim: current definition from 20261202143041_international_document_contribution_and_day_first_names.sql; only the pair test changes.
CREATE OR REPLACE FUNCTION public.submit_organization_claim(p_scope_hash text, p_email_scope_hash text, p_catalog_key text, p_unlisted jsonb, p_claimant jsonb, p_attestation jsonb, p_locale text, p_confirm_token_hash text, p_requesting_user_id uuid, p_organization_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  moment timestamptz;
  clean_claimant_name text;
  clean_claimant_title text;
  clean_claimant_email text;
  clean_claimant_statement text;
  clean_unlisted_name text;
  clean_unlisted_city text;
  clean_unlisted_state text;
  claim_country text;
  claim_subdivision text;
  allowed boolean;
  target_normalized text;
  new_claim_id uuid;
begin
  perform private.lock_case_graph(array[p_requesting_user_id], array[]::uuid[]);
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  moment := clock_timestamp();

  if p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid rate scope' using errcode = '22023';
  end if;
  if p_confirm_token_hash is null or p_confirm_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid confirmation token' using errcode = '22023';
  end if;
  if p_locale is null or not private.is_language(p_locale) then
    raise exception 'invalid locale' using errcode = '22023';
  end if;
  if p_attestation is null or p_attestation is distinct from
       '{"version":"claim-attest/1","officer":true,"verifyFirst":true,"noPersonalData":true,"notEmployer":true}'::jsonb then
    raise exception 'attestation required' using errcode = '22023';
  end if;

  -- Exactly one target: a catalog key, or an unlisted organization.
  if pg_catalog.num_nonnulls(p_catalog_key, p_unlisted) <> 1 then
    raise exception 'claim target invalid' using errcode = '22023';
  end if;
  if p_catalog_key is not null and p_catalog_key !~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$' then
    raise exception 'claim target invalid' using errcode = '22023';
  end if;
  if p_unlisted is not null then
    if pg_catalog.jsonb_typeof(p_unlisted) is distinct from 'object'
       or p_unlisted - array['name', 'city', 'state', 'country', 'subdivision'] <> '{}'::jsonb
       or pg_catalog.jsonb_typeof(p_unlisted -> 'name') is distinct from 'string'
       or (p_unlisted ? 'city' and pg_catalog.jsonb_typeof(p_unlisted -> 'city') not in ('string', 'null'))
       or (p_unlisted ? 'state' and pg_catalog.jsonb_typeof(p_unlisted -> 'state') not in ('string', 'null'))
       or (p_unlisted ? 'country' and pg_catalog.jsonb_typeof(p_unlisted -> 'country') is distinct from 'string')
       or (p_unlisted ? 'subdivision' and pg_catalog.jsonb_typeof(p_unlisted -> 'subdivision') is distinct from 'string') then
      raise exception 'claim target invalid' using errcode = '22023';
    end if;
    clean_unlisted_name := pg_catalog.btrim(p_unlisted ->> 'name');
    clean_unlisted_city := nullif(pg_catalog.btrim(coalesce(p_unlisted ->> 'city', '')), '');
    clean_unlisted_state := nullif(pg_catalog.btrim(coalesce(p_unlisted ->> 'state', '')), '');
    -- The unlisted name is shown to a vouching organization's admins, so it
    -- gets 4a's placement-name filter: no email, link or phone number.
    if pg_catalog.char_length(clean_unlisted_name) not between 3 and 200
       or clean_unlisted_name ~ '[[:cntrl:]]'
       or clean_unlisted_name !~ '[[:alnum:]]'
       or pg_catalog.strpos(clean_unlisted_name, '@') > 0
       or pg_catalog.strpos(clean_unlisted_name, '://') > 0
       or pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(clean_unlisted_name,
           '(^|[^0-9./-]|[^0-9][./-])((19|20)[0-9]{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])|(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])[-/.]((19|20)[0-9]{2}|[0-9]{2})|(1[3-9]|2[0-9]|3[01])[-/.](0?[1-9]|1[0-2])[-/.]((19|20)[0-9]{2}|[0-9]{2}))(?![-/.]?[0-9])', '\1|', 'g'),
           '(^|[^0-9[:space:]().+/_\u2010-\u2015\u2212\uFF0D-])([[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9]{4,5})([[:space:]]+|[[:space:]]*\()(19|20)[0-9]{2}(?![[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9])', '\1\2|', 'g'),
           '[[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]', '', 'g') ~ '[[:digit:]]{7,}'
       or (clean_unlisted_city is not null and (pg_catalog.char_length(clean_unlisted_city) > 120 or clean_unlisted_city ~ '[[:cntrl:]]'
           or pg_catalog.strpos(clean_unlisted_city, '@') > 0
           or pg_catalog.strpos(clean_unlisted_city, '://') > 0
           or pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.regexp_replace(clean_unlisted_city,
               '(^|[^0-9./-]|[^0-9][./-])((19|20)[0-9]{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])|(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12][0-9]|3[01])[-/.]((19|20)[0-9]{2}|[0-9]{2})|(1[3-9]|2[0-9]|3[01])[-/.](0?[1-9]|1[0-2])[-/.]((19|20)[0-9]{2}|[0-9]{2}))(?![-/.]?[0-9])', '\1|', 'g'),
               '(^|[^0-9[:space:]().+/_\u2010-\u2015\u2212\uFF0D-])([[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9]{4,5})([[:space:]]+|[[:space:]]*\()(19|20)[0-9]{2}(?![[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]*[0-9])', '\1\2|', 'g'),
               '[[:space:]().+/_\u2010-\u2015\u2212\uFF0D-]', '', 'g') ~ '[[:digit:]]{7,}'))
       or (clean_unlisted_state is not null and clean_unlisted_state !~ '^[A-Z]{2}$') then
      raise exception 'claim target invalid' using errcode = '22023';
    end if;
  end if;

  -- The claimant: exactly name, title, email and statement, all strings.
  if pg_catalog.jsonb_typeof(p_claimant) is distinct from 'object'
     or (select pg_catalog.array_agg(k order by k) from pg_catalog.jsonb_object_keys(p_claimant) as k)
          is distinct from array['email', 'name', 'statement', 'title']
     or pg_catalog.jsonb_typeof(p_claimant -> 'name') <> 'string'
     or pg_catalog.jsonb_typeof(p_claimant -> 'title') <> 'string'
     or pg_catalog.jsonb_typeof(p_claimant -> 'email') <> 'string'
     or pg_catalog.jsonb_typeof(p_claimant -> 'statement') <> 'string' then
    raise exception 'claimant invalid' using errcode = '22023';
  end if;
  clean_claimant_name := pg_catalog.btrim(p_claimant ->> 'name');
  clean_claimant_title := pg_catalog.btrim(p_claimant ->> 'title');
  clean_claimant_email := pg_catalog.btrim(p_claimant ->> 'email');
  clean_claimant_statement := nullif(pg_catalog.btrim(p_claimant ->> 'statement'), '');
  if pg_catalog.char_length(clean_claimant_name) not between 2 and 120 or clean_claimant_name ~ '[[:cntrl:]]'
     or pg_catalog.char_length(clean_claimant_title) not between 1 and 120 or clean_claimant_title ~ '[[:cntrl:]]'
     or pg_catalog.char_length(clean_claimant_email) not between 3 and 254
     or clean_claimant_email <> pg_catalog.lower(clean_claimant_email)
     or clean_claimant_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'
     or pg_catalog.char_length(coalesce(clean_claimant_statement, '')) > 1000 then
    raise exception 'claimant invalid' using errcode = '22023';
  end if;

  -- The requesting admin of an existing organization (organizations are
  -- created at signup, never by a claim).
  if p_requesting_user_id is null or p_organization_id is null then
    raise exception 'claim requester invalid' using errcode = '22023';
  end if;
  if not exists (
       select 1 from public.organizations as o
        where o.id = p_organization_id and o.status = 'active' and o.kind = 'union')
     or not exists (
       select 1 from public.organization_memberships as m
        where m.organization_id = p_organization_id
          and m.user_id = p_requesting_user_id
          and m.status = 'active')
     or not exists (
       select 1 from public.organization_role_grants as g
        where g.organization_id = p_organization_id
          and g.user_id = p_requesting_user_id
          and g.role = 'admin') then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Resolve geography after authorization so a caller cannot learn another
  -- organization's settings. Save the country at submission time.
  if p_unlisted is not null then
    select o.country into claim_country from public.organizations as o where o.id = p_organization_id;
    claim_subdivision := p_unlisted ->> 'subdivision';
    if (p_unlisted ? 'country' and p_unlisted ->> 'country' is distinct from claim_country)
       or (claim_country <> 'US' and clean_unlisted_state is not null)
       or (claim_subdivision is not null and
         (claim_country = 'US' or not (p_unlisted ? 'country')
          or not private.catalog_subdivision_valid(claim_subdivision)
          or pg_catalog.split_part(claim_subdivision, '-', 1) <> claim_country)) then
      raise exception 'claim location invalid' using errcode = '22023';
    end if;
  end if;

  -- Limits, then silent refusals. Every refusal answers exactly like success.
  allowed := private.consume_public_interest_submission_limit(
    p_scope_hash, 'claim-network-hour', 5, interval '1 hour');
  if allowed then
    allowed := private.consume_public_interest_submission_limit(
      p_email_scope_hash, 'claim-email-day', 3, interval '1 day');
  end if;
  if allowed then
    allowed := private.consume_public_interest_submission_limit(
      pg_catalog.encode(extensions.digest('organization-claim-org:' || p_organization_id::text, 'sha256'), 'hex'),
      'claim-org-day', 3, interval '1 day');
  end if;

  if allowed then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('union-catalog-claim-target:' || coalesce(p_catalog_key, 'unlisted'), 509));
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('union-catalog-claim-org:' || p_organization_id::text, 509));

    target_normalized := coalesce(p_catalog_key, 'unlisted:' || pg_catalog.lower(clean_unlisted_name));

    -- A claim whose confirmation deadline has passed is lapsed even before the
    -- daily sweep runs: expire it here, exactly as the sweep would, so it never
    -- blocks this organization or this listing.
    with lapsed as (
      update private.organization_claims as c
         set status = 'expired',
             confirm_token_hash = null,
             closed_at = pg_catalog.now(),
             updated_at = pg_catalog.now()
       where c.status = 'awaiting_email'
         and c.confirm_expires_at <= pg_catalog.now()
         and (c.organization_id = p_organization_id
              or coalesce(c.catalog_key, 'unlisted:' || pg_catalog.lower(pg_catalog.btrim(c.unlisted_name))) = target_normalized)
      returning c.id, c.organization_id, c.catalog_key
    )
    insert into private.catalog_review_events (
      event_type, actor_kind, actor_user_id, subject_kind, claim_id, organization_id, metadata, idempotency_key
    )
    select 'claim_expired', 'system', null, 'claim', lapsed.id, lapsed.organization_id,
           pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
             'catalogKey', lapsed.catalog_key, 'fromStatus', 'awaiting_email', 'toStatus', 'expired')),
           extensions.gen_random_uuid()
      from lapsed;

    if p_catalog_key is not null and not exists (
         select 1 from private.catalog_organizations as o
          where o.catalog_key = p_catalog_key
            and o.retired_release_id is null
            and o.duplicate_of is null
            and (private.catalog_registry_identity_visible(o.union_org_id)
              or private.organization_owns_fictional_registry(p_organization_id, o.union_org_id))) then
      allowed := false;
    elsif (select pg_catalog.count(*)
             from private.organization_claims as c
            where coalesce(c.catalog_key, 'unlisted:' || pg_catalog.lower(pg_catalog.btrim(c.unlisted_name))) = target_normalized
              and c.status in ('awaiting_email', 'under_review', 'held')) >= 20 then
      allowed := false;
    elsif exists (
         select 1 from private.organization_claims as c
          where c.claimant_email_scope = p_email_scope_hash
            and coalesce(c.catalog_key, 'unlisted:' || pg_catalog.lower(pg_catalog.btrim(c.unlisted_name))) = target_normalized
            and c.status in ('awaiting_email', 'under_review', 'held')) then
      allowed := false;
    elsif exists (
         select 1 from private.organization_claims as c
          where c.organization_id = p_organization_id
            and c.status in ('awaiting_email', 'under_review', 'held')) then
      allowed := false;
    elsif private.organization_is_verified(p_organization_id) then
      allowed := false;
    elsif exists (
         select 1 from private.public_interest_suppressions as suppression
          where suppression.suppression_scope_hash = private.public_interest_suppression_scope(clean_claimant_email)) then
      allowed := false;
    end if;
  end if;

  if allowed then
    insert into private.organization_claims (
      catalog_key, unlisted_name, unlisted_city, unlisted_state, unlisted_country, unlisted_subdivision,
      organization_id, claimant_user_id,
      claimant_name, claimant_title, claimant_email, statement, claimant_email_scope,
      locale, attestation_version, attested_at, confirm_token_hash, confirm_expires_at, status
    ) values (
      p_catalog_key, clean_unlisted_name, clean_unlisted_city, clean_unlisted_state,
      claim_country, claim_subdivision,
      p_organization_id, p_requesting_user_id,
      clean_claimant_name, clean_claimant_title, clean_claimant_email, clean_claimant_statement, p_email_scope_hash,
      p_locale, 'claim-attest/1', pg_catalog.now(), p_confirm_token_hash, pg_catalog.now() + interval '24 hours',
      'awaiting_email'
    )
    returning id into new_claim_id;

    insert into private.catalog_review_events (
      event_type, actor_kind, actor_user_id, subject_kind, claim_id, organization_id, metadata, idempotency_key
    ) values (
      'claim_submitted', 'organization_admin',
      p_requesting_user_id, 'claim', new_claim_id, p_organization_id,
      pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'catalogKey', p_catalog_key, 'toStatus', 'awaiting_email')),
      extensions.gen_random_uuid()
    );

    insert into public.organization_audit_ledger (
      organization_id, domain, event_type, action, actor_user_id,
      entity_type, entity_id, idempotency_key, metadata
    ) values (
      p_organization_id, 'administration', 'organization_catalog_verification_requested', 'create',
      p_requesting_user_id, 'organization', p_organization_id::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object(
        'organizationId', p_organization_id,
        'entityType', 'catalog_organization',
        'entityId', coalesce(p_catalog_key, 'unlisted'),
        'toStatus', 'awaiting_email'
      )
    );
  end if;

  with picked as materialized (
    select candidate.ctid as row_key
    from private.public_interest_submission_limits as candidate
    where candidate.window_started_at < moment - interval '2 days'
      and candidate.scope_hash not in (p_scope_hash, p_email_scope_hash)
    order by candidate.window_started_at
    limit 200
    for update skip locked
  )
  delete from private.public_interest_submission_limits as stale
  where stale.ctid in (select picked.row_key from picked);

  return pg_catalog.jsonb_build_object('accepted', true, 'deliver', allowed);
end;
$function$;

-- public.submit_public_event_rsvp: current definition from 20261113123500_bounded_cleanups_pick_rows_once.sql; only the pair test changes.
create or replace function public.submit_public_event_rsvp(
  p_event_id text, p_email text, p_name text, p_locale text,
  p_source text, p_website text, p_scope_hash text, p_email_scope_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  event_org uuid;
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  normalized_name text := nullif(pg_catalog.btrim(coalesce(p_name, '')), '');
  event_scope_hash text;
  moment timestamptz := clock_timestamp();
  network_allowed boolean;
  email_allowed boolean := false;
  event_allowed boolean := false;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if pg_catalog.btrim(coalesce(p_website, '')) <> '' then return pg_catalog.jsonb_build_object('accepted', true); end if;
  if p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
     or p_email_scope_hash is null or p_email_scope_hash !~ '^[0-9a-f]{64}$' then
    return pg_catalog.jsonb_build_object('accepted', true);
  end if;
  if pg_catalog.char_length(coalesce(p_event_id, '')) not between 1 and 128
     or pg_catalog.char_length(normalized_email) not between 3 and 254
     or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or (normalized_name is not null and pg_catalog.char_length(normalized_name) > 100)
     or p_source is distinct from 'public-event-rsvp'
     or p_locale is null or not private.is_language(p_locale) then
    return pg_catalog.jsonb_build_object('accepted', true);
  end if;
  network_allowed := private.consume_public_event_rsvp_limit(p_scope_hash, 'network-15m', 20, interval '15 minutes');
  if network_allowed then
    select r.organization_id into event_org from public.public_site_records r
    where r.id = p_event_id and r.is_published and r.kind = 'meeting' and r.organization_id is not null
      and coalesce(r.ends_at, r.starts_at) >= now()
      and private.organization_visible_in_directory(r.organization_id)
      and private.organization_is_union(r.organization_id);
  end if;
  if network_allowed and event_org is not null then
    email_allowed := private.consume_public_event_rsvp_limit(
      p_email_scope_hash, 'email-event-day', 3, interval '1 day'
    );
  end if;
  if network_allowed and email_allowed then
    event_scope_hash := pg_catalog.encode(
      extensions.digest(pg_catalog.convert_to(event_org::text || ':' || p_event_id, 'UTF8'), 'sha256'), 'hex'
    );
    event_allowed := private.consume_public_event_rsvp_limit(event_scope_hash, 'event-day', 500, interval '1 day');
  end if;
  if network_allowed and email_allowed and event_allowed then
    insert into public.public_event_rsvps (organization_id, event_id, email, name, locale)
    values (event_org, p_event_id, normalized_email, normalized_name, p_locale)
    on conflict (event_id, email) do nothing;
  end if;
  with picked as materialized (
    select candidate.ctid as row_key from private.public_event_rsvp_limits as candidate
    where candidate.window_started_at < moment - interval '2 days'
      and candidate.scope_hash <> all(pg_catalog.array_remove(
        array[p_scope_hash, p_email_scope_hash, event_scope_hash]::text[], null
      ))
    order by candidate.window_started_at limit 200 for update skip locked
  )
  delete from private.public_event_rsvp_limits as stale
  where stale.ctid in (select picked.row_key from picked);
  return pg_catalog.jsonb_build_object('accepted', true);
end;
end;
$function$;

-- public.validate_member_operations_import: current definition from 20261202225119_shared_demo_file_write_refusal.sql; only the pair test changes.
CREATE OR REPLACE FUNCTION public.validate_member_operations_import(p_batch_id uuid, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Shared demo attachments are practice only.'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;

declare
  org uuid := private.require_member_operations_admin();
  batch public.organization_import_batches%rowtype;
  row_item public.organization_import_rows%rowtype;
  errors jsonb;
  member_id uuid;
  raw_member_id text;
  raw_hire_date text;
  raw_deadline text;
  valid_rows integer;
  invalid_rows integer;
  request_payload jsonb := pg_catalog.jsonb_build_object('batchId', p_batch_id);
  prior jsonb;
  result jsonb;
begin
  prior := private.member_operations_replay(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload
  );
  if prior is not null then return prior; end if;
  select * into batch from public.organization_import_batches where id = p_batch_id and organization_id = org for update;
  if not found or batch.state in ('committed','discarded') then raise exception 'batch is not editable' using errcode = '55000'; end if;
  for row_item in select * from public.organization_import_rows row where row.batch_id = batch.id order by row.row_number
  loop
    errors := '[]'::jsonb;
    member_id := null;
    raw_member_id := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_id', '')), '');
    if raw_member_id is not null then
      if raw_member_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
        member_id := raw_member_id::uuid;
      else
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','member_id','code','invalid_uuid','message','Member ID must be a UUID'
        ));
      end if;
    end if;
    if member_id is null and coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email') is not null then
      select membership.user_id into member_id
      from public.organization_memberships membership join auth.users user_row on user_row.id = membership.user_id
      where membership.organization_id = org and membership.status = 'active'
        and pg_catalog.lower(user_row.email) = pg_catalog.lower(coalesce(row_item.normalized_data ->> 'email', row_item.normalized_data ->> 'member_email'))
      limit 1;
    end if;
    if member_id is null or not exists (select 1 from public.organization_memberships membership
      where membership.organization_id = org and membership.user_id = member_id and membership.status = 'active') then
      -- A supplied id outside this organization is an unresolved member.
      -- Do not use it for chapter, case-reference or stored resolution lookups.
      member_id := null;
      errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member','code','member_not_found','message','Existing active member not found'));
    end if;
    if batch.kind = 'member' then
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'member_number', '')) > 80 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','too_long','message','Member number is limited to 80 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'job_title', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','job_title','code','too_long','message','Job title is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'department', '')) > 160 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','department','code','too_long','message','Department is limited to 160 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'work_location', '')) > 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','work_location','code','too_long','message','Work location is limited to 200 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'membership_class', '')) > 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','membership_class','code','too_long','message','Membership classification is limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'administrative_notes', '')) > 4000 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','administrative_notes','code','too_long','message','Administrative notes are limited to 4,000 characters'));
      end if;
      if nullif(row_item.normalized_data ->> 'preferred_language', '') is not null
         and not private.is_language(row_item.normalized_data ->> 'preferred_language') then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','preferred_language','code','invalid_language','message','Preferred language must be en or es'));
      end if;
      -- Keep an empty cell's legacy meaning. A supplied nonempty value must parse.
      raw_hire_date := nullif(row_item.normalized_data ->> 'hire_date', '');
      if raw_hire_date is not null and private.regional_import_date(raw_hire_date, batch.regional_date_order) is null then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','hire_date','code','ambiguous_or_invalid_date','message','Use an unambiguous hire date or YYYY-MM-DD'));
      end if;
      if nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'member_number', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'member_number'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        ) or exists (
          select 1 from public.organization_member_operational_profiles profile
          where profile.organization_id = org and profile.member_user_id is distinct from member_id
            and pg_catalog.lower(profile.member_number) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_number'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','member_number','code','duplicate','message','Member number must be unique'));
      end if;
    else
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'title', ''))) not between 1 and 200 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','title','code','invalid_title','message','Title is required and limited to 200 characters'));
      end if;
      if pg_catalog.char_length(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', ''))) not between 1 and 120 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','invalid_reference','message','Reference is required and limited to 120 characters'));
      end if;
      if pg_catalog.char_length(coalesce(row_item.normalized_data ->> 'articles', '')) > 500 then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','articles','code','too_long','message','Articles are limited to 500 characters'));
      end if;
      if not exists (select 1 from public.chapters chapter where chapter.id = row_item.normalized_data ->> 'chapter_id' and chapter.organization_id = org) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','chapter_id','code','chapter_not_found','message','Chapter not found'));
      end if;
      if member_id is not null and not exists (
        select 1
        from public.member_profiles profile
        where profile.id = member_id
          and profile.chapter_id = row_item.normalized_data ->> 'chapter_id'
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'field','chapter_id','code','case_owner_chapter_mismatch',
          'message','Grievance chapter must match the member case-owning chapter'
        ));
      end if;
      raw_deadline := nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'deadline', '')), '');
      if raw_deadline is not null then
        begin
          perform raw_deadline::date;
          -- fixed-zone: retain the grievance import range while changing roster hire date parsing.
          if raw_deadline::date < private.local_day(private.record_time_zone(org, null, null)) - 3650 or raw_deadline::date > private.local_day(private.record_time_zone(org, null, null)) + 3650 then
            errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','out_of_range','message','Deadline must be within 10 years'));
          end if;
        exception when others then
          errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','deadline','code','invalid_date','message','Deadline must be a valid date'));
        end;
      end if;
      if member_id is not null and nullif(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'reference', '')), '') is not null and (
        exists (
          select 1 from public.organization_import_rows duplicate_row
          where duplicate_row.batch_id = batch.id and duplicate_row.row_number <> row_item.row_number
            and duplicate_row.normalized_data ->> '_resolved_member_id' = member_id::text
            and pg_catalog.lower(pg_catalog.btrim(duplicate_row.normalized_data ->> 'reference'))
              = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        ) or exists (
          select 1 from public.member_cases existing_case
          where existing_case.user_id = member_id
            and pg_catalog.lower(existing_case.reference) = pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'reference'))
        )
      ) then
        errors := errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('field','reference','code','duplicate','message','Reference already exists for this member'));
      end if;
    end if;
    update public.organization_import_rows set normalized_data = normalized_data || pg_catalog.jsonb_build_object('_resolved_member_id', member_id),
      validation_errors = errors where batch_id = batch.id and row_number = row_item.row_number;
  end loop;
  select pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) = 0),
    pg_catalog.count(*) filter (where pg_catalog.jsonb_array_length(row.validation_errors) > 0)
  into valid_rows, invalid_rows from public.organization_import_rows row where row.batch_id = batch.id;
  update public.organization_import_batches set state = 'validated', valid_count = valid_rows, error_count = invalid_rows,
    validated_at = pg_catalog.now() where id = batch.id;
  result := pg_catalog.jsonb_build_object(
    'id', batch.id, 'state', 'validated', 'validCount', valid_rows, 'errorCount', invalid_rows
  );
  perform private.member_operations_store_receipt(
    org, 'validate_member_operations_import', p_idempotency_key, request_payload, result
  );
  return result;
end;
end;
$function$;


-- 4. Per-language content storage (write path) -------------------------------

-- One row per source row, field and language. English stays in the source
-- table's own column; this table holds every other listed language. The value
-- is jsonb so text fields and the jsonb `_es` fields (lesson steps,
-- experimental prompts) share one shape.
create table private.record_translations (
  source_table text not null check (source_table ~ '^(public|private)\.[a-z_][a-z0-9_]*$'),
  source_id text not null check (char_length(source_id) between 1 and 500),
  field text not null check (field ~ '^[a-z_][a-z0-9_]*$'),
  language text not null references private.languages (code),
  value jsonb not null,
  primary key (source_table, source_id, field, language)
);

alter table private.record_translations enable row level security;
revoke all on table private.record_translations from public, anon, authenticated, service_role;

-- Keeps the 'es' rows equal to a source row's `_es` columns. TG_ARGV[0] names
-- the key column, or the key columns separated by commas, and each later
-- argument names one `_es` column. A row's id is its key value, or for a
-- composite key the JSON array of its key values. A null or blank value
-- removes the row, so a missing translation is no row.
create function private.sync_record_translations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  source text := TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME;
  key_columns text[] := pg_catalog.string_to_array(TG_ARGV[0], ',');
  old_row jsonb := case when TG_OP in ('UPDATE', 'DELETE') then pg_catalog.to_jsonb(OLD) end;
  new_row jsonb := case when TG_OP in ('INSERT', 'UPDATE') then pg_catalog.to_jsonb(NEW) end;
  old_id text;
  new_id text;
  column_name text;
  value jsonb;
  i integer;
begin
  if pg_catalog.cardinality(key_columns) = 1 then
    old_id := old_row ->> key_columns[1];
    new_id := new_row ->> key_columns[1];
  else
    old_id := (select pg_catalog.jsonb_agg(old_row -> key.name order by key.ord) from pg_catalog.unnest(key_columns) with ordinality key(name, ord))::text;
    new_id := (select pg_catalog.jsonb_agg(new_row -> key.name order by key.ord) from pg_catalog.unnest(key_columns) with ordinality key(name, ord))::text;
  end if;
  if old_row is not null and (new_row is null or old_id is distinct from new_id) then
    delete from private.record_translations
    where source_table = source and source_id = old_id;
  end if;
  if new_row is null then
    return null;
  end if;
  for i in 1 .. TG_NARGS - 1 loop
    column_name := TG_ARGV[i];
    value := new_row -> column_name;
    if value is null or value = 'null'::jsonb
      or (pg_catalog.jsonb_typeof(value) = 'string' and pg_catalog.btrim(value #>> '{}') = '') then
      delete from private.record_translations
      where source_table = source and source_id = new_id
        and field = pg_catalog.left(column_name, -3) and language = 'es';
    else
      insert into private.record_translations (source_table, source_id, field, language, value)
      values (source, new_id, pg_catalog.left(column_name, -3), 'es', value)
      on conflict (source_table, source_id, field, language) do update set value = excluded.value
      where private.record_translations.value is distinct from excluded.value;
    end if;
  end loop;
  return null;
end;
$function$;

revoke all on function private.sync_record_translations() from public, anon, authenticated, service_role;


-- One AFTER trigger per source table keeps the rows equal to its `_es` columns.

create trigger chapter_task_template_catalog_sync_record_translations
  after insert or update or delete on private.chapter_task_template_catalog
  for each row execute function private.sync_record_translations('template_key', 'description_es', 'label_es');

create trigger chapter_task_template_checklist_items_sync_record_translations
  after insert or update or delete on private.chapter_task_template_checklist_items
  for each row execute function private.sync_record_translations('template_key,position', 'label_es');

create trigger chapter_task_template_fields_sync_record_translations
  after insert or update or delete on private.chapter_task_template_fields
  for each row execute function private.sync_record_translations('template_key,field_key', 'help_es', 'label_es');

create trigger chapter_task_template_flow_steps_sync_record_translations
  after insert or update or delete on private.chapter_task_template_flow_steps
  for each row execute function private.sync_record_translations('template_key,step_key', 'label_es');

create trigger free_cosmetic_catalog_sync_record_translations
  after insert or update or delete on private.free_cosmetic_catalog
  for each row execute function private.sync_record_translations('key', 'label_es');

create trigger organization_platform_announcements_sync_record_translations
  after insert or update or delete on private.organization_platform_announcements
  for each row execute function private.sync_record_translations('id', 'body_es', 'title_es');

create trigger platform_announcements_sync_record_translations
  after insert or update or delete on private.platform_announcements
  for each row execute function private.sync_record_translations('id', 'body_es', 'title_es');

create trigger chapter_spaces_sync_record_translations
  after insert or update or delete on public.chapter_spaces
  for each row execute function private.sync_record_translations('id', 'description_es', 'name_es');

create trigger chapter_thread_posts_sync_record_translations
  after insert or update or delete on public.chapter_thread_posts
  for each row execute function private.sync_record_translations('id', 'body_es');

create trigger form_templates_sync_record_translations
  after insert or update or delete on public.form_templates
  for each row execute function private.sync_record_translations('key,version', 'blurb_es', 'label_es');

create trigger member_ballot_options_sync_record_translations
  after insert or update or delete on public.member_ballot_options
  for each row execute function private.sync_record_translations('id', 'label_es');

create trigger member_ballots_sync_record_translations
  after insert or update or delete on public.member_ballots
  for each row execute function private.sync_record_translations('id', 'body_es', 'title_es');

create trigger member_experimental_content_sync_record_translations
  after insert or update or delete on public.member_experimental_content
  for each row execute function private.sync_record_translations('id', 'prompts_es', 'summary_es', 'title_es');

create trigger member_reward_grants_sync_record_translations
  after insert or update or delete on public.member_reward_grants
  for each row execute function private.sync_record_translations('id', 'item_label_es');

create trigger member_reward_items_sync_record_translations
  after insert or update or delete on public.member_reward_items
  for each row execute function private.sync_record_translations('catalog_id', 'label_es');

create trigger member_rights_lessons_sync_record_translations
  after insert or update or delete on public.member_rights_lessons
  for each row execute function private.sync_record_translations('id', 'description_es', 'script_es', 'steps_es', 'title_es');

create trigger member_survey_options_sync_record_translations
  after insert or update or delete on public.member_survey_options
  for each row execute function private.sync_record_translations('id', 'label_es');

create trigger member_surveys_sync_record_translations
  after insert or update or delete on public.member_surveys
  for each row execute function private.sync_record_translations('id', 'body_es', 'title_es');

create trigger organization_case_types_sync_record_translations
  after insert or update or delete on public.organization_case_types
  for each row execute function private.sync_record_translations('organization_id,type_key', 'label_es');

create trigger public_chapter_pages_sync_record_translations
  after insert or update or delete on public.public_chapter_pages
  for each row execute function private.sync_record_translations('organization_id,chapter_code,section_slug,slug', 'body_es', 'title_es');

create trigger public_chapter_sections_sync_record_translations
  after insert or update or delete on public.public_chapter_sections
  for each row execute function private.sync_record_translations('organization_id,chapter_code,slug', 'body_es', 'title_es');

create trigger public_site_records_sync_record_translations
  after insert or update or delete on public.public_site_records
  for each row execute function private.sync_record_translations('id', 'body_es', 'location_es', 'region_es', 'title_es');

-- The account lifecycle review records these 22 triggers as reviewed (and the
-- registry's message lifecycle lock above): each sync trigger
-- writes only private.record_translations, never a source or account row,
-- and so does the one function they run.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'function' and s.schema_name = 'private' and s.object_name = 'sync_record_translations()')
   or (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'languages' and s.object_name = 'message_lifecycle_statement')
   or (s.kind = 'trigger' and (s.schema_name, s.table_name, s.object_name) in (
  ('private', 'chapter_task_template_catalog', 'chapter_task_template_catalog_sync_record_translations'),
  ('private', 'chapter_task_template_checklist_items', 'chapter_task_template_checklist_items_sync_record_translations'),
  ('private', 'chapter_task_template_fields', 'chapter_task_template_fields_sync_record_translations'),
  ('private', 'chapter_task_template_flow_steps', 'chapter_task_template_flow_steps_sync_record_translations'),
  ('private', 'free_cosmetic_catalog', 'free_cosmetic_catalog_sync_record_translations'),
  ('private', 'organization_platform_announcements', 'organization_platform_announcements_sync_record_translations'),
  ('private', 'platform_announcements', 'platform_announcements_sync_record_translations'),
  ('public', 'chapter_spaces', 'chapter_spaces_sync_record_translations'),
  ('public', 'chapter_thread_posts', 'chapter_thread_posts_sync_record_translations'),
  ('public', 'form_templates', 'form_templates_sync_record_translations'),
  ('public', 'member_ballot_options', 'member_ballot_options_sync_record_translations'),
  ('public', 'member_ballots', 'member_ballots_sync_record_translations'),
  ('public', 'member_experimental_content', 'member_experimental_content_sync_record_translations'),
  ('public', 'member_reward_grants', 'member_reward_grants_sync_record_translations'),
  ('public', 'member_reward_items', 'member_reward_items_sync_record_translations'),
  ('public', 'member_rights_lessons', 'member_rights_lessons_sync_record_translations'),
  ('public', 'member_survey_options', 'member_survey_options_sync_record_translations'),
  ('public', 'member_surveys', 'member_surveys_sync_record_translations'),
  ('public', 'organization_case_types', 'organization_case_types_sync_record_translations'),
  ('public', 'public_chapter_pages', 'public_chapter_pages_sync_record_translations'),
  ('public', 'public_chapter_sections', 'public_chapter_sections_sync_record_translations'),
  ('public', 'public_site_records', 'public_site_records_sync_record_translations')
));

-- The backfill: inserts only. No existing source row is updated (ledger 1141).

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.chapter_task_template_catalog', source.template_key::text, 'description', 'es', pg_catalog.to_jsonb(source.description_es)
from private.chapter_task_template_catalog source
where pg_catalog.to_jsonb(source.description_es) is not null
  and pg_catalog.to_jsonb(source.description_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.description_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.description_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.chapter_task_template_catalog', source.template_key::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from private.chapter_task_template_catalog source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.chapter_task_template_checklist_items', pg_catalog.jsonb_build_array(source.template_key, source.position)::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from private.chapter_task_template_checklist_items source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.chapter_task_template_fields', pg_catalog.jsonb_build_array(source.template_key, source.field_key)::text, 'help', 'es', pg_catalog.to_jsonb(source.help_es)
from private.chapter_task_template_fields source
where pg_catalog.to_jsonb(source.help_es) is not null
  and pg_catalog.to_jsonb(source.help_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.help_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.help_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.chapter_task_template_fields', pg_catalog.jsonb_build_array(source.template_key, source.field_key)::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from private.chapter_task_template_fields source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.chapter_task_template_flow_steps', pg_catalog.jsonb_build_array(source.template_key, source.step_key)::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from private.chapter_task_template_flow_steps source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.free_cosmetic_catalog', source.key::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from private.free_cosmetic_catalog source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.organization_platform_announcements', source.id::text, 'body', 'es', pg_catalog.to_jsonb(source.body_es)
from private.organization_platform_announcements source
where pg_catalog.to_jsonb(source.body_es) is not null
  and pg_catalog.to_jsonb(source.body_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.body_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.body_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.organization_platform_announcements', source.id::text, 'title', 'es', pg_catalog.to_jsonb(source.title_es)
from private.organization_platform_announcements source
where pg_catalog.to_jsonb(source.title_es) is not null
  and pg_catalog.to_jsonb(source.title_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.title_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.title_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.platform_announcements', source.id::text, 'body', 'es', pg_catalog.to_jsonb(source.body_es)
from private.platform_announcements source
where pg_catalog.to_jsonb(source.body_es) is not null
  and pg_catalog.to_jsonb(source.body_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.body_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.body_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'private.platform_announcements', source.id::text, 'title', 'es', pg_catalog.to_jsonb(source.title_es)
from private.platform_announcements source
where pg_catalog.to_jsonb(source.title_es) is not null
  and pg_catalog.to_jsonb(source.title_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.title_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.title_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.chapter_spaces', source.id::text, 'description', 'es', pg_catalog.to_jsonb(source.description_es)
from public.chapter_spaces source
where pg_catalog.to_jsonb(source.description_es) is not null
  and pg_catalog.to_jsonb(source.description_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.description_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.description_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.chapter_spaces', source.id::text, 'name', 'es', pg_catalog.to_jsonb(source.name_es)
from public.chapter_spaces source
where pg_catalog.to_jsonb(source.name_es) is not null
  and pg_catalog.to_jsonb(source.name_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.name_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.name_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.chapter_thread_posts', source.id::text, 'body', 'es', pg_catalog.to_jsonb(source.body_es)
from public.chapter_thread_posts source
where pg_catalog.to_jsonb(source.body_es) is not null
  and pg_catalog.to_jsonb(source.body_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.body_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.body_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.form_templates', pg_catalog.jsonb_build_array(source.key, source.version)::text, 'blurb', 'es', pg_catalog.to_jsonb(source.blurb_es)
from public.form_templates source
where pg_catalog.to_jsonb(source.blurb_es) is not null
  and pg_catalog.to_jsonb(source.blurb_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.blurb_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.blurb_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.form_templates', pg_catalog.jsonb_build_array(source.key, source.version)::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from public.form_templates source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_ballot_options', source.id::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from public.member_ballot_options source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_ballots', source.id::text, 'body', 'es', pg_catalog.to_jsonb(source.body_es)
from public.member_ballots source
where pg_catalog.to_jsonb(source.body_es) is not null
  and pg_catalog.to_jsonb(source.body_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.body_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.body_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_ballots', source.id::text, 'title', 'es', pg_catalog.to_jsonb(source.title_es)
from public.member_ballots source
where pg_catalog.to_jsonb(source.title_es) is not null
  and pg_catalog.to_jsonb(source.title_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.title_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.title_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_experimental_content', source.id::text, 'prompts', 'es', pg_catalog.to_jsonb(source.prompts_es)
from public.member_experimental_content source
where pg_catalog.to_jsonb(source.prompts_es) is not null
  and pg_catalog.to_jsonb(source.prompts_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.prompts_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.prompts_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_experimental_content', source.id::text, 'summary', 'es', pg_catalog.to_jsonb(source.summary_es)
from public.member_experimental_content source
where pg_catalog.to_jsonb(source.summary_es) is not null
  and pg_catalog.to_jsonb(source.summary_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.summary_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.summary_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_experimental_content', source.id::text, 'title', 'es', pg_catalog.to_jsonb(source.title_es)
from public.member_experimental_content source
where pg_catalog.to_jsonb(source.title_es) is not null
  and pg_catalog.to_jsonb(source.title_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.title_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.title_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_reward_grants', source.id::text, 'item_label', 'es', pg_catalog.to_jsonb(source.item_label_es)
from public.member_reward_grants source
where pg_catalog.to_jsonb(source.item_label_es) is not null
  and pg_catalog.to_jsonb(source.item_label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.item_label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.item_label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_reward_items', source.catalog_id::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from public.member_reward_items source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_rights_lessons', source.id::text, 'description', 'es', pg_catalog.to_jsonb(source.description_es)
from public.member_rights_lessons source
where pg_catalog.to_jsonb(source.description_es) is not null
  and pg_catalog.to_jsonb(source.description_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.description_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.description_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_rights_lessons', source.id::text, 'script', 'es', pg_catalog.to_jsonb(source.script_es)
from public.member_rights_lessons source
where pg_catalog.to_jsonb(source.script_es) is not null
  and pg_catalog.to_jsonb(source.script_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.script_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.script_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_rights_lessons', source.id::text, 'steps', 'es', pg_catalog.to_jsonb(source.steps_es)
from public.member_rights_lessons source
where pg_catalog.to_jsonb(source.steps_es) is not null
  and pg_catalog.to_jsonb(source.steps_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.steps_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.steps_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_rights_lessons', source.id::text, 'title', 'es', pg_catalog.to_jsonb(source.title_es)
from public.member_rights_lessons source
where pg_catalog.to_jsonb(source.title_es) is not null
  and pg_catalog.to_jsonb(source.title_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.title_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.title_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_survey_options', source.id::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from public.member_survey_options source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_surveys', source.id::text, 'body', 'es', pg_catalog.to_jsonb(source.body_es)
from public.member_surveys source
where pg_catalog.to_jsonb(source.body_es) is not null
  and pg_catalog.to_jsonb(source.body_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.body_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.body_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.member_surveys', source.id::text, 'title', 'es', pg_catalog.to_jsonb(source.title_es)
from public.member_surveys source
where pg_catalog.to_jsonb(source.title_es) is not null
  and pg_catalog.to_jsonb(source.title_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.title_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.title_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.organization_case_types', pg_catalog.jsonb_build_array(source.organization_id, source.type_key)::text, 'label', 'es', pg_catalog.to_jsonb(source.label_es)
from public.organization_case_types source
where pg_catalog.to_jsonb(source.label_es) is not null
  and pg_catalog.to_jsonb(source.label_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.label_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.label_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_chapter_pages', pg_catalog.jsonb_build_array(source.organization_id, source.chapter_code, source.section_slug, source.slug)::text, 'body', 'es', pg_catalog.to_jsonb(source.body_es)
from public.public_chapter_pages source
where pg_catalog.to_jsonb(source.body_es) is not null
  and pg_catalog.to_jsonb(source.body_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.body_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.body_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_chapter_pages', pg_catalog.jsonb_build_array(source.organization_id, source.chapter_code, source.section_slug, source.slug)::text, 'title', 'es', pg_catalog.to_jsonb(source.title_es)
from public.public_chapter_pages source
where pg_catalog.to_jsonb(source.title_es) is not null
  and pg_catalog.to_jsonb(source.title_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.title_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.title_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_chapter_sections', pg_catalog.jsonb_build_array(source.organization_id, source.chapter_code, source.slug)::text, 'body', 'es', pg_catalog.to_jsonb(source.body_es)
from public.public_chapter_sections source
where pg_catalog.to_jsonb(source.body_es) is not null
  and pg_catalog.to_jsonb(source.body_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.body_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.body_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_chapter_sections', pg_catalog.jsonb_build_array(source.organization_id, source.chapter_code, source.slug)::text, 'title', 'es', pg_catalog.to_jsonb(source.title_es)
from public.public_chapter_sections source
where pg_catalog.to_jsonb(source.title_es) is not null
  and pg_catalog.to_jsonb(source.title_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.title_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.title_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_site_records', source.id::text, 'body', 'es', pg_catalog.to_jsonb(source.body_es)
from public.public_site_records source
where pg_catalog.to_jsonb(source.body_es) is not null
  and pg_catalog.to_jsonb(source.body_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.body_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.body_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_site_records', source.id::text, 'location', 'es', pg_catalog.to_jsonb(source.location_es)
from public.public_site_records source
where pg_catalog.to_jsonb(source.location_es) is not null
  and pg_catalog.to_jsonb(source.location_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.location_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.location_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_site_records', source.id::text, 'region', 'es', pg_catalog.to_jsonb(source.region_es)
from public.public_site_records source
where pg_catalog.to_jsonb(source.region_es) is not null
  and pg_catalog.to_jsonb(source.region_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.region_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.region_es) #>> '{}') = '');

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_site_records', source.id::text, 'title', 'es', pg_catalog.to_jsonb(source.title_es)
from public.public_site_records source
where pg_catalog.to_jsonb(source.title_es) is not null
  and pg_catalog.to_jsonb(source.title_es) <> 'null'::jsonb
  and not (pg_catalog.jsonb_typeof(pg_catalog.to_jsonb(source.title_es)) = 'string'
           and pg_catalog.btrim(pg_catalog.to_jsonb(source.title_es) #>> '{}') = '');


-- 2. Column checks become foreign keys to the registry -----------------------

-- Last in the transaction: dropping each check takes ACCESS EXCLUSIVE on its
-- table until COMMIT, so the 17 tables are held only for these statements
-- (about 50 ms on a SAMPLE-sized copy). Each foreign key is added NOT VALID
-- and then validated: no row is written, only read once.

alter table private.account_notice_mail
  drop constraint account_notice_mail_lang_check,
  add constraint account_notice_mail_lang_language_fkey
    foreign key (lang) references private.languages (code) not valid;

alter table private.chapter_partner_invitation_requests
  drop constraint chapter_partner_invitation_requests_locale_check,
  add constraint chapter_partner_invitation_requests_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table private.intake_topic_send_recipients
  drop constraint intake_topic_send_recipients_locale_check,
  add constraint intake_topic_send_recipients_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table private.notification_copy
  drop constraint notification_copy_lang_check,
  add constraint notification_copy_lang_language_fkey
    foreign key (lang) references private.languages (code) not valid;

alter table private.organization_claims
  drop constraint organization_claims_locale_check,
  add constraint organization_claims_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table private.public_interest_stop_confirmations
  drop constraint public_interest_stop_confirmations_locale_check,
  add constraint public_interest_stop_confirmations_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table private.public_interest_suppressions
  drop constraint public_interest_suppressions_locale_check,
  add constraint public_interest_suppressions_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table public.engagement_delivery_outbox
  drop constraint engagement_delivery_outbox_locale_check,
  add constraint engagement_delivery_outbox_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table public.member_broadcasts
  drop constraint member_broadcasts_locale_check,
  add constraint member_broadcasts_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table public.member_invitations
  drop constraint member_invitations_locale_check,
  add constraint member_invitations_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table public.member_profiles
  drop constraint member_profiles_language_check,
  add constraint member_profiles_language_language_fkey
    foreign key (language) references private.languages (code) not valid;

alter table public.organization_member_operational_profiles
  drop constraint organization_member_operational_profil_preferred_language_check,
  add constraint organization_member_operational_profiles_language_fkey
    foreign key (preferred_language) references private.languages (code) not valid;

alter table public.organization_surveys
  drop constraint organization_surveys_authored_language_check,
  add constraint organization_surveys_authored_language_language_fkey
    foreign key (authored_language) references private.languages (code) not valid;

alter table public.organization_welcome_campaign_steps
  drop constraint organization_welcome_campaign_steps_locale_check,
  add constraint organization_welcome_campaign_steps_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table public.public_event_rsvps
  drop constraint public_event_rsvps_locale_check,
  add constraint public_event_rsvps_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table public.public_interest_submissions
  drop constraint public_interest_submissions_locale_check,
  add constraint public_interest_submissions_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table public.scim_users
  drop constraint scim_users_locale,
  add constraint scim_users_locale_language_fkey
    foreign key (locale) references private.languages (code) not valid;

alter table private.account_notice_mail validate constraint account_notice_mail_lang_language_fkey;
alter table private.chapter_partner_invitation_requests validate constraint chapter_partner_invitation_requests_locale_language_fkey;
alter table private.intake_topic_send_recipients validate constraint intake_topic_send_recipients_locale_language_fkey;
alter table private.notification_copy validate constraint notification_copy_lang_language_fkey;
alter table private.organization_claims validate constraint organization_claims_locale_language_fkey;
alter table private.public_interest_stop_confirmations validate constraint public_interest_stop_confirmations_locale_language_fkey;
alter table private.public_interest_suppressions validate constraint public_interest_suppressions_locale_language_fkey;
alter table public.engagement_delivery_outbox validate constraint engagement_delivery_outbox_locale_language_fkey;
alter table public.member_broadcasts validate constraint member_broadcasts_locale_language_fkey;
alter table public.member_invitations validate constraint member_invitations_locale_language_fkey;
alter table public.member_profiles validate constraint member_profiles_language_language_fkey;
alter table public.organization_member_operational_profiles validate constraint organization_member_operational_profiles_language_fkey;
alter table public.organization_surveys validate constraint organization_surveys_authored_language_language_fkey;
alter table public.organization_welcome_campaign_steps validate constraint organization_welcome_campaign_steps_locale_language_fkey;
alter table public.public_event_rsvps validate constraint public_event_rsvps_locale_language_fkey;
alter table public.public_interest_submissions validate constraint public_interest_submissions_locale_language_fkey;
alter table public.scim_users validate constraint scim_users_locale_language_fkey;


commit;
