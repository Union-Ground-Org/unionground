-- Ledger 1626: exclude incidental single-word matches from demo Compass research.
-- Based on pg_get_functiondef on SAMPLE, read-only Dec 11, 2026.
-- Live source sha256: 05fc840c167858311550ea0c72565b9f49073b19252261f1bce61e4f9c511457
begin;

CREATE OR REPLACE FUNCTION public.search_demo_research(p_query text, p_limit integer DEFAULT 4)
 RETURNS TABLE(source_id text, kind text, title text, ref text, snippet text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid;
  ts tsquery;
  query_words text[];
  search_query text;
  term record;
  lim integer := least(greatest(coalesce(p_limit, 4), 1), 4);
begin
  if (select auth.uid()) is null or not private.mfa_satisfied() then
    raise exception 'sign in required' using errcode = '42501';
  end if;
  -- Raises for a caller with no single Compass organization, exactly as the
  -- member's own retrieval.
  org := private.compass_context_organization();
  if not exists (
    select 1 from public.organizations o
    where o.id = org and o.is_fictional
  ) then
    return;
  end if;

  -- The public research corpus is in English. Normalize common Spanish
  -- rights terms before both candidate lookup and the distinct-word floor,
  -- so a Spanish question does not lose its English sources. Replace rather
  -- than append aliases: one translated word must not supply two matches.
  -- This is bounded retrieval vocabulary, not translation of the question
  -- shown to the person or a change to the question's privacy guard.
  search_query := pg_catalog.left(coalesce(p_query, ''), 500);
  for term in
    select * from (values
      ('\mhoras?[[:space:]]+extras?\M', 'overtime'),
      ('\mquejas?([[:space:]]+formal(es)?)?\M', 'grievance'),
      ('\mderechos?\M', 'rights'),
      ('\mreuni[oó]n(es)?\M', 'meeting'),
      ('\mdisciplina(ri[oa])?s?\M', 'discipline'),
      ('\mrepresentaci[oó]n(es)?\M', 'representation'),
      ('\mcontratos?\M', 'contract'),
      ('\mconvenios?\M', 'agreement'),
      ('\mavisos?\M', 'notice'),
      ('\maudiencias?\M', 'hearing'),
      ('\mdelegad[oa]s?\M', 'steward'),
      ('\mconstituci[oó]n(es)?\M', 'constitution'),
      ('\melecci[oó]n(es)?\M', 'election')
    ) as terms(pattern, replacement)
  loop
    search_query := pg_catalog.regexp_replace(search_query, term.pattern, term.replacement, 'gi');
  end loop;
  query_words := pg_catalog.tsvector_to_array(
    pg_catalog.to_tsvector('english'::regconfig, search_query));
  ts := nullif(pg_catalog.array_to_string(query_words, ' | '), '')::tsquery;
  if ts is null then
    return;
  end if;

  return query
  select
    p.id,
    'research'::text,
    p.title,
    p.ref,
    pg_catalog.left(
      pg_catalog.regexp_replace(
        pg_catalog.ts_headline('english'::regconfig, p.passage, ts,
          'MaxFragments=2, MinWords=20, MaxWords=45, StartSel="", StopSel="", FragmentDelimiter=" … "'),
        '\s+', ' ', 'g'),
      600)
  from private.demo_research_passages p
  where p.search @@ ts
    -- Keep the indexed OR candidate lookup and its rank, but admit a passage
    -- only when two distinct stemmed query words match. A one-word query
    -- still needs only that word; repetition never supplies a second word.
    and (
      select pg_catalog.count(*)
      from pg_catalog.unnest(query_words) as word(lexeme)
      where word.lexeme = any(pg_catalog.tsvector_to_array(p.search))
    ) >= least(2, pg_catalog.cardinality(query_words))
  order by pg_catalog.ts_rank_cd(p.search, ts) desc, p.id
  limit lim;
end;
$function$
;

revoke all on function public.search_demo_research(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.search_demo_research(text, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
