-- #12411: archive Knowledge collections and collection links instead of
-- deleting them. Staff who could remove one can list what was archived and
-- restore it; a restore changes no article, file, publication or notice.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.delete_knowledge_collection(uuid,text)'::regprocedure))
      is distinct from '8d69d6f50608a036cec65e158224843a'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.list_knowledge_collections(text)'::regprocedure))
      is distinct from '75121e3fdd9370988386af4661930c0c'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.save_knowledge_collection(uuid,text,text,text,text,text)'::regprocedure))
      is distinct from '9f7f0ac4360d7fb4c74e47d3636a04e1'
    or pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_knowledge_collection_item(uuid,text,uuid,boolean,integer,text)'::regprocedure))
      is distinct from 'de0dfd26e6132b2823463ca8e93b63ab' then
    raise exception 'Unreviewed Knowledge collection writer predecessor';
  end if;
end;
$preflight$;

-- archived_at marks an archive. The row, its links and the articles and files
-- they point to stay; updated_by already records who archived a collection.
alter table public.knowledge_collections add column archived_at timestamptz;
alter table public.knowledge_collection_items add column archived_at timestamptz;
create index knowledge_collections_archive_idx on public.knowledge_collections
  (organization_id, chapter_id, archived_at desc, id desc)
  where archived_at is not null;
create index knowledge_collection_items_archive_idx on public.knowledge_collection_items
  (organization_id, archived_at desc, id desc)
  where archived_at is not null;
comment on column public.knowledge_collections.archived_at is
  'When staff archived the collection. Archived collections leave every list and picker until restored.';
comment on column public.knowledge_collection_items.archived_at is
  'When staff removed the link. Re-adding the same article or file, or a restore, clears it and keeps the link''s place.';

CREATE OR REPLACE FUNCTION public.list_knowledge_collections(p_chapter_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  requested_chapter text := nullif(pg_catalog.btrim(coalesce(p_chapter_id, '')), '');
  org uuid := private.mi1_knowledge_context_organization(requested_chapter);
  home_chapter text := private.current_member_chapter();
  chapter text := coalesce(requested_chapter, home_chapter);
  staff boolean := private.mi1_knowledge_collection_staff(org);
begin
  if not private.mfa_satisfied() or not private.is_organization_member(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is not null
     and (not staff or not private.mi1_w2_same_org_chapter(org, requested_chapter)) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is null
     and chapter is not null
     and not private.mi1_w2_same_org_chapter(org, chapter) then
    chapter := null;
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', collection.id,
      'title', collection.title,
      'description', collection.description,
      'visibility', collection.visibility,
      'chapterId', collection.chapter_id,
      'sortOrder', collection.sort_order,
      'items', coalesce((
        select pg_catalog.jsonb_agg(item.value order by item.sort_order, item.id)
        from (
          select placement.id, placement.sort_order, pg_catalog.jsonb_build_object(
            'id', placement.id,
            'kind', 'kb_article',
            'itemId', article.id,
            'title', article.title,
            'summary', article.article_ref,
            'status', article.status,
            'version', article.version
          ) as value
          from public.knowledge_collection_items placement
          join public.member_kb_articles article on article.id = placement.kb_article_id
          where placement.collection_id = collection.id
            and placement.archived_at is null
            and article.chapter_id = chapter
            and not article.is_sample
            and private.knowledge_article_content_current(article)
            and (staff or (
              article.status = 'published'
              and article.verified_by is not null
              and article.verified_at is not null
            ))
          union all
          select placement.id, placement.sort_order, pg_catalog.jsonb_build_object(
            'id', placement.id,
            'kind', 'knowledge_file',
            'itemId', file.id,
            'title', file.title,
            'summary', file.summary,
            'status', file.review_status,
            'version', 1
          ) as value
          from public.knowledge_collection_items placement
          join public.organization_knowledge_files file on file.id = placement.knowledge_file_id
          where placement.collection_id = collection.id
            and placement.archived_at is null
            and file.organization_id = org
            and (file.storage_kind <> 'organization_storage'
              or private.private_upload_is_current('organization-knowledge', file.storage_path))
            and (staff or (
              file.published_to_catalog
              and file.review_status = 'approved'
            ))
        ) item
      ), '[]'::jsonb)
    ) order by collection.sort_order, collection.title, collection.id)
    from public.knowledge_collections collection
    where collection.organization_id = org
      and collection.archived_at is null
      and (collection.chapter_id is null or collection.chapter_id = chapter)
      and (collection.visibility = 'organization' or staff)
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_knowledge_collection(p_collection_id uuid, p_title text, p_description text, p_visibility text, p_scope text, p_chapter_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  requested_chapter text := nullif(pg_catalog.btrim(coalesce(p_chapter_id, '')), '');
  org uuid := private.mi1_knowledge_context_organization(requested_chapter);
  home_chapter text := private.current_member_chapter();
  chapter text := coalesce(requested_chapter, home_chapter);
  actor uuid := (select auth.uid());
  clean_title text := pg_catalog.btrim(coalesce(p_title, ''));
  clean_description text := pg_catalog.btrim(coalesce(p_description, ''));
  target_chapter text;
  saved public.knowledge_collections%rowtype;
begin
  if not private.mfa_satisfied() or not private.mi1_knowledge_collection_staff(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is not null
     and not private.mi1_w2_same_org_chapter(org, requested_chapter) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is null
     and chapter is not null
     and not private.mi1_w2_same_org_chapter(org, chapter) then
    chapter := null;
  end if;
  if p_visibility not in ('organization', 'staff')
     or p_scope not in ('chapter', 'organization')
     or pg_catalog.char_length(clean_title) not between 1 and 120
     or pg_catalog.char_length(clean_description) > 1000 then
    raise exception 'invalid collection' using errcode = '22023';
  end if;
  if p_scope = 'organization'
     and not private.has_organization_role(org, array['advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  target_chapter := case when p_scope = 'chapter' then chapter else null end;
  if p_scope = 'chapter'
     and (target_chapter is null or not private.mi1_w2_same_org_chapter(org, target_chapter)) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_collection_id is null then
    insert into public.knowledge_collections (
      organization_id, chapter_id, title, description, visibility, created_by, updated_by
    ) values (
      org, target_chapter, clean_title, clean_description, p_visibility, actor, actor
    ) returning * into saved;
  else
    select * into saved
    from public.knowledge_collections collection
    where collection.id = p_collection_id
      and collection.organization_id = org
      and collection.archived_at is null
    for update;
    if not found then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    if saved.chapter_id is not null
       and saved.chapter_id is distinct from chapter then
      raise exception 'not found' using errcode = 'P0002';
    end if;
    if saved.chapter_id is null
       and not private.has_organization_role(org, array['advisor', 'admin', 'vp']) then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    update public.knowledge_collections
       set title = clean_title,
           description = clean_description,
           visibility = p_visibility,
           chapter_id = target_chapter,
           updated_by = actor,
           updated_at = pg_catalog.now()
     where id = p_collection_id
       and organization_id = org
     returning * into saved;
    if not found then
      raise exception 'not found' using errcode = 'P0002';
    end if;
  end if;

  perform private.mi1_w2_write_audit(org, 'knowledge_collection_changed', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'chapterId', saved.chapter_id,
    'collectionId', saved.id,
    'visibility', saved.visibility,
    'scope', case when saved.chapter_id is null then 'organization' else 'chapter' end
  ));
  return public.list_knowledge_collections(chapter);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_knowledge_collection_item(p_collection_id uuid, p_item_kind text, p_item_id uuid, p_include boolean, p_sort_order integer, p_chapter_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  requested_chapter text := nullif(pg_catalog.btrim(coalesce(p_chapter_id, '')), '');
  org uuid := private.mi1_knowledge_context_organization(requested_chapter);
  home_chapter text := private.current_member_chapter();
  chapter text := coalesce(requested_chapter, home_chapter);
  actor uuid := (select auth.uid());
  collection public.knowledge_collections%rowtype;
begin
  if not private.mfa_satisfied() or not private.mi1_knowledge_collection_staff(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is not null
     and not private.mi1_w2_same_org_chapter(org, requested_chapter) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is null
     and chapter is not null
     and not private.mi1_w2_same_org_chapter(org, chapter) then
    chapter := null;
  end if;
  if p_item_kind not in ('kb_article', 'knowledge_file')
     or p_item_id is null
     or coalesce(p_sort_order, 500) not between 0 and 100000 then
    raise exception 'invalid collection item' using errcode = '22023';
  end if;

  select * into collection
  from public.knowledge_collections source
  where source.id = p_collection_id
    and source.organization_id = org
    and source.archived_at is null
  for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if collection.chapter_id is not null
     and collection.chapter_id is distinct from chapter then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if collection.chapter_id is null
     and not private.has_organization_role(org, array['advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- Adding a Storage-derived article to a collection needs a live verdict for
  -- the file it came from; removing one never does, so a lapse cannot strand a
  -- placement row that staff can no longer see.
  if p_item_kind = 'kb_article' and not exists (
    select 1
    from public.member_kb_articles article
    where article.id = p_item_id
      and article.chapter_id = chapter
      and not article.is_sample
      and (
        not coalesce(p_include, false)
        or private.knowledge_article_content_current(article)
      )
  ) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if p_item_kind = 'knowledge_file' and not exists (
    select 1
    from public.organization_knowledge_files file
    where file.id = p_item_id
      and file.organization_id = org
  ) then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  if coalesce(p_include, false) then
    -- A removed file link comes back only while its upload is current, so it
    -- never leaves the archive list for a placement the list would hide.
    update public.knowledge_collection_items item
       set archived_at = null
     where item.collection_id = collection.id
       and item.archived_at is not null
       and (
         (p_item_kind = 'kb_article' and item.kb_article_id = p_item_id)
         or (p_item_kind = 'knowledge_file' and item.knowledge_file_id = p_item_id
           and exists (
             select 1
             from public.organization_knowledge_files file
             where file.id = p_item_id
               and (file.storage_kind <> 'organization_storage'
                 or private.private_upload_is_current('organization-knowledge', file.storage_path))
           ))
       );
    insert into public.knowledge_collection_items (
      organization_id, collection_id, item_kind, kb_article_id,
      knowledge_file_id, sort_order, added_by
    ) values (
      org,
      collection.id,
      p_item_kind,
      case when p_item_kind = 'kb_article' then p_item_id else null end,
      case when p_item_kind = 'knowledge_file' then p_item_id else null end,
      coalesce(p_sort_order, 500),
      actor
    ) on conflict do nothing;
  else
    update public.knowledge_collection_items item
       set archived_at = pg_catalog.now()
    where item.collection_id = collection.id
      and item.archived_at is null
      and (
        (p_item_kind = 'kb_article' and item.kb_article_id = p_item_id)
        or (p_item_kind = 'knowledge_file' and item.knowledge_file_id = p_item_id)
      );
  end if;

  perform private.mi1_w2_write_audit(org, 'knowledge_collection_item_changed', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'chapterId', chapter,
    'collectionId', collection.id,
    'itemKind', p_item_kind,
    'itemId', p_item_id,
    'included', coalesce(p_include, false)
  ));
  return public.list_knowledge_collections(chapter);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_knowledge_collection(p_collection_id uuid, p_chapter_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  requested_chapter text := nullif(pg_catalog.btrim(coalesce(p_chapter_id, '')), '');
  org uuid := private.mi1_knowledge_context_organization(requested_chapter);
  home_chapter text := private.current_member_chapter();
  chapter text := coalesce(requested_chapter, home_chapter);
  actor uuid := (select auth.uid());
  removed public.knowledge_collections%rowtype;
begin
  if not private.mfa_satisfied() or not private.mi1_knowledge_collection_staff(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is not null
     and not private.mi1_w2_same_org_chapter(org, requested_chapter) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is null
     and chapter is not null
     and not private.mi1_w2_same_org_chapter(org, chapter) then
    chapter := null;
  end if;

  select * into removed
  from public.knowledge_collections collection
  where collection.id = p_collection_id
    and collection.organization_id = org
    and collection.archived_at is null
  for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if removed.chapter_id is not null
     and removed.chapter_id is distinct from chapter then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if removed.chapter_id is null
     and not private.has_organization_role(org, array['advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  update public.knowledge_collections collection
     set archived_at = pg_catalog.now(),
         updated_by = actor,
         updated_at = pg_catalog.now()
   where collection.id = removed.id;
  perform private.mi1_w2_write_audit(org, 'knowledge_collection_changed', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'chapterId', removed.chapter_id,
    'collectionId', removed.id,
    'visibility', removed.visibility,
    'scope', case when removed.chapter_id is null then 'organization' else 'chapter' end,
    'action', 'archived'
  ));
  return public.list_knowledge_collections(chapter);
end;
end;
$function$;

-- The archive list for staff: archived collections they could restore, and
-- removed links in active collections they manage. Each list is capped at
-- 100, newest first, and says when more exist.
create function public.list_archived_knowledge_collections(
  p_chapter_id text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  requested_chapter text := nullif(pg_catalog.btrim(coalesce(p_chapter_id, '')), '');
  org uuid := private.mi1_knowledge_context_organization(requested_chapter);
  home_chapter text := private.current_member_chapter();
  chapter text := coalesce(requested_chapter, home_chapter);
  officer boolean;
  collections jsonb;
  links jsonb;
begin
  if not private.mfa_satisfied() or not private.mi1_knowledge_collection_staff(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is not null
     and not private.mi1_w2_same_org_chapter(org, requested_chapter) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is null
     and chapter is not null
     and not private.mi1_w2_same_org_chapter(org, chapter) then
    chapter := null;
  end if;
  officer := private.has_organization_role(org, array['advisor', 'admin', 'vp']);

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', archived.id,
    'title', archived.title,
    'description', archived.description,
    'visibility', archived.visibility,
    'chapterId', archived.chapter_id,
    'archivedAt', archived.archived_at,
    -- What the Collections list will show after a restore: the same chapter,
    -- withholding and upload-current filters as list_knowledge_collections.
    'linkCount', (
      select pg_catalog.count(*)
      from public.knowledge_collection_items placement
      left join public.member_kb_articles article
        on article.id = placement.kb_article_id
       and article.chapter_id = chapter
       and not article.is_sample
       and private.knowledge_article_content_current(article)
      left join public.organization_knowledge_files file
        on file.id = placement.knowledge_file_id
       and file.organization_id = org
       and (file.storage_kind <> 'organization_storage'
         or private.private_upload_is_current('organization-knowledge', file.storage_path))
      where placement.collection_id = archived.id
        and placement.archived_at is null
        and (article.id is not null or file.id is not null)
    )
  ) order by archived.archived_at desc, archived.id desc), '[]'::jsonb)
  into collections
  from (
    select collection.*
    from public.knowledge_collections collection
    where collection.organization_id = org
      and collection.archived_at is not null
      and (
        (collection.chapter_id is not null and collection.chapter_id = chapter)
        or (collection.chapter_id is null and officer)
      )
    order by collection.archived_at desc, collection.id desc
    limit 101
  ) archived;

  select coalesce(pg_catalog.jsonb_agg(entry.value order by entry.archived_at desc, entry.id desc), '[]'::jsonb)
  into links
  from (
    select placement.id, placement.archived_at, pg_catalog.jsonb_build_object(
      'id', placement.id,
      'collectionId', collection.id,
      'collectionTitle', collection.title,
      'kind', placement.item_kind,
      'itemId', coalesce(article.id, file.id),
      'title', coalesce(article.title, file.title),
      'status', coalesce(article.status, file.review_status),
      'archivedAt', placement.archived_at
    ) as value
    from public.knowledge_collection_items placement
    join public.knowledge_collections collection
      on collection.id = placement.collection_id
     and collection.organization_id = org
     and collection.archived_at is null
    -- A withheld article or a lapsed upload is left out, as everywhere else,
    -- until a restore could succeed.
    left join public.member_kb_articles article
      on article.id = placement.kb_article_id
     and article.chapter_id = chapter
     and not article.is_sample
     and private.knowledge_article_content_current(article)
    left join public.organization_knowledge_files file
      on file.id = placement.knowledge_file_id
     and file.organization_id = org
     and (file.storage_kind <> 'organization_storage'
       or private.private_upload_is_current('organization-knowledge', file.storage_path))
    where placement.organization_id = org
      and placement.archived_at is not null
      and (
        (collection.chapter_id is not null and collection.chapter_id = chapter)
        or (collection.chapter_id is null and officer)
      )
      and (article.id is not null or file.id is not null)
    order by placement.archived_at desc, placement.id desc
    limit 101
  ) entry;

  return pg_catalog.jsonb_build_object(
    'collections', case when pg_catalog.jsonb_array_length(collections) > 100 then collections - 100 else collections end,
    'collectionsMore', pg_catalog.jsonb_array_length(collections) > 100,
    'links', case when pg_catalog.jsonb_array_length(links) > 100 then links - 100 else links end,
    'linksMore', pg_catalog.jsonb_array_length(links) > 100
  );
end;
$function$;

-- Restore one archived collection with the links it had. Nothing it points
-- to is republished, re-reviewed or announced.
create function public.restore_knowledge_collection(
  p_collection_id uuid,
  p_chapter_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  requested_chapter text := nullif(pg_catalog.btrim(coalesce(p_chapter_id, '')), '');
  org uuid := private.mi1_knowledge_context_organization(requested_chapter);
  home_chapter text := private.current_member_chapter();
  chapter text := coalesce(requested_chapter, home_chapter);
  actor uuid := (select auth.uid());
  target public.knowledge_collections%rowtype;
begin
  if not private.mfa_satisfied() or not private.mi1_knowledge_collection_staff(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is not null
     and not private.mi1_w2_same_org_chapter(org, requested_chapter) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is null
     and chapter is not null
     and not private.mi1_w2_same_org_chapter(org, chapter) then
    chapter := null;
  end if;

  select * into target
  from public.knowledge_collections collection
  where collection.id = p_collection_id
    and collection.organization_id = org
  for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if target.chapter_id is not null
     and target.chapter_id is distinct from chapter then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if target.chapter_id is null
     and not private.has_organization_role(org, array['advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- A retry after a restore that already landed returns the same list.
  if target.archived_at is not null then
    update public.knowledge_collections collection
       set archived_at = null,
           updated_by = actor,
           updated_at = pg_catalog.now()
     where collection.id = target.id;
    perform private.mi1_w2_write_audit(org, 'knowledge_collection_changed', pg_catalog.jsonb_build_object(
      'organizationId', org,
      'chapterId', target.chapter_id,
      'collectionId', target.id,
      'visibility', target.visibility,
      'scope', case when target.chapter_id is null then 'organization' else 'chapter' end,
      'action', 'restored'
    ));
  end if;
  return public.list_knowledge_collections(chapter);
end;
end;
$function$;

-- Restore one removed link (by its placement id) into its active collection,
-- after rechecking that its article or file is still in reach.
create function public.restore_knowledge_collection_item(
  p_placement_id uuid,
  p_chapter_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  requested_chapter text := nullif(pg_catalog.btrim(coalesce(p_chapter_id, '')), '');
  org uuid := private.mi1_knowledge_context_organization(requested_chapter);
  home_chapter text := private.current_member_chapter();
  chapter text := coalesce(requested_chapter, home_chapter);
  collection public.knowledge_collections%rowtype;
  placement public.knowledge_collection_items%rowtype;
begin
  if not private.mfa_satisfied() or not private.mi1_knowledge_collection_staff(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is not null
     and not private.mi1_w2_same_org_chapter(org, requested_chapter) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if requested_chapter is null
     and chapter is not null
     and not private.mi1_w2_same_org_chapter(org, chapter) then
    chapter := null;
  end if;

  select * into placement
  from public.knowledge_collection_items item
  where item.id = p_placement_id
    and item.organization_id = org;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  select * into collection
  from public.knowledge_collections source
  where source.id = placement.collection_id
    and source.organization_id = org
    and source.archived_at is null
  for update;
  if not found then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if collection.chapter_id is not null
     and collection.chapter_id is distinct from chapter then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if collection.chapter_id is null
     and not private.has_organization_role(org, array['advisor', 'admin', 'vp']) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- The same check an add makes: a withheld article is not placed again.
  if placement.item_kind = 'kb_article' and not exists (
    select 1
    from public.member_kb_articles article
    where article.id = placement.kb_article_id
      and article.chapter_id = chapter
      and not article.is_sample
      and private.knowledge_article_content_current(article)
  ) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  if placement.item_kind = 'knowledge_file' and not exists (
    select 1
    from public.organization_knowledge_files file
    where file.id = placement.knowledge_file_id
      and file.organization_id = org
      and (file.storage_kind <> 'organization_storage'
        or private.private_upload_is_current('organization-knowledge', file.storage_path))
  ) then
    raise exception 'not found' using errcode = 'P0002';
  end if;

  -- A retry after a restore that already landed returns the same list.
  update public.knowledge_collection_items item
     set archived_at = null
   where item.id = placement.id
     and item.archived_at is not null;
  if found then
    perform private.mi1_w2_write_audit(org, 'knowledge_collection_item_changed', pg_catalog.jsonb_build_object(
      'organizationId', org,
      'chapterId', chapter,
      'collectionId', collection.id,
      'itemKind', placement.item_kind,
      'itemId', coalesce(placement.kb_article_id, placement.knowledge_file_id),
      'included', true,
      'action', 'restored'
    ));
  end if;
  return public.list_knowledge_collections(chapter);
end;
end;
$function$;

revoke all on function public.list_archived_knowledge_collections(text)
  from public, anon, authenticated, service_role;
revoke all on function public.restore_knowledge_collection(uuid, text)
  from public, anon, authenticated, service_role;
revoke all on function public.restore_knowledge_collection_item(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.list_archived_knowledge_collections(text) to authenticated;
grant execute on function public.restore_knowledge_collection(uuid, text) to authenticated;
grant execute on function public.restore_knowledge_collection_item(uuid, text) to authenticated;

comment on function public.list_archived_knowledge_collections(text) is
  'Lists, for Knowledge staff, archived collections and removed links in active collections that they could restore, newest first, at most 100 of each.';
comment on function public.restore_knowledge_collection(uuid, text) is
  'Restores one archived collection with its links; changes no article, file, publication or notice.';
comment on function public.restore_knowledge_collection_item(uuid, text) is
  'Restores one removed link into its active collection after rechecking that its article or file is still in reach.';

comment on function public.delete_knowledge_collection(uuid, text) is
  'Archives one collection in the current or explicitly selected same-organization chapter; organization scope remains advisor/admin/VP only. Its links and their targets are kept for a restore.';
comment on function public.set_knowledge_collection_item(uuid, text, uuid, boolean, integer, text) is
  'Adds or removes one collection placement in an active collection; a removal archives the link and adding it again restores it.';

notify pgrst, 'reload schema';
commit;
