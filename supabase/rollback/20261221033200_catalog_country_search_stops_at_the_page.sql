-- #15644 rollback: restore the 20261112185547 body of the public catalog search
-- and drop the index that only the newer body uses. No row is read or written.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $check$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('public.search_union_catalog_by_country(text,text,text,text,integer,text,text)'))
     is distinct from 'bdf2e9fe8321fba01e8b080e8a7b7f52' then
    raise exception 'unreviewed successor: public.search_union_catalog_by_country(text,text,text,text,integer,text,text)' using errcode = '55000';
  end if;
end;
$check$;

create or replace function public.search_union_catalog_by_country(
  p_query text,
  p_state text,
  p_family text,
  p_tier text,
  p_page integer,
  p_country text,
  p_subdivision text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  query_text text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g')), '');
  state_filter text := nullif(p_state, '');
  family_filter text := nullif(pg_catalog.btrim(coalesce(p_family, '')), '');
  tier_filter text := nullif(p_tier, '');
  country_filter text := nullif(p_country, '');
  subdivision_filter text := nullif(p_subdivision, '');
  registry_level text;
  number_match text[];
  local_number_filter text;
  text_part text;
  pattern text;
  full_pattern text;
  catalog_live boolean;
  match_count bigint;
  page_rows jsonb;
  -- A member is any Union Ground account in its own session.
  caller_is_member constant boolean := auth.uid() is not null;
begin
  if p_query ~ '[[:cntrl:]]' then
    raise exception 'invalid catalog search query' using errcode = '22023';
  end if;
  if query_text is not null and pg_catalog.char_length(query_text) not between 2 and 80 then
    raise exception 'catalog search query must be 2 to 80 characters' using errcode = '22023';
  end if;
  if state_filter is not null and state_filter !~ '^[A-Z]{2}$' then
    raise exception 'invalid catalog search state' using errcode = '22023';
  end if;
  if country_filter is not null and not private.catalog_country_valid(country_filter) then
    raise exception 'invalid catalog search country' using errcode = '22023';
  end if;
  if subdivision_filter is not null and (country_filter is null or
     not private.catalog_subdivision_valid(subdivision_filter) or pg_catalog.split_part(subdivision_filter, '-', 1) <> country_filter) then
    raise exception 'invalid catalog search subdivision' using errcode = '22023';
  end if;
  if query_text is null and state_filter is null and country_filter is null then
    raise exception 'catalog search needs a query, state or country' using errcode = '22023';
  end if;
  if p_family ~ '[[:cntrl:]]' or pg_catalog.char_length(family_filter) > 40 then
    raise exception 'invalid catalog search family' using errcode = '22023';
  end if;
  if tier_filter is not null and tier_filter not in ('national', 'regional', 'state', 'local', 'sub_local') then
    raise exception 'invalid catalog search tier' using errcode = '22023';
  end if;
  if p_page is null or p_page not between 1 and 40 then
    raise exception 'invalid catalog search page' using errcode = '22023';
  end if;

  registry_level := case tier_filter
    when 'national' then 'national'
    when 'regional' then 'intermediate'
    when 'state' then 'intermediate'
    when 'local' then 'local'
    when 'sub_local' then 'local'
  end;

  -- The Phase 1 reading of a query: "Local 600", "lu 12 boston" or a bare
  -- number names a local number; the remaining text (two characters or more)
  -- matches a name, a city or the catalog search text.
  if query_text is not null then
    number_match := pg_catalog.regexp_match(query_text, '^#?([0-9]{1,7})$');
    if number_match is not null then
      local_number_filter := (number_match[1])::integer::text;
    else
      number_match := pg_catalog.regexp_match(query_text,
        '(^|\s)(local|lu|lodge|branch|br|chapter|ch|division|div)\s*#?\s*([0-9]{1,7})(?=\s|$)', 'i');
      if number_match is not null then
        local_number_filter := (number_match[3])::integer::text;
        text_part := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(query_text,
          '(^|\s)(local|lu|lodge|branch|br|chapter|ch|division|div)\s*#?\s*([0-9]{1,7})(?=\s|$)', ' ', 'i'), '\s+', ' ', 'g'));
        full_pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(query_text, '\', '\\'), '%', '\%'), '_', '\_') || '%';
      else
        text_part := query_text;
      end if;
    end if;
    if pg_catalog.char_length(text_part) >= 2 then
      pattern := '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(text_part, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    end if;
  end if;

  catalog_live := exists (select 1 from private.catalog_releases as r where r.status = 'active');

  with matches as (
    select 0 as source_rank, o.name as sort_name, o.catalog_key as sort_key, null::text as registry_parent,
      pg_catalog.jsonb_build_object(
        'key', o.catalog_key,
        'registryOnly', false,
        'name', o.name,
        'family', o.family,
        'designation', o.designation,
        'localNumber', o.local_number,
        'tier', o.tier,
        'level', case o.tier when 'national' then 'national' when 'regional' then 'intermediate'
                   when 'state' then 'intermediate' else 'local' end,
        'city', o.city,
        'state', o.state,
        'country', o.country,
        'subdivision', o.subdivision,
        'postalCode', o.postal_code, 'language', o.language, 'timezone', o.timezone, 'localeUnknowns', o.locale_unknowns,
        'website', o.website,
        'membersReported', o.members_reported,
        'membersFiscalYear', o.members_fiscal_year,
        'registryId', o.union_org_id
      ) as payload
      from private.catalog_organizations as o
     where catalog_live
       and o.retired_release_id is null
       and o.duplicate_of is null
       and private.catalog_registry_identity_visible(o.union_org_id)
       and (local_number_filter is null or o.local_number = local_number_filter
            or (full_pattern is not null and o.name ilike full_pattern escape '\'))
       and (pattern is null or o.name ilike pattern escape '\' or o.city ilike pattern escape '\'
            or o.search_text ilike pattern escape '\')
       and (country_filter is null or o.country = country_filter)
       and (subdivision_filter is null or o.subdivision = subdivision_filter)
       and (state_filter is null or o.state = state_filter)
       and (family_filter is null or o.family = family_filter)
       and (tier_filter is null or o.tier = tier_filter)
    union all
    select 1 as source_rank, u.name as sort_name, u.id as sort_key, u.parent_name as registry_parent,
      pg_catalog.jsonb_build_object(
        'key', u.id,
        'registryOnly', true,
        'name', u.name,
        'family', u.affiliation,
        'designation', u.designation,
        'localNumber', u.local_number,
        'tier', null,
        'level', u.level,
        'city', u.city,
        'state', u.state,
        'country', 'US', 'subdivision', null, 'postalCode', null, 'language', null, 'timezone', null,
        'localeUnknowns', '{"subdivision":"legacy_not_recorded","postal_code":"legacy_not_recorded","language":"legacy_not_recorded","timezone":"legacy_not_recorded"}'::jsonb,
        'website', u.website,
        'membersReported', u.members_latest,
        'membersFiscalYear', u.members_latest_year,
        'registryId', u.id
      ) as payload
      from public.union_orgs as u
     where not u.is_fictional
       and (local_number_filter is null or u.local_number = local_number_filter
            or (full_pattern is not null and u.name ilike full_pattern escape '\'))
       and (pattern is null or u.name ilike pattern escape '\' or u.city ilike pattern escape '\'
            or u.affiliation ilike pattern escape '\')
       and (country_filter is null or country_filter = 'US')
       and subdivision_filter is null
       and (state_filter is null or u.state = state_filter)
       and (family_filter is null or u.affiliation = family_filter)
       and (registry_level is null or u.level = registry_level)
       and (not catalog_live or not exists (
             select 1 from private.catalog_organizations as c
              where c.olms_file_number = u.olms_file_number and c.retired_release_id is null
                and private.catalog_registry_identity_visible(c.union_org_id)))
  )
  select
    (select pg_catalog.count(*) from (select 1 from matches limit 1001) as capped),
    coalesce((
      select pg_catalog.jsonb_agg(
               -- The "Part of" line. A catalog row: the highest-ranked live
               -- edge that still names something visible, that is its
               -- visible parent (an edge to a retired or duplicate
               -- organization is skipped, as in the profile) or else its
               -- scrubbed label (a label-only edge whose label is scrubbed is
               -- skipped, so a lower-ranked visible parent wins); null when
               -- no edge qualifies. A registry row: the registry's own
               -- parent name, scrubbed the same way.
               page.payload || pg_catalog.jsonb_build_object('parentName', case when page.source_rank = 0 then (
                 select coalesce(parent.name, private.catalog_scrub_text(e.parent_label))
                   from private.catalog_edges as e
                   left join private.catalog_organizations as parent
                     on parent.catalog_key = e.parent_key
                    and parent.retired_release_id is null
                    and parent.duplicate_of is null
                    and private.catalog_registry_identity_visible(parent.union_org_id)
                  where e.child_key = page.sort_key
                    and e.retired_release_id is null
                    and (e.parent_key is null or parent.catalog_key is not null)
                    and coalesce(parent.name, private.catalog_scrub_text(e.parent_label)) is not null
                  order by case e.edge_kind when 'olms_parent' then 0 when 'parent_body' then 1 else 2 end, e.edge_key
                  limit 1
               ) else private.catalog_scrub_text(page.registry_parent) end)
               order by page.source_rank, page.sort_name, page.sort_key)
        from (
          select m.source_rank, m.sort_name, m.sort_key, m.registry_parent, m.payload
            from matches as m
           order by m.source_rank, m.sort_name, m.sort_key
           limit 25 offset (p_page - 1) * 25
        ) as page
    ), '[]'::jsonb)
    into match_count, page_rows;

  -- Document links are for members: without an account every string of each
  -- row (its website and its labels) goes through the rule as text, a catalog
  -- row's against its own organization's withheld destinations and a registry
  -- row's against those of the catalog organizations linked to it.
  if not caller_is_member then
    select coalesce(pg_catalog.jsonb_agg(private.catalog_public_json(r.value,
             case when (r.value ->> 'registryOnly')::boolean
                  then private.registry_withheld_destinations(r.value ->> 'key',
                         (select u.olms_file_number from public.union_orgs as u where u.id = r.value ->> 'key'))
                  else private.catalog_withheld_destinations(r.value ->> 'key') end) order by r.n), '[]'::jsonb)
      into page_rows
      from pg_catalog.jsonb_array_elements(page_rows) with ordinality as r(value, n);
  end if;

  return pg_catalog.jsonb_build_object(
    'rows', page_rows,
    'page', p_page,
    'pageSize', 25,
    'total', least(match_count, 1000),
    'totalCapped', match_count > 1000,
    'hasNext', p_page < 40 and p_page * 25 < least(match_count, 1000)
  );
end;
$function$;

drop index private.catalog_org_country_name_idx;

commit;
