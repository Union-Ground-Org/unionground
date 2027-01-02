-- #9520: public website content reads per-language rows. English and Spanish
-- remain the only shipped languages. Legacy writes keep mirroring Spanish
-- until every supported client has moved; no legacy column is dropped here.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';

-- Lookup only: the enclosing public reader must authorize its source row.
-- Never grant this helper or its private table to an API role. English is
-- the current source value, so editing it cannot leave a stale fallback.
create function private.record_translation_text(
  p_source_table text, p_source_id text, p_field text,
  p_language text, p_fallback text
)
returns text
language sql
stable
security invoker
set search_path = ''
as $function$
  select coalesce((
    select case when pg_catalog.jsonb_typeof(t.value) = 'string'
        and pg_catalog.btrim(t.value #>> '{}') <> '' then t.value #>> '{}' end
    from private.record_translations t
    where t.source_table = p_source_table and t.source_id = p_source_id
      and t.field = p_field and t.language = p_language
      and p_language <> 'en' and private.is_language(p_language)
  ), p_fallback);
$function$;
revoke all on function private.record_translation_text(text, text, text, text, text)
  from public, anon, authenticated, service_role;

-- Importers formerly suppressed the mirror while all readers used columns.
-- Fill missing rows without changing existing translated content or source
-- rows. Future replica imports reconcile only their returned source rows.
insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_site_records', source.id::text, field.name, 'es', pg_catalog.to_jsonb(source) -> (field.name || '_es')
from public.public_site_records source
cross join (values ('body'), ('location'), ('region'), ('title')) field(name)
where nullif(pg_catalog.btrim(pg_catalog.to_jsonb(source) ->> (field.name || '_es')), '') is not null
on conflict (source_table, source_id, field, language) do nothing;

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_chapter_sections', pg_catalog.jsonb_build_array(source.organization_id, source.chapter_code, source.slug)::text, field.name, 'es', pg_catalog.to_jsonb(source) -> (field.name || '_es')
from public.public_chapter_sections source
cross join (values ('body'), ('title')) field(name)
where nullif(pg_catalog.btrim(pg_catalog.to_jsonb(source) ->> (field.name || '_es')), '') is not null
on conflict (source_table, source_id, field, language) do nothing;

insert into private.record_translations (source_table, source_id, field, language, value)
select 'public.public_chapter_pages', pg_catalog.jsonb_build_array(source.organization_id, source.chapter_code, source.section_slug, source.slug)::text, field.name, 'es', pg_catalog.to_jsonb(source) -> (field.name || '_es')
from public.public_chapter_pages source
cross join (values ('body'), ('title')) field(name)
where nullif(pg_catalog.btrim(pg_catalog.to_jsonb(source) ->> (field.name || '_es')), '') is not null
on conflict (source_table, source_id, field, language) do nothing;

-- Refuse an unreviewed predecessor instead of overwriting a live repair.
do $guard$
declare
  entry record;
begin
  for entry in select * from (values
    ('public.get_public_site_content(text)', '0cdd34a71996a47f799fd81adab5e38e'),
    ('public.get_public_directory(text)', 'a8b0b8b61161b5086461c5c8766bb059'),
    ('public.get_public_event_detail(text, text)', '460c872118479e05aa05de9a20ca34a7'),
    ('public.get_public_chapter_microsite(text, text)', '9dfa091b0aab994d9f6dc8a39ccea7c9')
  ) reviewed(signature, source_md5) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(entry.signature)) is distinct from entry.source_md5 then
      raise exception 'unreviewed public language predecessor: %', entry.signature using errcode = '55000';
    end if;
  end loop;
end;
$guard$;

create or replace function public.get_public_site_content(p_locale text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  wanted_locale text := case when private.is_language(p_locale) then p_locale else 'en' end;
  result jsonb;
begin
  select pg_catalog.jsonb_build_object(
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(c.item order by c.sort_order, c.published_at desc, c.id)
      from (
        select
          r.id,
          r.sort_order,
          r.published_at,
          pg_catalog.jsonb_build_object(
            'id', r.id,
            'title', private.record_translation_text('public.public_site_records', r.id::text, 'title', wanted_locale, r.title_en),
            'body', private.record_translation_text('public.public_site_records', r.id::text, 'body', wanted_locale, r.body_en),
            'region', private.record_translation_text('public.public_site_records', r.id::text, 'region', wanted_locale, r.region_en),
            'url', r.url
          ) as item
        from public.public_site_records r
        where r.is_published
          and r.kind = 'chapter'
          and r.organization_id is not null
          and private.organization_chapters_visible_in_directory(r.organization_id)
          and private.organization_is_union(r.organization_id)
        order by r.sort_order, r.published_at desc, r.id
        limit 12
      ) c
    ), '[]'::jsonb),
    'wins', coalesce((
      select pg_catalog.jsonb_agg(w.item order by w.sort_order, w.occurred_on desc, w.id)
      from (
        select
          r.id,
          r.sort_order,
          r.occurred_on,
          pg_catalog.jsonb_build_object(
            'id', r.id,
            'title', private.record_translation_text('public.public_site_records', r.id::text, 'title', wanted_locale, r.title_en),
            'body', private.record_translation_text('public.public_site_records', r.id::text, 'body', wanted_locale, r.body_en),
            'occurredOn', r.occurred_on,
            'url', r.url
          ) as item
        from public.public_site_records r
        where r.is_published
          and r.kind = 'win'
          and r.organization_id is not null
          and private.organization_visible_in_directory(r.organization_id)
          and private.organization_is_union(r.organization_id)
        order by r.sort_order, r.occurred_on desc, r.id
        limit 12
      ) w
    ), '[]'::jsonb),
    'meetings', coalesce((
      select pg_catalog.jsonb_agg(m.item order by m.starts_at, m.sort_order, m.id)
      from (
        select
          r.id,
          r.starts_at,
          r.sort_order,
          pg_catalog.jsonb_build_object(
            'id', r.id,
            'title', private.record_translation_text('public.public_site_records', r.id::text, 'title', wanted_locale, r.title_en),
            'body', private.record_translation_text('public.public_site_records', r.id::text, 'body', wanted_locale, r.body_en),
            'startsAt', r.starts_at,
            'timeZone', private.record_time_zone(r.organization_id, r.chapter_code),
            'endsAt', r.ends_at,
            'location', private.record_translation_text('public.public_site_records', r.id::text, 'location', wanted_locale, r.location_en),
            'url', r.url
          ) as item
        from public.public_site_records r
        where r.is_published
          and r.kind = 'meeting'
          and r.organization_id is not null
          and private.organization_visible_in_directory(r.organization_id)
          and private.organization_is_union(r.organization_id)
          and coalesce(r.ends_at, r.starts_at + interval '2 hours') >= now()
        order by r.starts_at, r.sort_order, r.id
        limit 12
      ) m
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

create or replace function public.get_public_directory(p_locale text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  wanted text := case when private.is_language(p_locale) then p_locale else 'en' end;
begin
  return pg_catalog.jsonb_build_object(
    'chapters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', r.id,
        'title', private.record_translation_text('public.public_site_records', r.id::text, 'title', wanted, r.title_en),
        'body', private.record_translation_text('public.public_site_records', r.id::text, 'body', wanted, r.body_en),
        'region', private.record_translation_text('public.public_site_records', r.id::text, 'region', wanted, r.region_en),
        'url', r.url,
        'sections', '[]'::jsonb
      ) order by r.sort_order, r.published_at desc, r.id)
      from public.public_site_records r
      where r.is_published
        and r.kind = 'chapter'
        and r.organization_id is not null
          and private.organization_chapters_visible_in_directory(r.organization_id)
          and private.organization_is_union(r.organization_id)
    ), '[]'::jsonb),
    'events', coalesce((
      select pg_catalog.jsonb_agg(item.payload order by item.starts_at, item.sort_order, item.id)
      from (
        select
          r.id,
          r.starts_at,
          r.sort_order,
          pg_catalog.jsonb_build_object(
            'id', r.id,
            'title', private.record_translation_text('public.public_site_records', r.id::text, 'title', wanted, r.title_en),
            'body', private.record_translation_text('public.public_site_records', r.id::text, 'body', wanted, r.body_en),
            'startsAt', r.starts_at,
            'timeZone', private.record_time_zone(r.organization_id, r.chapter_code),
            'endsAt', r.ends_at,
            'location', private.record_translation_text('public.public_site_records', r.id::text, 'location', wanted, r.location_en),
            'url', r.url,
            'chapterCode', r.chapter_code,
            'category', 'meeting'
          ) as payload
        from public.public_site_records r
        where r.is_published
          and r.kind = 'meeting'
          and r.organization_id is not null
          and private.organization_visible_in_directory(r.organization_id)
          and private.organization_is_union(r.organization_id)
          and coalesce(r.ends_at, r.starts_at + interval '2 hours') >= pg_catalog.now()
        order by r.starts_at, r.sort_order, r.id
        limit 12
      ) item
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.get_public_event_detail(p_event_id text, p_locale text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  wanted text := case when private.is_language(p_locale) then p_locale else 'en' end;
  result jsonb;
begin
  select pg_catalog.jsonb_build_object(
    'id', r.id,
    'title', private.record_translation_text('public.public_site_records', r.id::text, 'title', wanted, r.title_en),
    'body', private.record_translation_text('public.public_site_records', r.id::text, 'body', wanted, r.body_en),
    'startsAt', r.starts_at,
    'timeZone', private.record_time_zone(r.organization_id, r.chapter_code),
    'endsAt', r.ends_at,
    'location', private.record_translation_text('public.public_site_records', r.id::text, 'location', wanted, r.location_en),
    'url', r.url,
    'chapterCode', r.chapter_code,
    'category', 'meeting',
    'rsvpAvailable', private.organization_visible_in_directory(r.organization_id)
  ) into result
  from public.public_site_records r
  where r.id = p_event_id
    and r.is_published
    and r.kind = 'meeting'
    and r.organization_id is not null
          and (private.organization_visible_in_directory(r.organization_id)
            or (r.chapter_code is not null
              and private.organization_chapters_visible_in_directory(r.organization_id)))
          and private.organization_is_union(r.organization_id);
  return result;
end;
$function$;

create or replace function public.get_public_chapter_microsite(
  p_chapter_code text,
  p_locale text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  wanted text := case when private.is_language(p_locale) then p_locale else 'en' end;
  chapter jsonb;
begin
  select pg_catalog.jsonb_build_object(
    'id', record.id,
    'title', private.record_translation_text('public.public_site_records', record.id::text, 'title', wanted, record.title_en),
    'body', private.record_translation_text('public.public_site_records', record.id::text, 'body', wanted, record.body_en),
    'region', private.record_translation_text('public.public_site_records', record.id::text, 'region', wanted, record.region_en),
    'url', record.url,
    'sections', coalesce((
      select pg_catalog.jsonb_agg(section_item.item order by section_item.sort_order, section_item.slug)
      from (
        select section.sort_order, section.slug,
          pg_catalog.jsonb_build_object(
            'id', section.slug,
            'title', private.record_translation_text('public.public_chapter_sections', pg_catalog.jsonb_build_array(section.organization_id, section.chapter_code, section.slug)::text, 'title', wanted, section.title_en),
            'body', private.record_translation_text('public.public_chapter_sections', pg_catalog.jsonb_build_array(section.organization_id, section.chapter_code, section.slug)::text, 'body', wanted, section.body_en),
            'pages', coalesce((
              select pg_catalog.jsonb_agg(page_item.item order by page_item.sort_order, page_item.slug)
              from (
                select page.sort_order, page.slug,
                  pg_catalog.jsonb_build_object(
                    'id', page.slug,
                    'title', private.record_translation_text('public.public_chapter_pages', pg_catalog.jsonb_build_array(page.organization_id, page.chapter_code, page.section_slug, page.slug)::text, 'title', wanted, page.title_en),
                    'body', private.record_translation_text('public.public_chapter_pages', pg_catalog.jsonb_build_array(page.organization_id, page.chapter_code, page.section_slug, page.slug)::text, 'body', wanted, page.body_en),
                    'attachments', coalesce((
                      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                        'id', attachment.id,
                        'label', attachment.label,
                        'title', document.title,
                        'summary', document.summary,
                        'documentType', document.document_type,
                        'sourceUrl', case
                          when document.source_url ~ '^https://[^[:space:]]+$'
                            then document.source_url
                          else null
                        end
                      ) order by attachment.attached_at, attachment.id)
                      from public.public_chapter_page_attachments attachment
                      join public.chapter_documents document
                        on document.id = attachment.chapter_document_id
                      where attachment.organization_id = page.organization_id
                        and attachment.chapter_code = page.chapter_code
                        and attachment.section_slug = page.section_slug
                        and attachment.page_slug = page.slug
                        and document.status = 'published'
                        and document.visibility = 'chapter'
                    ), '[]'::jsonb)
                  ) as item
                from public.public_chapter_pages page
                where page.organization_id = section.organization_id
                  and page.chapter_code = section.chapter_code
                  and page.section_slug = section.slug
                  and page.is_published
                order by page.sort_order, page.slug
                limit 24
              ) page_item
            ), '[]'::jsonb)
          ) as item
        from public.public_chapter_sections section
        where section.organization_id = record.organization_id
          and section.chapter_code = record.id
          and section.is_published
        order by section.sort_order, section.slug
        limit 24
      ) section_item
    ), '[]'::jsonb),
    'events', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', event.id,
        'title', private.record_translation_text('public.public_site_records', event.id::text, 'title', wanted, event.title_en),
        'body', private.record_translation_text('public.public_site_records', event.id::text, 'body', wanted, event.body_en),
        'startsAt', event.starts_at,
        'timeZone', private.record_time_zone(event.organization_id, event.chapter_code),
        'endsAt', event.ends_at,
        'location', private.record_translation_text('public.public_site_records', event.id::text, 'location', wanted, event.location_en),
        'url', event.url,
        'chapterCode', event.chapter_code,
        'category', 'meeting'
      ) order by event.starts_at, event.id)
      from (
        (
          select source.*
          from public.public_site_records source
          where source.is_published and source.kind = 'meeting'
            and source.organization_id = record.organization_id
            and source.chapter_code = record.id
            and coalesce(source.ends_at, source.starts_at) >= pg_catalog.now()
          order by source.starts_at, source.id
          limit 100
        )
        union all
        (
          select source.*
          from public.public_site_records source
          where source.is_published and source.kind = 'meeting'
            and source.organization_id = record.organization_id
            and source.chapter_code = record.id
            and coalesce(source.ends_at, source.starts_at) < pg_catalog.now()
          order by source.starts_at desc, source.id desc
          limit 12
        )
      ) event
    ), '[]'::jsonb)
  ) into chapter
  from public.public_site_records record
  where record.id = p_chapter_code
    and record.is_published and record.kind = 'chapter'
    and record.organization_id is not null
          and private.organization_chapters_visible_in_directory(record.organization_id)
          and private.organization_is_union(record.organization_id);
  return chapter;
end;
$function$;

commit;
