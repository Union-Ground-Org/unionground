-- REQ-UNIONGROUND-DEMO-COMPASS-ANSWERS-FROM-FULL-RESEARCH-CORPUS-20261209 (#13633):
-- Compass in the demo also searches a shared research library.
--
-- Project decision, Thu Dec 10, 2026, about 11:43 AM ET (project decision,
-- section 4, pick 1 A): "In the demo, Compass also searches a shared research
-- library (public research about the organization's chapters and the Massachusetts
-- rights and law library) and names it in every answer's sources." Signed-in
-- members are unchanged.
--
-- private.demo_research_passages holds the passages. It is loaded on SAMPLE
-- only, by the operator, from files built
-- offline after a privacy filter (no row or passage that
-- names a person or carries an email, phone number, address or ID number).
-- On Production it stays empty. No Data API role holds a privilege on it; it
-- is read only through the definer function below.
--
-- public.search_demo_research(p_query, p_limit) returns up to p_limit (at most
-- four) passages for a question, in the shape the guide route's retrieval rows
-- take (source_id, kind, title, ref, snippet). It answers only a signed-in
-- caller with a satisfied second factor whose Compass organization (the same
-- private.compass_context_organization() the member's own retrieval uses) is a
-- fictional demo organization (public.organizations.is_fictional). Any other
-- caller gets no rows, so the function is no way into the library from a real
-- organization even if the table were ever filled there. The query is matched
-- as any of its words (the same OR-of-lexemes form public.search_member_kb
-- uses); the snippet is the passage's best-matching fragment.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.demo_research_passages (
  id text primary key check (id ~ '^research:[0-9a-f]{16}$'),
  document_key text not null check (pg_catalog.length(document_key) between 1 and 200),
  kind text not null check (kind in ('chapter_research', 'rights_library')),
  title text not null check (pg_catalog.length(title) between 1 and 160),
  ref text not null check (pg_catalog.length(ref) between 1 and 80),
  source_url text check (source_url is null or source_url ~ '^https://'),
  ordinal integer not null check (ordinal >= 0),
  passage text not null check (pg_catalog.length(passage) between 1 and 24000),
  search tsvector generated always as (
    pg_catalog.to_tsvector('english'::regconfig, title || ' ' || passage)
  ) stored,
  loaded_at timestamptz not null default pg_catalog.now()
);

create index demo_research_passages_search_idx
  on private.demo_research_passages using gin (search);

revoke all on table private.demo_research_passages from public, anon, authenticated, service_role;

comment on table private.demo_research_passages is
  '#13633: the demo''s shared research library (public research about the organization''s chapters and the Massachusetts rights and law library), loaded on SAMPLE only after the privacy filter of an offline builder; empty on Production. Read only through public.search_demo_research.';

create function public.search_demo_research(p_query text, p_limit integer default 4)
returns table (source_id text, kind text, title text, ref text, snippet text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  org uuid;
  ts tsquery;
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

  ts := nullif(
    pg_catalog.array_to_string(
      pg_catalog.tsvector_to_array(pg_catalog.to_tsvector('english'::regconfig, pg_catalog.left(coalesce(p_query, ''), 500))),
      ' | '
    ), ''
  )::tsquery;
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
  order by pg_catalog.ts_rank_cd(p.search, ts) desc, p.id
  limit lim;
end;
$function$;

revoke all on function public.search_demo_research(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.search_demo_research(text, integer) to authenticated;

comment on function public.search_demo_research(text, integer) is
  '#13633: up to four research-library passages for a Compass question, only for a caller whose Compass organization is fictional (the demo); every other caller gets no rows.';

notify pgrst, 'reload schema';

commit;
