-- BUG-UNIONGROUND-SAMPLE-MEMBER-VOICE-PRACTICE-20261222 (#15378).
--
-- The public demo signs every visitor into six shared SAMPLE persona
-- accounts. The website keeps their chapter reports (Member voice, Be heard)
-- in the visit, but a page or phone build loaded before that change still
-- sends them, and the next visitor and the seeded chapter's staff would read
-- the words.
--
-- private.guard_shared_demo_member_intake, a BEFORE INSERT row trigger on
-- public.member_intake_reports, refuses a new report from a shared persona's
-- own session with SQLSTATE 42501 and hint shared-demo-practice-only (the hint
-- the website shows as Practice only), for every topic. It judges the signed-in
-- caller, never a value in the submission. Reading, triaging and converting the
-- reports already there are unchanged, as is every ordinary account; the
-- operator maintenance setting stays the seed escape hatch, and the trigger is
-- origin-only like the other shared-persona guards. It is named a01_ so it runs
-- right after the case-graph lock and before any other row trigger, including a
-- later topic check on this table (#13905), whose answer must not come first.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid = pg_catalog.to_regprocedure('private.is_shared_demo_persona_user(uuid)')
      and p.prosecdef and pg_catalog.md5(p.prosrc) = '1bb9e72ba4c6b6eca25151f5789603e3'
  ) then
    raise exception 'missing or unreviewed shared persona predicate' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'unreviewed predecessor in lifecycle inventory' using errcode = '55000';
  end if;
end;
$preflight$;

-- The statement lock and PIN check run first. The reporter is stamped later.
-- Keep operator seed/maintenance behavior; never trust values in the submission.
create function private.guard_shared_demo_member_intake()
returns trigger
language plpgsql
security definer
set search_path = ''
as $guard$
begin
  if coalesce(pg_catalog.current_setting('union_ground.shared_demo_persona_maintenance', true), '') <> 'on'
     and private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'shared demo chapter reports are practice only'
      using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  return new;
end;
$guard$;
revoke all on function private.guard_shared_demo_member_intake()
  from public, anon, authenticated, service_role;
comment on function private.guard_shared_demo_member_intake() is
  'Refuses a new chapter report from a shared SAMPLE persona''s session with 42501 shared-demo-practice-only; operator maintenance is the seed escape hatch (#15378).';

create trigger a01_guard_shared_demo_member_intake
before insert on public.member_intake_reports
for each row execute function private.guard_shared_demo_member_intake();

-- Review only the two objects created above. No upsert of predecessor receipts.
do $review$
declare
  added integer;
begin
  insert into private.account_lifecycle_trigger_review
    (kind, schema_name, table_name, object_name, definition_hash)
  select kind, schema_name, table_name, object_name, definition_hash
  from private.account_lifecycle_trigger_surface()
  where (kind, schema_name, table_name, object_name) in (
    ('trigger', 'public', 'member_intake_reports', 'a01_guard_shared_demo_member_intake'),
    ('function', 'private', '', 'guard_shared_demo_member_intake()')
  );
  get diagnostics added = row_count;
  if added <> 2 or exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'incomplete intake trigger review' using errcode = '55000';
  end if;
end;
$review$;
notify pgrst, 'reload schema';
commit;
