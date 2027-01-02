-- Tooling ledger 1584 (found in #13808's pattern search).
--
-- organization_onboarding_steps_member_read let any member of the
-- organization select every onboarding step row, including steps staff have
-- switched off (active = false), while public.get_member_support_workspace()
-- and public.get_member_onboarding_guide() show a member only the steps that
-- are on. A member could read a switched-off step's title and description
-- straight from the table.
--
-- A member now reads a step only while it is on. Staff who hold a
-- member-support role (the roles private.member_support_is_staff names, the
-- people save_organization_onboarding_step lets manage steps) still read every
-- step, so the step editor and the admin desk's launch checklist count are
-- unchanged for them. Every function that reads this table is SECURITY
-- DEFINER, so none of them is affected.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if not exists (
    select 1 from pg_catalog.pg_policies p
    where p.schemaname = 'public' and p.tablename = 'organization_onboarding_steps'
      and p.policyname = 'organization_onboarding_steps_member_read' and p.cmd = 'SELECT'
      and p.qual = 'private.is_organization_member(organization_id)'
  ) then
    raise exception 'unreviewed predecessor: policy organization_onboarding_steps_member_read' using errcode = '55000';
  end if;
end;
$preflight$;

alter policy organization_onboarding_steps_member_read on public.organization_onboarding_steps
  using (
    private.is_organization_member(organization_id)
    and (active or private.has_organization_role(organization_id, array['steward', 'coordinator', 'advisor', 'admin', 'vp']))
  );
comment on policy organization_onboarding_steps_member_read on public.organization_onboarding_steps is
  'Members read an onboarding step only while it is switched on; staff holding a member-support role read every step (tooling ledger 1584).';
commit;
