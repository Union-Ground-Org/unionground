-- Sign in method linked notice.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
-- The hosted runner applies under an empty search_path; replay the same way.
set local search_path = pg_catalog;

alter table private.account_notice_mail drop constraint account_notice_mail_notice_check;
alter table private.account_notice_mail add constraint account_notice_mail_notice_check
  check (notice in ('recovery_code_used', 'sign_in_method_linked'));

create table private.sign_in_method_link_notices_seen (
  -- An auth.identities id. No reference to it or to the account: the mark
  -- only says this identity was handled, and outlives neither by more than
  -- three days.
  identity_id uuid primary key,
  seen_at timestamptz not null default pg_catalog.now()
);

alter table private.sign_in_method_link_notices_seen enable row level security;
revoke all on table private.sign_in_method_link_notices_seen from public, anon, authenticated, service_role;

comment on table private.sign_in_method_link_notices_seen is
  'auth.identities ids that public.queue_sign_in_method_linked_notices has already handled. Ids only; marks older than three days are deleted.';

insert into private.sign_in_method_link_notices_seen (identity_id)
select i.id from auth.identities i
where i.created_at > pg_catalog.now() - interval '2 days'
on conflict (identity_id) do nothing;

create function public.queue_sign_in_method_linked_notices(p_limit integer default 50)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  cap integer := greatest(0, least(coalesce(p_limit, 50), 200));
  queued integer := 0;
begin
  if (select auth.role()) <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  delete from private.sign_in_method_link_notices_seen s
  where s.seen_at < pg_catalog.now() - interval '3 days';
  if cap = 0 then
    return 0;
  end if;

  with fresh as (
    select i.id as identity_id, i.user_id
    from auth.identities i
    where i.created_at > pg_catalog.now() - interval '2 days'
      and not exists (
        select 1 from private.sign_in_method_link_notices_seen s where s.identity_id = i.id)
      -- Not the account's first identity: that one is its creation.
      and exists (
        select 1 from auth.identities o
        where o.user_id = i.user_id and o.id <> i.id
          and (o.created_at, o.id) < (i.created_at, i.id))
    order by i.created_at, i.id
    limit cap
  ), marked as (
    insert into private.sign_in_method_link_notices_seen (identity_id)
    select f.identity_id from fresh f
    on conflict (identity_id) do nothing
    returning identity_id
  ), added as (
    insert into private.account_notice_mail (user_id, notice, email, lang)
    select f.user_id, 'sign_in_method_linked', pg_catalog.btrim(u.email),
      case when p.language = 'es' then 'es' else 'en' end
    from fresh f
    join marked m on m.identity_id = f.identity_id
    join auth.users u on u.id = f.user_id
    left join public.member_profiles p on p.id = f.user_id
    where coalesce(pg_catalog.btrim(u.email), '') <> ''
    returning 1
  )
  select pg_catalog.count(*)::integer into queued from added;
  return queued;
end;
end;
$function$;

revoke all on function public.queue_sign_in_method_linked_notices(integer) from public, anon, authenticated;
grant execute on function public.queue_sign_in_method_linked_notices(integer) to service_role;

comment on function public.queue_sign_in_method_linked_notices(integer) is
  'service-only. Takes the account graph gate, deletes handled marks older than three days, then queues one sign_in_method_linked row in private.account_notice_mail for each of up to p_limit (at most 200) identities created in the last two days that are not their account''s first and not yet marked, with the account''s address and saved language as they are now. An account with no address is marked and gets nothing. Returns the number of rows queued.';

commit;
