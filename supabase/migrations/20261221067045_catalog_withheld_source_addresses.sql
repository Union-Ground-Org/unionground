-- Catalog withheld source addresses.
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
        ('public.get_union_catalog_profile_by_country(text,text,text)', '6c6e55764eb61cdfb2a232703a73c003'),
        ('public.search_union_catalog_by_country(text,text,text,text,integer,text,text)', 'bdf2e9fe8321fba01e8b080e8a7b7f52'),
        ('public.search_union_catalog_documents(text,text,text,text,integer)', '70f437d384b1de0d40b945d89c19fbeb'),
        ('public.get_catalog_fillable_form(uuid)', 'e0ce7c4f53a84b7e7957b961ac6c2849'),
        ('public.get_union_catalog_research_draft(uuid,text,integer,uuid)', '806f381d93eedb6883a7daf7fa357bfe'),
        ('public.get_organization_claim(uuid,uuid,uuid)', '03e44e4b361a2cd6373001231d59c5da'),
        ('private.lm2_summary_json(private.catalog_lm2_summaries)', '85aa5f44240375e1f907ac5e988ab57d'),
        ('public.get_lm2_peer_benchmark(integer)', 'e902dc56da379002d8acfdb1c2539537'),
        ('private.union_orgs_public_website()', '5e708ba8397ea9a812bcc1317aca8994')
      ) as e(signature, body_md5)
    left join pg_catalog.pg_proc as p on p.oid = pg_catalog.to_regprocedure(e.signature)
   where pg_catalog.md5(p.prosrc) is distinct from e.body_md5;
  if changed is not null then
    raise exception 'withheld source addresses: unreviewed predecessor: %', changed using errcode = '55000';
  end if;
end;
$check$;

create table private.withheld_addresses (
  list_label text not null
    constraint withheld_addresses_list_label_check check (list_label ~ '^[a-z0-9][a-z0-9._-]{2,79}$'),
  address_sha256 text not null
    constraint withheld_addresses_address_sha256_check check (address_sha256 ~ '^[0-9a-f]{64}$'),
  reason_code text not null
    constraint withheld_addresses_reason_code_check check (reason_code in ('personal_data', 'takedown')),
  recorded_at timestamptz not null default pg_catalog.now(),
  withdrawn_at timestamptz,
  constraint withheld_addresses_pkey primary key (address_sha256, list_label)
);
comment on table private.withheld_addresses is
  'Addresses no catalog reader may return, as the SHA-256 of private.withheld_address_key, never the address itself. One row per address and list; an address counts while any of its rows has no withdrawn_at. Written only by private.record_withheld_addresses and private.withdraw_withheld_addresses as the database owner. No client grant (#15780).';
alter table private.withheld_addresses enable row level security;
alter table private.withheld_addresses force row level security;
revoke all on table private.withheld_addresses from public, anon, authenticated, service_role;

-- One normal form, so every spelling of an address compares equal: http or
-- https, www, port, letter case, percent encoding, "." and ".." segments,
-- doubled and trailing slashes, the fragment, tracking parameters and the order
-- of the others (private.catalog_link_canonical does the first part). A document
-- file is the same file whatever follows its name, so its query is left out.
-- Null for anything that is not an address of a page or a file: a bare site
-- names a publisher and is never withheld.
create function private.withheld_address_key(p_address text)
returns text
language plpgsql
stable
set search_path = ''
as $function$
declare
  scheme constant text := '^(https?(:|&#58;|&#x3a;|&colon;)|[\\/]{2})';
  link text := pg_catalog.regexp_replace(p_address, '^\s+|\s+$', '', 'g');
  canonical text;
  path text;
  query text;
begin
  if link is null or link = '' then
    return null;
  end if;
  if link !~* scheme and private.catalog_link_decoded(link) ~* scheme then
    link := private.catalog_link_decoded(link);
  end if;
  if link !~* scheme then
    if link !~* '^([a-z0-9-]+\.)+[a-z]{2,}\.?(:[0-9]+)?[/\\]\S' then
      return null;
    end if;
    link := 'https://' || link;
  end if;
  canonical := pg_catalog.lower(private.catalog_link_canonical(pg_catalog.rtrim(link, '.,;:!?)]}''"')));
  if canonical is null then
    return null;
  end if;
  path := pg_catalog.split_part(canonical, '?', 1);
  query := nullif(pg_catalog.substr(canonical, pg_catalog.length(path) + 2), '');
  path := pg_catalog.rtrim(pg_catalog.regexp_replace(path, '/{2,}', '/', 'g'), '/');
  if query is not null and path ~ '\.(pdf|docx?|docm|dotx?|xlsx?|xlsm|pptx?|ppsx?|rtf|odt|ods|odp|wpd|epub|csv|txt|jpe?g|png|tiff?)$' then
    query := null;
  end if;
  if query is not null then
    select pg_catalog.string_agg(q.pair, '&' order by q.pair collate "C")
      into query
      from (select pg_catalog.lower(private.catalog_link_decoded(s.pair)) as pair
              from pg_catalog.unnest(pg_catalog.string_to_array(query, '&')) as s(pair)) as q;
  end if;
  if path !~ '/' and query is null then
    return null;
  end if;
  return path || coalesce('?' || query, '');
end;
$function$;

-- Whether an address is withheld, as written or inside another one: an archived
-- copy, a redirect or a viewer (each value of its query is read before it is
-- decoded), or several addresses run together with a comma, a semicolon or a bar.
-- A candidate too many can only hide a link, never show one.
create function private.withheld_address_listed(p_address text)
returns boolean
language plpgsql
stable
set search_path = ''
as $function$
declare
  link text := pg_catalog.regexp_replace(p_address, '^\s+|\s+$', '', 'g');
  flat text;
  parts text[];
begin
  if link is null or link = '' then
    return false;
  end if;
  -- Decoded, with two slashes after every scheme ("https:/host" and
  -- "https:\\host" open the same page).
  flat := pg_catalog.regexp_replace(private.catalog_link_decoded(link), '(https?):[\\/]+', '\1://', 'gi');
  parts := array[link, flat]
    -- Every address from its scheme to the next scheme.
    || pg_catalog.string_to_array(pg_catalog.regexp_replace(flat, '(https?://)', pg_catalog.chr(1) || '\1', 'gi'), pg_catalog.chr(1))
    || (pg_catalog.regexp_match(flat, '^https?://web\.archive\.org/web/[^/]+/(.+)$', 'i'))[1];
  if pg_catalog.strpos(link, '?') > 0 then
    parts := parts || array(
      select private.catalog_link_decoded(pg_catalog.substr(v.pair, pg_catalog.strpos(v.pair, '=') + 1))
        from pg_catalog.unnest(pg_catalog.string_to_array(pg_catalog.substr(link, pg_catalog.strpos(link, '?') + 1), '&')) as v(pair)
       where pg_catalog.strpos(v.pair, '=') > 0);
  end if;
  return exists (
    select 1
      from (select distinct cut.value
              from pg_catalog.unnest(parts) as part(value)
              cross join lateral (values
                (part.value),
                (pg_catalog.regexp_replace(part.value, '[,;|].*$', '')),
                (pg_catalog.regexp_replace(part.value, '[,;|&)}\]].*$', ''))) as cut(value)) as candidate
      join private.withheld_addresses as w
        on w.address_sha256 = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(private.withheld_address_key(candidate.value), 'UTF8')), 'hex')
     where w.withdrawn_at is null);
end;
$function$;

-- One string as any reader may see it: null when it is a withheld address, the
-- prose without the withheld addresses in it, otherwise exactly as stored.
create function private.withheld_source_text(p_text text)
returns text
language plpgsql
stable
set search_path = ''
as $function$
declare
  plain text := pg_catalog.regexp_replace(pg_catalog.regexp_replace(p_text, '[\t\r\n]', '', 'g'), '^\s+|\s+$', '', 'g');
  run record;
  built text := '';
  changed boolean := false;
begin
  if p_text is null or p_text !~* '[/\\]|%[0-9a-f]{2}|&#|&[a-z]+;' then
    return p_text;
  end if;
  if plain !~ '[\s<>"]' then
    return case when private.withheld_address_listed(plain) then null else p_text end;
  end if;
  for run in
    select m.part[1] as stop, m.part[2] as word
      from pg_catalog.regexp_matches(p_text, '([\s<>"]+)|([^\s<>"]+)', 'g') with ordinality as m(part, n)
     order by m.n
  loop
    if run.word ~* '[/\\]|%[0-9a-f]{2}|&#|&[a-z]+;'
       and private.withheld_address_listed(pg_catalog.ltrim(run.word, '([{''*_|')) then
      changed := true;
      continue;
    end if;
    built := built || coalesce(run.stop, run.word);
  end loop;
  return case when changed then built else p_text end;
end;
$function$;

-- Writes an answer without the withheld strings: p_texts maps each string that
-- changes to its new value, null for a withheld address.
create function private.withheld_source_json_from(p_value jsonb, p_texts jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  marked boolean;
begin
  case pg_catalog.jsonb_typeof(p_value)
    when 'array' then
      return (select coalesce(pg_catalog.jsonb_agg(
                case pg_catalog.jsonb_typeof(e.value)
                  when 'string' then coalesce(p_texts -> (e.value #>> '{}'), e.value)
                  else private.withheld_source_json_from(e.value, p_texts) end order by e.n), '[]'::jsonb)
                from pg_catalog.jsonb_array_elements(p_value) with ordinality as e(value, n)
               where pg_catalog.jsonb_typeof(e.value) <> 'string'
                  or p_texts -> (e.value #>> '{}') is distinct from 'null'::jsonb);
    when 'object' then
      marked := exists (
        select 1 from pg_catalog.jsonb_each(p_value) as e(key, value)
         where case pg_catalog.jsonb_typeof(e.value)
                 when 'string' then p_texts -> (e.value #>> '{}') = 'null'::jsonb
                 when 'array' then exists (
                   select 1 from pg_catalog.jsonb_array_elements(e.value) as i(value)
                    where pg_catalog.jsonb_typeof(i.value) = 'string' and p_texts -> (i.value #>> '{}') = 'null'::jsonb)
                 else false end);
      return (select coalesce(pg_catalog.jsonb_object_agg(e.key,
                case when marked and e.key in ('urlHost', 'host') then 'null'::jsonb
                     when pg_catalog.jsonb_typeof(e.value) = 'string' then coalesce(p_texts -> (e.value #>> '{}'), e.value)
                     when pg_catalog.jsonb_typeof(e.value) in ('array', 'object') then private.withheld_source_json_from(e.value, p_texts)
                     else e.value end), '{}'::jsonb)
                from pg_catalog.jsonb_each(p_value) as e(key, value))
             || case when marked then '{"sourceWithheld": true}'::jsonb else '{}'::jsonb end;
    when 'string' then
      return coalesce(p_texts -> (p_value #>> '{}'), p_value);
    else
      return p_value;
  end case;
end;
$function$;

-- The check every catalog reader puts its answer through. Each different string
-- is judged once; an answer without a withheld address is returned as it is.
create function private.withheld_source_json(p_value jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $function$
declare
  texts jsonb;
begin
  if p_value is null or not exists (select 1 from private.withheld_addresses as w where w.withdrawn_at is null) then
    return p_value;
  end if;
  select pg_catalog.jsonb_object_agg(j.value, j.shown)
    into texts
    from (select s.value, private.withheld_source_text(s.value) as shown
            from (select distinct item.value #>> '{}' as value
                    from pg_catalog.jsonb_path_query(p_value, 'strict $.** ? (@.type() == "string")') as item(value)) as s
           offset 0) as j
   where j.shown is distinct from j.value;
  if texts is null then
    return p_value;
  end if;
  return private.withheld_source_json_from(p_value, texts);
end;
$function$;

-- The operator's way in: data, not a migration. Answers with counts and, for a
-- value that is no page or file address, its place in the list, never a value.
create function private.record_withheld_addresses(p_list_label text, p_reason_code text, p_addresses text[])
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  unusable jsonb;
  usable bigint;
  added bigint;
  missing bigint;
  websites bigint;
begin
  if coalesce(pg_catalog.cardinality(p_addresses), 0) not between 1 and 10000 then
    raise exception 'a list of 1 to 10000 addresses is required' using errcode = '22023';
  end if;
  select pg_catalog.jsonb_agg(a.n order by a.n)
    into unusable
    from pg_catalog.unnest(p_addresses) with ordinality as a(address, n)
   where private.withheld_address_key(a.address) is null;
  if unusable is not null then
    raise exception 'not the address of a page or a file, by place in the list: %', unusable using errcode = '22023';
  end if;
  with keys as (
    select distinct pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(private.withheld_address_key(a.address), 'UTF8')), 'hex') as digest
      from pg_catalog.unnest(p_addresses) as a(address)
  ), written as (
    insert into private.withheld_addresses as w (list_label, address_sha256, reason_code)
    select p_list_label, k.digest, p_reason_code from keys as k
    on conflict (address_sha256, list_label) do update
       set withdrawn_at = null, reason_code = excluded.reason_code, recorded_at = pg_catalog.now()
     where w.withdrawn_at is not null
    returning 1
  )
  -- What this list still holds and this call did not name is only counted. A
  -- shorter list never lets an address out by itself.
  select (select pg_catalog.count(*) from keys), (select pg_catalog.count(*) from written),
         (select pg_catalog.count(*) from private.withheld_addresses as h
           where h.list_label = p_list_label and h.withdrawn_at is null and not exists (select 1 from keys as k where k.digest = h.address_sha256))
    into usable, added, missing;
  -- Registry websites are read straight from the table, so they are judged
  -- again here (private.union_orgs_public_website).
  update public.union_orgs as u
     set website = u.website
   where u.website !~* '^https?://[^/?#]+/?$' and private.withheld_address_listed(u.website);
  get diagnostics websites = row_count;
  return pg_catalog.jsonb_build_object('given', pg_catalog.cardinality(p_addresses), 'addresses', usable,
    'added', added, 'alreadyListed', usable - added, 'onlyOnList', missing, 'registryWebsitesCleared', websites);
end;
$function$;

create function private.withdraw_withheld_addresses(p_list_label text)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  withdrawn bigint;
begin
  update private.withheld_addresses as w
     set withdrawn_at = pg_catalog.now()
   where w.list_label = p_list_label and w.withdrawn_at is null;
  get diagnostics withdrawn = row_count;
  if withdrawn = 0 then
    raise exception 'no address of this list is withheld' using errcode = '22023';
  end if;
  return pg_catalog.jsonb_build_object('withdrawn', withdrawn,
    'stillWithheld', (select pg_catalog.count(distinct w.address_sha256) from private.withheld_addresses as w where w.withdrawn_at is null));
end;
$function$;

revoke all on function private.withheld_address_key(text) from public, anon, authenticated, service_role;
revoke all on function private.withheld_address_listed(text) from public, anon, authenticated, service_role;
revoke all on function private.withheld_source_text(text) from public, anon, authenticated, service_role;
revoke all on function private.withheld_source_json_from(jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.withheld_source_json(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.record_withheld_addresses(text, text, text[]) from public, anon, authenticated, service_role;
revoke all on function private.withdraw_withheld_addresses(text) from public, anon, authenticated, service_role;

comment on function private.withheld_address_key(text) is
  'The one normal form in which withheld addresses are compared; null for a bare site or anything that is no address (#15780).';
comment on function private.withheld_address_listed(text) is
  'Whether an address, or an address inside it, is on private.withheld_addresses and not withdrawn (#15780).';
comment on function private.withheld_source_text(text) is
  'One string as any catalog reader may return it: null for a withheld address, prose without the withheld addresses in it (#15780).';
comment on function private.withheld_source_json_from(jsonb, jsonb) is
  'Writes a catalog answer without its withheld strings and marks the object that held one with sourceWithheld (#15780). Called by private.withheld_source_json only.';
comment on function private.withheld_source_json(jsonb) is
  'The check every catalog reader puts its answer through before it returns it: no withheld address leaves the database, for any caller. tests/catalog-withheld-sources-db.test.js finds a reader that skips it (#15780).';
comment on function private.record_withheld_addresses(text, text, text[]) is
  'Adds a list of withheld addresses as the database owner and returns counts, never an address. Safe to repeat (#15780).';
comment on function private.withdraw_withheld_addresses(text) is
  'Withdraws one list of withheld addresses; an address on another list stays withheld (#15780).';

-- Previous definition: 20261112185547_catalog_country_aware_bodies.sql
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
  -- Before that, for every caller: an address of a file held for personal data
  -- leaves the answer and its row says so (#15780).
  answer := private.withheld_source_json(answer);
  return case when caller_is_member then answer else private.catalog_public_json(answer, withheld) end;
end;
$function$;

-- Previous definition: 20261221033200_catalog_country_search_stops_at_the_page.sql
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

  -- An address of a file held for personal data is for no caller (#15780).
  page_rows := private.withheld_source_json(page_rows);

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

-- Previous definition: 20261221033400_catalog_document_search_finds_words_first.sql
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

  -- An address of a file held for personal data is for no caller (#15780).
  page_rows := private.withheld_source_json(page_rows);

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

-- Previous definition: 20261221019000_catalog_fillable_forms.sql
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
  -- An address of a file held for personal data is for no caller (#15780).
  answer := private.withheld_source_json(answer);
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

-- Previous definition: 20261012090000_union_catalog_research_tables.sql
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

  -- An address of a file held for personal data is for no caller (#15780).
  return private.withheld_source_json(pg_catalog.jsonb_build_object(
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
  ));
end;
$function$;

-- Previous definition: 20261202140515_unlisted_claim_organization_country.sql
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
    'target', private.withheld_source_json(target),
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

-- Previous definition: 20261015142600_catalog_lm2_summaries.sql
create or replace function private.lm2_summary_json(s private.catalog_lm2_summaries)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  -- An address of a file held for personal data is for no caller (#15780).
  select private.withheld_source_json(pg_catalog.jsonb_build_object(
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
  ));
$function$;

-- Previous definition: 20261202234440_chapterless_org_admin_reaches_organization_functions.sql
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
  -- An address of a file held for personal data is for no caller (#15780).
  return private.withheld_source_json(pg_catalog.jsonb_build_object(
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
  ));
end;
$function$;

-- Previous definition: 20261110174036_catalog_document_links_members_only.sql
create or replace function private.union_orgs_public_website()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- An address of a file held for personal data is never a union's website (#15780).
  if new.website !~* '^https?://[^/?#]+/?$' and private.withheld_address_listed(new.website) then
    new.website := null;
  end if;
  if new.website is not null then
    new.website := private.catalog_public_citation(new.website, private.registry_withheld_destinations(new.id, new.olms_file_number));
  end if;
  return new;
end;
$function$;

-- A direct read of the registry must not return a citation either.
revoke select on public.union_orgs from authenticated;
grant select (id, olms_file_number, name, affiliation, designation, local_number, level,
              parent_olms_file_number, parent_affiliation, parent_name, sector_public_private, sector_tags,
              city, state, zip, latitude, longitude, geocode_precision, geocode_match_type, website,
              members_latest, members_latest_year, membership_history, finances, public_record_coverage,
              enrichment_status, source_updated_at, atlas_manifest_sha, first_loaded_at, is_fictional)
  on public.union_orgs to authenticated;

-- The registry website trigger and the two functions it now calls, reviewed for
-- the account lifecycle: they read one private table and write nothing.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
  from private.account_lifecycle_trigger_surface() as s
 where s.kind = 'function' and s.schema_name = 'private'
   and pg_catalog.split_part(s.object_name, '(', 1) in ('union_orgs_public_website', 'withheld_address_listed', 'withheld_address_key')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;
do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review incomplete after withheld source addresses' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
