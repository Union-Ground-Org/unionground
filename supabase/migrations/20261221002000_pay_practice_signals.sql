-- #14372. A held, read-only extension of the existing signal projection.
begin;

do $guard$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = 'public.get_issue_intelligence_signals(text)'::pg_catalog.regprocedure)
      is distinct from 'ec92d99f9d60bb1e7380354d997689fa'
     or (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) from pg_catalog.pg_proc p
      where p.oid = 'public.member_pay_offer_ranges(uuid,boolean)'::pg_catalog.regprocedure)
      is distinct from '68cf205adb996efd560194dcd7792751' then
    raise exception 'unexpected issue signals or pooled pay predecessor' using errcode = '55000';
  end if;
end;
$guard$;

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.intelligence.pay_practice_signals', 'boolean', 'Pay patterns',
   'Flag differences in pay for the same shift and repeated differences at one workplace.',
   'true', null, null, null, 45, 'intelligence', true, true, 'infinity');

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

revoke all on function public.get_issue_intelligence_signals(text) from public, anon, authenticated, service_role;
grant execute on function public.get_issue_intelligence_signals(text) to authenticated;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function' and schema_name = 'public'
  and pg_catalog.split_part(object_name, '(', 1) = 'get_issue_intelligence_signals'
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
