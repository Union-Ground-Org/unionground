-- REQ-UNIONGROUND-SOCIAL-FOLLOWER-COUNTS-AND-LIKES-PANEL-20261209 (#13640),
-- area 1: the counts kept, typed counts, and the panel's read.
--
-- The owner asked on December 9, 2026 for a panel that tracks the follower
-- counts and likes of Union Ground's own social accounts. His picks of
-- December 10: the four accounts on the
-- website (src/lib/socialAccounts.js: instagram, facebook, x, linkedin);
-- Instagram and Facebook read once a day, X and LinkedIn typed weekly, the
-- history kept for good; likes as a 30-day total on the panel; the panel in
-- his Operations dashboard, for him only, after his second sign-in step.
-- This migration keeps the counts and lets a platform operator type one.
-- The daily reading of Instagram and Facebook is area 2 (it needs the
-- owner's free Meta app and token); its rows will carry source 'read'.
--
-- private.social_account_counts: one row per account, Eastern day and
-- source ('typed' or 'read'). Typing the same account and day again
-- replaces that day's typed count; nothing is ever deleted (history kept
-- for good). No member, organization or person is in it: the counts are
-- Union Ground's own public totals.
--
-- public.get_operator_social_counts(account, cursor) is the panel's read, a
-- page of at most 2000 counts with a cursor to the older ones, and
-- public.record_operator_social_count(...) the typed entry. Both admit
-- exactly the callers the sign-in accounts read admits (20261205202400): a
-- browser session of a platform operator with an MFA step-up, through
-- private.platform_setting_release_caller(null). Everyone else gets 42501:
-- a member, a steward, a chapter or organization admin, an operator without
-- step-up, anon, service_role and the database owner route.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.social_account_counts (
  account text not null check (account in ('instagram', 'facebook', 'x', 'linkedin')),
  counted_on date not null,
  source text not null check (source in ('typed', 'read')),
  followers integer not null check (followers between 0 and 2000000000),
  likes_30_days integer check (likes_30_days between 0 and 2000000000),
  recorded_at timestamptz not null default pg_catalog.now(),
  primary key (account, counted_on, source)
);

alter table private.social_account_counts enable row level security;
revoke all on private.social_account_counts from public, anon, authenticated, service_role;

comment on table private.social_account_counts is
  'REQ-UNIONGROUND-SOCIAL-FOLLOWER-COUNTS-AND-LIKES-PANEL-20261209 (#13640): follower counts and 30-day likes of the four Union Ground social accounts, one row per account, Eastern day and source (typed by a platform operator, or read automatically). Kept for good. Read and written only through the operator functions.';

create function public.get_operator_social_counts(
  p_account text default null,
  p_before_counted_on date default null,
  p_before_account text default null,
  p_before_source text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  -- fixed-zone: the owner reads this platform-wide operator panel in Eastern time (#13640)
  zone constant text := 'America/New_York';
  page constant integer := 2000;
  rows_found jsonb;
  found_count integer;
begin
  -- A browser session only: the owner route has the command line.
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  perform private.platform_setting_release_caller(null);

  if p_account is not null and p_account not in ('instagram', 'facebook', 'x', 'linkedin') then
    raise exception 'unknown social account' using errcode = '22023';
  end if;
  -- The cursor is the last count of the page before: its day, account and
  -- source, all three or none.
  if (p_before_counted_on is null) <> (p_before_account is null)
     or (p_before_counted_on is null) <> (p_before_source is null) then
    raise exception 'a cursor needs its day, account and source' using errcode = '22023';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'account', c.account,
      'countedOn', c.counted_on,
      'source', c.source,
      'followers', c.followers,
      'likes30Days', c.likes_30_days,
      'recordedAt', c.recorded_at)
      order by c.counted_on desc, c.account desc, c.source desc), '[]'::jsonb),
    pg_catalog.count(*)
  into rows_found, found_count
  from (
    select s.*
    from private.social_account_counts s
    where (p_account is null or s.account = p_account)
      and (p_before_counted_on is null
        or (s.counted_on, s.account, s.source) < (p_before_counted_on, p_before_account, p_before_source))
    order by s.counted_on desc, s.account desc, s.source desc
    limit page + 1
  ) c;

  -- One row past the page says whether older counts remain; it is not returned.
  if found_count > page then
    rows_found := rows_found - page;
  end if;

  return pg_catalog.jsonb_build_object(
    'now', pg_catalog.now(),
    'today', (pg_catalog.now() at time zone zone)::date,
    'kept', (select pg_catalog.count(*) from private.social_account_counts),
    'hasOlder', found_count > page,
    'counts', rows_found);
end;
$function$;

create function public.record_operator_social_count(
  p_account text,
  p_counted_on date,
  p_followers integer,
  p_likes_30_days integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  -- fixed-zone: a typed count is for an Eastern day on the owner's calendar (#13640)
  zone constant text := 'America/New_York';
  saved private.social_account_counts%rowtype;
begin
  -- A browser session only: the owner route has the command line.
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  perform private.platform_setting_release_caller(null);

  if p_account is null or p_account not in ('instagram', 'facebook', 'x', 'linkedin') then
    raise exception 'unknown social account' using errcode = '22023';
  end if;
  if p_counted_on is null or p_counted_on < date '2026-01-01'
     or p_counted_on > (pg_catalog.now() at time zone zone)::date then
    raise exception 'the day must be today or earlier' using errcode = '22023';
  end if;
  if p_followers is null or p_followers not between 0 and 2000000000 then
    raise exception 'followers must be a count' using errcode = '22023';
  end if;
  if p_likes_30_days is not null and p_likes_30_days not between 0 and 2000000000 then
    raise exception 'likes must be a count' using errcode = '22023';
  end if;

  insert into private.social_account_counts as s (account, counted_on, source, followers, likes_30_days)
  values (p_account, p_counted_on, 'typed', p_followers, p_likes_30_days)
  on conflict (account, counted_on, source) do update
    set followers = excluded.followers,
        likes_30_days = excluded.likes_30_days,
        recorded_at = pg_catalog.now()
  returning s.* into saved;

  return pg_catalog.jsonb_build_object(
    'account', saved.account,
    'countedOn', saved.counted_on,
    'source', saved.source,
    'followers', saved.followers,
    'likes30Days', saved.likes_30_days,
    'recordedAt', saved.recorded_at);
end;
$function$;

revoke all on function public.get_operator_social_counts(text, date, text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_operator_social_counts(text, date, text, text) to authenticated;
revoke all on function public.record_operator_social_count(text, date, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.record_operator_social_count(text, date, integer, integer) to authenticated;

comment on function public.get_operator_social_counts(text, date, text, text) is
  'Platform operator (MFA step-up) only: the social counts panel read (#13640). One page of at most 2000 kept counts of the four Union Ground social accounts (account, Eastern day, typed or read, followers, 30-day likes, when recorded), newest day first, optionally for one account and before a cursor (the day, account and source of the last count of the page before), whether older counts remain, today''s Eastern day and how many counts are kept. Writes nothing. Everyone else, the owner route included, 42501; a bad account or a partial cursor 22023.';
comment on function public.record_operator_social_count(text, date, integer, integer) is
  'Platform operator (MFA step-up) only: types one social account''s follower count and optional 30-day likes for an Eastern day from 2026-01-01 to today (#13640). Typing the same account and day again replaces that day''s typed count. Everyone else, the owner route included, 42501; a bad account, day or count 22023.';

commit;
