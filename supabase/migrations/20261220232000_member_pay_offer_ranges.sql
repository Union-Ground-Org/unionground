-- #14377. No release.
begin;

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible, organization_editable, release_at)
values
  ('features.rights.pay_offer_ranges', 'boolean', 'Anonymous pay ranges',
   'Members can compare rounded hourly rates and choose which pay offers to include.',
   'true', null, null, null, 2410, 'guidance_onboarding', true, true, 'infinity');

-- Not a column on the log: a covering steward or case reader may see a
-- shared entry, but must not learn whether it contributed to a range.
create table private.pay_offer_pool_consents (
  entry_id uuid primary key references public.member_evidence_log_entries(id) on delete cascade
);
alter table private.pay_offer_pool_consents enable row level security;
alter table private.pay_offer_pool_consents force row level security;
revoke all on table private.pay_offer_pool_consents from public, anon, authenticated, service_role;
comment on table private.pay_offer_pool_consents is
  '#14377: no direct reads or writes. One row per opted-in offer; no backfill or implied consent.';

create trigger a00_case_graph_lock before insert or update or delete on private.pay_offer_pool_consents
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.pay_offer_pool_consents
for each row execute function private.lock_case_graph_row_keys('', '');

-- Read only comparisons for the caller's own saved offer. No free-text
-- grouping keys, counts, other entry ids, or reporter data cross the API.
create function public.member_pay_offer_ranges(p_entry_id uuid, p_include boolean default null)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  offer public.member_evidence_log_entries%rowtype;
  monday date;
  bucket record;
  bounds jsonb := '{"shift":null,"week":null}'::jsonb;
  lo integer;
  hi integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.current_member_organization();
  if org is null or not coalesce(private.pay_and_proof_log_enabled(), false)
     or not coalesce(private.organization_feature_enabled(org, 'features.rights.pay_offer_ranges'), false) then
    raise exception 'pay ranges off' using errcode = '42501';
  end if;
  select * into offer from public.member_evidence_log_entries
  where id = p_entry_id and organization_id = org and user_id = caller
    and entry_kind = 'pay_offer' and archived_at is null
  for update;
  if not found then
    raise exception 'pay offer unavailable' using errcode = '42501';
  end if;
  if p_include then
    insert into private.pay_offer_pool_consents(entry_id) values (offer.id)
      on conflict (entry_id) do nothing;
  elsif not p_include then
    delete from private.pay_offer_pool_consents where entry_id = offer.id;
  end if;

  -- The logged local calendar day anchors the week, even for an overnight
  -- shift. Missing times can contribute to the week, never to a guessed shift.
  monday := pg_catalog.date_trunc('week', offer.pay_offer_shift_date::timestamp)::date;
  for bucket in
    with eligible as (
      select e.user_id, e.pay_offer_rate_cents as rate,
        e.pay_offer_shift_date = offer.pay_offer_shift_date
          and e.pay_offer_shift_start = offer.pay_offer_shift_start
          and e.pay_offer_shift_end = offer.pay_offer_shift_end as same_shift
      from public.member_evidence_log_entries e
      join private.pay_offer_pool_consents c on c.entry_id = e.id
      join public.organization_memberships m on m.organization_id = e.organization_id
        and m.user_id = e.user_id and m.status = 'active'
      where e.organization_id = org and e.entry_kind = 'pay_offer' and e.archived_at is null
        and e.pay_offer_shift_date between monday and monday + 6
        and pg_catalog.lower(e.pay_offer_facility) = pg_catalog.lower(offer.pay_offer_facility)
        and pg_catalog.lower(e.pay_offer_role) = pg_catalog.lower(offer.pay_offer_role)
        and pg_catalog.lower(e.pay_offer_agency) = pg_catalog.lower(offer.pay_offer_agency)
        and e.pay_offer_currency = offer.pay_offer_currency
    ), contributions as (
      select 'week' as scope, user_id, rate from eligible
      union all
      select 'shift', user_id, rate from eligible where same_shift
    ), workers as (
      select scope, user_id, pg_catalog.percentile_cont(0.5) within group (order by rate) as middle
      from contributions group by scope, user_id
    )
    select scope, pg_catalog.count(*) as n,
      pg_catalog.array_agg(middle order by middle) as ordered,
      pg_catalog.percentile_cont(0.5) within group (order by middle) as median,
      (select pg_catalog.jsonb_object_agg(c.rate::text, true)
         from contributions c where c.scope = workers.scope and c.rate % 500 = 0) as edges
    from workers group by scope having pg_catalog.count(*) >= 5
  loop
    -- 5–6 workers: one median band. From 7 trim two workers at each
    -- extreme. Move every boundary off *all* real rates, including repeats.
    lo := pg_catalog.floor((case when bucket.n < 7 then bucket.median else bucket.ordered[3] end) / 500)::integer * 500;
    hi := pg_catalog.floor((case when bucket.n < 7 then bucket.median else bucket.ordered[bucket.n - 2] end) / 500)::integer * 500 + 500;
    while bucket.edges ? lo::text loop lo := lo - 500; end loop;
    while bucket.edges ? hi::text loop hi := hi + 500; end loop;
    bounds := pg_catalog.jsonb_set(bounds, array[bucket.scope],
      pg_catalog.jsonb_build_object('lowCents', lo, 'highCents', hi, 'middle', bucket.n < 7));
  end loop;
  return bounds || pg_catalog.jsonb_build_object('included',
    exists (select 1 from private.pay_offer_pool_consents where entry_id = offer.id));
end;
end;
$function$;
revoke all on function public.member_pay_offer_ranges(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.member_pay_offer_ranges(uuid, boolean) to authenticated;

-- Keep #14375 archive and file handling; erase the opt-in in the same transaction.
create or replace function public.archive_member_evidence_log_entry(p_entry_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  entry_row public.member_evidence_log_entries%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  org := private.current_member_organization();
  if org is null or not private.organization_feature_enabled(org, 'features.rights.pay_and_proof_log') then
    raise exception 'pay and proof log off' using errcode = '42501';
  end if;
  select * into entry_row from public.member_evidence_log_entries
  where id = p_entry_id and user_id = caller and organization_id = org and archived_at is null
  for update;
  if entry_row.id is null then
    raise exception 'entry unavailable' using errcode = '42501';
  end if;
  delete from private.pay_offer_pool_consents where entry_id = entry_row.id;
  delete from public.sensitive_evidence_log_chunks c
  where c.file_id in (
    select f.id from public.member_evidence_log_files f where f.entry_id = entry_row.id
  );
  update public.member_evidence_log_files
     set removal_requested_at = coalesce(removal_requested_at, pg_catalog.now()),
         removal_id = coalesce(removal_id, extensions.gen_random_uuid()),
         cleanup_requested_at = case when confirmed_at is null then coalesce(cleanup_requested_at, pg_catalog.now()) else cleanup_requested_at end
   where entry_id = entry_row.id;
  update public.member_evidence_log_entries
     set archived_at = pg_catalog.now(),
         title = '[deleted]',
         notes = null,
         occurred_at = null,
         hours_worked = null,
         work_date = null,
         pay_offer_facility = null,
         pay_offer_shift_date = null,
         pay_offer_shift_start = null,
         pay_offer_shift_end = null,
         pay_offer_role = null,
         pay_offer_rate_cents = null,
         pay_offer_currency = null,
         pay_offer_agency = null,
         witness_name = null,
         witness_contact = null,
         shared_with_steward = false,
         shared_at = null,
         attached_case_id = null,
         attached_at = null,
         updated_at = pg_catalog.now()
   where id = entry_row.id;
  return pg_catalog.jsonb_build_object('archived', true, 'deleted', true, 'id', entry_row.id);
end;
end;
$function$;
revoke all on function public.archive_member_evidence_log_entry(uuid) from public, anon, authenticated, service_role;
grant execute on function public.archive_member_evidence_log_entry(uuid) to authenticated;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'pay_offer_pool_consents'
  and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
  or (s.kind = 'function' and s.schema_name = 'public'
    and pg_catalog.split_part(s.object_name, '(', 1) in ('archive_member_evidence_log_entry', 'member_pay_offer_ranges'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
