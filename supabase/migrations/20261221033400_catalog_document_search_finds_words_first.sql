-- BUG-UNIONGROUND-PUBLIC-DOCUMENT-SEARCH-FAILS-ACROSS-ALL-COUNTRIES-20261224 (#15733).
--
-- A visitor's document search on Union resources ran into the 3 second
-- statement limit ("contract" and "teachers" across all countries failed on
-- December 23, 2026, and so did All contracts when its rows were not in memory).
-- The search read every document and its union from the tables and put every
-- one of 77,417 titles through the display scrub and the link rule before it
-- compared a single word.
--
-- It now finds the documents that can match first: the longest word is looked
-- up in word indexes on titles, union names and union search texts. The title
-- rules only take words away, so nothing that they would let through is missed.
-- Then they run on the titles that hold a searched word, and to break a tie on
-- the page that is shown. The rules themselves move, unchanged, into
-- private.catalog_document_plain_title. With a country or state, only the unions
-- there are read. A search by kind alone ranks from two indexes and reads only
-- the documents that can be on the page.
--
-- A page filled by one union with thousands of documents worked out that union's
-- withheld links again for each of its 20 rows; it now does so once for each
-- union on the page.
--
-- Rows, order, totals, link rules, signature and grants are unchanged. The
-- words differ too much between calls for one shared plan, so the function
-- plans each call (about 2 ms). Building the indexes took about one second on
-- the real rows and holds a SHARE lock on private.catalog_documents, which
-- blocks only catalog loads and activations, never public reads.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $check$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('public.search_union_catalog_documents(text,text,text,text,integer)'))
     is distinct from 'c0bd71643cf9233d49569a48ce74d90e' then
    raise exception 'catalog document search predecessor changed' using errcode = '55000';
  end if;
end;
$check$;

create index catalog_documents_title_words_idx on private.catalog_documents
  using gin ((pg_catalog.translate(title, pg_catalog.chr(9) || pg_catalog.chr(13) || pg_catalog.chr(10), '')) extensions.gin_trgm_ops)
  where retired_release_id is null;
create index catalog_documents_kind_idx on private.catalog_documents (doc_kind, catalog_key, document_key)
  where retired_release_id is null;
comment on index private.catalog_documents_title_words_idx is
  'Trigram index for the public document search (search_union_catalog_documents) on the title as the search reads it, without tabs and line breaks (#15733).';
comment on index private.catalog_documents_kind_idx is
  'Live documents of one kind with their union, so a document search by kind alone reads no table row before it knows the page (#15733).';
-- Without this the planner knows nothing about the new title index until the next catalog load.
analyze private.catalog_documents;

create function private.catalog_document_plain_title(p_title text)
returns text
language sql
immutable
set search_path = ''
as $function$
  select
      case when (pg_catalog.strpos(p_title, '@') > 0 or pg_catalog.strpos(p_title, ':') > 0
                 or ((pg_catalog.strpos(p_title, '(') > 0 or pg_catalog.strpos(p_title, '[') > 0)
                     and pg_catalog.strpos(pg_catalog.lower(p_title), 'at') > 0)
                 or pg_catalog.length(p_title) - pg_catalog.length(pg_catalog.translate(p_title, '0123456789', '')) >= 10)
             and private.catalog_scrub_text(p_title) is null then ''
           when pg_catalog.strpos(cleaned.value, '/') > 0 or pg_catalog.strpos(cleaned.value, '\') > 0
             or pg_catalog.strpos(cleaned.value, '@') > 0 or pg_catalog.strpos(cleaned.value, '%') > 0
             or pg_catalog.strpos(cleaned.value, '&') > 0 or pg_catalog.strpos(pg_catalog.lower(cleaned.value), 'www.') > 0
           then pg_catalog.lower(pg_catalog.regexp_replace(cleaned.value, '\S*([/\\@]|%[0-9A-Fa-f]{2}|&#|&[A-Za-z]+;|www\.)\S*', ' ', 'gi'))
           else pg_catalog.lower(cleaned.value) end
    from (select pg_catalog.translate(p_title, pg_catalog.chr(9) || pg_catalog.chr(13) || pg_catalog.chr(10), '') as value) as cleaned;
$function$;
revoke all on function private.catalog_document_plain_title(text) from public, anon, authenticated, service_role;
comment on function private.catalog_document_plain_title(text) is
  '#15733: the words a document search may match in a title, moved out of search_union_catalog_documents unchanged (#15382). Empty for a title the display scrub hides; words that could be a link or an escape are left out.';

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

commit;
