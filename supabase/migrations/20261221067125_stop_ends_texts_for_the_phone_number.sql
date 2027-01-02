-- BUG-UNIONGROUND-STOP-NOT-RECORDED-WHILE-ANOTHER-ORGANIZATION-IS-OPEN-20261224 (#16018)
-- A stop word ended a text consent only while the person's open chapter
-- belonged to the organization that had texted them. With another
-- organization open it changed nothing, and the next text went out once they
-- switched back. Now a stop counts for the phone number: every consent for
-- that number ends, for every account and in every organization, whatever is
-- open. Coming back takes the member's own switch in Settings, in each
-- organization separately (public.set_my_sms_consent, unchanged).
--
-- What one organization can see stays its own: the entry in its operations
-- list counts only its own consents, and says so when it had none. Nothing is
-- written for the other organizations, so none learns that the person belongs
-- to another one.
--
-- A stop from a number nobody has given us is still kept, as the digest the
-- server makes of it and never as the number. No consent is on by itself
-- afterwards, because only the member's own switch ever turns one on.
--
-- A stop is also kept when the organization's Twilio setup is gone from its
-- integrations. Before, that error undid the stop with everything else.
--
-- One function is replaced. No table, row, grant or index changes, and no
-- table is locked. private.lock_case_graph comes first, as in every writer of
-- these tables: it lets one of them run at a time, so a stop and a member's
-- switch, or a stop and a text that is about to go out, cannot cross.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.record_twilio_inbound_consent(uuid,text,text,text,text,text)'::pg_catalog.regprocedure))
    is distinct from '8681d24580584afe303a0110cdb8b41a' then
    raise exception 'unreviewed predecessor: public.record_twilio_inbound_consent' using errcode = '55000';
  end if;
end;
$predecessor$;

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
declare
  affected integer;
  event_id uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  affected := 0;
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

  -- A stop is never lost over the state of the organization's own setup.
  if p_event_type <> 'opt_out' and not exists (
    select 1 from public.organization_integrations integration
    where integration.organization_id = p_organization_id and integration.provider = 'twilio'
  ) then
    raise exception 'integration unavailable' using errcode = 'P0002';
  end if;

  if p_event_type = 'opt_out' then
    -- By phone number alone: not by account, open chapter or organization.
    with ended as (
      update private.member_sms_preferences preference
      set consented = false, consented_at = null, revoked_at = pg_catalog.clock_timestamp(), updated_at = pg_catalog.clock_timestamp()
      where preference.phone_e164 = p_from_e164 and preference.consented
      returning preference.organization_id
    )
    -- Only the texting organization's own consents are counted: its staff read
    -- this number, and it must not say that the person belongs elsewhere too.
    select pg_catalog.count(*)::integer into affected
    from ended where ended.organization_id = p_organization_id;
    if affected = 0 then
      update public.integration_jobs set error_code = 'no_active_consent' where id = event_id;
    end if;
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
$function$;
revoke all on function public.record_twilio_inbound_consent(uuid,text,text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.record_twilio_inbound_consent(uuid,text,text,text,text,text) to service_role;

notify pgrst, 'reload schema';
commit;
