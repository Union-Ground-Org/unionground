-- Rollback for supabase/migrations/20261221067125_stop_ends_texts_for_the_phone_number.sql (#16018).
-- Puts back the function of 20260830234000 as 20260907151000 wrapped it. That
-- brings the fault back: a stop is not recorded while the person has another
-- organization open. Consents that a stop has already ended stay ended.
-- It refuses when a later migration has changed the function.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $installed$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.record_twilio_inbound_consent(uuid,text,text,text,text,text)'::pg_catalog.regprocedure))
    is distinct from '030d228f6c8066fc432c0a15545a5e70' then
    raise exception 'public.record_twilio_inbound_consent changed since 20261221067125' using errcode = '55000';
  end if;
end;
$installed$;

create or replace function public.record_twilio_inbound_consent(
  p_organization_id uuid,
  p_provider_reference_digest text,
  p_from_e164 text,
  p_from_phone_digest text,
  p_event_type text,
  p_keyword text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  affected integer := 0;
  event_id uuid;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_provider_reference_digest !~ '^[a-f0-9]{64}$'
     or p_from_phone_digest !~ '^[a-f0-9]{64}$'
     or p_from_e164 !~ '^\+[1-9][0-9]{7,14}$'
     or p_event_type not in ('opt_in','opt_out','help','unknown')
     or pg_catalog.char_length(coalesce(p_keyword, '')) > 24 then
    raise exception 'invalid inbound callback' using errcode = '22023';
  end if;
  insert into public.integration_jobs (
    organization_id, provider, job_kind, status, idempotency_key, processed_count,
    request_digest, provider_reference_digest, provider_status
  ) values (
    p_organization_id, 'twilio', 'sms_consent', 'running',
    'sms-consent:' || p_provider_reference_digest, 0,
    p_from_phone_digest, p_provider_reference_digest, p_event_type
  ) on conflict (organization_id, idempotency_key) where idempotency_key is not null do nothing
  returning id into event_id;
  if event_id is null then return true; end if;

  if not exists (
    select 1 from public.organization_integrations integration
    where integration.organization_id = p_organization_id and integration.provider = 'twilio'
  ) then
    raise exception 'integration unavailable' using errcode = 'P0002';
  end if;

  if p_event_type = 'opt_out' then
    update private.member_sms_preferences preference
    set consented = false, consented_at = null, revoked_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
    from public.member_profiles profile
    join public.chapters chapter on chapter.id = profile.chapter_id
    where preference.user_id = profile.id and preference.phone_e164 = p_from_e164
      and preference.organization_id = p_organization_id
      and chapter.organization_id = p_organization_id;
    get diagnostics affected = row_count;
  elsif p_event_type = 'opt_in' then
    -- Twilio's ordinary inbound webhook has no authenticated event timestamp or
    -- ordering cursor. A delayed first delivery of an older START can therefore
    -- arrive after a newer STOP. Keep callback STOP sticky and require the
    -- member's authenticated set_my_sms_consent action to restore eligibility.
    update public.integration_jobs
    set provider_status = 'suppressed',
        error_code = 'authenticated_reconsent_required',
        updated_at = pg_catalog.now()
    where id = event_id;
  end if;
  update public.integration_jobs set status = 'success', processed_count = affected,
    updated_at = pg_catalog.now() where id = event_id;
  return true;
end;
end;
$function$;
revoke all on function public.record_twilio_inbound_consent(uuid,text,text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.record_twilio_inbound_consent(uuid,text,text,text,text,text) to service_role;

notify pgrst, 'reload schema';
commit;
