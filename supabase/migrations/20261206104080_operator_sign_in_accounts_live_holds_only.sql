-- LEDGER-1163: follow-up to LEDGER-1091 (20261206094950), gate finding r9o2 on
-- #12646. public.get_operator_sign_in_accounts() and nothing else.
--
-- A banned account counted as a person whenever it carried an application
-- hold marker: union_ground_provisioning = 'pending' (an invited member's
-- account held until activation, api/_lib/memberInvitations.js) or
-- member_signin_recovery_operation_id (an account held during sign-in
-- recovery or a password reissue, api/_lib/memberSigninRecovery.js and
-- memberInvitations.js stageAuthUserPassword). The marker stays after the
-- hold has ended without the ban being lifted: an invitation revoked,
-- superseded, expired or failed, or a recovery or reissue that failed. Such
-- an account cannot sign in, so it is closed (marker banned).
--
-- A ban now stays a person only while its hold is live:
-- - provisioning pending, with an invitation still open for that account
--   (public.member_invitations: pending and not yet past expires_at, since
--   expiry is lazy and a pending row keeps its status until something
--   touches that address; or accepting), matched by the account it names or,
--   as a pending invitation names none, by its address;
-- - a recovery operation id naming a sign-in recovery still changing
--   (private.member_signin_recoveries.status changing) or a password reissue
--   still delivering (private.member_password_reissues.status delivering).
-- The operation id is matched as text, so a malformed marker matches nothing.
--
-- Everything else is unchanged: the caller check, what leaves the database,
-- the totals, the day and week counts, and that it writes nothing. The
-- replace is guarded on the md5 of the definition 20261206094950 applied.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(
    'public.get_operator_sign_in_accounts()'
  ))) is distinct from '01da49bb46502490ad1f30be35f5c12a' then
    raise exception 'unreviewed predecessor: public.get_operator_sign_in_accounts' using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function public.get_operator_sign_in_accounts()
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
        case
          when u.deleted_at is not null then 'deleted'
          -- A live invitation awaiting activation and a live sign-in
          -- recovery or password reissue are bans the application lifts
          -- itself: still a person. A hold whose operation has ended leaves
          -- an account that cannot sign in: closed (LEDGER-1163).
          when u.banned_until > pg_catalog.now()
            and not (
              (coalesce(u.raw_app_meta_data ->> 'union_ground_provisioning', '') = 'pending'
                and exists (
                  select 1 from public.member_invitations i
                  where ((i.status = 'pending' and i.expires_at > pg_catalog.now()) or i.status = 'accepting')
                    and (i.auth_user_id = u.id or i.normalized_email = pg_catalog.lower(u.email))))
              or exists (
                select 1 from private.member_signin_recoveries r
                where r.id::text = u.raw_app_meta_data ->> 'member_signin_recovery_operation_id'
                  and r.status = 'changing')
              or exists (
                select 1 from private.member_password_reissues p
                where p.id::text = u.raw_app_meta_data ->> 'member_signin_recovery_operation_id'
                  and p.status = 'delivering')
            ) then 'banned'
        end as closed,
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
          when a.closed is not null then 'closed'
          else 'person'
        end as kind,
        case
          when a.kit is not null then a.kit
          when a.assurance then 'assurance'
          when a.domain ~ '(^|[.])(test|example|invalid|localhost)$'
            or a.domain in ('example.com', 'example.net', 'example.org') then 'test-address'
          else a.closed
        end as marker
      from marked a
    ),
    -- One grouped count per Eastern creation day across both windows (the
    -- eight-week window starts first), joined to the day and week series.
    created as (
      select a.created_day,
        pg_catalog.count(*) as all_count,
        pg_catalog.count(*) filter (where a.kind = 'person') as people
      from accounts a
      where a.created_day >= this_week - 49
      group by a.created_day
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
        'tests', (select pg_catalog.count(*) from accounts where kind = 'test'),
        'closed', (select pg_catalog.count(*) from accounts where kind = 'closed')),
      'days', (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'day', d.day,
          'all', coalesce(c.all_count, 0),
          'people', coalesce(c.people, 0))
          order by d.day desc)
        from (
          select g.day::date as day
          from pg_catalog.generate_series(today - 13, today, interval '1 day') g(day)
        ) d
        left join created c on c.created_day = d.day),
      'weeks', (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'weekStart', w.week,
          'all', w.all_count,
          'people', w.people)
          order by w.week desc)
        from (
          select g.week::date as week,
            coalesce(pg_catalog.sum(c.all_count), 0)::bigint as all_count,
            coalesce(pg_catalog.sum(c.people), 0)::bigint as people
          from pg_catalog.generate_series(this_week - 49, this_week, interval '7 days') g(week)
          left join created c on c.created_day >= g.week::date and c.created_day < g.week::date + 7
          group by g.week
        ) w),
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
  'Platform operator (MFA step-up) only: the sign-in accounts panel read (#12445, LEDGER-1091, LEDGER-1163). Totals of auth.users by kind (bot from private.bot_production_marks, test from private.assurance_synthetic_accounts or a reserved test domain, closed for any other account that is soft-deleted or banned, except a ban whose hold is still live (an invitation awaiting activation that is still open, a sign-in recovery still changing or a password reissue still delivering), otherwise person), new accounts per Eastern day (14) and week (8) from one grouped count, and the newest 1000 accounts with id, first letter and domain of the address (never the whole address), created and last sign-in instants, linked methods and kind. Writes nothing. Everyone else, the owner route included, 42501.';

commit;
