-- #14671 follow-up:
-- whether the caller may record a case's settlement now, so the website and
-- phone apps can offer an assigned Steward the first-record form. A Steward
-- cannot read the formal outcome, and public.get_case_settlement answers null
-- both before the first record and while the outcome is not 'settled'.
--
-- The answer is true exactly when public.save_case_settlement
-- (20261220213000) would pass its writer and outcome checks: the case's
-- assigned Steward under the same reader rule, or a Grievance coordinator who
-- reaches the case as private.coordinator_case_for_update does, on a case
-- whose outcome is 'settled' and that has an organization and a chapter. It
-- reveals that one bit to someone who may already write the settlement and
-- nothing of the outcome's summary; everyone else gets false, a missing case
-- included. A PIN-limited session raises 'step-up required' (42501) from
-- private.member_pin_require_full_session(), as the save and read do. A change
-- to the save's writer or outcome checks, or to
-- private.coordinator_case_for_update, must change this answer with it.
-- Read-only: no locks, no writes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

create function public.can_record_case_settlement(p_case_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not private.mfa_satisfied() then
    return false;
  end if;
  perform private.member_pin_require_full_session();
  if not exists (
    select 1 from public.member_case_outcomes o
    where o.case_id = p_case_id and o.outcome = 'settled'
  ) then
    return false;
  end if;
  return exists (
    select 1
    from public.member_cases x
    where x.id = p_case_id
      and x.organization_id is not null
      and x.chapter_id is not null
      and private.member_case_visible_to_caller(x.id)
      and (
        -- The assigned Steward, as save_case_settlement admits them.
        (x.steward_user_id = caller
          and x.organization_id = private.current_member_organization()
          and public.member_has_role(array['steward'])
          and coalesce(private.casework_staff_can_access(x.id), false))
        -- A Grievance coordinator, as private.coordinator_case_for_update
        -- admits them.
        or (public.member_has_role(array['coordinator'])
          and public.staff_can_see_user(x.user_id, 'coordinator'))
      )
  );
end;
$function$;

revoke all on function public.can_record_case_settlement(uuid) from public, anon, authenticated, service_role;
grant execute on function public.can_record_case_settlement(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
