-- #15221: The settlement's scope is a snapshot at the last save. After a
-- case backfill, count it only in the current case chapter and organization.
-- Keep the chapter clock, settled outcome, undo exclusion and money floor.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.get_case_settlement_summary(text)'::regprocedure)
     is distinct from '2fc6146a85e4e42d35784c5c02fea32c' then
    raise exception 'unreviewed predecessor: public.get_case_settlement_summary(text)' using errcode = '55000';
  end if;
end;
$predecessor$;

create or replace function public.get_case_settlement_summary(p_chapter_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid;
  today date;
  first_quarter date;
  result jsonb;
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'settlement summary unavailable' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  select ch.organization_id into org from public.chapters ch where ch.id = p_chapter_id;
  if org is null
     or org is distinct from private.current_member_organization()
     or private.organization_is_platform(org)
     or not (coalesce(private.member_has_chapter_role(p_chapter_id, array['coordinator', 'admin', 'vp']), false)
       or coalesce(private.has_organization_role(org, array['coordinator', 'advisor', 'admin', 'vp']), false)) then
    raise exception 'settlement summary unavailable' using errcode = '42501';
  end if;
  today := private.chapter_local_day(p_chapter_id);
  first_quarter := (pg_catalog.date_trunc('quarter', today::timestamp) - interval '9 months')::date;

  with quarters as (
    select q.n, (first_quarter + pg_catalog.make_interval(months => 3 * q.n))::date as starts_on
    from pg_catalog.generate_series(0, 3) q(n)
  ),
  settled as (
    select s.settled_on, s.outcome_types,
      coalesce(s.back_pay_cents, 0) + coalesce(s.other_money_cents, 0) as money,
      (not c.is_restricted
        or (private.member_case_visible_to_caller(c.id)
          and (c.user_id = (select auth.uid()) or coalesce(private.casework_staff_can_access(c.id), false)))) as amount_included
    from private.case_settlements s
    join public.member_cases c on c.id = s.case_id
    join public.member_case_outcomes o on o.case_id = s.case_id and o.outcome = 'settled'
    where c.organization_id = org
      and c.chapter_id = p_chapter_id
      and s.settled_on >= first_quarter
      and c.learning_undone_at is null
  ),
  per_quarter as (
    select q.n, q.starts_on,
      pg_catalog.count(x.settled_on)::integer as settlements,
      (pg_catalog.count(*) filter (where 'back_pay' = any (x.outcome_types)))::integer as back_pay,
      (pg_catalog.count(*) filter (where 'reinstatement' = any (x.outcome_types)))::integer as reinstatement,
      (pg_catalog.count(*) filter (where 'policy_change' = any (x.outcome_types)))::integer as policy_change,
      (pg_catalog.count(*) filter (where 'other' = any (x.outcome_types)))::integer as other,
      coalesce(pg_catalog.sum(x.money) filter (where x.amount_included), 0)::bigint as money_cents,
      (pg_catalog.count(*) filter (where x.amount_included and x.money > 0))::integer as money_settlements
    from quarters q
    left join settled x
      on x.settled_on >= q.starts_on
     and x.settled_on < (q.starts_on + interval '3 months')::date
    group by q.n, q.starts_on
  )
  select pg_catalog.jsonb_build_object(
    'floor', 3,
    'quarters', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'quarter', pg_catalog.to_char(p.starts_on, 'YYYY') || '-Q' || pg_catalog.date_part('quarter', p.starts_on)::integer,
      'startsOn', p.starts_on,
      'settlements', p.settlements,
      'byType', pg_catalog.jsonb_build_object(
        'back_pay', p.back_pay, 'reinstatement', p.reinstatement,
        'policy_change', p.policy_change, 'other', p.other),
      'moneyCents', case when p.money_settlements < 3 then null else p.money_cents end,
      'moneySettlements', case when p.money_settlements < 3 then null else p.money_settlements end,
      'moneyWithheld', p.money_settlements < 3
    ) order by p.n), '[]'::jsonb))
  into result
  from per_quarter p;
  return result;
end;
$function$;

revoke all on function public.get_case_settlement_summary(text) from public, anon, authenticated, service_role;
grant execute on function public.get_case_settlement_summary(text) to authenticated;

notify pgrst, 'reload schema';
commit;
