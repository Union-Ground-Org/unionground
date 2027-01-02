-- Shared demo personal data practice refusal.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if to_regprocedure('private.is_shared_demo_persona_user(uuid)') is null then
    raise exception 'shared demo persona predicate is missing' using errcode = '55000';
  end if;
  if to_regclass('public.member_profiles') is null
     or to_regclass('public.member_profile_details') is null
     or to_regclass('public.member_reward_grants') is null
     or to_regclass('public.member_push_subscriptions') is null
     or to_regclass('public.member_native_push_installations') is null
     or to_regclass('public.member_calendar_feed_tokens') is null
     or to_regclass('private.member_sms_preferences') is null
     or to_regclass('private.member_native_push_registration_limits') is null then
    raise exception 'shared demo personal-data tables are missing' using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function private.guard_shared_demo_personal_data_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  target_user uuid;
  shared_target boolean;
begin
  if coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'member_profiles' then
    target_user := case when tg_op = 'DELETE' then old.id else new.id end;
  else
    target_user := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  end if;
  shared_target := private.is_shared_demo_persona_user(target_user);

  if not shared_target then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- Shared personas may still change ordinary notification settings. Only
  -- the name fields are personal data in this table's scope.
  if tg_table_name = 'member_profiles' then
    if tg_op = 'UPDATE'
       and (new.first_name is distinct from old.first_name
         or new.full_name is distinct from old.full_name
         or new.initials is distinct from old.initials) then
      raise exception 'shared demo profile names are practice only'
        using errcode = '42501', hint = 'shared-demo-practice-only';
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'member_reward_grants' then
    -- Claiming a shippable reward first creates the grant, then fills its
    -- address. Let the address-less grant exist only long enough for that
    -- second statement to be refused and roll the whole transaction back.
    if tg_op = 'INSERT' and new.shipping_address is null then
      return new;
    end if;
    if tg_op = 'UPDATE' and new.shipping_address is not distinct from old.shipping_address then
      return new;
    end if;
  end if;

  raise exception 'shared demo personal data writes are practice only'
    using errcode = '42501', hint = 'shared-demo-practice-only';
end;
$function$;

revoke all on function private.guard_shared_demo_personal_data_write()
  from public, anon, authenticated, service_role;
comment on function private.guard_shared_demo_personal_data_write() is
  'Refuses shared SAMPLE persona writes to personal profile details, names, shipping addresses, SMS preferences, web/native push registrations and calendar feed tokens; operator maintenance is the seed and scrub escape hatch.';

drop trigger if exists guard_shared_demo_personal_data_write on public.member_profiles;
create trigger guard_shared_demo_personal_data_write
before update on public.member_profiles
for each row execute function private.guard_shared_demo_personal_data_write();

drop trigger if exists guard_shared_demo_personal_data_write on public.member_profile_details;
create trigger guard_shared_demo_personal_data_write
before insert or update or delete on public.member_profile_details
for each row execute function private.guard_shared_demo_personal_data_write();

drop trigger if exists guard_shared_demo_personal_data_write on public.member_reward_grants;
create trigger guard_shared_demo_personal_data_write
before insert or update or delete on public.member_reward_grants
for each row execute function private.guard_shared_demo_personal_data_write();

drop trigger if exists guard_shared_demo_personal_data_write on public.member_push_subscriptions;
create trigger guard_shared_demo_personal_data_write
before insert or update or delete on public.member_push_subscriptions
for each row execute function private.guard_shared_demo_personal_data_write();

drop trigger if exists guard_shared_demo_personal_data_write on public.member_native_push_installations;
create trigger guard_shared_demo_personal_data_write
before insert or update or delete on public.member_native_push_installations
for each row execute function private.guard_shared_demo_personal_data_write();

drop trigger if exists guard_shared_demo_personal_data_write on public.member_calendar_feed_tokens;
create trigger guard_shared_demo_personal_data_write
before insert or update or delete on public.member_calendar_feed_tokens
for each row execute function private.guard_shared_demo_personal_data_write();

drop trigger if exists guard_shared_demo_personal_data_write on private.member_sms_preferences;
create trigger guard_shared_demo_personal_data_write
before insert or update or delete on private.member_sms_preferences
for each row execute function private.guard_shared_demo_personal_data_write();

drop trigger if exists guard_shared_demo_personal_data_write on private.member_native_push_registration_limits;
create trigger guard_shared_demo_personal_data_write
before insert or update or delete on private.member_native_push_registration_limits
for each row execute function private.guard_shared_demo_personal_data_write();

-- Scrub every durable personal-data surface for the seven SAMPLE accounts. The
-- migration runs as the operator, outside an authenticated persona session,
-- so the new trigger permits this one cleanup transaction.
set local union_ground.shared_demo_persona_maintenance = 'on';

delete from public.member_profile_details
where user_id in (select u.id from auth.users u where private.is_shared_demo_persona_email(u.email));

delete from private.member_sms_preferences
where user_id in (select u.id from auth.users u where private.is_shared_demo_persona_email(u.email));

delete from public.member_push_subscriptions
where user_id in (select u.id from auth.users u where private.is_shared_demo_persona_email(u.email));

delete from public.member_native_push_installations
where user_id in (select u.id from auth.users u where private.is_shared_demo_persona_email(u.email));

delete from private.member_native_push_registration_limits
where user_id in (select u.id from auth.users u where private.is_shared_demo_persona_email(u.email));

delete from public.member_calendar_feed_tokens
where user_id in (select u.id from auth.users u where private.is_shared_demo_persona_email(u.email));

update public.member_reward_grants grant_row
set shipping_address = null,
    updated_at = pg_catalog.now()
where grant_row.user_id in (
  select u.id from auth.users u where private.is_shared_demo_persona_email(u.email)
)
and grant_row.shipping_address is not null;

with seeded(email, first_name, full_name, initials) as (
  values
    ('darnell.foster@example.invalid', 'Darnell', 'Darnell Foster', 'DF'),
    ('elena.cruz@example.invalid', 'Elena', 'Elena Cruz', 'EC'),
    ('maya.thompson@example.invalid', 'Maya', 'Maya Thompson', 'MT'),
    ('andre.lewis@example.invalid', 'Andre', 'Andre Lewis', 'AL'),
    ('priya.shah@example.invalid', 'Priya', 'Priya Shah', 'PS'),
    ('rosa.martinez@example.invalid', 'Rosa', 'Rosa Martinez', 'RM'),
    ('jordan.kim@example.invalid', 'Jordan', 'Jordan Kim', 'JK')
)
update public.member_profiles profile
set first_name = seeded.first_name,
    full_name = seeded.full_name,
    initials = seeded.initials
from auth.users account
join seeded on pg_catalog.lower(account.email) = seeded.email
where profile.id = account.id;

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.object_name = 'guard_shared_demo_personal_data_write'
       and ((s.schema_name = 'public' and s.table_name in (
         'member_profiles', 'member_profile_details', 'member_reward_grants',
         'member_push_subscriptions', 'member_native_push_installations',
         'member_calendar_feed_tokens'))
         or (s.schema_name = 'private' and s.table_name in (
           'member_sms_preferences', 'member_native_push_registration_limits'))))
   or (s.kind = 'function' and s.schema_name = 'private'
       and pg_catalog.split_part(s.object_name, '(', 1) = 'guard_shared_demo_personal_data_write')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review incomplete after the shared demo personal-data guard';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
