-- Compass organization cap regional rep setting.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.compass_organization_cap(uuid,uuid)'::regprocedure))
    is distinct from '53acfb7c81b4b92550e1f149ce7239c1' then
    raise exception 'unreviewed predecessor: private.compass_organization_cap(uuid, uuid)' using errcode = '55000';
  end if;
  if exists (select 1 from public.platform_setting_definitions where key = 'limits.ai_assistant.hourly_regional_rep') then
    raise exception 'limits.ai_assistant.hourly_regional_rep is already defined' using errcode = '55000';
  end if;
  if not exists (select 1 from public.platform_setting_definitions where key = 'limits.ai_assistant.hourly_member') then
    raise exception 'limits.ai_assistant.hourly_member is missing' using errcode = '55000';
  end if;
end;
$predecessor$;

insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, minimum, maximum, allowed_values, sort_order,
   category, member_visible, organization_editable, release_at)
select 'limits.ai_assistant.hourly_regional_rep', d.value_kind, 'Compass requests per hour: Regional reps',
  'Hourly Compass requests for a Regional rep who holds no other staff role here. The platform limit for the role still caps it.',
  d.default_value, d.minimum, d.maximum, d.allowed_values, 45,
  d.category, d.member_visible, d.organization_editable, d.release_at
from public.platform_setting_definitions d
where d.key = 'limits.ai_assistant.hourly_member';

-- The gated table's statement trigger takes the message-lifecycle and case
-- graph locks until commit even when no row changes, so the copy runs only
-- when an organization stored its own member cap (#14781, as #15064 did).
-- seed:begin (tests/compass-regional-rep-organization-cap-db.test.js runs this block)
do $seed$
begin
  if exists (select 1 from public.organization_setting_values v where v.setting_key = 'limits.ai_assistant.hourly_member') then
    -- Written by this migration, not by an admin: no updated_by (gate r1o1).
    insert into public.organization_setting_values (organization_id, setting_key, value, updated_by, updated_at)
    select v.organization_id, 'limits.ai_assistant.hourly_regional_rep', v.value, null, pg_catalog.now()
    from public.organization_setting_values v
    where v.setting_key = 'limits.ai_assistant.hourly_member'
    on conflict (organization_id, setting_key) do nothing;
  end if;
end;
$seed$;
-- seed:end

CREATE OR REPLACE FUNCTION private.compass_organization_cap(p_user_id uuid, p_organization_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select pg_catalog.min(private.organization_limit(p_organization_id, 'limits.ai_assistant.hourly_' || r.role))
    from public.organization_role_grants r
    where r.user_id = p_user_id
      and r.organization_id = p_organization_id
      and (r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
        -- #15094: the Regional rep's own setting, only when it is the
        -- person's only staff role here (as the platform limit, 258000).
        or (r.role = 'regional_rep' and not exists (
          select 1 from public.organization_role_grants other
          where other.user_id = r.user_id and other.organization_id = r.organization_id
            and other.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp'))))
  ), private.organization_limit(p_organization_id, 'limits.ai_assistant.hourly_member'))
$function$;

comment on function private.compass_organization_cap(uuid, uuid) is
  'the organization hourly Compass cap for a user (strictest role cap, else the member cap). 0 is a hard stop. Reservation and dispatch apply it after the reward bonus: least(200, platform + bonus, cap). #15094: a Regional rep with no other staff role in the organization uses limits.ai_assistant.hourly_regional_rep.';

notify pgrst, 'reload schema';
commit;
