-- Rollback for supabase/migrations/20261221067048_hold_steward_lost_case.sql (#14158).
-- Without the row the website and both apps show nothing of this part, as while
-- it is held. A released switch is held first, on both sites
-- (docs/contracts/staged-feature-releases.md), so this never closes an
-- open feature by surprise.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $remove$
declare
  removed integer;
begin
  delete from public.platform_setting_definitions
    where key = 'features.casework.steward_lost_case' and release_at = 'infinity';
  get diagnostics removed = row_count;
  if removed <> 1 then
    raise exception 'hold features.casework.steward_lost_case with no date before this rollback' using errcode = '55000';
  end if;
end;
$remove$;

commit;
