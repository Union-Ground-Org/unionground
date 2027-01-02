-- REQ-UNIONGROUND-SOCIAL-FOLLOWER-COUNTS-AND-LIKES-PANEL-20261209 (#13640),
-- area 2: what the daily Instagram and Facebook reading writes, and the Posts
-- list it feeds.
--
-- The project decision:
-- Instagram and Facebook are read once a day; likes show as a 30-day total on
-- the panel with a Posts list one tap away (pick 3 C). The reading runs in
-- the route api/social-counts-collect.js with the Page's own read-only token;
-- until the owner has made the free Meta app and approved that token, the
-- route answers that it is not set up and writes nothing.
--
-- private.social_post_counts: one row per post and Eastern day the reader
-- saw it: the post's id, when it was posted, the first words of its text, its
-- public link and its likes. Only Union Ground's own public posts; kept for
-- good, like the account counts.
--
-- public.record_social_counts_from_reader(day, counts) is the reader's one
-- write, for the service role only: it upserts the day's 'read' account
-- counts (followers and 30-day likes) and the day's post likes. Nobody signed
-- in can call it.
--
-- Who typed a count (tooling ledger 1486 a): private.social_account_counts
-- gains typed_by, the account that typed a typed count (null for a count
-- read automatically, and cleared if that account is deleted). The table now
-- holds an account reference, so it joins the account case graph: its two
-- lock triggers, its lifecycle manifest row, and both writers take the
-- case-graph lock first. public.record_operator_social_count is replaced, only
-- after checking the reviewed definition of 20261210062200 is the one applied,
-- to record the typing account.
--
-- public.get_operator_social_posts(text, timestamptz, text, text) is the Posts list's read, for a
-- stepped-up platform operator only (the check the counts read uses): each
-- post's latest likes, newest posts first.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.social_post_counts (
  account text not null check (account in ('instagram', 'facebook')),
  post_id text not null check (post_id ~ '^[0-9A-Za-z_]{1,80}$'),
  counted_on date not null,
  posted_at timestamptz,
  title text check (title is null or (pg_catalog.char_length(title) <= 80 and title !~ '[[:cntrl:]]')),
  permalink text check (permalink is null or (pg_catalog.char_length(permalink) <= 300
    and permalink ~ '^https://(www\.)?(instagram\.com|facebook\.com)/')),
  likes integer not null check (likes between 0 and 2000000000),
  recorded_at timestamptz not null default pg_catalog.now(),
  primary key (account, post_id, counted_on)
);

alter table private.social_post_counts enable row level security;
revoke all on private.social_post_counts from public, anon, authenticated, service_role;

alter table private.social_account_counts
  add column typed_by uuid references auth.users(id) on delete set null,
  add constraint social_account_counts_typed_by check (source = 'typed' or typed_by is null);

create trigger a00_case_graph_lock before insert or update or delete on private.social_account_counts
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.social_account_counts
for each row execute function private.lock_case_graph_row_keys('{typed_by}', '');

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(
    'public.record_operator_social_count(text, date, integer, integer)'
  ))) is distinct from '1e32c364873a1b732dc08f303f9162c8' then
    raise exception 'unreviewed predecessor: public.record_operator_social_count' using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function public.record_operator_social_count(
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
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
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

  insert into private.social_account_counts as s (account, counted_on, source, followers, likes_30_days, typed_by)
  values (p_account, p_counted_on, 'typed', p_followers, p_likes_30_days, (select auth.uid()))
  on conflict (account, counted_on, source) do update
    set followers = excluded.followers,
        likes_30_days = excluded.likes_30_days,
        typed_by = excluded.typed_by,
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
end;
$function$;

comment on table private.social_post_counts is
  'REQ-UNIONGROUND-SOCIAL-FOLLOWER-COUNTS-AND-LIKES-PANEL-20261209 (#13640): likes on each of Union Ground''s own Instagram and Facebook posts, one row per post and Eastern day the daily reader saw it. Kept for good. Written only by record_social_counts_from_reader; read only through get_operator_social_posts.';

create function public.record_social_counts_from_reader(p_counted_on date, p_counts jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  -- The service role names no account: the lock takes only the graph's gate.
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
declare
  -- fixed-zone: the reader counts Eastern days on the owner's calendar, like typed counts (#13640)
  zone constant text := 'America/New_York';
  account_row jsonb;
  post_row jsonb;
  accounts_saved integer := 0;
  posts_saved integer := 0;
begin
  if p_counted_on is null or p_counted_on < date '2026-01-01'
     or p_counted_on > (pg_catalog.now() at time zone zone)::date then
    raise exception 'the day must be today or earlier' using errcode = '22023';
  end if;
  if p_counts is null or pg_catalog.jsonb_typeof(p_counts) <> 'object'
     or pg_catalog.jsonb_typeof(coalesce(p_counts -> 'accounts', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_typeof(coalesce(p_counts -> 'posts', '[]'::jsonb)) <> 'array'
     or pg_catalog.jsonb_array_length(coalesce(p_counts -> 'accounts', '[]'::jsonb)) > 2
     or pg_catalog.jsonb_array_length(coalesce(p_counts -> 'posts', '[]'::jsonb)) > 200 then
    raise exception 'counts must hold at most 2 accounts and 200 posts' using errcode = '22023';
  end if;

  for account_row in select value from pg_catalog.jsonb_array_elements(coalesce(p_counts -> 'accounts', '[]'::jsonb)) loop
    if coalesce(account_row ->> 'account', '') not in ('instagram', 'facebook') then
      raise exception 'only Instagram and Facebook are read' using errcode = '22023';
    end if;
    insert into private.social_account_counts as s (account, counted_on, source, followers, likes_30_days)
    values (account_row ->> 'account', p_counted_on, 'read',
      (account_row ->> 'followers')::integer, (account_row ->> 'likes30Days')::integer)
    on conflict (account, counted_on, source) do update
      set followers = excluded.followers,
          likes_30_days = excluded.likes_30_days,
          recorded_at = pg_catalog.now();
    accounts_saved := accounts_saved + 1;
  end loop;

  for post_row in select value from pg_catalog.jsonb_array_elements(coalesce(p_counts -> 'posts', '[]'::jsonb)) loop
    insert into private.social_post_counts as p (account, post_id, counted_on, posted_at, title, permalink, likes)
    values (post_row ->> 'account', post_row ->> 'postId', p_counted_on,
      (post_row ->> 'postedAt')::timestamptz,
      nullif(pg_catalog.left(pg_catalog.regexp_replace(coalesce(post_row ->> 'title', ''), '[[:cntrl:]]+', ' ', 'g'), 80), ''),
      post_row ->> 'permalink', (post_row ->> 'likes')::integer)
    on conflict (account, post_id, counted_on) do update
      set posted_at = excluded.posted_at,
          title = excluded.title,
          permalink = excluded.permalink,
          likes = excluded.likes,
          recorded_at = pg_catalog.now();
    posts_saved := posts_saved + 1;
  end loop;

  return pg_catalog.jsonb_build_object('countedOn', p_counted_on, 'accounts', accounts_saved, 'posts', posts_saved);
end;
end;
$function$;

create function public.get_operator_social_posts(
  p_account text default null,
  p_before_posted_at timestamptz default null,
  p_before_account text default null,
  p_before_post_id text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  rows_found jsonb;
  found_count integer;
begin
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  perform private.platform_setting_release_caller(null);
  if p_account is not null and p_account not in ('instagram', 'facebook') then
    raise exception 'unknown social account' using errcode = '22023';
  end if;
  if (p_before_account is null) <> (p_before_post_id is null)
     or (p_before_account is null and p_before_posted_at is not null)
     or (p_before_account is not null and p_before_account not in ('instagram', 'facebook')) then
    raise exception 'invalid post cursor' using errcode = '22023';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'account', l.account, 'postId', l.post_id, 'postedAt', l.posted_at,
    'title', l.title, 'permalink', l.permalink, 'likes', l.likes,
    'countedOn', l.counted_on)
    order by l.posted_at desc nulls last, l.account desc, l.post_id desc), '[]'::jsonb),
    pg_catalog.count(*) into rows_found, found_count
  from (
    select p.* from private.social_post_counts p
    where (p_account is null or p.account = p_account)
      -- Read only each account's latest complete snapshot. Older daily copies
      -- stay in history. The shared transaction timestamp also excludes posts
      -- omitted from a replacement reading on the same day.
      and (p.counted_on, p.recorded_at) = (select s.counted_on, s.recorded_at
        from private.social_account_counts s
        where s.account = p.account and s.source = 'read'
        order by s.counted_on desc limit 1)
      and (p_before_account is null or
        (coalesce(p.posted_at, '-infinity'::timestamptz), p.account, p.post_id) <
        (coalesce(p_before_posted_at, '-infinity'::timestamptz), p_before_account, p_before_post_id))
    order by p.posted_at desc nulls last, p.account desc, p.post_id desc
    limit 31
  ) l;
  if found_count > 30 then rows_found := rows_found - 30; end if;
  return pg_catalog.jsonb_build_object('posts', rows_found, 'hasOlder', found_count > 30);
end;
$function$;

revoke all on function public.record_social_counts_from_reader(date, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_social_counts_from_reader(date, jsonb) to service_role;
revoke all on function public.get_operator_social_posts(text, timestamptz, text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_operator_social_posts(text, timestamptz, text, text) to authenticated;

comment on function public.record_social_counts_from_reader(date, jsonb) is
  'Service role only (the daily reader route, #13640 area 2): upserts one Eastern day''s automatically read follower counts and 30-day likes for Instagram and Facebook, and the likes of up to 200 of their posts. Never callable by a signed-in person.';
comment on function public.get_operator_social_posts(text, timestamptz, text, text) is
  'Platform operator (MFA step-up) only: the Posts list of the social counts panel (#13640): each Instagram and Facebook post''s latest likes, newest posts first. Writes nothing. Everyone else, the owner route included, 42501.';

-- The data-rights inventory. Who typed a count is the platform operator's own
-- action on Union Ground's public totals.
insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values ('private', 'social_account_counts', 'typed_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
  'The account that typed one of Union Ground''s own public social counts on the operator panel; the count is Union Ground''s, not the person''s.',
  'Becomes null on account deletion; the count stays.');

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'trigger' and s.schema_name = 'private'
  and s.table_name = 'social_account_counts'
  and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
