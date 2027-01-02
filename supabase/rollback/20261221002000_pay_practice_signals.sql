-- Rollback for supabase/migrations/20261221002000_pay_practice_signals.sql (#14372).
-- Restores the signal reader without pay patterns and removes the held switch
-- features.intelligence.pay_practice_signals. Roll back 20261221007000 first.
-- It refuses once the switch is released or an organization has chosen a value
-- for it: put the switch back on hold, and keep the organization's choice by
-- repairing forward. No pay entry is touched.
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
    ('public.get_issue_intelligence_signals(text)', '3cea7fa8a9c418e22c0e726a98b54c9c')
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
  if exists (select 1 from public.organization_setting_values
    where setting_key = 'features.intelligence.pay_practice_signals') then
    raise exception 'an organization chose a value for pay patterns; repair forward' using errcode = '55000';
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

  return pg_catalog.jsonb_build_object(
    'enabled', true,
    'viewer', case when staff then 'staff' else 'member' end,
    'windowDays', 30,
    'signals', projected
  );
end;
$function$;

-- Nothing outside this migration may still name what is dropped next.
do $dependents$
declare
  dependents text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into dependents
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc ~ '\m(pay_practice_signals)\M';
  if dependents is not null then
    raise exception 'still used by a later migration: %', dependents using errcode = '55000';
  end if;
end;
$dependents$;

delete from public.platform_setting_definitions
where key = 'features.intelligence.pay_practice_signals' and release_at = 'infinity';

do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the rollback' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
