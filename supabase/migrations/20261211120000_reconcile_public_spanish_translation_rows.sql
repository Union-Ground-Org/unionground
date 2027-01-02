-- #9520 / tooling ledger 1637. the maintainers-assigned stamp; held for push authorization.
-- Replica seed imports before the public-content row readers suppressed the
-- mirror. The registry's old Spanish rows can therefore predate current legacy
-- columns. Reconcile those rows at upgrade instead of only filling absent ones.
-- No source row, English text, other language or other content area is changed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- Source writers (including replica imports) take these table locks too.
-- Keep their text stable until the stored rows match, in parent-before-child
-- order, then lock the translation sink. Ordinary readers remain available.
lock table public.public_site_records, public.public_chapter_sections,
  public.public_chapter_pages, private.record_translations in share row exclusive mode;

with legacy as (
  select 'public.public_site_records'::text source_table, s.id::text source_id, f.key field, f.value
  from public.public_site_records s
  cross join lateral pg_catalog.jsonb_each(pg_catalog.jsonb_build_object(
    'title', s.title_es, 'body', s.body_es, 'region', s.region_es, 'location', s.location_es)) f
  union all
  select 'public.public_chapter_sections', pg_catalog.jsonb_build_array(s.organization_id,s.chapter_code,s.slug)::text, f.key, f.value
  from public.public_chapter_sections s
  cross join lateral pg_catalog.jsonb_each(pg_catalog.jsonb_build_object('title',s.title_es,'body',s.body_es)) f
  union all
  select 'public.public_chapter_pages', pg_catalog.jsonb_build_array(s.organization_id,s.chapter_code,s.section_slug,s.slug)::text, f.key, f.value
  from public.public_chapter_pages s
  cross join lateral pg_catalog.jsonb_each(pg_catalog.jsonb_build_object('title',s.title_es,'body',s.body_es)) f
), expected as (
  select source_table, source_id, field,
    case when nullif(pg_catalog.btrim(value #>> '{}'),'') is not null then value end value
  from legacy
)
delete from private.record_translations t using expected e
where t.source_table=e.source_table and t.source_id=e.source_id
  and t.field=e.field and t.language='es' and e.value is null;

with legacy as (
  select 'public.public_site_records'::text source_table, s.id::text source_id, f.key field, f.value
  from public.public_site_records s
  cross join lateral pg_catalog.jsonb_each(pg_catalog.jsonb_build_object(
    'title', s.title_es, 'body', s.body_es, 'region', s.region_es, 'location', s.location_es)) f
  union all
  select 'public.public_chapter_sections', pg_catalog.jsonb_build_array(s.organization_id,s.chapter_code,s.slug)::text, f.key, f.value
  from public.public_chapter_sections s
  cross join lateral pg_catalog.jsonb_each(pg_catalog.jsonb_build_object('title',s.title_es,'body',s.body_es)) f
  union all
  select 'public.public_chapter_pages', pg_catalog.jsonb_build_array(s.organization_id,s.chapter_code,s.section_slug,s.slug)::text, f.key, f.value
  from public.public_chapter_pages s
  cross join lateral pg_catalog.jsonb_each(pg_catalog.jsonb_build_object('title',s.title_es,'body',s.body_es)) f
), expected as (
  select source_table, source_id, field,
    case when nullif(pg_catalog.btrim(value #>> '{}'),'') is not null then value end value
  from legacy
)
insert into private.record_translations (source_table,source_id,field,language,value)
select source_table,source_id,field,'es',value from expected where value is not null
on conflict (source_table,source_id,field,language) do update set value=excluded.value
where private.record_translations.value is distinct from excluded.value;

commit;
