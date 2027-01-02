-- Rollback for supabase/migrations/20261221007000_pay_signal_offer_chapter.sql (#15357).
-- Restores the 20261221002000 body of the signal reader. No row or grant changes.
-- That body matches a worker by the chapter now open on their profile, not the
-- chapter of the pay entry, so it refuses once pay patterns are released: put
-- features.intelligence.pay_practice_signals back on hold first.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('public.get_issue_intelligence_signals(text)', 'e1ac47a253b69476964d66d0b5274c97')
  ) as installed(signature, definition_hash) loop
    if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure(reviewed.signature))
       is distinct from reviewed.definition_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if not exists (select 1 from public.platform_setting_definitions
    where key = 'features.intelligence.pay_practice_signals' and release_at = 'infinity' for update) then
    raise exception 'pay patterns are released; hold the switch first' using errcode = '55000';
  end if;
end;
$guard$;

CREATE OR REPLACE FUNCTION public.get_issue_intelligence_signals(p_selected_hat text DEFAULT 'member'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  hat text := coalesce(nullif(pg_catalog.btrim(coalesce(p_selected_hat, '')), ''), 'member');
  staff boolean := false;
  signals jsonb;
  projected jsonb := '[]'::jsonb;
  item jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  org := private.mi1_require_selected_organization();
  if not private.is_organization_member(org) then
    raise exception 'organization membership required' using errcode = '42501';
  end if;
  if hat not in ('member', 'steward', 'coordinator', 'admin') then
    raise exception 'invalid hat' using errcode = '22023';
  end if;
  if hat <> 'member' then
    staff := private.has_organization_role(org, array[hat])
      or exists (
        select 1 from public.chapters c
        where c.organization_id = org
          and private.member_has_chapter_staff_grant(c.id, array[hat])
      );
    if not staff then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  end if;

  if not private.organization_is_union(org) then
    raise exception 'platform organization is private' using errcode = '42501';
  end if;

  if not private.organization_feature_enabled(org, 'features.intelligence.issue_signals') then
    return pg_catalog.jsonb_build_object('enabled', false, 'viewer', case when staff then 'staff' else 'member' end, 'signals', '[]'::jsonb);
  end if;

  signals := private.issue_intelligence_visible_signals(org, pg_catalog.now());
  for item in select value from pg_catalog.jsonb_array_elements(signals) loop
    if staff then
      projected := projected || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'family', item -> 'family',
        'threadKey', item -> 'threadKey',
        'confidence', item -> 'confidence',
        'evidenceFamilies', item -> 'evidenceFamilies',
        'trend', item -> 'trend'
      ));
    else
      projected := projected || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'family', item -> 'family',
        'threadKey', item -> 'threadKey'
      ));
    end if;
  end loop;

  -- A family isn't a rounded range. Require both choices on each live
  -- offer; neither sharing alone nor opting into comparison implies the other.
  if hat in ('member', 'steward')
     and private.organization_feature_enabled(org, 'features.intelligence.pay_practice_signals')
     and private.organization_feature_enabled(org, 'features.rights.pay_offer_ranges')
     and private.pay_and_proof_log_enabled()
     and not private.member_pin_session_restricted()
     and exists (
       select 1 from public.member_chapter_memberships mine
       join public.chapters c on c.id = mine.chapter_id and c.organization_id = org
       where mine.user_id = (select auth.uid()) and mine.status = 'active'
         and mine.chapter_id = private.current_member_chapter()
     ) then
    declare
      chapter text := private.current_member_chapter();
      minimum_workers integer := greatest(15,
        private.organization_limit(org, 'limits.intelligence.issue_signal_min_segment'),
        case when staff then greatest(25, private.organization_limit(org, 'limits.analytics.anonymity_floor')) else 10 end);
      spread boolean;
      repeated boolean;
    begin
      -- One vote per worker and exact shift. As in #14377, multiple
      -- offers to a worker contribute their median, never extra votes.
      with workers as (
        select pg_catalog.lower(e.pay_offer_facility) as facility,
          pg_catalog.lower(e.pay_offer_agency) as agency,
          pg_catalog.lower(e.pay_offer_role) as job, e.pay_offer_currency as currency,
          e.pay_offer_shift_date as day, e.pay_offer_shift_start as starts,
          e.pay_offer_shift_end as ends, e.user_id,
          pg_catalog.percentile_cont(0.5) within group (order by e.pay_offer_rate_cents) as rate
        from public.member_evidence_log_entries e
        join private.pay_offer_pool_consents consent on consent.entry_id = e.id
        join public.organization_memberships m on m.organization_id = e.organization_id
          and m.user_id = e.user_id and m.status = 'active'
        join public.member_chapter_memberships mc on mc.chapter_id = e.chapter_id
          and mc.user_id = e.user_id and mc.status = 'active'
        join public.member_profiles p on p.id = e.user_id and p.chapter_id = e.chapter_id
        where e.organization_id = org and e.chapter_id = chapter
          and e.entry_kind = 'pay_offer' and e.archived_at is null and e.shared_with_steward
          and e.pay_offer_shift_start is not null and e.pay_offer_shift_end is not null
          and e.recorded_at between pg_catalog.now() - interval '30 days' and pg_catalog.now()
          and (not staff or public.staff_can_see_user(e.user_id, 'steward'))
        group by 1,2,3,4,5,6,7,8
      ), shifts as (
        select facility, agency, job, currency, day, starts, ends
        from workers group by facility, agency, job, currency, day, starts, ends
        having pg_catalog.count(*) >= minimum_workers and pg_catalog.min(rate) < pg_catalog.max(rate)
      )
      select exists (select 1 from shifts),
        exists (select 1 from shifts group by facility, agency, job, currency
                having pg_catalog.count(distinct (starts, ends)) > 1)
        into spread, repeated;

      if spread then
        projected := projected || '{"family":"same_shift_pay_spread","threadKey":"same-shift-pay-spread"}'::jsonb;
      end if;
      if repeated then
        projected := projected || '{"family":"repeated_wage_practice","threadKey":"repeated-wage-practice"}'::jsonb;
      end if;
    end;
  end if;

  return pg_catalog.jsonb_build_object(
    'enabled', true,
    'viewer', case when staff then 'staff' else 'member' end,
    'windowDays', 30,
    'signals', projected
  );
end;
$function$;

do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the rollback' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
