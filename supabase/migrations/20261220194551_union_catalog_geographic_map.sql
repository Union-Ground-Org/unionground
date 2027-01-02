begin;

-- Read the active, privacy-filtered catalog. Keep coordinates at their
-- published ZIP / city precision and leave document and contact data to profiles.
create function public.get_union_catalog_map(p_layer text, p_after text default null, p_release text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  release_status jsonb;
  items jsonb;
  buckets jsonb;
  next_key text;
  countries text[];
begin
  countries := case p_layer
    when 'us' then array['US','PR']
    when 'canada' then array['CA']
    when 'americas' then array[
      'AG','AI','AR','AW','BB','BL','BM','BO','BQ','BR','BS','BZ','CL','CO','CR','CU','CW',
      'DM','DO','EC','FK','GD','GF','GL','GP','GS','GT','GY','HN','HT','JM','KN','KY','LC',
      'MF','MQ','MS','MX','NI','PA','PE','PM','PY','SR','SV','SX','TC','TT','UY','VC','VE','VG','VI'
    ]
  end;
  if countries is null
     or (p_after is not null and (p_after !~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$' or p_release is null))
     or (p_after is null and p_release is not null) then
    raise exception 'invalid union catalog map request' using errcode = '22023';
  end if;

  release_status := public.get_union_catalog_status();
  if release_status ->> 'available' is distinct from 'true'
     or (p_release is not null and p_release is distinct from release_status ->> 'releaseLabel') then
    return pg_catalog.jsonb_build_object('available', false);
  end if;

  with page as (
    select o.catalog_key, o.name, o.country,
      coalesce(o.subdivision, case when o.country = 'US' and o.state ~ '^[A-Z]{2}$' then 'US-' || o.state end) as region,
      o.longitude, o.latitude, o.geo_precision, o.website is not null as online, o.confidence, o.researched_on
    from private.catalog_organizations as o
    where o.country = any(countries)
      and o.retired_release_id is null and o.duplicate_of is null
      and (p_after is null or o.catalog_key > p_after)
      and o.geo_precision in ('zip', 'city')
      and o.latitude between -60 and 85
      and (o.longitude between -180 and -24 or (p_layer = 'us' and o.longitude between 170 and 180))
      and not exists (select 1 from public.union_orgs as u where u.id = o.union_org_id and u.is_fictional)
    order by o.catalog_key
    limit 4001
  ), numbered as (
    select page.*, pg_catalog.row_number() over (order by catalog_key) as position
    from page
  )
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_array(catalog_key, name, country, region, longitude, latitude,
      geo_precision, online, confidence, researched_on) order by catalog_key) filter (where position <= 4000), '[]'::jsonb),
    case when pg_catalog.count(*) > 4000 then pg_catalog.max(catalog_key) filter (where position = 4000) end
  into items, next_key
  from numbered;

  if p_after is null then
    with locations as (
      select o.country, o.tier, o.website is not null as online,
        coalesce(o.subdivision, case when o.country = 'US' and o.state ~ '^[A-Z]{2}$' then 'US-' || o.state end) as region
      from private.catalog_organizations as o
      where o.country = any(countries)
        and o.retired_release_id is null and o.duplicate_of is null
        and (o.geo_precision in ('zip', 'city') and o.latitude between -60 and 85
             and (o.longitude between -180 and -24 or (p_layer = 'us' and o.longitude between 170 and 180))) is not true
        and not exists (select 1 from public.union_orgs as u where u.id = o.union_org_id and u.is_fictional)
    ), classified as (
      select country, case when tier <> 'national' then region end as region, online,
        case when tier = 'national' then 'national' when region is not null then 'region' else 'unlocated' end as kind
      from locations
    ), counts as (
      select country, region, kind, pg_catalog.count(*) as total,
        pg_catalog.count(*) filter (where online) as online
      from classified
      group by country, region, kind
    )
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(country, region, kind, total, online)
      order by country, region, kind), '[]'::jsonb)
    into buckets from counts;
  end if;

  return pg_catalog.jsonb_build_object('available', true, 'release', release_status ->> 'releaseLabel',
    'asOf', release_status ->> 'dataAsOf', 'pins', items, 'buckets', buckets, 'next', next_key);
end;
$function$;

revoke all on function public.get_union_catalog_map(text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.get_union_catalog_map(text, text, text) to anon, authenticated;
comment on function public.get_union_catalog_map(text, text, text) is
  'Anonymous map of published catalog bodies: city or postal pins in bounded pages and separate counts by recorded location. No document links, contact fields, street addresses, or member data.';

commit;
