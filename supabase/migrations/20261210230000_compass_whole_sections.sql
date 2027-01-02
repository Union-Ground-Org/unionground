-- BUG-UNIONGROUND-MESH-CONTRACT-WHOLE-SECTIONS-20261210 (#13774), the Compass part.
--
-- Compass showed the model a fixed cut of each source: the first 320
-- characters of a knowledge article, rights lesson or chapter document
-- (public.search_member_kb, not even the part that matched), 320 characters of
-- the matched embedding chunk (public.search_member_kb_hybrid), and at most 400
-- in the signed source (private.compass_classified_source). A contract article
-- was cut mid-sentence and presented as the whole of it.
--
-- Now each source is the whole record when it is at most 1,800 characters
-- (a knowledge article is the organization's own unit, usually one contract
-- article or section). A longer record keeps its start: its opening 1,800
-- characters, ended at a sentence end (else a word end), so it always holds
-- what the old opening excerpt held. The cut does not follow the question:
-- matching stemmed question words against raw prose moved it onto
-- boilerplate or the wrong word (#13845 round 1). The matched embedding chunk
-- (up to 1,200) stands for a long article in the meaning lane. The signed source says
-- whether its snippet is the whole document (snippet_whole), and the API tells
-- the model when only part of a document is shown.
--
-- 1,800 is set by the Compass model's context window (num_ctx 8192 tokens):
-- six sources at 1,800, six history turns at 1,200 and the 500-token reply
-- still fit. Every snippet is still a substring of the classified text, so
-- the receipt check is unchanged. No table, grant or signature changes.
--
-- Functions replaced (bodies otherwise unchanged from 20261003065000):
--   public.search_member_kb(text, integer)
--   public.search_member_kb_hybrid(text, extensions.vector, integer)
--   private.compass_classified_source(jsonb)
-- New: private.compass_section_snippet(text, integer).
-- search_member_kb_hybrid keeps hnsw.iterative_scan = 'relaxed_order'
-- (20261004020000): CREATE OR REPLACE resets a function's settings, so it is
-- set again below.
--
-- No data change. Hosted application: SAMPLE first, then production, by the
-- sole authorized applier.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- The whole text when it fits; otherwise its opening, ended at the last
-- sentence end in the second half of the cut, else at the last word end, so
-- no word or figure is split. Lengths are characters (code points).
create or replace function private.compass_section_snippet(p_text text, p_cap integer default 1800)
returns text
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  cap integer := least(greatest(coalesce(p_cap, 1800), 200), 4000);
  piece text;
  back integer;
begin
  if p_text is null then return null; end if;
  if pg_catalog.char_length(p_text) <= cap then return p_text; end if;
  piece := pg_catalog.substr(p_text, 1, cap);
  back := pg_catalog.strpos(pg_catalog.reverse(piece), ' .');
  if back > 0 and cap - back > cap / 2 then
    piece := pg_catalog.substr(piece, 1, cap - back);
  else
    back := pg_catalog.strpos(pg_catalog.reverse(piece), ' ');
    if back > 0 then piece := pg_catalog.substr(piece, 1, cap - back); end if;
  end if;
  return pg_catalog.rtrim(piece);
end;
$$;

revoke all on function private.compass_section_snippet(text, integer) from public, anon;
grant execute on function private.compass_section_snippet(text, integer) to authenticated, service_role;

create or replace function public.search_member_kb(p_query text, p_limit integer default 4)
returns table (source_id text, kind text, title text, ref text, snippet text)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select
      case
        when pg_catalog.length(pg_catalog.btrim(coalesce(p_query, ''))) = 0 then null
        else nullif(
          pg_catalog.array_to_string(
            pg_catalog.tsvector_to_array(pg_catalog.to_tsvector('english', p_query)),
            ' | '
          ), ''
        )::tsquery
      end as ts,
      least(greatest(coalesce(p_limit, 4), 1), 6) as lim
  ),
  scored as (
    select
      'kb:' || a.slug as source_id,
      a.kind,
      a.title,
      a.article_ref as ref,
      private.compass_section_snippet(a.compass_classification ->> 'text', 1800) as snippet,
      case
        when (select ts from q) is null
          then 0.001 * (100 - least(a.order_index, 99))::double precision
        else pg_catalog.ts_rank(
          pg_catalog.to_tsvector(
            'english',
            coalesce(a.title, '') || ' ' || coalesce(a.article_ref, '') || ' ' ||
            coalesce(a.compass_classification ->> 'text', '') || ' ' || pg_catalog.array_to_string(a.keywords, ' ')
          ),
          (select ts from q)
        )
      end as score,
      a.order_index as ord,
      private.compass_scope_specificity(a.compass_organization_id, a.compass_scope_path, a.compass_scope_level) as scope_rank
    from public.member_kb_articles a
    where a.compass_organization_id = (select private.compass_context_organization())
      and private.compass_article_scope_current(a)
      and private.compass_scope_specificity(a.compass_organization_id, a.compass_scope_path, a.compass_scope_level) > 0
      and not a.is_sample
      and a.status = 'published'
      and a.verified_by is not null
      and a.verified_at is not null
      and private.knowledge_article_content_current(a)
      and private.compass_article_classification_current(a)
      and (
        (select ts from q) is null
        or pg_catalog.to_tsvector(
             'english',
             coalesce(a.title, '') || ' ' || coalesce(a.article_ref, '') || ' ' ||
             coalesce(a.compass_classification ->> 'text', '') || ' ' || pg_catalog.array_to_string(a.keywords, ' ')
           ) @@ (select ts from q)
      )

    union all

    select
      'rights:' || l.id::text,
      'rights',
      l.title,
      'Know your rights · ' || l.label,
      private.compass_section_snippet(l.description, 1800),
      pg_catalog.ts_rank(
        pg_catalog.to_tsvector(
          'english',
          coalesce(l.label, '') || ' ' || coalesce(l.title, '') || ' ' ||
          coalesce(l.description, '') || ' ' || coalesce(l.script, '')
        ),
        (select ts from q)
      ),
      1000 + l.order_index,
      0 as scope_rank
    from public.member_rights_lessons l
    where (select ts from q) is not null
      and pg_catalog.to_tsvector(
            'english',
            coalesce(l.label, '') || ' ' || coalesce(l.title, '') || ' ' ||
            coalesce(l.description, '') || ' ' || coalesce(l.script, '')
          ) @@ (select ts from q)

    union all

    select
      'doc:' || d.id::text,
      'document',
      d.title,
      'Chapter library · ' || d.document_type,
      private.compass_section_snippet(coalesce(nullif(pg_catalog.btrim(d.summary), ''), d.body), 1800),
      pg_catalog.ts_rank(
        pg_catalog.to_tsvector(
          'english',
          coalesce(d.title, '') || ' ' || coalesce(d.document_type, '') || ' ' ||
          coalesce(d.summary, '') || ' ' || coalesce(d.body, '')
        ),
        (select ts from q)
      ),
      1500,
      private.compass_scope_specificity(private.compass_context_organization(),
        private.compass_scope_path_for_chapter(d.chapter_id), 'chapter') as scope_rank
    from public.chapter_documents d
    where (select ts from q) is not null
      and d.chapter_id = private.current_member_chapter()
      and d.status = 'published'
      and pg_catalog.to_tsvector(
            'english',
            coalesce(d.title, '') || ' ' || coalesce(d.document_type, '') || ' ' ||
            coalesce(d.summary, '') || ' ' || coalesce(d.body, '')
          ) @@ (select ts from q)

  )
  select source_id, kind, title, ref, snippet
  from scored
  where scope_rank <> 1 or not exists (select 1 from scored specific where specific.scope_rank > 1)
  order by scope_rank desc, score desc, ord asc
  limit (select lim from q);
$$;

create or replace function public.search_member_kb_hybrid(
  p_query text,
  p_embedding extensions.vector(1024),
  p_limit integer default 4
)
returns table (source_id text, kind text, title text, ref text, snippet text)
language sql
stable
security invoker
set search_path = ''
as $$
  with lim as (
    select least(greatest(coalesce(p_limit, 4), 1), 6) as n
  ),
  -- The lexical search exactly as Compass runs it today, with its own order
  -- carried as the rank (rights lessons and chapter documents included).
  lexical as (
    select s.source_id, s.kind, s.title, s.ref, s.snippet, s.rank::integer as rank,
      case when s.source_id like 'doc:%' then private.compass_scope_specificity(private.compass_context_organization(),
        private.compass_scope_path_for_chapter(private.current_member_chapter()), 'chapter')
      else coalesce(private.compass_scope_specificity(a.compass_organization_id, a.compass_scope_path, a.compass_scope_level), 0) end as scope_rank
    from public.search_member_kb(p_query, 6)
      with ordinality as s(source_id, kind, title, ref, snippet, rank)
    left join public.member_kb_articles a on s.source_id = 'kb:' || a.slug
  ),
  -- Best chunk per article by cosine distance, under the article gates and
  -- only for chunks cut from the article's current body.
  nearest_chunks as materialized (
    select a.id, a.slug, a.kind, a.title, a.article_ref, e.chunk, a.compass_classification ->> 'text' as article_text,
      private.compass_scope_specificity(a.compass_organization_id, a.compass_scope_path, a.compass_scope_level) as scope_rank,
      (e.embedding operator(extensions.<=>) p_embedding) as distance
    from public.member_kb_article_embeddings e
    join public.member_kb_articles a on a.id = e.article_id
    where a.compass_organization_id = (select private.compass_context_organization())
      and e.compass_organization_id = (select private.compass_context_organization())
      and p_embedding is not null and extensions.vector_norm(p_embedding) > 0
      and e.model = 'bge-m3'
      and e.digest = 'sha256:7907646426070047a77226ac3e684fbbe8410524f7b4a74d02837e43f2146bab'
      and private.compass_article_scope_current(a)
      and private.compass_scope_specificity(a.compass_organization_id, a.compass_scope_path, a.compass_scope_level) > 0
      and not a.is_sample
      and a.status = 'published'
      and a.verified_by is not null
      and a.verified_at is not null
      and private.knowledge_article_content_current(a)
      and private.compass_article_classification_current(a)
      and e.compass_organization_id = a.compass_organization_id
      and e.compass_scope_path = a.compass_scope_path
      and e.classification_sha256 = a.compass_classification ->> 'input_sha256'
      and e.body_sha256 = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(a.body, 'UTF8')), 'hex')
    order by e.embedding operator(extensions.<=>) p_embedding
    limit 64
  ),
  semantic_chunks as (
    select distinct on (id) * from nearest_chunks
    order by id, distance, chunk
  ),
  semantic as (
    select 'kb:' || c.slug as source_id, c.kind, c.title, c.article_ref as ref,
           case when pg_catalog.char_length(c.article_text) <= 1800 then c.article_text else c.chunk end as snippet,
           (pg_catalog.row_number() over (order by c.scope_rank desc, c.distance, c.slug))::integer as rank, c.scope_rank
    from semantic_chunks c
    order by c.scope_rank desc, c.distance, c.slug
    limit 6
  ),
  candidates as (
    select 1 as origin, m.* from semantic m
    union all
    select 2 as origin, l.* from lexical l
  ),
  -- Reciprocal rank fusion, k = 60. When both lanes return the same source
  -- the semantic chunk is the snippet (it is the passage that matched).
  fused as (
    select c.source_id,
           (pg_catalog.array_agg(c.kind order by c.origin))[1] as kind,
           (pg_catalog.array_agg(c.title order by c.origin))[1] as title,
           (pg_catalog.array_agg(c.ref order by c.origin))[1] as ref,
           (pg_catalog.array_agg(c.snippet order by c.origin))[1] as snippet,
           pg_catalog.sum(1.0 / (60 + c.rank)) as score,
           pg_catalog.min(c.rank) as best_rank,
           pg_catalog.max(c.scope_rank) as scope_rank
    from candidates c
    group by c.source_id
  )
  select f.source_id, f.kind, f.title, f.ref, f.snippet
  from fused f
  where f.scope_rank <> 1 or not exists (select 1 from fused specific where specific.scope_rank > 1)
  order by f.scope_rank desc, f.score desc, f.best_rank asc, f.source_id
  limit (select n from lim)
$$;

-- Load pgvector so the setting below is validated now (as 20261004020000 does).
do $$
begin
  perform '[1]'::extensions.vector;
end;
$$;

alter function public.search_member_kb_hybrid(text, extensions.vector, integer)
  set hnsw.iterative_scan = 'relaxed_order';

create or replace function private.compass_classified_source(p_source jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare a public.member_kb_articles%rowtype; title text; ref text; snippet text; receipt jsonb; whole text;
begin
  if p_source ->> 'source_id' not like 'kb:%' then return p_source; end if;
  select source.* into a from public.member_kb_articles source
    where 'kb:' || source.slug = p_source ->> 'source_id'
      and private.compass_article_scope_current(source)
      and private.compass_scope_specificity(source.compass_organization_id, source.compass_scope_path, source.compass_scope_level) > 0
      and not source.is_sample and source.status = 'published'
      and source.verified_by is not null and source.verified_at is not null
      and private.knowledge_article_content_current(source)
      and private.compass_article_classification_current(source);
  if not found then return null; end if;
  title := pg_catalog.left(pg_catalog.regexp_replace(a.title, '[[:space:]]+', ' ', 'g'), 160);
  ref := pg_catalog.left(pg_catalog.regexp_replace(a.article_ref, '[[:space:]]+', ' ', 'g'), 120);
  whole := a.compass_classification ->> 'text';
  snippet := private.compass_section_snippet(whole, 1800);
  if pg_catalog.strpos(whole, p_source ->> 'snippet') > 0 then
    snippet := private.compass_section_snippet(p_source ->> 'snippet', 1800);
  end if;
  receipt := pg_catalog.jsonb_build_object('version', 'compass-document-v1', 'status', 'ready', 'rule', a.compass_corpus_rule,
    'filing', a.compass_filing, 'payload_sha256', pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      title || pg_catalog.chr(31) || ref || pg_catalog.chr(31) || snippet, 'UTF8')), 'hex'));
  return p_source || pg_catalog.jsonb_build_object('title', title, 'ref', ref, 'snippet', snippet, 'document_classification', receipt,
    'scope_level', a.compass_scope_level, 'organization_id', a.compass_organization_id,
    'snippet_whole', snippet = whole);
end;
$$;

notify pgrst, 'reload schema';
commit;
