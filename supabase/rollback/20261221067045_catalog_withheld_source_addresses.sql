-- Rollback for supabase/migrations/20261221067045_catalog_withheld_source_addresses.sql (#15780).
-- Every reader goes back to its earlier body and the private list is dropped, so
-- catalog answers link to the held files again. Export the list first if it must
-- be loaded once more: this file cannot bring it back.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $check$
declare
  changed text;
begin
  select pg_catalog.string_agg(e.signature, ', ' order by e.signature)
    into changed
    from (values
        ('public.get_union_catalog_profile_by_country(text,text,text)', 'fabbecfc73794ecd112fdded5140e819'),
        ('public.search_union_catalog_by_country(text,text,text,text,integer,text,text)', '44900ee75b8e30d8583e856d4f62679c'),
        ('public.search_union_catalog_documents(text,text,text,text,integer)', '1e719f4ab155d68ae3b1b37520478f35'),
        ('public.get_catalog_fillable_form(uuid)', '85fd53c53ef0aeec89702672798003b2'),
        ('public.get_union_catalog_research_draft(uuid,text,integer,uuid)', '47e5fc5785b3a1d39b205cdc1231647f'),
        ('public.get_organization_claim(uuid,uuid,uuid)', '1e431368466baa71c9b0d3c81aad930a'),
        ('private.lm2_summary_json(private.catalog_lm2_summaries)', 'c5e1aa8b0d782cddfdcb30c5f2b695f2'),
        ('public.get_lm2_peer_benchmark(integer)', '87f44c2d9a14f0b2a910a538c9996ef8'),
        ('private.union_orgs_public_website()', '40f85f09bffe9c2d255244e558917e80')
      ) as e(signature, body_md5)
    left join pg_catalog.pg_proc as p on p.oid = pg_catalog.to_regprocedure(e.signature)
   where pg_catalog.md5(p.prosrc) is distinct from e.body_md5;
  if changed is not null then
    raise exception 'withheld source addresses changed since this migration: %', changed using errcode = '55000';
  end if;
end;
$check$;

-- From 20261112185547_catalog_country_aware_bodies.sql
create or replace function public.get_union_catalog_profile_by_country(p_key text, p_country text, p_subdivision text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  organization jsonb;
  answer jsonb;
  -- A member is any Union Ground account in its own session.
  caller_is_member constant boolean := auth.uid() is not null;
  withheld text[] := '{}'::text[];
begin
  if p_country is not null and not private.catalog_country_valid(p_country) then
    raise exception 'invalid catalog search country' using errcode = '22023';
  end if;
  if p_subdivision is not null and (p_country is null or
     not private.catalog_subdivision_valid(p_subdivision) or pg_catalog.split_part(p_subdivision, '-', 1) <> p_country) then
    raise exception 'invalid catalog search subdivision' using errcode = '22023';
  end if;
  if p_key is null or p_key !~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$' then
    raise exception 'invalid catalog key' using errcode = '22023';
  end if;

  -- Document links are for members. Without an account, every link this
  -- organization's documents and bylaws carry is withheld, and so is any
  -- other link to one of those destinations under any spelling, except an
  -- address this profile returns as a website that reads as a home page (no
  -- document word anywhere in its path).
  if not caller_is_member then
    withheld := private.catalog_withheld_destinations(p_key);
  end if;

  -- Unknown, retired and duplicate keys, and every key while no release is
  -- active, get the same answer.
  select pg_catalog.jsonb_build_object(
      'country', o.country, 'subdivision', o.subdivision, 'postalCode', o.postal_code,
      'language', o.language, 'timezone', o.timezone, 'localeUnknowns', o.locale_unknowns,
      'key', o.catalog_key,
      'olmsFileNumber', o.olms_file_number,
      'registryId', o.union_org_id,
      'origin', o.origin,
      'name', o.name,
      'aka', o.aka,
      'family', o.family,
      'designation', o.designation,
      'localNumber', o.local_number,
      'tier', o.tier,
      'level', case o.tier when 'national' then 'national' when 'regional' then 'intermediate'
                 when 'state' then 'intermediate' else 'local' end,
      'orgTypeLabel', o.org_type_label,
      'sector', o.sector,
      'industries', o.industries,
      'occupations', o.occupations,
      'trades', o.trades,
      'city', o.city,
      'state', o.state,
      'zip5', o.zip5,
      'censusRegion', o.census_region,
      'censusDivision', o.census_division,
      'latitude', o.latitude,
      'longitude', o.longitude,
      'geoPrecision', o.geo_precision,
      'website', case when caller_is_member then o.website else private.catalog_public_citation(o.website, withheld) end,
      'membersReported', o.members_reported,
      'membersFiscalYear', o.members_fiscal_year,
      'structureNote', private.catalog_scrub_text(o.structure_note),
      'electionTermYears', o.election_term_years,
      'nextElectionOn', o.next_election_on,
      'bylawsUrl', case when caller_is_member then o.bylaws_url end,
      'confidence', o.confidence,
      'researchedOn', o.researched_on,
      'sourceUrls', case when caller_is_member then pg_catalog.to_jsonb(o.source_urls) else (
        select coalesce(pg_catalog.jsonb_agg(cited.url order by cited.first_ordinal), '[]'::jsonb)
          from (
            select private.catalog_public_citation(source.url, withheld) as url,
                   pg_catalog.min(source.ordinal) as first_ordinal
              from pg_catalog.unnest(o.source_urls) with ordinality as source(url, ordinal)
             group by 1
          ) as cited
         where cited.url is not null
      ) end
    )
    into organization
    from private.catalog_organizations as o
   where o.catalog_key = p_key
     and (p_country is null or o.country = p_country)
     and (p_subdivision is null or o.subdivision = p_subdivision)
     and o.retired_release_id is null
     and o.duplicate_of is null
     and private.catalog_registry_identity_visible(o.union_org_id)
     and exists (select 1 from private.catalog_releases as r where r.status = 'active');
  if organization is null then
    return pg_catalog.jsonb_build_object('found', false);
  end if;

  answer := pg_catalog.jsonb_build_object(
    'found', true,
    'documentLinks', case when caller_is_member then 'included' else 'members' end,
    'organization', organization,
    'parents', coalesce((
      select pg_catalog.jsonb_agg(item.payload order by item.depth, item.edge_kind, item.edge_key)
        from (
          select walked.depth, walked.edge_kind, walked.edge_key,
            pg_catalog.jsonb_build_object(
              'country', walked.country, 'subdivision', walked.subdivision, 'postalCode', walked.postal_code,
              'language', walked.language, 'timezone', walked.timezone, 'localeUnknowns', walked.locale_unknowns,
              'depth', walked.depth,
              'childKey', walked.child_key,
              'parentKey', parent.catalog_key,
              'parentName', parent.name,
              'parentLabel', private.catalog_scrub_text(walked.parent_label),
              'edgeKind', walked.edge_kind,
              'certainty', walked.certainty,
              'sourceUrl', case when caller_is_member then walked.source_url else private.catalog_public_citation(walked.source_url, withheld) end
            ) as payload
            from (
              with recursive chain as (
                select e.edge_key, e.child_key, e.parent_key, e.parent_label, e.edge_kind, e.certainty, e.source_url, e.country, e.subdivision, e.postal_code, e.language, e.timezone, e.locale_unknowns,
                       1 as depth
                  from private.catalog_edges as e
                 where e.child_key = p_key
                   and e.retired_release_id is null
                union
                select e.edge_key, e.child_key, e.parent_key, e.parent_label, e.edge_kind, e.certainty, e.source_url, e.country, e.subdivision, e.postal_code, e.language, e.timezone, e.locale_unknowns,
                       chain.depth + 1
                  from chain
                  -- The walk continues only through a visible organization.
                  join private.catalog_organizations as via
                    on via.catalog_key = chain.parent_key
                   and via.retired_release_id is null
                   and via.duplicate_of is null
                   and private.catalog_registry_identity_visible(via.union_org_id)
                  join private.catalog_edges as e on e.child_key = via.catalog_key
                 where chain.depth < 8
                   and e.retired_release_id is null
              )
              select distinct on (chain.edge_key)
                     chain.edge_key, chain.child_key, chain.parent_key, chain.parent_label, chain.edge_kind,
                     chain.certainty, chain.source_url, chain.country, chain.subdivision, chain.postal_code, chain.language, chain.timezone, chain.locale_unknowns, chain.depth
                from chain
               order by chain.edge_key, chain.depth
            ) as walked
            left join private.catalog_organizations as parent
              on parent.catalog_key = walked.parent_key
             and parent.retired_release_id is null
             and parent.duplicate_of is null
             and private.catalog_registry_identity_visible(parent.union_org_id)
           -- An edge to a retired or duplicate organization is left out, as
           -- that organization's own profile is; a label-only edge stays.
           where walked.parent_key is null or parent.catalog_key is not null
           order by walked.depth, walked.edge_kind, walked.edge_key
           limit 100
        ) as item
    ), '[]'::jsonb),
    'children', coalesce((
      select pg_catalog.jsonb_agg(item.payload order by item.sort_name, item.edge_key)
        from (
          select child.name as sort_name, e.edge_key,
            pg_catalog.jsonb_build_object(
              'country', child.country, 'subdivision', child.subdivision, 'postalCode', child.postal_code, 'language', child.language, 'timezone', child.timezone, 'localeUnknowns', child.locale_unknowns,
              'key', child.catalog_key,
              'name', child.name,
              'tier', child.tier,
              'localNumber', child.local_number,
              'city', child.city,
              'state', child.state,
              'edgeKind', e.edge_kind,
              'certainty', e.certainty
            ) as payload
            from private.catalog_edges as e
            join private.catalog_organizations as child on child.catalog_key = e.child_key
           where e.parent_key = p_key
             and e.retired_release_id is null
             and child.retired_release_id is null
             and child.duplicate_of is null
             and private.catalog_registry_identity_visible(child.union_org_id)
           order by child.name, e.edge_key
           limit 500
        ) as item
    ), '[]'::jsonb),
    'childrenTotal', (
      select pg_catalog.count(*)
        from private.catalog_edges as e
        join private.catalog_organizations as child on child.catalog_key = e.child_key
       where e.parent_key = p_key
         and e.retired_release_id is null
         and child.retired_release_id is null
         and child.duplicate_of is null
         and private.catalog_registry_identity_visible(child.union_org_id)
    ),
    'subunits', coalesce((
      select pg_catalog.jsonb_agg(item.payload order by item.kind, item.name, item.subunit_key)
        from (
          select s.kind, s.name, s.subunit_key,
            pg_catalog.jsonb_build_object(
              'country', s.country, 'subdivision', s.subdivision, 'postalCode', s.postal_code, 'language', s.language, 'timezone', s.timezone, 'localeUnknowns', s.locale_unknowns,
              'key', s.subunit_key,
              'parentKey', s.parent_subunit_key,
              'kind', s.kind,
              'kindLabel', private.catalog_scrub_text(s.kind_label),
              'name', private.catalog_scrub_text(s.name),
              'location', private.catalog_scrub_text(s.location),
              'employer', private.catalog_scrub_text(s.employer),
              'members', s.members,
              'membersSource', private.catalog_scrub_text(s.members_source),
              'densityNote', private.catalog_scrub_text(s.density_note),
              'website', case when caller_is_member then s.website else private.catalog_public_citation(s.website, withheld) end,
              'electionNote', private.catalog_scrub_text(s.election_note),
              'structureNote', private.catalog_scrub_text(s.structure_note),
              'confidence', s.confidence,
              'sourceUrl', case when caller_is_member then s.source_url else private.catalog_public_citation(s.source_url, withheld) end,
              'asOf', s.as_of
            ) as payload
            from private.catalog_subunits as s
           where s.catalog_key = p_key
             and s.retired_release_id is null
           order by s.kind, s.name, s.subunit_key
           limit 500
        ) as item
    ), '[]'::jsonb),
    'seatOutlines', coalesce((
      select pg_catalog.jsonb_agg(item.payload order by item.scope, item.seat_class, item.outline_key)
        from (
          select coalesce(so.subunit_key, '') as scope, so.seat_class, so.outline_key,
            pg_catalog.jsonb_build_object(
              'country', so.country, 'subdivision', so.subdivision, 'postalCode', so.postal_code, 'language', so.language, 'timezone', so.timezone, 'localeUnknowns', so.locale_unknowns,
              'key', so.outline_key,
              'subunitKey', so.subunit_key,
              'seatClass', so.seat_class,
              'title', private.catalog_scrub_text(so.title),
              'listed', so.listed,
              'vacant', so.vacant,
              'sourceUrl', case when caller_is_member then so.source_url else private.catalog_public_citation(so.source_url, withheld) end,
              'asOf', so.as_of
            ) as payload
            from private.catalog_seat_outlines as so
           where so.catalog_key = p_key
             and so.retired_release_id is null
           order by coalesce(so.subunit_key, ''), so.seat_class, so.outline_key
           limit 500
        ) as item
    ), '[]'::jsonb),
    'contacts', coalesce((
      select pg_catalog.jsonb_agg(item.payload order by item.contact_kind, item.contact_key)
        from (
          select c.contact_kind, c.contact_key,
            pg_catalog.jsonb_build_object(
              'country', c.country, 'subdivision', c.subdivision, 'postalCode', c.postal_code, 'language', c.language, 'timezone', c.timezone, 'localeUnknowns', c.locale_unknowns,
              'kind', c.contact_kind,
              'value', case when caller_is_member then c.value else private.catalog_public_citation(c.value, withheld) end,
              'label', private.catalog_scrub_text(c.label),
              'basis', c.basis,
              'sourceUrl', case when caller_is_member then c.source_url else private.catalog_public_citation(c.source_url, withheld) end,
              'asOf', c.as_of
            ) as payload
            from private.catalog_contacts as c
           where c.catalog_key = p_key
             and c.retired_release_id is null
           order by c.contact_kind, c.contact_key
           limit 50
        ) as item
    ), '[]'::jsonb),
    'documents', coalesce((
      select pg_catalog.jsonb_agg(item.payload order by item.doc_kind, item.document_key)
        from (
          select d.doc_kind, d.document_key,
            pg_catalog.jsonb_build_object(
              'country', d.country, 'subdivision', d.subdivision, 'postalCode', d.postal_code, 'language', d.language, 'timezone', d.timezone, 'localeUnknowns', d.locale_unknowns,
              'key', d.document_key,
              'kind', d.doc_kind,
              'title', private.catalog_scrub_text(d.title),
              'titleDerived', d.title_derived,
              'url', case when caller_is_member then d.url end,
              'urlHost', case when caller_is_member then d.url_host end,
              'asOf', d.as_of,
              'subunitKeys', coalesce((
                select pg_catalog.jsonb_agg(link.subunit_key order by link.subunit_key)
                  from (
                    select ds.subunit_key
                      from private.catalog_document_subunits as ds
                     where ds.document_key = d.document_key
                       and ds.retired_release_id is null
                     order by ds.subunit_key
                     limit 50
                  ) as link
              ), '[]'::jsonb)
            ) as payload
            from private.catalog_documents as d
           where d.catalog_key = p_key
             and d.retired_release_id is null
           order by d.doc_kind, d.document_key
           limit 500
        ) as item
    ), '[]'::jsonb),
    'coverage', (
      select pg_catalog.jsonb_build_object(
          'country', cov.country, 'subdivision', cov.subdivision, 'postalCode', cov.postal_code, 'language', cov.language, 'timezone', cov.timezone, 'localeUnknowns', cov.locale_unknowns,
          'band', cov.band,
          'checklist', cov.checklist,
          'subunits', cov.subunits,
          'subunitsWithMembers', cov.subunits_with_members,
          'seatOutlines', cov.seat_outlines,
          'documents', cov.documents,
          'demandBand', cov.demand_band,
          'communityVerifiedOn', cov.community_verified_on,
          'lastResearched', cov.last_researched
        )
        from private.catalog_coverage as cov
       where cov.catalog_key = p_key
    )
  );
  -- Last, every string a visitor gets (names, labels, notes, titles and the
  -- sources above) through the rule as text, so an address in any field,
  -- written alone or inside prose, is judged the same way.
  return case when caller_is_member then answer else private.catalog_public_json(answer, withheld) end;
end;
$function$;

-- From 20261221033200_catalog_country_search_stops_at_the_page.sql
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

  -- At most 1,001 keys are read, in the order of the answer: 1,000 is the last
  -- row any page can show and one more says that the total is capped. Catalog
  -- rows come before registry rows, so the registry is read only for what the
  -- catalog leaves open. The answer's text is built for the 25 rows of the
  -- page alone. A row without a registry link has no registry identity to
  -- hide, so the visibility rule is asked only about linked rows.
  with catalog_matches as materialized (
    select o.name as sort_name, o.catalog_key as sort_key
      from private.catalog_organizations as o
     where catalog_live
       and o.retired_release_id is null
       and o.duplicate_of is null
       and (o.union_org_id is null or private.catalog_registry_identity_visible(o.union_org_id))
       and (local_number_filter is null or o.local_number = local_number_filter
            or (full_pattern is not null and o.name ilike full_pattern escape '\'))
       and (pattern is null or o.name ilike pattern escape '\' or o.city ilike pattern escape '\'
            or o.search_text ilike pattern escape '\')
       and (country_filter is null or o.country = country_filter)
       and (subdivision_filter is null or o.subdivision = subdivision_filter)
       and (state_filter is null or o.state = state_filter)
       and (family_filter is null or o.family = family_filter)
       and (tier_filter is null or o.tier = tier_filter)
     order by o.name, o.catalog_key
     limit 1001
  ), registry_matches as materialized (
    select u.name as sort_name, u.id as sort_key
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
                and (c.union_org_id is null or private.catalog_registry_identity_visible(c.union_org_id))))
     order by u.name, u.id
     limit 1001 - (select pg_catalog.count(*) from catalog_matches)
  ), matches as (
    select 0 as source_rank, c.sort_name, c.sort_key from catalog_matches as c
    union all
    select 1 as source_rank, r.sort_name, r.sort_key from registry_matches as r
  ), page_keys as materialized (
    select m.source_rank, m.sort_name, m.sort_key
      from matches as m
     order by m.source_rank, m.sort_name, m.sort_key
     limit 25 offset (p_page - 1) * 25
  )
  select
    (select pg_catalog.count(*) from matches),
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
          select k.source_rank, k.sort_name, k.sort_key, null::text as registry_parent,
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
            from page_keys as k
            join private.catalog_organizations as o on o.catalog_key = k.sort_key
           where k.source_rank = 0
          union all
          select k.source_rank, k.sort_name, k.sort_key, u.parent_name as registry_parent,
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
            from page_keys as k
            join public.union_orgs as u on u.id = k.sort_key
           where k.source_rank = 1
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

-- From 20261221033400_catalog_document_search_finds_words_first.sql
create or replace function public.search_union_catalog_documents(
  p_query text,
  p_kind text,
  p_country text,
  p_state text,
  p_page integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = force_custom_plan
as $function$
declare
  query_text text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g')), '');
  kind_filter text := nullif(p_kind, '');
  country_filter text := nullif(p_country, '');
  state_filter text := nullif(p_state, '');
  words text[];
  patterns text[];
  lead_pattern text;
  release_status jsonb;
  match_count bigint;
  page_rows jsonb;
  -- A member is any Union Ground account in its own session.
  caller_is_member constant boolean := auth.uid() is not null;
begin
  if p_query ~ '[[:cntrl:]]' then
    raise exception 'invalid catalog document query' using errcode = '22023';
  end if;
  if query_text is not null and pg_catalog.char_length(query_text) not between 2 and 80 then
    raise exception 'catalog document query must be 2 to 80 characters' using errcode = '22023';
  end if;
  if kind_filter is not null and kind_filter not in ('contract', 'bylaws', 'form', 'newsletter', 'handbook', 'other') then
    raise exception 'invalid catalog document kind' using errcode = '22023';
  end if;
  if country_filter is not null and not private.catalog_country_valid(country_filter) then
    raise exception 'invalid catalog document country' using errcode = '22023';
  end if;
  if state_filter is not null and (state_filter !~ '^[A-Z]{2}$' or country_filter is distinct from 'US') then
    raise exception 'invalid catalog document state' using errcode = '22023';
  end if;
  if query_text is null and kind_filter is null and state_filter is null then
    raise exception 'catalog document search needs words, a kind or a state' using errcode = '22023';
  end if;
  if p_page is null or p_page not between 1 and 40 then
    raise exception 'invalid catalog document page' using errcode = '22023';
  end if;

  -- Words are runs of letters and digits, at most six of them, so a query
  -- carries no LIKE metacharacters and no link punctuation.
  if query_text is not null then
    select pg_catalog.array_agg(word.value order by word.n)
      into words
      from (
        select w.value, w.n
          from pg_catalog.regexp_split_to_table(pg_catalog.lower(query_text), '[^[:alnum:]]+') with ordinality as w(value, n)
         where w.value <> ''
         order by w.n
         limit 6
      ) as word;
    if words is null then
      raise exception 'catalog document query needs a letter or digit' using errcode = '22023';
    end if;
    patterns := (select pg_catalog.array_agg('%' || w.value || '%') from pg_catalog.unnest(words) as w(value));
    -- A Greek sigma is written differently at the end of a word, and the word
    -- indexes do not follow that rule, so any letter may stand in its place here.
    -- The exact comparison below decides.
    lead_pattern := (select '%' || pg_catalog.translate(w.value, 'σς', '__') || '%' from pg_catalog.unnest(words) with ordinality as w(value, n) order by pg_catalog.char_length(w.value) desc, w.n limit 1);
  end if;

  release_status := public.get_union_catalog_status();
  if release_status ->> 'available' is distinct from 'true' then
    return pg_catalog.jsonb_build_object('available', false);
  end if;

  -- The longest word finds the documents first, through the word indexes on
  -- titles, union names and union search texts. The title rules only ever take
  -- words away, so a document that is not found here can never match. A word is
  -- one run of letters and digits, so it never reaches across the space between
  -- a title and the union's texts.
  with word_documents as materialized (
    -- The rows are carried along, so no document is looked up a second time.
    select d.document_key, d.catalog_key, d.doc_kind, d.title
      from private.catalog_documents as d
     where patterns is not null and d.retired_release_id is null
       and (kind_filter is null or d.doc_kind = kind_filter)
       and pg_catalog.translate(d.title, pg_catalog.chr(9) || pg_catalog.chr(13) || pg_catalog.chr(10), '') ilike lead_pattern
    union
    select d.document_key, d.catalog_key, d.doc_kind, d.title
      from private.catalog_organizations as o
      join private.catalog_documents as d on d.catalog_key = o.catalog_key
     where patterns is not null and o.retired_release_id is null and d.retired_release_id is null
       and (kind_filter is null or d.doc_kind = kind_filter)
       and (country_filter is null or o.country = country_filter)
       and (state_filter is null or o.state = state_filter or o.subdivision = 'US-' || state_filter)
       and (o.name ilike lead_pattern or o.search_text ilike lead_pattern)
  ), placed_unions as materialized (
    -- The unions of the chosen country or state, mostly from an index, so the
    -- unions of every other found document are not read.
    select o.catalog_key
      from private.catalog_organizations as o
     where patterns is not null and country_filter is not null
       and o.retired_release_id is null and o.duplicate_of is null
       and o.country = country_filter
       and (state_filter is null or o.state = state_filter or o.subdivision = 'US-' || state_filter)
  ), possible as (
    select d.document_key, d.catalog_key, d.doc_kind, d.title, o.name as sort_name,
      -- Tabs and line breaks are removed first, as the title rules do.
      pg_catalog.lower(pg_catalog.translate(d.title,
        pg_catalog.chr(9) || pg_catalog.chr(13) || pg_catalog.chr(10), '')) as stored_title,
      pg_catalog.lower(o.name || ' ' || o.search_text) as organization_text
      from word_documents as d
      join private.catalog_organizations as o on o.catalog_key = d.catalog_key
     where o.retired_release_id is null
       and o.duplicate_of is null
       and not exists (select 1 from public.union_orgs as u where u.id = o.union_org_id and u.is_fictional)
       and (country_filter is null or d.catalog_key in (select k.catalog_key from placed_unions as k))
  ), judged as materialized (
    -- Only a title that itself holds one of the words is put through the rules:
    -- for any other title the union's own texts already hold every word. A title
    -- without any character the rules look for is shown as stored.
    select c.document_key, c.catalog_key, c.doc_kind, c.sort_name,
      case when not c.stored_title like any (patterns) then null
           when c.stored_title ~ '[]@:/\\%&([]|www[.]|([0-9][^0-9]*){10}' then private.catalog_document_plain_title(c.title)
           else c.stored_title end as plain_title,
      case when c.stored_title like any (patterns) then c.organization_text end as organization_text
      from possible as c
     where patterns = array[lead_pattern]
        or (c.stored_title || ' ' || c.organization_text) like all (patterns)
    union all
    -- A kind or a state without words needs no text at all: two indexes hold
    -- everything this branch reads, unless a state is chosen.
    select d.document_key, d.catalog_key, d.doc_kind, o.name, null::text, null::text
      from private.catalog_documents as d
      join private.catalog_organizations as o on o.catalog_key = d.catalog_key
     where patterns is null
       and d.retired_release_id is null
       and o.retired_release_id is null
       and o.duplicate_of is null
       and not exists (select 1 from public.union_orgs as u where u.id = o.union_org_id and u.is_fictional)
       and (kind_filter is null or d.doc_kind = kind_filter)
       and (country_filter is null or o.country = country_filter)
       and (state_filter is null or o.state = state_filter or o.subdivision = 'US-' || state_filter)
  ), matches as (
    -- Every word must appear in the title or the union's name or search text.
    -- Documents whose own title holds more of the words come first.
    select j.document_key, j.catalog_key, j.sort_name, j.doc_kind,
      case when j.plain_title is not null
           then (select pg_catalog.count(*) from pg_catalog.unnest(patterns) as p(value) where j.plain_title like p.value)
           else 0 end as title_hits
      from judged as j
     where j.plain_title is null or (j.plain_title || ' ' || j.organization_text) like all (patterns)
  ), ranked as materialized (
    -- Documents of one kind from one union share a place until the tie is
    -- broken, which is done only for the places the page can show.
    select m.document_key, m.catalog_key,
      pg_catalog.rank() over (order by m.title_hits desc, m.sort_name, m.catalog_key, m.doc_kind) as place,
      pg_catalog.count(*) over () as total
      from matches as m
  ), near as (
    select r.document_key, r.catalog_key, d.title, r.place
      from ranked as r
      join private.catalog_documents as d on d.document_key = r.document_key
     where r.place <= p_page * 20
       and r.place >= (select pg_catalog.max(b.place) from ranked as b where b.place <= (p_page - 1) * 20 + 1)
  ), page as (
    select o.document_key, o.catalog_key, o.n
      from (
        -- Ties break on the link-free title, never on a word a visitor is not shown.
        select q.document_key, q.catalog_key,
          q.place - 1 + pg_catalog.row_number() over (partition by q.place order by private.catalog_document_plain_title(q.title), q.document_key) as n
          from near as q
      ) as o
     where o.n > (p_page - 1) * 20 and o.n <= p_page * 20
  ), withheld as materialized (
    -- The links a visitor is not shown, worked out once for each union on the
    -- page: a union can list thousands of documents and fill the whole page.
    select k.catalog_key, private.catalog_withheld_destinations(k.catalog_key) as destinations
      from (select distinct p.catalog_key from page as p) as k
     where not caller_is_member
  )
  select coalesce((select pg_catalog.max(r.total) from ranked as r), 0),
    coalesce((
      -- Only the requested page is built and, for a visitor, put through the link rule.
      select pg_catalog.jsonb_agg(
               case when caller_is_member then shown.value
                    else private.catalog_public_json(shown.value,
                           (select w.destinations from withheld as w where w.catalog_key = shown.catalog_key)) end
               order by shown.n)
        from (
          select p.n, p.catalog_key, pg_catalog.jsonb_build_object(
            'key', d.document_key,
            'kind', d.doc_kind,
            'title', private.catalog_scrub_text(d.title),
            'titleDerived', d.title_derived,
            'asOf', d.as_of,
            'url', case when caller_is_member then d.url end,
            'urlHost', case when caller_is_member then d.url_host end,
            -- #15482: whether a cleared fillable version exists, and whether
            -- this caller may open it now or needs an account.
            'fillable', private.catalog_document_fillable_form(d.document_key),
            'organization', pg_catalog.jsonb_build_object(
              'key', o.catalog_key,
              'name', o.name,
              'country', o.country,
              'subdivision', o.subdivision,
              'state', o.state,
              'city', o.city
            )
          ) as value
            from page as p
            join private.catalog_documents as d on d.document_key = p.document_key
            join private.catalog_organizations as o on o.catalog_key = p.catalog_key
        ) as shown
    ), '[]'::jsonb)
    into match_count, page_rows;

  return pg_catalog.jsonb_build_object(
    'available', true,
    'release', release_status ->> 'releaseLabel',
    'asOf', release_status ->> 'dataAsOf',
    'documentLinks', case when caller_is_member then 'included' else 'members' end,
    'page', p_page,
    'pageSize', 20,
    'total', match_count,
    'rows', page_rows
  );
end;
$function$;

-- From 20261221019000_catalog_fillable_forms.sql
create or replace function public.get_catalog_fillable_form(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_is_member constant boolean := (select auth.uid()) is not null;
  access text;
  form private.catalog_fillable_forms%rowtype;
  answer jsonb;
begin
  if p_id is null then
    raise exception 'form id required' using errcode = '22023';
  end if;
  access := private.catalog_fillable_form_access(p_id);
  -- Unknown, held, withdrawn and retired forms answer alike.
  if access is null then
    return pg_catalog.jsonb_build_object('state', 'not_found');
  end if;
  if access <> 'open' then
    return pg_catalog.jsonb_build_object('state', 'account_required');
  end if;
  select * into strict form from private.catalog_fillable_forms as f where f.id = p_id;
  select pg_catalog.jsonb_build_object(
      'title', private.catalog_scrub_text(form.title),
      'language', form.language,
      'issuerKind', form.issuer_kind,
      'issuerName', private.catalog_scrub_text(form.issuer_name),
      'dated', form.dated,
      'sourceUrl', case when caller_is_member then form.source_url end,
      'organization', pg_catalog.jsonb_build_object('key', o.catalog_key, 'name', o.name))
    into answer
    from private.catalog_organizations as o
   where o.catalog_key = form.catalog_key;
  if not caller_is_member then
    answer := private.catalog_public_json(answer, private.catalog_withheld_destinations(form.catalog_key));
  end if;
  return answer || pg_catalog.jsonb_build_object(
    'state', 'open',
    'id', form.id,
    'pageSha256', form.page_sha256,
    'pageBytes', form.page_bytes);
end;
$function$;

-- From 20261012090000_union_catalog_research_tables.sql
create or replace function public.get_union_catalog_research_draft(
  p_operator_user_id uuid,
  p_catalog_key text,
  p_page integer,
  p_operator_session_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  page integer;
  release_label text;
  organization record;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.organization_claim_require_operator(p_operator_user_id, p_operator_session_id);
  page := coalesce(p_page, 1);
  if page not between 1 and 2000 then
    raise exception 'page invalid' using errcode = '22023';
  end if;
  select r.label into release_label from private.catalog_releases as r where r.status = 'active';

  if p_catalog_key is null then
    return pg_catalog.jsonb_build_object(
      'page', page,
      'releaseLabel', release_label,
      'organizations', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'catalogKey', listed.catalog_key,
          'name', listed.name,
          'state', listed.state,
          'tier1', listed.tier1,
          'tier2', listed.tier2,
          'unconfirmed', listed.unconfirmed,
          'categories', listed.categories
        ) order by listed.name, listed.catalog_key)
        from (
          select o.catalog_key, o.name, o.state,
                 (select pg_catalog.count(*) from private.catalog_research_facts as f
                   where f.retired_release_id is null and f.catalog_key = o.catalog_key and f.evidence_tier = 1) as tier1,
                 (select pg_catalog.count(*) from private.catalog_research_facts as f
                   where f.retired_release_id is null and f.catalog_key = o.catalog_key and f.evidence_tier = 2) as tier2,
                 (select pg_catalog.count(*) from private.catalog_research_facts as f
                   where f.retired_release_id is null and f.catalog_key is null
                     and f.publisher_candidates @> array[o.catalog_key]) as unconfirmed,
                 (select pg_catalog.count(*) from private.catalog_research_categories as c
                   where c.retired_release_id is null and c.catalog_key = o.catalog_key) as categories
            from private.catalog_organizations as o
           where o.retired_release_id is null
             and o.duplicate_of is null
             and (exists (select 1 from private.catalog_research_facts as f
                           where f.retired_release_id is null
                             and (f.catalog_key = o.catalog_key
                                  or (f.catalog_key is null and f.publisher_candidates @> array[o.catalog_key])))
                  or exists (select 1 from private.catalog_research_categories as c
                              where c.retired_release_id is null and c.catalog_key = o.catalog_key))
           order by o.name, o.catalog_key
           limit 25 offset (page - 1) * 25
        ) as listed
      ), '[]'::jsonb)
    );
  end if;

  if p_catalog_key !~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$' then
    raise exception 'catalog key invalid' using errcode = '22023';
  end if;
  select o.catalog_key, o.name, o.state, o.tier
    into organization
    from private.catalog_organizations as o
   where o.catalog_key = p_catalog_key
     and o.retired_release_id is null
     and o.duplicate_of is null;
  if organization.catalog_key is null then
    raise exception 'catalog key invalid' using errcode = '22023';
  end if;

  return pg_catalog.jsonb_build_object(
    'page', page,
    'releaseLabel', release_label,
    'organization', pg_catalog.jsonb_build_object(
      'catalogKey', organization.catalog_key, 'name', organization.name,
      'state', organization.state, 'level', organization.tier),
    'facts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'factKey', listed.fact_key,
        'evidenceTier', listed.evidence_tier,
        'subject', case when listed.catalog_key = p_catalog_key then 'bound' else 'candidate' end,
        'otherCandidates', pg_catalog.cardinality(listed.publisher_candidates)
                             - case when p_catalog_key = any (listed.publisher_candidates) then 1 else 0 end,
        'kind', listed.fact_kind,
        'title', private.catalog_scrub_text(listed.title),
        'url', listed.url,
        'host', listed.url_host,
        'asOf', listed.as_of,
        'unresolved', pg_catalog.to_jsonb(listed.unresolved)
      ) order by listed.evidence_tier desc, listed.fact_kind, listed.fact_key)
      from (
        select f.fact_key, f.evidence_tier, f.catalog_key, f.publisher_candidates, f.fact_kind, f.title,
               f.url, f.url_host, f.as_of, f.unresolved
          from private.catalog_research_facts as f
         where f.retired_release_id is null
           and (f.catalog_key = p_catalog_key
                or (f.catalog_key is null and f.publisher_candidates @> array[p_catalog_key]))
         order by f.evidence_tier desc, f.fact_kind, f.fact_key
         limit 50 offset (page - 1) * 50
      ) as listed
    ), '[]'::jsonb),
    'categories', case when page > 1 then '[]'::jsonb else coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'categoryKey', c.category_key,
        'evidenceTier', c.evidence_tier,
        'category', c.category,
        'outcome', c.outcome,
        'gateContract', c.gate_contract,
        'evaluatedOn', c.evaluated_on
      ) order by c.category, c.category_key)
        from private.catalog_research_categories as c
       where c.retired_release_id is null
         and c.catalog_key = p_catalog_key
    ), '[]'::jsonb) end
  );
end;
$function$;

-- From 20261202140515_unlisted_claim_organization_country.sql
create or replace function public.get_organization_claim(
  p_operator_user_id uuid,
  p_claim_id uuid,
  p_operator_session_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  claim private.organization_claims%rowtype;
  target jsonb;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.organization_claim_require_operator(p_operator_user_id, p_operator_session_id);
  select * into claim from private.organization_claims as c where c.id = p_claim_id;
  if not found then
    raise exception 'claim unavailable' using errcode = '22023';
  end if;

  if claim.catalog_key is not null then
    select pg_catalog.jsonb_build_object(
      'name', o.name, 'city', o.city, 'state', o.state, 'website', o.website,
      'confidence', o.confidence, 'researchedOn', o.researched_on, 'nextElectionOn', o.next_election_on,
      'active', o.retired_release_id is null and o.duplicate_of is null,
      'officePhone', (
        select contact.value from private.catalog_contacts as contact
         where contact.catalog_key = o.catalog_key
           and contact.contact_kind = 'phone'
           and contact.retired_release_id is null
         order by contact.contact_key
         limit 1))
      into target
      from private.catalog_organizations as o
     where o.catalog_key = claim.catalog_key;
  end if;

  return pg_catalog.jsonb_build_object(
    'claimId', claim.id,
    'status', claim.status,
    'holdReason', claim.hold_reason,
    'catalogKey', claim.catalog_key,
    'target', target,
    'unlisted', case when claim.unlisted_name is null then null else pg_catalog.jsonb_build_object(
      'name', claim.unlisted_name, 'city', claim.unlisted_city, 'state', claim.unlisted_state)
      || pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
        'country', claim.unlisted_country, 'subdivision', claim.unlisted_subdivision)) end,
    'organizationId', claim.organization_id,
    'organizationName', (select o.name from public.organizations as o where o.id = claim.organization_id),
    'claimant', case when claim.personal_data_purged_at is not null then null else pg_catalog.jsonb_build_object(
      'name', claim.claimant_name, 'title', claim.claimant_title,
      'email', claim.claimant_email, 'statement', claim.statement) end,
    'locale', claim.locale,
    'createdAt', claim.created_at,
    'confirmedAt', claim.email_confirmed_at,
    'signals', claim.signals,
    'verificationMethod', claim.verification_method,
    'verifierKind', claim.verifier_kind,
    'vouchingOrganizationId', claim.vouching_organization_id,
    'scope', claim.scope,
    'autoApproved', claim.auto_approved,
    'reviewedAt', claim.reviewed_at,
    'reasonCode', claim.reason_code,
    'reviewNote', claim.review_note,
    'closedAt', claim.closed_at,
    'mailback', pg_catalog.jsonb_build_object(
      'issuedAt', claim.mailback_issued_at, 'expiresAt', claim.mailback_expires_at,
      'attempts', claim.mailback_attempts, 'active', claim.mailback_code_hmac is not null),
    'personalDataPurgedAt', claim.personal_data_purged_at,
    'events', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'type', e.event_type, 'actorKind', e.actor_kind, 'at', e.created_at,
        'method', e.metadata ->> 'method', 'holdReason', e.metadata ->> 'holdReason',
        'reasonCode', e.metadata ->> 'reasonCode', 'toStatus', e.metadata ->> 'toStatus'
      ) order by e.created_at, e.id)
      from private.catalog_review_events as e
      where e.claim_id = claim.id
    ), '[]'::jsonb)
  );
end;
$function$;

-- From 20261015142600_catalog_lm2_summaries.sql
create or replace function private.lm2_summary_json(s private.catalog_lm2_summaries)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'yearCovered', s.year_covered,
    'formType', s.form_type,
    'rptId', s.rpt_id,
    'affAbbr', s.aff_abbr,
    'sizeBand', s.size_band,
    'periodFrom', s.period_from,
    'periodTo', s.period_to,
    'members', s.members,
    'totalReceipts', s.total_receipts,
    'totalDisbursements', s.total_disbursements,
    'totalAssets', s.total_assets,
    'totalLiabilities', s.total_liabilities,
    'netAssets', s.net_assets,
    'duesReceipts', s.dues_receipts,
    'feesReceipts', s.fees_receipts,
    'duesAndFeesReceipts', s.dues_and_fees_receipts,
    'officerDisbursementsGross', s.officer_disbursements_gross,
    'employeeDisbursementsGross', s.employee_disbursements_gross,
    'perCapitaTaxDisbursements', s.per_capita_tax_disbursements,
    'lm2Functional', s.lm2_functional,
    'receiptsPerMember', s.receipts_per_member,
    'duesAndFeesPerMember', s.dues_and_fees_per_member,
    'scheduleTotalsMissing', s.schedule_totals_missing,
    'provenance', s.provenance,
    'sourceRecords', coalesce((
      select pg_catalog.jsonb_agg(src.provenance order by src.provenance_id)
        from private.catalog_lm2_sources src
       where src.provenance_id in (select pg_catalog.jsonb_array_elements_text(s.provenance -> 'derived_from'))
    ), '[]'::jsonb)
  );
$function$;

-- From 20261202234440_chapterless_org_admin_reaches_organization_functions.sql
CREATE OR REPLACE FUNCTION public.get_lm2_peer_benchmark(p_year integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  filer record;
  own private.catalog_lm2_summaries;
  bench private.catalog_lm2_peer_benchmarks;
begin
  perform private.member_pin_require_full_session();
  -- Without a selected organization there is no chapter-bound filer to read.
  if private.current_mobile_staff_organization() is null then
    return pg_catalog.jsonb_build_object('status', 'unbound');
  end if;
  org := private.mi1_require_staff_organization();
  if not private.has_organization_role(org, array['coordinator', 'advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select * into filer from private.lm2_caller_filer();
  if filer.olms_file_number is null then
    return pg_catalog.jsonb_build_object('status', 'unbound');
  end if;
  select s.* into own
    from private.catalog_lm2_summaries s
   where s.olms_file_number = filer.olms_file_number
     and s.retired_release_label is null
     and (p_year is null or s.year_covered = p_year)
   order by s.year_covered desc
   limit 1;
  if own.olms_file_number is null then
    return pg_catalog.jsonb_build_object('status', 'no_filing');
  end if;
  select b.* into bench
    from private.catalog_lm2_peer_benchmarks b
   where b.year_covered = own.year_covered
     and b.aff_abbr = own.aff_abbr
     and b.size_band = own.size_band
     and b.retired_release_label is null;
  return pg_catalog.jsonb_build_object(
    'status', case when bench.year_covered is null then 'no_peer_group' else 'ok' end,
    'filer', pg_catalog.jsonb_build_object(
      'olmsFileNumber', filer.olms_file_number, 'name', filer.union_name, 'affiliation', filer.affiliation
    ),
    'own', private.lm2_summary_json(own),
    'benchmark', case when bench.year_covered is null then null else pg_catalog.jsonb_build_object(
      'yearCovered', bench.year_covered,
      'affAbbr', bench.aff_abbr,
      'sizeBand', bench.size_band,
      'peers', bench.peers,
      'stats', bench.stats,
      'provenance', bench.provenance,
      'sourceRecords', coalesce((
        select pg_catalog.jsonb_agg(src.provenance order by src.provenance_id)
          from private.catalog_lm2_sources src
         where src.provenance_id in (select pg_catalog.jsonb_array_elements_text(bench.provenance -> 'derived_from'))
      ), '[]'::jsonb)
    ) end
  );
end;
$function$;

-- From 20261110174036_catalog_document_links_members_only.sql
create or replace function private.union_orgs_public_website()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.website is not null then
    new.website := private.catalog_public_citation(new.website, private.registry_withheld_destinations(new.id, new.olms_file_number));
  end if;
  return new;
end;
$function$;

-- Table-wide again, as before; this also removes the column grants.
revoke select on public.union_orgs from authenticated;
grant select on public.union_orgs to authenticated;

drop function private.record_withheld_addresses(text, text, text[]);
drop function private.withdraw_withheld_addresses(text);
drop function private.withheld_source_json(jsonb);
drop function private.withheld_source_json_from(jsonb, jsonb);
drop function private.withheld_source_text(text);
drop function private.withheld_address_listed(text);
drop function private.withheld_address_key(text);
drop table private.withheld_addresses;

delete from private.account_lifecycle_trigger_review
 where kind = 'function' and schema_name = 'private'
   and pg_catalog.split_part(object_name, '(', 1) in ('withheld_address_listed', 'withheld_address_key');
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() as s
 where s.kind = 'function' and s.schema_name = 'private'
   and pg_catalog.split_part(s.object_name, '(', 1) in ('union_orgs_public_website')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review incomplete after the rollback of withheld source addresses' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
