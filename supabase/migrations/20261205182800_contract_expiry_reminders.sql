-- BUG-UNIONGROUND-LOCAL-PROFILE-IS-READ-BY-NOTHING-AND-EVERY-UNION-SHARES-ONE-FOOTER-ADDRESS-20261122 (#9507).
-- Owner choice 2:
-- the contract end date on an organization's Local profile reminds that
-- organization's administrators 180 and 60 days before the contract ends,
-- counted on the organization's own clock. The notification dispatch run
-- (every five minutes) calls the service-only queue below before it delivers,
-- so a reminder goes out in the same run that queues it.
--
-- Each profile row remembers the end date each reminder was sent for. A
-- reminder is owed while the days left fall in its window and has not been
-- sent for the current end date. A changed end date (a new contract) owes
-- both again; a missed run catches up on the next one; a notice the member
-- deleted, or that retention removed, is not sent twice. An end date first
-- entered inside 60 days owes only the 60-day reminder, and a date already
-- passed, or an infinite one, owes nothing.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = pg_catalog.to_regprocedure('private.general_notice_outbound_topic(text)'))
    is distinct from 'dc89e11bb7620b8876a44c332389bab7' then
    raise exception 'unreviewed predecessor: private.general_notice_outbound_topic(text)' using errcode = '55000';
  end if;
end;
$preflight$;

alter table private.organization_local_profiles
  add column contract_notice_180_for date,
  add column contract_notice_60_for date;

comment on column private.organization_local_profiles.contract_notice_180_for is
  '#9507: the contract end date the six-month administrator reminder was last sent for. Written only by public.queue_contract_expiry_reminders.';
comment on column private.organization_local_profiles.contract_notice_60_for is
  '#9507: the contract end date the two-month administrator reminder was last sent for. Written only by public.queue_contract_expiry_reminders.';

insert into private.notification_copy (key, lang, title, body) values
  ('contract.expiry.180', 'en', 'Contract ends within six months',
   'Your contract ends on {date}. Open the Campaign profile to check the dates and plan for bargaining.'),
  ('contract.expiry.180', 'es', 'El contrato vence en menos de seis meses',
   'Tu contrato vence el {date}. Abre el Perfil de la campaña para revisar las fechas y planificar la negociación.'),
  ('contract.expiry.60', 'en', 'Contract ends within two months',
   'Your contract ends on {date}. Open the Campaign profile to check the dates and plan for bargaining.'),
  ('contract.expiry.60', 'es', 'El contrato vence en menos de dos meses',
   'Tu contrato vence el {date}. Abre el Perfil de la campaña para revisar las fechas y planificar la negociación.');

-- The reminders reach email and push under the administrator's existing
-- deadline preference, like the other dated general notices.
create or replace function private.general_notice_outbound_topic(p_key text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select case p_key
    when 'governance.leadership_claim.submitted' then 'deadlines'
    when 'workflow.reminder.task' then 'tasks'
    when 'workflow.reminder.event' then 'events'
    when 'bid.results.posted' then 'deadlines'
    when 'bid.results.corrected' then 'deadlines'
    when 'contract.expiry.180' then 'deadlines'
    when 'contract.expiry.60' then 'deadlines'
  end;
$function$;

-- The date as the recipient reads it: "June 3, 2027" or "3 de junio de 2027".
create function private.contract_notice_date(p_day date, p_lang text)
returns text
language sql
stable
set search_path = ''
as $function$
  select case when p_lang = 'es'
    then pg_catalog.to_char(p_day, 'FMDD') || ' de '
      || (array['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
                'septiembre', 'octubre', 'noviembre', 'diciembre'])[pg_catalog.date_part('month', p_day)::integer]
      || ' de ' || pg_catalog.to_char(p_day, 'YYYY')
    else pg_catalog.to_char(p_day, 'FMMonth FMDD, YYYY')
  end;
$function$;
revoke all on function private.contract_notice_date(date, text) from public, anon, authenticated, service_role;

create function public.queue_contract_expiry_reminders()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
declare
  profile record;
  notice_key text;
  queued integer := 0;
  profiles integer := 0;
  added integer;
begin
  for profile in
    select p.organization_id, p.contract_ends_on, p.contract_notice_180_for, p.contract_notice_60_for,
           p.contract_ends_on - private.local_day(private.record_time_zone(p.organization_id, null, null), pg_catalog.now()) as days_left
    from private.organization_local_profiles p
    where p.contract_ends_on is not null
      -- The profile save accepts 'infinity'; an endless contract owes nothing,
      -- and date arithmetic on it would stop every organization's reminders.
      and pg_catalog.isfinite(p.contract_ends_on)
      and p.contract_notice_60_for is distinct from p.contract_ends_on
    order by p.organization_id
    for update of p skip locked
  loop
    -- Inside 60 days only the two-month reminder is owed; the six-month one
    -- is owed once per end date before that.
    notice_key := case
      when profile.days_left between 0 and 60 then 'contract.expiry.60'
      when profile.days_left between 61 and 180
        and profile.contract_notice_180_for is distinct from profile.contract_ends_on then 'contract.expiry.180'
    end;
    continue when notice_key is null;

    insert into public.member_notifications (user_id, title, body, kind, copy_key, organization_id)
    select admins.user_id, copy.title,
           pg_catalog.replace(copy.body, '{date}', private.contract_notice_date(profile.contract_ends_on, copy.lang)),
           'general', notice_key, profile.organization_id
    from (
      select distinct grant_row.user_id
      from public.organization_role_grants grant_row
      join public.organization_memberships membership
        on membership.organization_id = grant_row.organization_id
       and membership.user_id = grant_row.user_id
       and membership.status = 'active'
      where grant_row.organization_id = profile.organization_id
        and grant_row.role = 'admin'
    ) admins
    left join public.member_profiles member on member.id = admins.user_id
    join private.notification_copy copy on copy.key = notice_key
      and copy.lang = case when member.language = 'es' then 'es' else 'en' end
    order by admins.user_id;
    get diagnostics added = row_count;

    update private.organization_local_profiles s
    set contract_notice_180_for = profile.contract_ends_on,
        contract_notice_60_for = case when notice_key = 'contract.expiry.60' then profile.contract_ends_on else s.contract_notice_60_for end
    where s.organization_id = profile.organization_id;
    queued := queued + added;
    profiles := profiles + 1;
  end loop;
  return pg_catalog.jsonb_build_object('profiles', profiles, 'queued', queued);
end;
end;
$function$;

revoke all on function public.queue_contract_expiry_reminders() from public, anon, authenticated, service_role;
grant execute on function public.queue_contract_expiry_reminders() to service_role;

comment on function public.queue_contract_expiry_reminders() is
  '#9507 owner choice 2: queues the 180- and 60-day contract-end reminders for each organization''s administrators, on the organization''s own clock, once per end date. Service role only; called by api/notifications-dispatch.js.';

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'function'
  and ((schema_name = 'public' and object_name = 'queue_contract_expiry_reminders()')
    or (schema_name = 'private' and object_name in ('contract_notice_date(p_day date, p_lang text)', 'general_notice_outbound_topic(p_key text)')))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

do $assert_contract_reminder_review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the contract reminders';
  end if;
end
$assert_contract_reminder_review$;

notify pgrst, 'reload schema';

commit;
