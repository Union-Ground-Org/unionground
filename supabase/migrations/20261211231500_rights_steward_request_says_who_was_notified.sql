-- BUG-UNIONGROUND-PHONE-RIGHTS-REQUEST-A-STEWARD-OFFERED-WHEN-NO-STEWARD-CAN-RECEIVE-20261210
-- (#13794): a Know your rights steward request says whether anyone was
-- notified.
--
-- The request notice reaches only the chapter stewards who cover the member
-- (#9307), so a request could find nobody and still read as sent. Since
-- 20261211060000 (#13805) the notice trigger, private.notify_stewards_of_request,
-- counts the people it really notified in the transaction-local setting
-- union_ground.steward_request_notified; only the urgent alert read it. A Rights
-- request was a plain insert into member_steward_requests (website and both
-- phones), which can read nothing back.
--
-- 1. member_steward_requests.stewards_notified: how many people the request's
--    notice reached (0 = nobody). Null for a request made before the count
--    existed. Members and stewards who can read the row can read it.
-- 2. public.request_member_steward(p_lesson_id): the Rights request, a
--    case-graph writer like the urgent alert. It takes the case-graph lock
--    first, refuses a caller without two-step sign-in (the table's
--    mfa_assurance policy, which a definer write does not meet by itself), and
--    inserts the caller's own request; the table's PIN step-up trigger and the
--    notice trigger run as for the plain insert. It stores the notice's count
--    on that request, taking it only from the trigger's own setting, never
--    from the caller, and returns {id, stewards_notified}.
--
-- A request that reached nobody is a new row the next time: the apps show the
-- fallback (what to say, who can name a steward) and offer the request again.
-- The notice trigger, the table's policies and its other columns are
-- unchanged (pinned below).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'private.notify_stewards_of_request()'::pg_catalog.regprocedure)
      is distinct from 'cb19a1ccdcfe46a20019dee179aa465f'
  then
    raise exception 'unreviewed predecessor: private.notify_stewards_of_request()' using errcode = '55000';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.member_steward_requests'::pg_catalog.regclass
      and a.attname = 'stewards_notified' and not a.attisdropped
  ) then
    raise exception 'member_steward_requests.stewards_notified already exists' using errcode = '55000';
  end if;
end;
$predecessor$;

alter table public.member_steward_requests
  add column stewards_notified integer,
  add constraint member_steward_requests_stewards_notified_bounded
    check (stewards_notified is null or stewards_notified >= 0);

comment on column public.member_steward_requests.stewards_notified is
  '#13794: people notified by this request''s steward notice (0 = nobody could be notified); null for a request made before the count existed.';

grant select (stewards_notified) on public.member_steward_requests to authenticated;

create function public.request_member_steward(p_lesson_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  request_id uuid;
  notified integer;
begin
  if (select auth.uid()) is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- The table's mfa_assurance policy: a definer insert does not meet row
  -- security by itself, so the same rule is checked here.
  if not private.mfa_satisfied() then
    raise exception 'two-step sign-in required' using errcode = '42501';
  end if;
  -- A count left from an earlier statement of this transaction is never read.
  perform pg_catalog.set_config('union_ground.steward_request_notified', '', true);
  insert into public.member_steward_requests (user_id, lesson_id)
  values ((select auth.uid()), p_lesson_id)
  returning id into request_id;
  -- Only the notice trigger's own count for this insert, never a caller value.
  notified := nullif(pg_catalog.current_setting('union_ground.steward_request_notified', true), '')::integer;
  perform pg_catalog.set_config('union_ground.steward_request_notified', '', true);
  if notified is not null then
    update public.member_steward_requests request
      set stewards_notified = notified
    where request.id = request_id;
  end if;
  return pg_catalog.jsonb_build_object('id', request_id, 'stewards_notified', notified);
end;
$function$;

comment on function public.request_member_steward(text) is
  '#13794: the Know your rights steward request. Inserts the caller''s own request (case-graph lock first, two-step sign-in required, the table''s PIN step-up and notice triggers as for a plain insert) and returns {id, stewards_notified}: how many people its notice reached (0 = nobody), or null when no count was made.';

revoke all on function public.request_member_steward(text) from public, anon, service_role;
grant execute on function public.request_member_steward(text) to authenticated;

commit;
