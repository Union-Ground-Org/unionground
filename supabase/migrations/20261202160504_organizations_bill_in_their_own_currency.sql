-- REQ-UNIONGROUND-MONEY-WRITES-NAME-THEIR-CURRENCY-20261201 (#11327), part 2:
-- organizations bill in their own currency, and dues can be switched off.
--
-- Owner order (relayed by the maintainers, Dec 2, 2026, 9:01 AM ET): turn currency
-- on. An organization's currency defaults from its country (#11315 gave every
-- organization one); a union admin can change it, or switch the dues function
-- off for the organization. Part 1 (20261202151000) made every money write
-- name the currency its amount was parsed in, so opening the setting cannot
-- store an amount at the wrong scale.
--
-- 1. private.country_default_currency maps an ISO 3166 alpha-2 country to its
--    supported currency (src/lib/money.js COUNTRY_CURRENCIES; a test pins the
--    two); any other country starts in US dollars.
-- 2. limits.money.currency allows the 22 supported currencies. Changing it
--    still goes through the change guard (exclusive currency lock; refused
--    once money is recorded).
-- 3. A new organization, or one whose country changes, takes its country's
--    currency, unless an admin picked another or money is already recorded
--    (then the currency stays and the country change still saves). Existing
--    organizations outside the United States take theirs now on the same
--    terms; organizations in the United States stay in US dollars.
-- 4. features.dues.enabled (default on, member-visible): off refuses every
--    staff dues RPC (through private.dues_require_financial_hat), every new
--    member checkout, and dues reminders. Recorded money and settlements of
--    checkouts already open are untouched.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog;

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.dues_require_financial_hat(text)'::regprocedure)
    is distinct from '7ab071e7a8406d378de63ead2bdba68f' then
    raise exception 'unreviewed predecessor: private.dues_require_financial_hat' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.plan_dues_reminder_attempts(integer,date)'::regprocedure)
    is distinct from '6a17539d5132f2154b5480e223ae8eb1' then
    raise exception 'unreviewed predecessor: public.plan_dues_reminder_attempts' using errcode = '55000';
  end if;
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'public.dispatch_dues_reminder_attempt(uuid,integer,integer,text,text)'::regprocedure)
    is distinct from '18f4f0bb223257ba33e85b9fe2b7a6cf' then
    raise exception 'unreviewed predecessor: public.dispatch_dues_reminder_attempt' using errcode = '55000';
  end if;
  if (select d.allowed_values from public.platform_setting_definitions d where d.key = 'limits.money.currency')
    is distinct from array['USD'] then
    raise exception 'limits.money.currency is not held at US dollars' using errcode = '55000';
  end if;
  if exists (select 1 from public.platform_setting_definitions d where d.key = 'features.dues.enabled') then
    raise exception 'features.dues.enabled already defined' using errcode = '55000';
  end if;
  if pg_catalog.to_regprocedure('private.country_default_currency(text)') is not null then
    raise exception 'private.country_default_currency already exists' using errcode = '55000';
  end if;
end
$preflight$;

-- 1. A country's currency.
create function private.country_default_currency(p_country text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case
    when country.code in ('AU') then 'AUD'
    when country.code in ('BR') then 'BRL'
    when country.code in ('CA') then 'CAD'
    when country.code in ('CH', 'LI') then 'CHF'
    when country.code in ('CL') then 'CLP'
    when country.code in ('DK') then 'DKK'
    when country.code in ('AD', 'AT', 'BE', 'CY', 'DE', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MC', 'ME', 'MT', 'NL', 'PT', 'SI', 'SK', 'SM', 'VA', 'XK') then 'EUR'
    when country.code in ('GB') then 'GBP'
    when country.code in ('HK') then 'HKD'
    when country.code in ('IL') then 'ILS'
    when country.code in ('IN') then 'INR'
    when country.code in ('JP') then 'JPY'
    when country.code in ('KR') then 'KRW'
    when country.code in ('MX') then 'MXN'
    when country.code in ('NO') then 'NOK'
    when country.code in ('NZ') then 'NZD'
    when country.code in ('PH') then 'PHP'
    when country.code in ('PL') then 'PLN'
    when country.code in ('SE') then 'SEK'
    when country.code in ('SG') then 'SGD'
    when country.code in ('ZA') then 'ZAR'
    else 'USD'
  end
  from (select pg_catalog.upper(pg_catalog.btrim(coalesce(p_country, ''))) as code) country
$function$;
comment on function private.country_default_currency(text) is
  'REQ-UNIONGROUND-MONEY-WRITES-NAME-THEIR-CURRENCY-20261201 (#11327): the supported currency of an ISO 3166 alpha-2 country (src/lib/money.js COUNTRY_CURRENCIES); US dollars for any other.';
revoke all on function private.country_default_currency(text) from public, anon, authenticated, service_role;

-- 2. The setting opens to every supported currency.
update public.platform_setting_definitions
set allowed_values = array['USD', 'CAD', 'EUR', 'GBP', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'MXN', 'BRL', 'INR', 'ZAR', 'SGD', 'HKD', 'PHP', 'ILS', 'JPY', 'KRW', 'CLP'],
    description = 'The currency this organization bills dues and records chapter money in. It starts as the currency of the organization''s country and can change only before any money is recorded in it.'
where key = 'limits.money.currency';

-- 3. A new organization, or one whose country changes, takes its country's currency.
create function private.organization_currency_follows_country()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_target text;
  v_current text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  v_target := private.country_default_currency(new.country);
  if tg_op = 'UPDATE' then
    if new.country is not distinct from old.country then
      return null;
    end if;
    v_current := private.organization_currency(new.id);
    -- An admin's own pick is kept: the currency follows only while it is
    -- still the old country's.
    if v_current is distinct from private.country_default_currency(old.country)
       or v_current = v_target then
      return null;
    end if;
  elsif v_target = 'USD' then
    return null;
  end if;
  -- The stored row is written here, not read: the currency is a text setting,
  -- and release_at holds only booleans, so no hold applies to it. Reads go
  -- through private.organization_currency (the hold-aware effective value).
  begin
    if v_target = 'USD' then
      delete from public.organization_setting_values
      where organization_id = new.id and setting_key = 'limits.money.currency';
    else
      insert into public.organization_setting_values (organization_id, setting_key, value, updated_by)
      values (new.id, 'limits.money.currency', pg_catalog.to_jsonb(v_target), coalesce((select auth.uid()), new.created_by))
      on conflict (organization_id, setting_key)
      do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = pg_catalog.now();
    end if;
  exception when object_not_in_prerequisite_state then
    -- Money is already recorded in the current currency: it stays, and the
    -- country change still saves.
    if sqlerrm <> 'organization currency in use' then
      raise;
    end if;
  end;
  return null;
end;
$function$;
comment on function private.organization_currency_follows_country() is
  'REQ-UNIONGROUND-MONEY-WRITES-NAME-THEIR-CURRENCY-20261201 (#11327): sets a new organization''s currency from its country, and moves it with a country change while it is still the old country''s and no money is recorded.';
revoke all on function private.organization_currency_follows_country() from public, anon, authenticated, service_role;
create trigger b30_organization_currency_follows_country
  after insert or update of country on public.organizations
  for each row execute function private.organization_currency_follows_country();

-- Existing organizations outside the United States take their country's
-- currency now, unless money is already recorded.
do $backfill$
declare
  r record;
begin
  for r in
    select o.id, o.created_by, private.country_default_currency(o.country) as currency
    from public.organizations o
    where private.country_default_currency(o.country) <> 'USD'
      and not exists (
        select 1 from public.organization_setting_values v
        where v.organization_id = o.id and v.setting_key = 'limits.money.currency'
      )
    order by o.id
  loop
    begin
      insert into public.organization_setting_values (organization_id, setting_key, value, updated_by)
      values (r.id, 'limits.money.currency', pg_catalog.to_jsonb(r.currency), r.created_by);
    exception when object_not_in_prerequisite_state then
      if sqlerrm <> 'organization currency in use' then
        raise;
      end if;
      raise notice 'organization % keeps US dollars: money is recorded', r.id;
    end;
  end loop;
end
$backfill$;

-- 4. Dues can be switched off.
insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum,
   allowed_values, sort_order, category, member_visible)
values
  ('features.dues.enabled', 'boolean', 'Dues',
   'Run dues for this organization: bills, payments, checkout and reminders. Off hides the dues screens and refuses every dues change; money already recorded stays.',
   'true', null, null, null, 125, 'general', true);

CREATE OR REPLACE FUNCTION private.dues_require_financial_hat(p_selected_hat text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := private.current_member_organization();
begin
  if org is null or (select auth.uid()) is null then
    raise exception 'dues authorization required' using errcode = '42501';
  end if;
  if not private.mfa_satisfied() then
    raise exception 'dues financial role or MFA required' using errcode = '42501';
  end if;
  if p_selected_hat not in ('admin', 'vp')
     or not private.has_organization_role(org, array[p_selected_hat])
     or not exists (
       select 1 from private.dues_financial_identity_selections selection
       where selection.organization_id = org
         and selection.user_id = (select auth.uid())
         and selection.selected_hat = p_selected_hat
     ) then
    raise exception 'dues financial identity or MFA required' using errcode = '42501';
  end if;
  -- #11327: an organization can switch dues off.
  if not private.organization_feature_enabled(org, 'features.dues.enabled') then
    raise exception 'dues are switched off' using errcode = '55000';
  end if;
  return org;
end;
$function$;

-- fixed-zone: unchanged from the live planner; #9446 moves the dues day to the group's zone.
CREATE OR REPLACE FUNCTION public.plan_dues_reminder_attempts(p_limit integer, p_today date DEFAULT ((now() AT TIME ZONE 'America/New_York'::text))::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  inserted_count integer;
  reminder_window date;
begin
  -- A case-graph writer (dues_reminder_attempts): the transaction entry gate
  -- comes first, as 20260907151000 installed it for the prior definition.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 500 or p_today is null then
    raise exception 'invalid dues reminder planning limit' using errcode = '22023';
  end if;
  reminder_window := date_trunc('month', p_today)::date;
  -- An obligation already planned this month is left out before the limit, so
  -- a full run never re-reads the same oldest rows (#9548). What is left is
  -- taken in turns across organizations, each one's oldest first, so one
  -- organization's backlog cannot fill a run for the others.
  with candidates as materialized (
    select ranked.organization_id, ranked.id
    from (
      select obligation.organization_id, obligation.id, obligation.due_on,
        pg_catalog.row_number() over (
          partition by obligation.organization_id
          order by obligation.due_on asc, obligation.id asc
        ) as organization_turn
      from public.dues_obligations obligation
      where obligation.due_on < p_today
        and not exists (
          select 1 from public.dues_reminder_attempts attempt
          where attempt.organization_id = obligation.organization_id
            and attempt.obligation_id = obligation.id
            and attempt.policy_window = reminder_window
            and attempt.channel = 'in_app'
        )
        and private.organization_feature_enabled(obligation.organization_id, 'features.notifications.dues_reminders')
        and private.organization_feature_enabled(obligation.organization_id, 'features.dues.enabled')
        and obligation.due_on <= p_today - private.organization_limit(obligation.organization_id, 'limits.notifications.dues_reminder_days_past_due')
        and private.dues_balance_cents(obligation.organization_id, obligation.id) > 0
    ) ranked
    order by ranked.organization_turn asc, ranked.due_on asc, ranked.id asc
    limit p_limit
  ), inserted as (
    insert into public.dues_reminder_attempts (organization_id, obligation_id, policy_window, channel)
    select organization_id, id, reminder_window, 'in_app'
    from candidates
    on conflict (organization_id, obligation_id, policy_window, channel) do nothing
    returning id
  )
  select count(*) into inserted_count from inserted;
  return inserted_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.dispatch_dues_reminder_attempt(p_attempt_id uuid, p_expected_attempt_count integer, p_lease_epoch integer, p_outcome text, p_outbound_delivery_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  attempt public.dues_reminder_attempts%rowtype;
  recipient uuid;
  notification uuid;
  delivery_state text;
  delivery_suffix text;
  copy_row private.notification_copy;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  delivery_state := p_outcome;
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_outcome not in ('sent', 'deferred', 'failed', 'blocked')
     or p_outbound_delivery_key is not null then
    raise exception 'invalid dues reminder outcome' using errcode = '22023';
  end if;
  select * into attempt
  from public.dues_reminder_attempts row
  where row.id = p_attempt_id
  for update;
  if not found then
    raise exception 'dues reminder attempt not found' using errcode = '22023';
  end if;
  if attempt.state <> 'leased'
     or attempt.lease_epoch <> p_lease_epoch
     or attempt.attempt_count <> p_expected_attempt_count
     or attempt.lease_expires_at <= pg_catalog.now() then
    raise exception 'stale dues reminder lease' using errcode = 'PT409';
  end if;
  -- #11327: an organization that switched dues off sends no reminder, even one
  -- planned before the switch; the attempt ends blocked.
  if p_outcome = 'sent'
     and not private.organization_feature_enabled(attempt.organization_id, 'features.dues.enabled') then
    delivery_state := 'blocked';
  end if;
  select subject.user_id into recipient
  from public.dues_obligations obligation
  join public.dues_member_subjects subject
    on subject.organization_id = obligation.organization_id
   and subject.id = obligation.member_subject_id
  where obligation.organization_id = attempt.organization_id
    and obligation.id = attempt.obligation_id;

  if delivery_state = 'sent' and recipient is not null then
    delivery_suffix := case when attempt.channel = 'email' then 'email' else 'in-app' end;
    insert into public.dues_notification_deliveries (
      organization_id, reminder_attempt_id, channel, delivery_key, state
    ) values (
      attempt.organization_id, attempt.id, attempt.channel,
      'dues-reminder:' || attempt.id::text || ':' || delivery_suffix,
      'queued'
    ) on conflict (organization_id, reminder_attempt_id, channel) do nothing;
    select delivery.notification_id into notification
    from public.dues_notification_deliveries delivery
    where delivery.organization_id = attempt.organization_id
      and delivery.reminder_attempt_id = attempt.id
      and delivery.channel = attempt.channel
    for update;
    if notification is null then
      select * into copy_row
      from private.notification_copy entry
      where entry.key = 'dues.reminder'
        and entry.lang = coalesce(
          (select profile.language from public.member_profiles profile
            where profile.id = recipient), 'en');
      if copy_row.key is null then
        select * into copy_row
        from private.notification_copy entry
        where entry.key = 'dues.reminder' and entry.lang = 'en';
      end if;
      if copy_row.key is null then
        raise exception 'unknown notification copy key: dues.reminder';
      end if;
      insert into public.member_notifications (user_id, title, body, kind)
      values (
        recipient,
        copy_row.title,
        copy_row.body,
        'dues'
      ) returning id into notification;
      update public.dues_notification_deliveries
      set notification_id = notification,
          state = 'sent',
          updated_at = pg_catalog.now()
      where organization_id = attempt.organization_id
        and reminder_attempt_id = attempt.id
        and channel = attempt.channel;
    end if;
  elsif delivery_state = 'sent' then
    delivery_state := 'blocked';
  end if;
  update public.dues_reminder_attempts
  set state = delivery_state,
      lease_owner = null,
      lease_expires_at = null,
      outcome_code = delivery_state,
      updated_at = pg_catalog.now()
  where id = attempt.id;
  return pg_catalog.jsonb_build_object(
    'id', attempt.id,
    'state', delivery_state,
    'notificationId', notification
  );
end;
$function$;

-- A member opens no new checkout while dues are switched off. Checkouts
-- already open still settle (service-role paths insert no reservation).
create function private.dues_checkout_requires_dues_on()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not private.organization_feature_enabled(new.organization_id, 'features.dues.enabled') then
    raise exception 'dues are switched off' using errcode = '55000';
  end if;
  return new;
end;
$function$;
comment on function private.dues_checkout_requires_dues_on() is
  'REQ-UNIONGROUND-MONEY-WRITES-NAME-THEIR-CURRENCY-20261201 (#11327): refuses a new dues checkout reservation while the organization has dues switched off.';
revoke all on function private.dues_checkout_requires_dues_on() from public, anon, authenticated, service_role;
create trigger b05_dues_checkout_requires_dues_on
  before insert on public.dues_checkout_reservations
  for each row execute function private.dues_checkout_requires_dues_on();

-- The account-lifecycle trigger review follows every new or changed function
-- and trigger a lifecycle trigger reaches.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where pg_catalog.split_part(surface.object_name, '(', 1) in (
  'country_default_currency', 'organization_currency_follows_country', 'dues_checkout_requires_dues_on',
  'dues_require_financial_hat', 'plan_dues_reminder_attempts', 'dispatch_dues_reminder_attempt',
  'b30_organization_currency_follows_country', 'b05_dues_checkout_requires_dues_on')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
