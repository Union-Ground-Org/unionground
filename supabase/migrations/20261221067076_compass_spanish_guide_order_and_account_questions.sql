-- #15551 (BUG-UNIONGROUND-COMPASS-SPANISH-QUESTIONS-MISS-RIGHTS-GUIDES-20261223),
-- three points left by 20261221025000. Spanish questions only:
--   * a question about a risk or a danger lists the safety guide first. The
--     harassment guide says "sin aumentar el riesgo" and could come before it.
--     The guide whose title names the subject now goes first;
--   * "sanción", "sanciones" and "sancionar" alone open the two guides about
--     discipline, as "discipline" does in English;
--   * a question about the security of an account, a password or the app opens
--     no guide. A risk at work reported "desde mi cuenta" or paid for "por mi
--     cuenta" still finds one;
--   * a sanction given as retaliation still lists the retaliation guide first.
--
-- Unchanged: English questions, the articles and chapter documents branches with
-- every rule, the signature, the returned columns, the limit and the grants. No
-- table, row or policy changes.
-- Rollback: supabase/rollback/20261221067076_compass_spanish_guide_order_and_account_questions.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $predecessor$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.search_member_kb(text,integer)'))
      is distinct from '80437f72d4542d0409cb5b7da04afeef'
  then
    raise exception 'unreviewed predecessor: public.search_member_kb(text,integer)' using errcode = '55000';
  end if;
end;
$predecessor$;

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
  -- #15551: a Spanish question that names a built-in guide's subject reads the
  -- guides' own Spanish text. No row here means the guides are read exactly as
  -- before, so an English question, and a Spanish one about anything else,
  -- keeps the rows it had. Words the guides share with everyday questions
  -- (trabajo, reunión, delegado, tiempo) never open them, and "seguridad",
  -- "riesgo" or "peligro" alone does not either: seguro médico, Seguridad
  -- Social and the security of an account, a password or the app are not
  -- workplace safety. A risk at work is, also one reported "desde mi cuenta" or
  -- paid for "por mi cuenta".
  account_es as (
    select es @@ 'segur'::tsquery and (
      asked ~* '\mcontrase[nñ]as?\M|\m(?:inici[[:alpha:]]+|cerrar|abrir)[[:space:]]+(?:de[[:space:]]+)?(?:la[[:space:]]+|mi[[:space:]]+)?sesi[oó]n\M'
      or (asked !~* '\m(?:laboral(?:es)?|(?:en|de)[[:space:]]+(?:el|mi|nuestro)[[:space:]]+trabajo)\M' and (asked ~*
        '(?<!\m(?:desde|por)[[:space:]])\mmis?[[:space:]]+cuentas?\M|\mseguridad[[:space:]]+(?:de|en|con)[[:space:]]+(?:la|una|esta|nuestra)[[:space:]]+cuenta\M|\mseguridad[[:space:]]+de[[:space:]]+(?:la|esta|mi|mis|los|el)[[:space:]]+(?:app|aplicaci[oó]n|datos|correo|perfil|tel[eé]fono|clave)\M'
        -- "Reporto un riesgo en la app" can name the place to report it.
        or asked !~* '\m(?:report|denunci)' and asked ~* '\mseguridad[[:space:]]+(?:en|con)[[:space:]]+(?:la|esta|mi|mis|los|el)[[:space:]]+(?:app|aplicaci[oó]n|datos|correo|perfil|tel[eé]fono|clave)\M'))
    ) as asked
    from (select es, private.compass_search_text(p_query) as asked from lang) typed
  ),
  guide_es as (
    select pg_catalog.array_to_string(words, ' | ')::tsquery as ts,
      pg_catalog.array_to_string(subjects, ' | ')::tsquery as subject
    from (
      select cfg, en, es, asked, words,
        array(select word from pg_catalog.unnest(words) word where word = any (array[
          'weingart', 'loudermill', 'pip', 'disciplin', 'disciplinari', 'desempeñ', 'exactitud',
          'acos', 'represali', 'castig', 'segur', 'riesg', 'peligr'])) as subjects
      from (
        select cfg, en, es, private.compass_search_text(p_query) as asked,
          -- Question words the Spanish dictionary keeps and the English one drops.
          array(select word from pg_catalog.unnest(pg_catalog.tsvector_to_array(es)) word
            where word <> all (array['si', 'algun', 'cualqui', 'pued', 'pud', 'podr', 'hiz', 'despues', 'ver']))
          -- The guides say "reportar" where a reader often says "denunciar".
          || case when es @@ 'denunci'::tsquery then array['report'] else array[]::text[] end
          -- "disciplina" also asks for "disciplinaria", and so does "sanción" when
          -- it is the subject: a sanction given as retaliation or after reporting a
          -- risk is a question about that. "represalia" asks for "castigar", the
          -- word in its guide's title; "desempeno" lacks its ñ.
          || case when es @@ 'disciplin | (sancion & !acos & !represali & !castig & !segur & !riesg & !peligr)'::tsquery then array['disciplinari'] else array[]::text[] end
          || case when es @@ 'represali'::tsquery then array['castig'] else array[]::text[] end
          || case when es @@ 'desempen'::tsquery then array['desempeñ'] else array[]::text[] end as words
        from lang
      ) stems
    ) question
    where pg_catalog.cardinality(subjects) > 0
      and (
        (cfg = 'spanish'::pg_catalog.regconfig and asked ~* '\m(?:weingarten|loudermill|pip)\M')
        -- A short question without accents ("acoso laboral") has as many Spanish
        -- terms as English ones and is told as English above.
        or ((cfg = 'spanish'::pg_catalog.regconfig or pg_catalog.length(es) <= pg_catalog.length(en)) and (
          asked ~* '\m(?:disciplina(?:s|r|n|do|da|dos|das|ron|rio|ria|rios|rias|rme|rte|rnos)?|represalias?|desempe[nñ]o|exactitud|sanci[oó]n|sanciones|(?:acos|castig|sancion)[[:alpha:]]+)\M'
          or (not (select account_es.asked from account_es) and question.asked ~* '\mseguridad\M(?![[:space:]]+social)'
            and asked ~* '\m(?:riesgos?|peligros?|peligros[ao]s?|problemas?|trabajo|laboral(?:es)?|inmediat[ao]s?|(?:report|denunci)[[:alpha:]]+)\M')
          or asked ~* '\m(?:riesgos?|peligros?)[[:space:]]+(?:laboral(?:es)?|de[[:space:]]+trabajo|en[[:space:]]+(?:el|mi)[[:space:]]+trabajo)\M'
          or not (select account_es.asked from account_es) and question.asked ~* '\m(?:report|denunci|document)[[:alpha:]]+[[:space:]]+(?:(?:un|una|el|la|los|las)[[:space:]]+)?(?:riesgos?|peligros?)\M'
        ))
      )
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
          l.cfg,
          private.compass_search_text(
            coalesce(l.label, '') || ' ' || coalesce(l.title, '') || ' ' ||
            coalesce(l.description, '') || ' ' || coalesce(l.script, '')
          )
        ),
        l.ts
      )
      -- The guide on the subject asked about comes before one that shares other words.
      + case when pg_catalog.to_tsvector(l.cfg, private.compass_search_text(
          coalesce(l.label, '') || ' ' || coalesce(l.title, '') || ' ' ||
          coalesce(l.description, '') || ' ' || coalesce(l.script, '')
        )) @@ l.subject then 1 else 0 end
      -- First of all the guide whose title names it: another guide can mention a
      -- risk in passing.
      + case when pg_catalog.to_tsvector(l.cfg, private.compass_search_text(
          coalesce(l.label, '') || ' ' || coalesce(l.title, '')
        )) @@ l.subject then 1 else 0 end,
      1000 + l.order_index,
      0 as scope_rank
    from (
      select guide.id, guide.label, guide.order_index,
        case when guide_es.ts is null then guide.title else guide.title_es end as title,
        case when guide_es.ts is null then guide.description else guide.description_es end as description,
        case when guide_es.ts is null then guide.script else guide.script_es end as script,
        case when guide_es.ts is null then q.cfg else 'spanish'::pg_catalog.regconfig end as cfg,
        coalesce(guide_es.ts, q.ts) as ts,
        guide_es.subject,
        guide_es.ts is not null as in_spanish
      from public.member_rights_lessons guide
      cross join q
      left join guide_es on true
    ) l
    where l.ts is not null
      -- The security of an account opens no guide, not even by a shared stem.
      and (l.in_spanish or not (select account_es.asked from account_es))
      and pg_catalog.to_tsvector(
            l.cfg,
            private.compass_search_text(
              coalesce(l.label, '') || ' ' || coalesce(l.title, '') || ' ' ||
              coalesce(l.description, '') || ' ' || coalesce(l.script, '')
            )
          ) @@ l.ts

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
