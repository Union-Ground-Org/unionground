-- #10068.
-- Re-emit the account-deletion reconciliation generation, including its case graph lock.
-- A completed delivery is terminal for its existing context key.
begin;

set local lock_timeout = '5s';

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc)
      from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(
        'private.engagement_evaluate_contextual_pulse_scoped(text,text)'
      )) is distinct from '3fe8ed42bca2b01e073676388a6185c4' then
    raise exception 'unexpected predecessor for private.engagement_evaluate_contextual_pulse_scoped(text,text)'
      using errcode = '55000';
  end if;
end;
$predecessor$;

CREATE OR REPLACE FUNCTION private.engagement_evaluate_contextual_pulse_scoped(p_event_key text, p_context_key text)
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
  chapter text := private.current_member_chapter();
  prompt public.organization_pulse_prompts%rowtype;
  event_row public.organization_pulse_events%rowtype;
begin
  if not private.mfa_satisfied() or not private.is_organization_member(org) then
    raise exception 'active organization membership required' using errcode = '42501';
  end if;
  if pg_catalog.lower(pg_catalog.btrim(coalesce(p_event_key, ''))) !~ '^[a-z0-9._:-]{1,80}$'
     or pg_catalog.btrim(coalesce(p_context_key, '')) !~ '^[a-zA-Z0-9._:-]{1,120}$' then
    raise exception 'invalid pulse context' using errcode = '22023';
  end if;
  select candidate.* into prompt
  from public.organization_pulse_prompts candidate
  where candidate.organization_id = org
    and candidate.active
    and candidate.event_key = pg_catalog.lower(pg_catalog.btrim(p_event_key))
    and (candidate.chapter_id is null or candidate.chapter_id = chapter)
    and not exists (
      select 1 from public.organization_pulse_events previous
      where previous.prompt_id = candidate.id
        and previous.user_id = actor
        and previous.updated_at > pg_catalog.now() - pg_catalog.make_interval(hours => candidate.cooldown_hours)
    )
    and not exists (
      select 1 from public.organization_pulse_events completed
      where completed.prompt_id = candidate.id
        and completed.user_id = actor
        and completed.context_key = pg_catalog.btrim(p_context_key)
        and completed.state <> 'shown'
    )
  order by (candidate.chapter_id is not null) desc, candidate.updated_at desc
  limit 1;
  if not found then return null; end if;
  insert into public.organization_pulse_events as delivery (
    organization_id, prompt_id, user_id, context_key
  ) values (org, prompt.id, actor, pg_catalog.btrim(p_context_key))
  on conflict (prompt_id, user_id, context_key) do update
    set shown_at = excluded.shown_at, state = 'shown', response_value = null,
        responded_at = null, updated_at = pg_catalog.now()
    where delivery.state = 'shown'
  returning * into event_row;
  if not found then return null; end if;
  return pg_catalog.jsonb_build_object(
    'eventId', event_row.id,
    'promptId', prompt.id,
    'question', prompt.question,
    'options', prompt.options,
    'contextKey', event_row.context_key
  );
end;
end;
$function$;

commit;
