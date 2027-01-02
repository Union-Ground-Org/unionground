-- A check-in can be completed only once, while its delivery is still shown.
begin;

set local lock_timeout = '5s';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc)
      from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(
        'public.respond_contextual_pulse(uuid,jsonb,boolean)'
      )) is distinct from '37424b00f78421a250fbaa12a1613da2' then
    raise exception 'unexpected predecessor for public.respond_contextual_pulse(uuid,jsonb,boolean)'
      using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION public.respond_contextual_pulse(p_event_id uuid, p_response jsonb DEFAULT NULL::jsonb, p_dismiss boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.engagement_selected_organization();
  actor uuid := (select auth.uid());
  event_row public.organization_pulse_events%rowtype;
  prompt public.organization_pulse_prompts%rowtype;
begin
  if not private.mfa_satisfied() or not private.is_organization_member(org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  select * into event_row from public.organization_pulse_events
  where id = p_event_id and organization_id = org and user_id = actor
  for update;
  if not found or event_row.state is distinct from 'shown' then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select * into prompt from public.organization_pulse_prompts where id = event_row.prompt_id;
  if p_dismiss then
    update public.organization_pulse_events
    set state = 'dismissed', response_value = null, responded_at = null, updated_at = pg_catalog.now()
    where id = event_row.id;
  else
    if p_response is null or not exists (
      select 1 from pg_catalog.jsonb_array_elements(prompt.options) option
      where option = p_response
         or option -> 'value' = p_response
         or pg_catalog.to_jsonb(option ->> 'value') = p_response
    ) then raise exception 'response is not a prompt option' using errcode = '22023'; end if;
    update public.organization_pulse_events
    set state = 'responded', response_value = p_response,
        responded_at = pg_catalog.now(), updated_at = pg_catalog.now()
    where id = event_row.id;
  end if;
  return pg_catalog.jsonb_build_object(
    'eventId', event_row.id,
    'state', case when p_dismiss then 'dismissed' else 'responded' end
  );
end;
end;
$function$;

commit;
