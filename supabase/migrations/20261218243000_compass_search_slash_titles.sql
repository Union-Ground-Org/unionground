-- #14962 (BUG-UNIONGROUND-COMPASS-SEARCH-READS-SLASH-TITLE-AS-ONE-TOKEN-20261219):
-- public.search_member_kb read a Spanish slash title such as "Delegado/a" as
-- one file-path token, so text saying "delegado" did not match it. A new
-- private.compass_search_text folds the inclusive "/a", "/as", "/o", "/os"
-- and "/es" endings off a word in the question and in every searched text
-- before to_tsvector, so "Delegado/a" and "Delegados/as" read as their words.
--
-- No table, grant or row changes. Rollback: restate the predecessor body
-- (20261214130200) and drop private.compass_search_text.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
declare
  previous record;
begin
  for previous in select * from (values
    ('public.search_member_kb(text,integer)', 'b879b1a3bac0653e68eee4e92d679755')
  ) as checked(signature, hash) loop
    if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
          from pg_catalog.pg_proc p where p.oid = pg_catalog.to_regprocedure(previous.signature))
        is distinct from previous.hash then
      raise exception 'unreviewed predecessor: %', previous.signature using errcode = '55000';
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.compass_search_text(text)') is not null then
    raise exception 'private.compass_search_text already exists' using errcode = '55000';
  end if;
end;
$predecessor$;

-- #14962: one search form for the inclusive endings of a word ("Delegado/a",
-- "Delegados/as", "Asesor/a", "un/a"). Only letters before the slash and one
-- of the five endings after it; dates, fractions and paths keep their slash.
create function private.compass_search_text(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select pg_catalog.regexp_replace(p_text, '([[:alpha:]])/(?:as|os|es|a|o)(?![[:alpha:]])', '\1', 'gi')
$$;

revoke all on function private.compass_search_text(text) from public, anon;
grant execute on function private.compass_search_text(text) to authenticated;
comment on function private.compass_search_text(text) is
  '#14962: Compass search reads a Spanish inclusive slash title ("Delegado/a") as its word before to_tsvector.';

create or replace function public.search_member_kb(p_query text, p_limit integer default 4)
returns table (source_id text, kind text, title text, ref text, snippet text)
language sql
stable
security invoker
set search_path = ''
as $$
  with terms as materialized (
    select
      pg_catalog.btrim(coalesce(private.compass_search_text(p_query), '')) = '' as browse,
      pg_catalog.to_tsvector('english', coalesce(private.compass_search_text(p_query), '')) as en,
      pg_catalog.to_tsvector('spanish', coalesce(private.compass_search_text(p_query), '')) as es
  ),
  lang as (
    select *,
      case
        when private.compass_search_text(p_query) ~ '[¿¡]' or private.compass_search_text(p_query) ~* '^[[:space:]]*qu[eé]\M' then 'spanish'::pg_catalog.regconfig
        when pg_catalog.length(es) > 0 and (
          pg_catalog.length(es) < pg_catalog.length(en)
          or (pg_catalog.length(es) = pg_catalog.length(en) and private.compass_search_text(p_query) ~ '[áéíóúüñÁÉÍÓÚÜÑ]')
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
              pg_catalog.regexp_replace(private.compass_search_text(p_query),
                '^[[:space:]¿]*(?:qu[eé][[:space:]]+(?:dicen?|(?:tengo[[:space:]]+que|debo|puedo)[[:space:]]+hacer)|(?:(?:c[oó]mo|d[oó]nde|cu[aá]ndo|qu[eé])[[:space:]]+)?(?:puedo|podemos))\M',
                ' ', 'i'),
              '\m(?:cómo|cuál|cuáles|cuánto|cuántos|cuánta|cuántas|dónde|cuándo|quién|quiénes)\M',
              ' ', 'gi'
            ))
          when private.compass_search_text(p_query) ~* '^[[:space:]]*(?:where|how)[[:space:]]' then
            pg_catalog.to_tsvector(cfg, pg_catalog.regexp_replace(private.compass_search_text(p_query),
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
            private.compass_search_text(
              coalesce(a.title, '') || ' ' || coalesce(a.article_ref, '') || ' ' ||
              coalesce(a.compass_classification ->> 'text', '') || ' ' || pg_catalog.array_to_string(a.keywords, ' ')
            )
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
             private.compass_search_text(
               coalesce(a.title, '') || ' ' || coalesce(a.article_ref, '') || ' ' ||
               coalesce(a.compass_classification ->> 'text', '') || ' ' || pg_catalog.array_to_string(a.keywords, ' ')
             )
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
          private.compass_search_text(
            coalesce(l.label, '') || ' ' || coalesce(l.title, '') || ' ' ||
            coalesce(l.description, '') || ' ' || coalesce(l.script, '')
          )
        ),
        (select ts from q)
      ),
      1000 + l.order_index,
      0 as scope_rank
    from public.member_rights_lessons l
    where (select ts from q) is not null
      and pg_catalog.to_tsvector(
            (select cfg from q),
            private.compass_search_text(
              coalesce(l.label, '') || ' ' || coalesce(l.title, '') || ' ' ||
              coalesce(l.description, '') || ' ' || coalesce(l.script, '')
            )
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
          private.compass_search_text(
            coalesce(d.title, '') || ' ' || coalesce(d.document_type, '') || ' ' ||
            coalesce(d.summary, '') || ' ' || coalesce(d.body, '')
          )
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
            private.compass_search_text(
              coalesce(d.title, '') || ' ' || coalesce(d.document_type, '') || ' ' ||
              coalesce(d.summary, '') || ' ' || coalesce(d.body, '')
            )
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

-- Refresh the existing lifecycle receipt for the replaced function.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.search_member_kb(text,integer)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
