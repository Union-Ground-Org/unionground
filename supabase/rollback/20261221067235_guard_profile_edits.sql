-- #15979: Restore the prior full-profile writer. Revert patch clients first.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_my_profile_details_v2(jsonb)'::regprocedure))
    is distinct from '300f26b9c8ee8798afce5cc4762b7b23' then
    raise exception 'unreviewed successor: public.set_my_profile_details_v2' using errcode = '55000';
  end if;
end;
$preflight$;

CREATE OR REPLACE FUNCTION public.set_my_profile_details_v2(p_details jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.member_pin_require_full_session();
declare
  before_state jsonb;
begin
  if auth.uid() is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p_details) is distinct from 'object'
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_details) k
       where k not in ('pronouns','jobTitle','worksite','shift','classification','phone','detailsVisibility','phoneVisibility'))
     or exists (select 1 from pg_catalog.jsonb_each(p_details) e
       where pg_catalog.jsonb_typeof(e.value) not in ('string','null')) then
    raise exception 'invalid profile details' using errcode = '22023';
  end if;
  if exists (select 1 from (values (p_details->>'shift'), (p_details->>'classification')) f(value)
    where pg_catalog.char_length(pg_catalog.btrim(f.value)) > 120 or f.value ~ '[[:cntrl:]]') then
    raise exception 'invalid workplace attribute' using errcode = '22023';
  end if;
  before_state := private.learning_membership_state('public.member_profile_details', auth.uid()::text);
  perform pg_catalog.set_config('sg.learning_profile_details_writer', '1', true);
  perform public.set_my_profile_details(p_details->>'pronouns',p_details->>'jobTitle',p_details->>'worksite',
    p_details->>'phone',p_details->>'detailsVisibility',p_details->>'phoneVisibility');
  update public.member_profile_details
    set shift = nullif(pg_catalog.btrim(p_details->>'shift'), ''),
        classification = nullif(pg_catalog.btrim(p_details->>'classification'), '')
    where user_id = auth.uid();
  perform pg_catalog.set_config('sg.learning_profile_details_writer', '', true);
  perform private.learning_membership_journal('own_profile_details_update', 'public.member_profile_details', auth.uid()::text, before_state);
  return public.get_my_profile_details();
end;
end;
$function$;

commit;
