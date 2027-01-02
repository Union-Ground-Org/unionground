begin;

-- The existing listing supplies the current page unchanged. The recovery
-- page uses the same cursor, but has its own limit so it cannot displace
-- current rows. The client advances each cursor independently.
create function public.list_resource_catalog_recovery_page(
  p_query text,
  p_category text,
  p_cursor_created_at timestamptz,
  p_cursor_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid := private.mi1_w2_selected_organization();
  needle text := nullif(pg_catalog.btrim(coalesce(p_query, '')), '');
  current_rows jsonb;
  recovery_rows jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'mfa required' using errcode = '42501';
  end if;
  if not private.is_organization_member(org) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if needle is not null and pg_catalog.char_length(needle) > 120 then
    raise exception 'search is too long' using errcode = '22023';
  end if;
  if (p_cursor_created_at is null) <> (p_cursor_id is null) then
    raise exception 'invalid page cursor' using errcode = '22023';
  end if;

  select coalesce(pg_catalog.jsonb_agg(
    item.value || '{"needsRecheck":false}'::jsonb order by item.ordinality
  ), '[]'::jsonb)
  into current_rows
  from pg_catalog.jsonb_array_elements(public.list_resource_catalog_page(
    p_query, p_category, p_cursor_created_at, p_cursor_id
  )) with ordinality as item(value, ordinality);

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', recovery_page.id,
    'title', recovery_page.title,
    'summary', recovery_page.summary,
    'category', recovery_page.category,
    'fileName', recovery_page.file_name,
    'byteSize', recovery_page.byte_size,
    'createdAt', recovery_page.created_at,
    'needsRecheck', true
  ) order by recovery_page.created_at desc, recovery_page.id), '[]'::jsonb)
  into recovery_rows
  from (
    select source.id, source.title, source.summary, source.category,
           source.file_name, source.byte_size, source.created_at
    from public.organization_knowledge_files source
    join private.private_upload_scans scan
      on scan.bucket_id = 'organization-knowledge' and scan.object_name = source.storage_path
    join storage.objects object on object.bucket_id = scan.bucket_id and object.name = scan.object_name
      and object.id = scan.object_id and object.version is not distinct from scan.object_version
    where source.organization_id = org
      and source.published_to_catalog
      and source.review_status = 'approved'
      and source.storage_kind = 'organization_storage'
      and scan.status = 'clean'
      and scan.deleted_at is null
      and not private.private_upload_is_current('organization-knowledge', source.storage_path)
      and (p_category is null or source.category = p_category)
      and (
        needle is null
        or pg_catalog.strpos(pg_catalog.lower(source.title), pg_catalog.lower(needle)) > 0
        or pg_catalog.strpos(pg_catalog.lower(source.summary), pg_catalog.lower(needle)) > 0
      )
      and (
        p_cursor_created_at is null
        or source.created_at < p_cursor_created_at
        or (source.created_at = p_cursor_created_at and source.id > p_cursor_id)
      )
    order by source.created_at desc, source.id
    limit 80
  ) recovery_page;

  return current_rows || recovery_rows;
end;
$function$;

alter function public.list_resource_catalog_recovery_page(text,text,timestamptz,uuid) owner to postgres;
revoke all on function public.list_resource_catalog_recovery_page(text,text,timestamptz,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.list_resource_catalog_recovery_page(text,text,timestamptz,uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;
