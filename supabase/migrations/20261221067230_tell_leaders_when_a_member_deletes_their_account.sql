-- REQ-UNIONGROUND-TELL-LEADERS-WHEN-A-MEMBER-DELETES-THEIR-ACCOUNT-20261224
-- (#15744; project decision): when a member deletes their account,
-- their Steward and the leaders of their chapter get one notice with the name.
--
-- When: in the transaction that deletes the account, from the trigger that
-- already runs there. A deletion that fails or is repeated leaves no notice.
-- Only a deletion the person asked for themselves, on a screen that told them
-- (leaders_notice_shown): an account an operator or a clean-up removes, and one
-- deleted from an app without that sentence, tells nobody.
--
-- Who: the assigned Steward, the Stewards of the person's unit or committee, and
-- the President, Coordinator, Admin, Secretary-Treasurer and roster officer, each
-- as an active member of a chapter the person belonged to, and only somebody who
-- could already see the person. One notice each. Never an Advisor, a leader of
-- another chapter or organization, or an ordinary member.
--
-- What: the name, that they deleted the account, the date, and that they are not
-- in the member list any more. The notice opens nothing. After 30 days the daily
-- job of #15601 puts "A member deleted their account" in its place.
--
-- The switch is held from here on (release_at infinity) and no organization can
-- change it: it is released when the deletion screen and the privacy text both
-- say it (the operator runbook).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessors$
declare
  pin record;
begin
  for pin in select * from (values
    ('private.clear_deleted_account_notice_names(uuid,integer)', 'c4cf81c2f5efb285b2c14a08c32dd1c7'),
    ('private.clear_deleted_account_identity_before_delete()', 'f80c7318e091e8bd17c90e8b5d57e848'),
    ('private.general_notice_outbound_topic(text)', '7c1f01e147831c87c07d50e69e247996')
  ) as installed(signature, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'unreviewed predecessor: %', pin.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

-- Both tables together in short tries, before the first change, so the file never
-- holds one while it waits long for the other. A try waits at most 0.1 seconds for
-- each, then lets go of both. After eight seconds the file gives up with a code of
-- its own: nothing is changed then, and it can be applied again. The case lock is
-- left out on purpose: nothing here needs it, and a save gives up after 3 seconds.
do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  loop
    begin
      lock table private.member_account_deletions, private.member_notification_named_accounts in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available or deadlock_detected then
      if pg_catalog.clock_timestamp() >= give_up then
        raise exception 'the tables stayed busy for 8 seconds; nothing was changed, apply the file again' using errcode = 'UGLK1';
      end if;
    end;
    perform pg_catalog.pg_sleep(0.02 + 0.08 * pg_catalog.random());
  end loop;
end;
$lock$;

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.notifications.member_account_deleted', 'boolean', 'Tell leaders when a member deletes their account',
   'When a member deletes their account, their Steward and the leaders of their chapter who could see them in the member list get one notice with the name and the date.',
   'true', null, null, null, 2690, 'notifications', false, false, 'infinity');

alter table private.member_account_deletions
  add column leaders_notice_shown boolean not null default false;
comment on column private.member_account_deletions.leaders_notice_shown is
  '#15744: the screen this person confirmed on said that their Steward and their chapter''s leaders will be told. Without it nobody is told.';

alter table private.member_notification_named_accounts
  add column keep_until timestamptz;
comment on column private.member_notification_named_accounts.keep_until is
  '#15744: the notification keeps the name until then although the account is gone; the daily job takes it out after. Null: the name goes with the account.';

insert into private.notification_copy (key, lang, title, body) values
  ('chapter.member_account_deleted', 'en', '{name} deleted their account',
   'They deleted their Union Ground account on {date} and are no longer in the member list.'),
  ('chapter.member_account_deleted', 'es', '{name} eliminó su cuenta',
   'Eliminó su cuenta de Union Ground el {date} y ya no aparece en la lista de miembros.'),
  ('chapter.member_account_deleted.nameless', 'en', 'A member deleted their account',
   'They deleted their Union Ground account on {date} and are no longer in the member list.'),
  ('chapter.member_account_deleted.nameless', 'es', 'Un miembro eliminó su cuenta',
   'Eliminó su cuenta de Union Ground el {date} y ya no aparece en la lista de miembros.');

create function public.mark_member_account_deletion_notice_shown(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  updated_count integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
  -- Never waits for a claim of the same request, which holds the row first and
  -- the graph lock second.
  update private.member_account_deletions
     set leaders_notice_shown = true
   where id in (select open_request.id from private.member_account_deletions open_request
     where open_request.id = p_request_id
       and open_request.status in ('authorized', 'processing')
       and open_request.auth_deleted_at is null
     for update skip locked);
  get diagnostics updated_count = row_count;
  return pg_catalog.jsonb_build_object('marked', updated_count > 0);
end;
$function$;
revoke all on function public.mark_member_account_deletion_notice_shown(uuid) from public, anon, authenticated, service_role;
grant execute on function public.mark_member_account_deletion_notice_shown(uuid) to service_role;
comment on function public.mark_member_account_deletion_notice_shown(uuid) is
  '#15744: records that the person was told their Steward and chapter leaders will learn of the deletion. Service role only; it needs a request that is still open.';

-- Returns how many people were told. Runs before the account's rows go.
create function private.tell_leaders_of_account_deletion(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  person_name text;
  leader record;
  words record;
  notice_id uuid;
  told integer;
begin
  perform private.lock_case_graph(array[p_user_id], array[]::uuid[]);
  told := 0;
  -- A request whose deletion failed without an answer stays 'processing'. After
  -- 10 minutes the next try counts it as failed, and so does this: the account may
  -- still go much later, by somebody else's hand.
  if not exists (
    select 1 from private.member_account_deletions request
    where request.status = 'processing' and request.auth_deleted_at is null and request.leaders_notice_shown
      and request.claimed_at >= pg_catalog.now() - interval '10 minutes'
  ) then
    return 0;
  end if;
  if not exists (
    select 1 from private.member_account_deletions request
    where request.status = 'processing' and request.auth_deleted_at is null and request.leaders_notice_shown
      and request.claimed_at >= pg_catalog.now() - interval '10 minutes'
      and request.subject_hash = private.member_lifecycle_subject_hash(p_user_id)
  ) then
    return 0;
  end if;
  -- A person's right to delete the account comes first: if the notice cannot be
  -- written, nobody is told and the deletion goes on.
  begin
  select nullif(pg_catalog.btrim(profile.full_name), '') into person_name
  from public.member_profiles profile where profile.id = p_user_id;

  for leader in
    with place as materialized (
      -- The chapters the person belongs to now.
      select chapter.id as chapter_id, chapter.organization_id
      from public.member_chapter_memberships membership
      join public.chapters chapter on chapter.id = membership.chapter_id
      join public.organizations organization on organization.id = chapter.organization_id and organization.status = 'active'
      join public.organization_memberships belongs on belongs.organization_id = chapter.organization_id
        and belongs.user_id = membership.user_id and belongs.status = 'active'
      where membership.user_id = p_user_id and membership.status = 'active'
        and private.organization_feature_enabled(chapter.organization_id, 'features.notifications.member_account_deleted')
    ), holder as (
      select relation.steward_user_id as user_id, place.chapter_id, 'steward'::text as role, true as assigned
      from place join public.member_steward_relationships relation
        on relation.organization_id = place.organization_id and relation.chapter_id = place.chapter_id
        and relation.member_user_id = p_user_id
      union
      select held.user_id, place.chapter_id, held.role, false
      from place join private.effective_chapter_roles held on held.chapter_id = place.chapter_id
      where held.role in ('steward', 'vp', 'coordinator', 'admin', 'roster')
        and not private.chapter_role_scope_expired(held.user_id, held.chapter_id, held.role)
      union
      select held.user_id, place.chapter_id, held.role, false
      from place join public.organization_role_grants held on held.organization_id = place.organization_id
      where held.role in ('steward', 'vp', 'coordinator', 'admin')
    ), reader as (
      select holder.user_id, holder.chapter_id
      from holder
      join place on place.chapter_id = holder.chapter_id
      where private.actor_role_covers_member(holder.user_id, holder.chapter_id, holder.role, p_user_id)
        -- A Steward of the whole chapter is not this person's Steward unless assigned.
        and (holder.role <> 'steward' or holder.assigned or exists (
          select 1 from private.steward_assignment_scopes(holder.user_id, holder.chapter_id) scope
          where scope.role = 'steward' and not scope.legacy_chapter_coverage))
        and (holder.role <> 'roster' or private.organization_feature_enabled(place.organization_id, 'features.member_invitations.roster_office'))
      union
      -- The Secretary-Treasurer reads the chapter's member list (#14657).
      select office.user_id, place.chapter_id
      from place join public.member_chapter_memberships office on office.chapter_id = place.chapter_id
      where office.budget_office = 'secretary_treasurer'
        and (not private.staff_mfa_required(place.organization_id) or private.has_second_factor(office.user_id))
    )
    select distinct on (reader.user_id) reader.user_id, reader.chapter_id, place.organization_id, coalesce(profile.language, 'en') as lang
    from reader
    join place on place.chapter_id = reader.chapter_id
    -- Still in the chapter and the organization themselves.
    join public.member_chapter_memberships present on present.user_id = reader.user_id
      and present.chapter_id = reader.chapter_id and present.status = 'active'
    join public.organization_memberships belongs on belongs.user_id = reader.user_id
      and belongs.organization_id = place.organization_id and belongs.status = 'active'
    join public.member_profiles profile on profile.id = reader.user_id
    where reader.user_id <> p_user_id
    order by reader.user_id, reader.chapter_id
  loop
    select pg_catalog.replace(named.title, '{name}', coalesce(person_name, '')) as title, nameless.title as nameless_title,
      pg_catalog.replace(named.body, '{date}', private.contract_notice_date(private.chapter_local_day(leader.chapter_id), named.lang)) as body
      into strict words
    from private.notification_copy named
    join private.notification_copy nameless on nameless.key = 'chapter.member_account_deleted.nameless' and nameless.lang = named.lang
    where named.key = 'chapter.member_account_deleted' and named.lang = case when leader.lang = 'es' then 'es' else 'en' end;
    insert into public.member_notifications (user_id, title, body, kind, copy_key, organization_id)
    values (leader.user_id, case when person_name is null then words.nameless_title else words.title end, words.body,
      'general', 'chapter.member_account_deleted', leader.organization_id)
    returning id into notice_id;
    if person_name is not null then
      -- The daily job takes the name out the night after this: never later than
      -- the 30 days the privacy text names.
      insert into private.member_notification_named_accounts (notification_id, account_id, title, body, keep_until)
      values (notice_id, p_user_id, words.nameless_title, words.body, pg_catalog.now() + interval '29 days');
    end if;
    told := told + 1;
  end loop;
  exception when others then
    raise warning 'account deletion notice not written: %', sqlstate;
    return 0;
  end;
  return told;
end;
$function$;
revoke all on function private.tell_leaders_of_account_deletion(uuid) from public, anon, authenticated, service_role;
comment on function private.tell_leaders_of_account_deletion(uuid) is
  '#15744: one notice with the name to the Steward and the chapter leaders who could see a member who deletes their own account. Called in the deletion''s transaction. No API role may execute it.';

create or replace function private.clear_deleted_account_notice_names(p_account_id uuid, p_limit integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  due uuid[];
begin
  if p_limit is null or p_limit not between 1 and 20000 then
    raise exception 'invalid notification limit' using errcode = '22023';
  end if;
  perform private.lock_case_graph(array[p_account_id], array[]::uuid[]);
  if p_account_id is not null then
    select pg_catalog.array_agg(picked.notification_id) into due from (
      select s.notification_id from private.member_notification_named_accounts s
      where s.account_id = p_account_id and (s.keep_until is null or s.keep_until <= pg_catalog.now()) limit p_limit) picked;
  else
    select pg_catalog.array_agg(picked.notification_id) into due from (
      select s.notification_id from private.member_notification_named_accounts s
      where (s.keep_until is null or s.keep_until <= pg_catalog.now())
        and not exists (select 1 from auth.users u where u.id = s.account_id) limit p_limit) picked;
  end if;
  if due is null then return 0; end if;
  update public.member_notifications n
  set title = s.title, body = s.body
  from private.member_notification_named_accounts s
  where s.notification_id = any(due) and n.id = s.notification_id;
  delete from private.member_notification_named_accounts s where s.notification_id = any(due);
  return pg_catalog.cardinality(due);
end;
$function$;
revoke all on function private.clear_deleted_account_notice_names(uuid, integer) from public, anon, authenticated, service_role;

create or replace function private.clear_deleted_account_identity_before_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  addresses text[];
begin
  perform private.lock_case_graph(array[old.id], array[]::uuid[]);
  -- An account being set up for an invitation is removed when that fails; the
  -- invitation is still open and keeps what it was sent with.
  if coalesce(old.raw_app_meta_data ->> 'union_ground_provisioning', '') = 'pending'
    and not exists (select 1 from public.member_invitations i where i.auth_user_id = old.id and i.status = 'accepted') then
    return old;
  end if;
  -- The address now, and the one each invitation bound to the account went to: a
  -- person may have changed it since, also when the last step of accepting never
  -- finished (#15627).
  select coalesce(pg_catalog.array_agg(distinct known.address), array[]::text[]) into addresses
  from (
    select pg_catalog.lower(pg_catalog.btrim(old.email::text)) as address
    union all
    select i.normalized_email from public.member_invitations i
    where i.auth_user_id = old.id
  ) known
  where known.address <> '' and not exists (
    select 1 from auth.users other
    where other.id <> old.id and pg_catalog.lower(pg_catalog.btrim(other.email::text)) = known.address
  );
  perform private.clear_deleted_account_identity(array[old.id], addresses, 'infinity'::timestamptz);
  -- #15744: after the older notices lost the name, so this one keeps it.
  perform private.tell_leaders_of_account_deletion(old.id);
  return old;
end;
$function$;
revoke all on function private.clear_deleted_account_identity_before_delete() from public, anon, authenticated, service_role;

create or replace function private.general_notice_outbound_topic(p_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_key
    when 'governance.leadership_claim.submitted' then 'deadlines'
    when 'member_support.steward_changed' then 'cases'
    when 'member_qa.official_reply' then 'messages'
    when 'digital_action.published' then 'events'
    when 'workflow.reminder.task' then 'tasks'
    when 'workflow.reminder.event' then 'events'
    when 'bid.results.posted' then 'deadlines'
    when 'bid.results.corrected' then 'deadlines'
    when 'contract.expiry.180' then 'deadlines'
    when 'contract.expiry.60' then 'deadlines'
    when 'chapter.member_account_deleted' then 'cases'
  end;
$function$;
revoke all on function private.general_notice_outbound_topic(text) from public, anon, authenticated, service_role;

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private'
  and s.object_name like any (array['clear\_deleted\_account\_identity\_before\_delete(%', 'clear\_deleted\_account\_notice\_names(%', 'tell\_leaders\_of\_account\_deletion(%', 'contract\_notice\_date(%', 'general\_notice\_outbound\_topic(%'])
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
