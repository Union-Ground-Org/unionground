-- #11848: the chapterless Admin can already write outreach. Supply only the
-- choices needed for that form, leaving the chapter desk and its ACLs alone.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function private.get_chapterless_coordination_outreach_options(
  p_organization_id uuid,
  p_after_id uuid,
  p_member_query text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  organization uuid := private.current_mobile_staff_organization();
  directory jsonb;
  needle text := pg_catalog.btrim(p_member_query);
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if (select auth.uid()) is null or organization is null
     or organization is distinct from p_organization_id
     or private.current_member_chapter() is not null
     or not private.has_organization_role(organization, array['admin']) then
    raise exception 'chapterless organization admin required' using errcode = '42501';
  end if;

  if p_member_query is not null then
    if pg_catalog.char_length(needle) not between 2 and 100 or p_after_id is not null then
      raise exception 'invalid member search' using errcode = '22023';
    end if;
    -- The Member Operations directory already checks Admin authority and
    -- includes active members without a chapter. Project only picker fields
    -- inside this same database snapshot, without returning roster details.
    if private.require_member_operations_admin() is distinct from organization then
      raise exception 'chapterless organization admin required' using errcode = '42501';
    end if;
    directory := public.get_member_operations_directory(needle, null, null, 20);
    return pg_catalog.jsonb_build_object(
      'items', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'userId', item -> 'userId', 'name', item -> 'fullName', 'chapterName', item -> 'chapterName'
        ) order by position)
        from pg_catalog.jsonb_array_elements(directory -> 'items') with ordinality as entries(item, position)
      ), '[]'::jsonb),
      'hasMore', directory ->> 'nextCursor' is not null
    );
  end if;

  -- Match the write's campaign predicates. Do not reuse the broader progress
  -- projection, which includes completed campaigns and writes an audit row.
  return (
    with candidates as materialized (
      select r.id, r.title
      from public.organization_coordination_records r
      where r.organization_id = organization and r.kind = 'mobilization_campaign'
        and r.status in ('active', 'paused')
        and (p_after_id is null or r.id > p_after_id)
      order by r.id
      limit 51
    ), page as (
      select id, title from candidates order by id limit 50
    )
    select pg_catalog.jsonb_build_object(
      'campaigns', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', id, 'title', title) order by id)
        from page
      ), '[]'::jsonb),
      'nextCampaignId', case when (select pg_catalog.count(*) from candidates) > 50
        then (select id from page order by id desc limit 1) end
    )
  );
end;
$function$;

revoke all on function private.get_chapterless_coordination_outreach_options(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function private.get_chapterless_coordination_outreach_options(uuid, uuid, text) to authenticated;

create function public.get_chapterless_coordination_outreach_options(
  p_organization_id uuid,
  p_after_id uuid default null,
  p_member_query text default null
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.get_chapterless_coordination_outreach_options(p_organization_id, p_after_id, p_member_query);
$function$;

revoke all on function public.get_chapterless_coordination_outreach_options(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.get_chapterless_coordination_outreach_options(uuid, uuid, text) to authenticated;

commit;
