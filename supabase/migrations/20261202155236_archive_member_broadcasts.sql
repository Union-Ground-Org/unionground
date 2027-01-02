-- REQ-UNIONGROUND-DELETE-ARCHIVES-INSTEAD-20261130 (Refs #11120).
-- A sent notice keeps its audience, original date and receipts on restore.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = pg_catalog;

do $predecessors$
declare
  predecessor record;
begin
  for predecessor in select * from (values
    ('public.retract_member_broadcast(text)', 'd9090c2656a749d88f473a298ab5175f'),
    ('public.list_my_member_notices(integer,timestamptz,text)', 'c836bb8c9606625c6ca01038f8069907'),
    ('public.list_steward_broadcasts(text,text,timestamptz,text,integer)', 'cea47320761d3c9757ba28e246882a63')
  ) as reviewed(signature, definition_md5) loop
    if md5(pg_get_functiondef(to_regprocedure(predecessor.signature))) is distinct from predecessor.definition_md5 then
      raise exception 'unreviewed predecessor: %', predecessor.signature using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

alter table public.member_broadcasts
  add column archived_by uuid references auth.users(id) on delete set null;

create index member_broadcasts_archived_by_idx on public.member_broadcasts (archived_by);

create or replace trigger z99_case_graph_keys
before insert or update or delete on public.member_broadcasts
for each row execute function private.lock_case_graph_row_keys('{archived_by},{created_by}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values ('public', 'member_broadcasts', 'archived_by', 'not_applicable', 'excluded_with_reason', 'auth_user_fk',
        'Archive attribution belongs to the shared notice; account erasure clears its actor reference.');

-- Keep retracted_at as the archive marker for older clients and records.
create policy member_broadcasts_active_only on public.member_broadcasts
  as restrictive for select to authenticated using (retracted_at is null);
comment on policy member_broadcasts_active_only on public.member_broadcasts is
  'Ordinary recipient reads and counts include active notices. Archive reads use the verified notice-management RPCs.';

create function private.member_broadcast_manageable(p_notice public.member_broadcasts, p_actor uuid)
returns boolean language sql stable security invoker set search_path = '' as $function$
  select coalesce(p_notice.created_by = p_actor, false)
    or (p_notice.audience_scope = 'chapter' and p_notice.chapter_id is not null
      and private.chapter_access_leadership(p_notice.chapter_id));
$function$;
revoke all on function private.member_broadcast_manageable(public.member_broadcasts, uuid)
  from public, anon, authenticated, service_role;

create function private.suppress_archived_broadcast_delivery(p_organization_id uuid, p_broadcast_id text)
returns void language plpgsql security invoker set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  update public.engagement_delivery_outbox
  set state = 'suppressed', last_error_code = 'skipped_broadcast_archived',
      lease_token = null, lease_expires_at = null, updated_at = pg_catalog.now()
  where organization_id = p_organization_id and source_kind = 'broadcast' and source_id = p_broadcast_id
    and state in ('queued', 'leased', 'failed');
end;
$function$;
revoke all on function private.suppress_archived_broadcast_delivery(uuid, text)
  from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.retract_member_broadcast(p_broadcast_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  publisher_org uuid := private.current_member_organization();
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified session required' using errcode = '42501';
  end if;
  if publisher_org is null then
    raise exception 'organization required' using errcode = '42501';
  end if;

  update public.member_broadcasts b
  set retracted_at = pg_catalog.now(), archived_by = caller
  where b.id = p_broadcast_id and b.retracted_at is null and b.organization_id = publisher_org
    and private.member_broadcast_manageable(b, caller);
  if not found then
    raise exception 'broadcast not found, not yours, or already retracted' using errcode = '22023';
  end if;

  perform private.suppress_archived_broadcast_delivery(publisher_org, p_broadcast_id);
  return pg_catalog.jsonb_build_object('broadcastId', p_broadcast_id, 'retracted', true);
end;
end;
$function$;

create function public.restore_member_broadcast(p_broadcast_id text)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  publisher_org uuid := private.current_member_organization();
begin
  if caller is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified session required' using errcode = '42501';
  end if;
  if publisher_org is null then
    raise exception 'organization required' using errcode = '42501';
  end if;

  update public.member_broadcasts b
  set retracted_at = null, archived_by = null
  where b.id = p_broadcast_id and b.retracted_at is not null and b.organization_id = publisher_org
    and private.member_broadcast_manageable(b, caller);
  if not found then
    raise exception 'archived broadcast not found or not yours' using errcode = '22023';
  end if;

  -- Older retractions may still have open delivery rows. Terminate them in
  -- the same transaction before the restored notice becomes visible again.
  perform private.suppress_archived_broadcast_delivery(publisher_org, p_broadcast_id);
  return pg_catalog.jsonb_build_object('broadcastId', p_broadcast_id, 'restored', true);
end;
end;
$function$;
revoke all on function public.restore_member_broadcast(text) from public, anon, authenticated, service_role;
grant execute on function public.restore_member_broadcast(text) to authenticated;

create function public.list_manageable_member_broadcasts(
  p_archived boolean, p_limit integer, p_before_published timestamptz, p_before_id text
) returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  can_read_own_receipts boolean;
  page jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'verified organization session required' using errcode = '42501';
  end if;
  if (p_before_published is null) <> (p_before_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  if p_archived is null then
    raise exception 'archive filter required' using errcode = '22023';
  end if;

  -- Keep the publisher role and audience checks from get_member_notice_receipts.
  -- Managing another author's notice never grants access to its receipts.
  can_read_own_receipts := not p_archived and chapter is not null and (
    private.member_has_chapter_role(chapter, array['steward', 'admin', 'vp'])
    or private.chapter_office_role_present(chapter, 'notices')
    or exists (
      select 1 from private.organization_steward_unit_assignments assignment
      where assignment.user_id = caller and assignment.chapter_id = chapter
        and private.chapter_notice_scope_allowed(chapter, assignment.unit_id, null)
    )
  );

  with candidates as (
    select b.id, b.title, b.body, b.locale, b.audience_scope, b.chapter_id, b.published_at, b.retracted_at,
      b.created_by, b.access_unit_id, b.access_committee_id
    from public.member_broadcasts b
    where b.organization_id = org and (b.retracted_at is not null) = p_archived
      and private.member_broadcast_manageable(b, caller)
      and (p_before_published is null or (b.published_at, b.id) < (p_before_published, p_before_id))
    order by b.published_at desc, b.id desc
    limit page_limit + 1
  ), numbered as (
    select candidates.*, row_number() over (order by published_at desc, id desc) as position,
      can_read_own_receipts and created_by = caller and (
        (audience_scope = 'chapter' and private.chapter_notice_scope_allowed(chapter_id, access_unit_id, access_committee_id))
        or (audience_scope = 'organization' and private.has_organization_role(org, array['admin','vp']))
      ) as can_read_receipts
    from candidates
  )
  select pg_catalog.jsonb_build_object(
    'notices', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', id, 'title', title, 'body', body, 'locale', locale, 'audience', audience_scope,
      'chapterId', chapter_id, 'publishedAt', published_at, 'retractedAt', retracted_at,
      'readCount', case when can_read_receipts then private.member_notice_read_count(id) end,
      'audienceCount', case when can_read_receipts then private.member_scoped_notice_audience_count(id) end
    ) order by published_at desc, id desc) filter (where position <= page_limit), '[]'::jsonb),
    'hasMore', count(*) > page_limit
  ) into page from numbered;
  return page;
end;
$function$;
revoke all on function public.list_manageable_member_broadcasts(boolean, integer, timestamptz, text)
  from public, anon, authenticated, service_role;
grant execute on function public.list_manageable_member_broadcasts(boolean, integer, timestamptz, text) to authenticated;

CREATE OR REPLACE FUNCTION public.list_steward_broadcasts(p_filter text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_after_published timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id text DEFAULT NULL::text, p_limit integer DEFAULT 20)
 RETURNS TABLE(id text, sender text, title text, body text, published_at timestamp with time zone, retracted_at timestamp with time zone, locale text, audience_scope text, chapter_id text, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  needle text := nullif(pg_catalog.btrim(coalesce(p_search, '')), '');
  desk_org uuid := private.current_member_organization();
  pattern text;
  total bigint;
begin
  if caller is null or not public.member_has_role(array['steward']) then
    raise exception 'steward role required' using errcode = '42501';
  end if;
  if p_filter not in ('all', 'active', 'retracted') then
    raise exception 'unknown broadcast filter' using errcode = '22023';
  end if;
  if (p_after_id is null) <> (p_after_published is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;
  -- An orphan or organization-less session has no desk feed.
  if desk_org is null then
    return;
  end if;
  pattern := case when needle is null then null
    else '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  -- Active pages keep the old audience and author rules. The legacy
  -- retracted filter exposes archive rows only to their managers.
  select count(*) into total
  from public.member_broadcasts b
  where b.organization_id = desk_org
    and case when p_filter = 'retracted' then
      b.retracted_at is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
        and private.member_broadcast_manageable(b, caller)
    else b.retracted_at is null
      and ((b.id in (select private.visible_member_broadcast_ids())
        and ((b.access_unit_id is null and b.access_committee_id is null)
          or private.chapter_scope_member_allowed(b.chapter_id, b.access_unit_id, b.access_committee_id, caller)))
      or (b.created_by is not null and b.created_by = caller))
    end
    and (pattern is null or b.title ilike pattern or b.body ilike pattern);

  return query
  select b.id, b.sender, b.title, b.body, b.published_at, b.retracted_at,
         b.locale, b.audience_scope, b.chapter_id, total
  from public.member_broadcasts b
  where b.organization_id = desk_org
    and case when p_filter = 'retracted' then
      b.retracted_at is not null and private.mfa_satisfied() and not private.member_pin_session_restricted()
        and private.member_broadcast_manageable(b, caller)
    else b.retracted_at is null
      and ((b.id in (select private.visible_member_broadcast_ids())
        and ((b.access_unit_id is null and b.access_committee_id is null)
          or private.chapter_scope_member_allowed(b.chapter_id, b.access_unit_id, b.access_committee_id, caller)))
      or (b.created_by is not null and b.created_by = caller))
    end
    and (pattern is null or b.title ilike pattern or b.body ilike pattern)
    and (p_after_id is null or (b.published_at, b.id) < (p_after_published, p_after_id))
  order by b.published_at desc, b.id desc
  limit page_limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_my_member_notices(p_limit integer DEFAULT 20, p_before_published timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  chapter text := private.current_member_chapter();
  page_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  rows jsonb;
  more boolean;
begin
  if caller is null or org is null or chapter is null
     or not (private.member_has_chapter_role(chapter, array['steward', 'admin', 'vp']) or private.chapter_office_role_present(chapter,'notices') or exists(select 1 from private.organization_steward_unit_assignments notice_assignment where notice_assignment.user_id=(select auth.uid()) and notice_assignment.chapter_id=chapter and private.chapter_notice_scope_allowed(chapter,notice_assignment.unit_id,null))) then
    raise exception 'notice publisher role required' using errcode = '42501';
  end if;
  if (p_before_published is null) <> (p_before_id is null) then
    raise exception 'incomplete cursor' using errcode = '22023';
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', n.id,
      'title', n.title,
      'body', n.body,
      'locale', n.locale,
      'audience', n.audience_scope,
      'chapterId', n.chapter_id,
      'publishedAt', n.published_at,
      'retractedAt', n.retracted_at,
      'readCount', private.member_notice_read_count(n.id),
      'audienceCount', private.member_scoped_notice_audience_count(n.id)
    ) order by n.published_at desc, n.id desc), '[]'::jsonb)
    into rows
  from (
    select b.id, b.title, b.body, b.locale, b.audience_scope, b.chapter_id,
           b.organization_id, b.published_at, b.retracted_at
    from public.member_broadcasts b
    where b.created_by = caller
      and b.organization_id = org
      and b.retracted_at is null
      and ((b.audience_scope='chapter' and private.chapter_notice_scope_allowed(b.chapter_id,b.access_unit_id,b.access_committee_id)) or (b.audience_scope='organization' and private.has_organization_role(org,array['admin','vp'])))
      and (p_before_published is null or (b.published_at, b.id) < (p_before_published, p_before_id))
    order by b.published_at desc, b.id desc
    limit page_limit
  ) n;

  -- One row past the page says whether an older page exists.
  select exists (
    select 1
    from public.member_broadcasts b
    where b.created_by = caller
      and b.organization_id = org
      and b.retracted_at is null
      and ((b.audience_scope='chapter' and private.chapter_notice_scope_allowed(b.chapter_id,b.access_unit_id,b.access_committee_id)) or (b.audience_scope='organization' and private.has_organization_role(org,array['admin','vp'])))
      and (p_before_published is null or (b.published_at, b.id) < (p_before_published, p_before_id))
    order by b.published_at desc, b.id desc
    offset page_limit
  ) into more;

  return pg_catalog.jsonb_build_object('notices', rows, 'hasMore', more);
end;
$function$;

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and schema_name = 'public'
    and table_name = 'member_broadcasts' and object_name = 'z99_case_graph_keys')
  or (kind = 'function' and schema_name = 'public'
    and split_part(object_name, '(', 1) in ('retract_member_broadcast', 'restore_member_broadcast'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

commit;
