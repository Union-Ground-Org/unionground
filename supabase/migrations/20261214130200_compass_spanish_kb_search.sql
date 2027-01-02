-- Ledger 1837: stop generic question wording from grounding unrelated Compass starters.
-- Browse published articles only for an empty search. A real question with
-- no searchable terms must not fall through to the default article list.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  -- Ledger 1837 preflight: pin 20261210230000's search_member_kb body.
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = 'public.search_member_kb(text, integer)'::pg_catalog.regprocedure)
      is distinct from 'e37de2dc3b2dada6eb5f7ec4588366cc'
  then
    raise exception 'unreviewed predecessor: public.search_member_kb(text, integer)' using errcode = '55000';
  end if;
end;
$preflight$;

-- Infer one dictionary from the original question, then use it for both
-- ranking and matching. Strip filler phrases at the start, not topic words
-- elsewhere in the question. Prefer English for ambiguous short queries.
create or replace function public.search_member_kb(p_query text, p_limit integer default 4)
returns table (source_id text, kind text, title text, ref text, snippet text)
language sql
stable
security invoker
set search_path = ''
as $$
  with terms as materialized (
    select
      pg_catalog.btrim(coalesce(p_query, '')) = '' as browse,
      pg_catalog.to_tsvector('english', coalesce(p_query, '')) as en,
      pg_catalog.to_tsvector('spanish', coalesce(p_query, '')) as es
  ),
  lang as (
    select *,
      case
        when p_query ~ '[¿¡]' or p_query ~* '^[[:space:]]*qu[eé]\M' then 'spanish'::pg_catalog.regconfig
        when pg_catalog.length(es) > 0 and (
          pg_catalog.length(es) < pg_catalog.length(en)
          or (pg_catalog.length(es) = pg_catalog.length(en) and p_query ~ '[áéíóúüñÁÉÍÓÚÜÑ]')
        ) then 'spanish'::pg_catalog.regconfig
        else 'english'::pg_catalog.regconfig
      end as cfg
    from terms
  ),
  q as (
    select
      cfg,
      browse,
      nullif(pg_catalog.array_to_string(pg_catalog.tsvector_to_array(
        case
          when cfg = 'spanish'::pg_catalog.regconfig then
            pg_catalog.to_tsvector(cfg, pg_catalog.regexp_replace(
              pg_catalog.regexp_replace(p_query,
                '^[[:space:]¿]*(?:qu[eé][[:space:]]+(?:dicen?|(?:tengo[[:space:]]+que|debo|puedo)[[:space:]]+hacer)|(?:(?:c[oó]mo|d[oó]nde|cu[aá]ndo|qu[eé])[[:space:]]+)?(?:puedo|podemos))\M',
                ' ', 'i'),
              '\m(?:cómo|cuál|cuáles|cuánto|cuántos|cuánta|cuántas|dónde|cuándo|quién|quiénes)\M',
              ' ', 'gi'
            ))
          when p_query ~* '^[[:space:]]*(?:where|how)[[:space:]]' then
            pg_catalog.to_tsvector(cfg, pg_catalog.regexp_replace(p_query,
              '^[[:space:]]*(?:where|how)[[:space:]]+(?:can|could|do)[[:space:]]+(?:i|we)[[:space:]]+get\M',
              ' ', 'i'))
          else en
        end
      ), ' | '), '')::tsquery as ts,
      least(greatest(coalesce(p_limit, 4), 1), 6) as lim
    from lang
  ),
  scored as (
    select
      'kb:' || a.slug as source_id,
      a.kind,
      a.title,
      a.article_ref as ref,
      private.compass_section_snippet(a.compass_classification ->> 'text', 1800) as snippet,
      case
        when (select browse from q)
          then 0.001 * (100 - least(a.order_index, 99))::double precision
        else pg_catalog.ts_rank(
          pg_catalog.to_tsvector(
            (select cfg from q),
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
        (select browse from q)
        or pg_catalog.to_tsvector(
             (select cfg from q),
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
          (select cfg from q),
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
            (select cfg from q),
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
          (select cfg from q),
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
            (select cfg from q),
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

revoke all on function public.search_member_kb(text, integer) from public, anon;
grant execute on function public.search_member_kb(text, integer) to authenticated;

commit;
