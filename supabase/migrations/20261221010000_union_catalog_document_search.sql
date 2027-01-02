-- REQ-UNIONGROUND-PUBLIC-UNION-RESOURCES-FORMS-SEARCH-20261222 (#15382).
-- Search the active public-record catalog's document listings (contracts,
-- forms, bylaws, handbooks, newsletters and other documents) across unions.
--
-- Read only. Document links stay for members
-- (REQ-UNIONGROUND-CATALOG-DOCUMENTS-MEMBERS-ONLY-20261110): a caller with no
-- account gets every url and urlHost null, and every string in a row goes
-- through private.catalog_public_json against that organization's withheld
-- destinations, exactly as public.get_union_catalog_profile answers a visitor.
-- A query matches words in the title and the organization's catalog search
-- text, which public.search_union_catalog already matches for anyone. A
-- title the display scrub hides offers no words, and any title word the
-- visitor rule could treat as a link or an escape is set aside, so a search
-- never confirms a word a visitor is not shown.
begin;

create function public.search_union_catalog_documents(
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
as $function$
declare
  query_text text := nullif(pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g')), '');
  kind_filter text := nullif(p_kind, '');
  country_filter text := nullif(p_country, '');
  state_filter text := nullif(p_state, '');
  words text[];
  patterns text[];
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
  end if;

  release_status := public.get_union_catalog_status();
  if release_status ->> 'available' is distinct from 'true' then
    return pg_catalog.jsonb_build_object('available', false);
  end if;

  with candidates as (
    select d.document_key, d.catalog_key, o.name as sort_name, d.doc_kind,
      -- The words a search may match in a title. A title the display scrub
      -- hides (a phone number or email pattern) offers none. Any word the
      -- visitor rule could treat as a link or an escape (a slash, backslash,
      -- @, %XX, an HTML entity or www.) is set aside, so a search never
      -- confirms a word the visitor is not shown. Only titles holding one of
      -- those characters pay for the regular expression. The scrub can only
      -- hide a title holding @, a colon, a bracketed "at" or ten digits, so
      -- only those titles pay for it.
      case when (pg_catalog.strpos(d.title, '@') > 0 or pg_catalog.strpos(d.title, ':') > 0
                 or ((pg_catalog.strpos(d.title, '(') > 0 or pg_catalog.strpos(d.title, '[') > 0)
                     and pg_catalog.strpos(pg_catalog.lower(d.title), 'at') > 0)
                 or pg_catalog.length(d.title) - pg_catalog.length(pg_catalog.translate(d.title, '0123456789', '')) >= 10)
             and private.catalog_scrub_text(d.title) is null then ''
           when pg_catalog.strpos(cleaned.value, '/') > 0 or pg_catalog.strpos(cleaned.value, '\') > 0
             or pg_catalog.strpos(cleaned.value, '@') > 0 or pg_catalog.strpos(cleaned.value, '%') > 0
             or pg_catalog.strpos(cleaned.value, '&') > 0 or pg_catalog.strpos(pg_catalog.lower(cleaned.value), 'www.') > 0
           then pg_catalog.lower(pg_catalog.regexp_replace(cleaned.value, '\S*([/\\@]|%[0-9A-Fa-f]{2}|&#|&[A-Za-z]+;|www\.)\S*', ' ', 'gi'))
           else pg_catalog.lower(cleaned.value) end as plain_title,
      pg_catalog.lower(o.name || ' ' || o.search_text) as organization_text
      from private.catalog_documents as d
      join private.catalog_organizations as o on o.catalog_key = d.catalog_key
      -- Tabs and line breaks are removed first, as the visitor rule does, so a
      -- link split across lines is set aside whole.
      cross join lateral (select pg_catalog.translate(d.title, pg_catalog.chr(9) || pg_catalog.chr(13) || pg_catalog.chr(10), '') as value) as cleaned
     where d.retired_release_id is null
       and o.retired_release_id is null
       and o.duplicate_of is null
       and not exists (select 1 from public.union_orgs as u where u.id = o.union_org_id and u.is_fictional)
       and (kind_filter is null or d.doc_kind = kind_filter)
       and (country_filter is null or o.country = country_filter)
       and (state_filter is null or o.state = state_filter or o.subdivision = 'US-' || state_filter)
  ), matches as (
    -- Every word must appear in the title or the union's name or search text.
    -- Documents whose own title holds more of the words come first.
    select c.document_key, c.catalog_key, c.sort_name, c.doc_kind, c.plain_title,
      case when patterns is null then 0
           else (select pg_catalog.count(*) from pg_catalog.unnest(patterns) as p(value) where c.plain_title like p.value) end as title_hits
      from candidates as c
     where patterns is null or (c.plain_title || ' ' || c.organization_text) like all (patterns)
  ), ranked as materialized (
    select m.document_key, m.catalog_key,
      -- Ties break on the link-free title, never on a word a visitor is not shown.
      pg_catalog.row_number() over (order by m.title_hits desc, m.sort_name, m.catalog_key, m.doc_kind, m.plain_title, m.document_key) as n,
      pg_catalog.count(*) over () as total
      from matches as m
  ), page as (
    select r.document_key, r.catalog_key, r.n
      from ranked as r
     where r.n > (p_page - 1) * 20 and r.n <= p_page * 20
  )
  select coalesce((select pg_catalog.max(r.total) from ranked as r), 0),
    coalesce((
      -- Only the requested page is built and, for a visitor, put through the link rule.
      select pg_catalog.jsonb_agg(
               case when caller_is_member then shown.value
                    else private.catalog_public_json(shown.value, private.catalog_withheld_destinations(shown.catalog_key)) end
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

revoke all on function public.search_union_catalog_documents(text, text, text, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.search_union_catalog_documents(text, text, text, text, integer) to anon, authenticated;
comment on function public.search_union_catalog_documents(text, text, text, text, integer) is
  'Public search of the active catalog release''s document listings by words, kind, country and U.S. state, 20 rows a page for at most 40 pages. Members get each document''s link; a visitor gets kind, title, date and organization with links withheld as in get_union_catalog_profile.';

commit;
