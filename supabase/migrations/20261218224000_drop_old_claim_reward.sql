-- OPS-UNIONGROUND-DROP-OLD-CLAIM-REWARD-FUNCTION-20261219 (#14806)
--
-- The website (#14795, record #14773) and both phone apps (#14759, record
-- #13644) request tier rewards through public.claim_reward_for_organization
-- (20261216120100), which checks the organization the screen shows together
-- with the price in the step that spends the points. Two older functions
-- remain:
-- - public.claim_reward(text, text, text, integer) (20261211084500), still
--   granted to authenticated, grants a reward and spends points in whatever
--   organization the server has selected, without the expected-organization
--   check. No app, API, mobile or script code calls it any more.
-- - public.claim_reward_without_shipping_legacy(text, text)
--   (20261201175318), revoked from every API role; its only caller is the
--   claim above.
--
-- Both are dropped. The guard refuses when any other function body or cron
-- job still calls either one; DROP FUNCTION without CASCADE refuses any
-- recorded dependent. Grants go with the functions. The audit action name
-- 'claim_reward', which claim_reward_for_organization still writes, is
-- unchanged.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare
  callers text;
begin
  select pg_catalog.string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text)
    into callers
    from pg_catalog.pg_proc p
    where p.oid not in (
        'public.claim_reward(text, text, text, integer)'::regprocedure,
        'public.claim_reward_without_shipping_legacy(text, text)'::regprocedure)
      and p.prokind in ('f', 'p')
      and (p.prosrc ~ '\mclaim_reward\s*\(' or p.prosrc ~ '\mclaim_reward_without_shipping_legacy\s*\(');
  if callers is not null then
    raise exception 'old reward claim still called by %', callers using errcode = '55000';
  end if;
  if pg_catalog.to_regclass('cron.job') is not null then
    execute $q$select pg_catalog.string_agg(j.jobname, ', ') from cron.job j
      where j.command ~ '\mclaim_reward\s*\(' or j.command ~ '\mclaim_reward_without_shipping_legacy\s*\('$q$
      into callers;
    if callers is not null then
      raise exception 'old reward claim still called by cron job %', callers using errcode = '55000';
    end if;
  end if;
end;
$guard$;

drop function public.claim_reward(text, text, text, integer);
drop function public.claim_reward_without_shipping_legacy(text, text);

commit;
