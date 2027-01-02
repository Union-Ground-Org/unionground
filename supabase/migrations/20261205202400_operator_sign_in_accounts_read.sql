-- REQ-UNIONGROUND-OPERATOR-SIGN-IN-ACCOUNTS-DASHBOARD-20261205 (#12445).
--
-- The owner asked on December 5, 2026 for a dashboard in his own admin
-- account that tracks the sign-in accounts (auth.users), instead of asking
-- an agent to run a query. The sign-in accounts panel
-- (src/features/operations/SignInAccountsPanel.jsx) shows a platform
-- operator the total, new accounts per Eastern day and week, and every
-- account with its created and last sign-in times, the sign-in methods it
-- has linked and whether it is a bot, a test account or a person.
--
-- public.get_operator_sign_in_accounts() is that read, and only that: it
-- writes nothing and changes no account. It admits exactly the callers the
-- release calendar read admits (20261117136000): a browser session of a
-- platform operator with an MFA step-up, through
-- private.platform_setting_release_caller(null). Everyone else gets 42501:
-- a member, a steward, a chapter or organization admin, an operator without
-- step-up, anon and the database owner route.
--
-- What leaves the database for each account: its id, the first letter of
-- the address and its domain (never the whole address), the created and last
-- sign-in instants, the linked methods as fixed words (email, password,
-- apple, google, sso, other providers by their GoTrue name, passkey, totp,
-- mfa_phone, pin), the kind (bot, test or person) and its marker, and
-- whether the account is the caller's. Methods are read from auth.identities,
-- verified auth.mfa_factors and private.member_pin_credentials; a password is
-- a non-empty encrypted_password, and only its presence is read.
--
-- The kind comes from the markers already kept, never from a guess on a name:
-- an unremoved auth_user entry in private.bot_production_marks is a bot (its
-- kit, demo for the smoke roster or role-play); an account in
-- private.assurance_synthetic_accounts, or one whose address is on a reserved
-- test domain (.test, .example, .invalid, .localhost, example.com/.net/.org),
-- is a test account; every other account is a person.
--
-- The totals and the day and week counts cover every auth.users row, so they
-- match a direct count. The account list is the newest 1000; the answer says
-- how many it lists.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.get_operator_sign_in_accounts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid;
  -- fixed-zone: the owner reads this platform-wide operator page in Eastern time (#12445)
  zone constant text := 'America/New_York';
  today date;
  this_week date;
begin
  -- A browser session only: the owner route has the command line.
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  caller := private.platform_setting_release_caller(null);
  today := (pg_catalog.now() at time zone zone)::date;
  this_week := pg_catalog.date_trunc('week', today::timestamp)::date;

  return (
    with marked as (
      select u.id, u.email, u.created_at, u.last_sign_in_at, u.encrypted_password,
        (u.created_at at time zone zone)::date as created_day,
        bot.kit,
        s.user_id is not null as assurance,
        pg_catalog.lower(pg_catalog.split_part(coalesce(u.email, ''), '@', 2)) as domain
      from auth.users u
      left join lateral (
        select m.kit
        from private.bot_production_marks m
        where m.kind = 'auth_user' and m.record_id = u.id::text and m.removed_at is null
        order by m.kit
        limit 1
      ) bot on true
      left join private.assurance_synthetic_accounts s on s.user_id = u.id
    ),
    accounts as (
      select a.*,
        case
          when a.kit is not null then 'bot'
          when a.assurance or a.domain ~ '(^|[.])(test|example|invalid|localhost)$'
            or a.domain in ('example.com', 'example.net', 'example.org') then 'test'
          else 'person'
        end as kind,
        case
          when a.kit is not null then a.kit
          when a.assurance then 'assurance'
          when a.domain ~ '(^|[.])(test|example|invalid|localhost)$'
            or a.domain in ('example.com', 'example.net', 'example.org') then 'test-address'
        end as marker
      from marked a
    ),
    listed as (
      select a.*
      from accounts a
      order by a.created_at desc, a.id
      limit 1000
    )
    select pg_catalog.jsonb_build_object(
      'now', pg_catalog.now(),
      'today', today,
      'totals', pg_catalog.jsonb_build_object(
        'all', (select pg_catalog.count(*) from accounts),
        'people', (select pg_catalog.count(*) from accounts where kind = 'person'),
        'bots', (select pg_catalog.count(*) from accounts where kind = 'bot'),
        'tests', (select pg_catalog.count(*) from accounts where kind = 'test')),
      'days', (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'day', d.day::date,
          'all', (select pg_catalog.count(*) from accounts a where a.created_day = d.day::date),
          'people', (select pg_catalog.count(*) from accounts a where a.created_day = d.day::date and a.kind = 'person'))
          order by d.day desc)
        from pg_catalog.generate_series(today - 13, today, interval '1 day') d(day)),
      'weeks', (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'weekStart', w.week::date,
          'all', (select pg_catalog.count(*) from accounts a where a.created_day >= w.week::date and a.created_day < w.week::date + 7),
          'people', (select pg_catalog.count(*) from accounts a where a.created_day >= w.week::date and a.created_day < w.week::date + 7 and a.kind = 'person'))
          order by w.week desc)
        from pg_catalog.generate_series(this_week - 49, this_week, interval '7 days') w(week)),
      'listed', (select pg_catalog.count(*) from listed),
      'accounts', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', l.id,
          'emailInitial', nullif(pg_catalog.left(pg_catalog.split_part(coalesce(l.email, ''), '@', 1), 1), ''),
          'emailDomain', nullif(l.domain, ''),
          'createdAt', l.created_at,
          'lastSignInAt', l.last_sign_in_at,
          'methods', pg_catalog.to_jsonb(array(
            select distinct m.method
            from (
              select case
                  when i.provider like 'sso:%' then 'sso'
                  when i.provider ~ '^[a-z][a-z0-9_]{0,30}$' then i.provider
                  else 'other'
                end as method
              from auth.identities i
              where i.user_id = l.id
              union all
              select 'password' where coalesce(l.encrypted_password, '') <> ''
              union all
              select case f.factor_type::text
                  when 'webauthn' then 'passkey'
                  when 'totp' then 'totp'
                  when 'phone' then 'mfa_phone'
                  else 'other'
                end
              from auth.mfa_factors f
              where f.user_id = l.id and f.status::text = 'verified'
              union all
              select 'pin' from private.member_pin_credentials p where p.user_id = l.id
            ) m
            order by m.method)),
          'kind', l.kind,
          'marker', l.marker,
          'you', l.id = caller)
          order by l.created_at desc, l.id)
        from listed l), '[]'::jsonb)));
end;
$function$;

revoke all on function public.get_operator_sign_in_accounts() from public, anon, authenticated, service_role;
grant execute on function public.get_operator_sign_in_accounts() to authenticated;

comment on function public.get_operator_sign_in_accounts() is
  'Platform operator (MFA step-up) only: the sign-in accounts panel read (#12445). Totals of auth.users by kind (bot from private.bot_production_marks, test from private.assurance_synthetic_accounts or a reserved test domain, otherwise person), new accounts per Eastern day (14) and week (8), and the newest 1000 accounts with id, first letter and domain of the address (never the whole address), created and last sign-in instants, linked methods and kind. Writes nothing. Everyone else, the owner route included, 42501.';

commit;
