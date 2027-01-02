begin;

-- BUG-UNIONGROUND-ARCHIVED-MINUTES-HIDDEN-FROM-STAFF-WHO-ARCHIVED-THEM-20261204
-- set_chapter_minutes_archived authorizes archive and restore with
-- private.chapter_record_manageable, but the Archived minutes list read
-- chapter_records directly, where only the records-officer branch of
-- chapter_records_select admits an archived row. An organization-only advisor
-- or coordinator, and a unit-scoped steward on chapter-wide minutes, could
-- archive minutes and then not find them to restore. This read uses the
-- write's own context guards and per-row predicate, so the list is exactly
-- the set the write accepts. Read only: no table, policy or function changes.
create function public.list_archived_chapter_minutes(
  p_expected_chapter text,
  p_expected_organization uuid,
  p_offset integer default 0,
  p_limit integer default 26
)
returns table (
  id uuid,
  record_type text,
  title text,
  body text,
  occurred_at timestamptz,
  visibility text,
  pinned_at timestamptz,
  gap_note text,
  version integer,
  access_unit_id uuid,
  access_committee_id uuid,
  archived_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  ctx record;
begin
  if not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  select * into ctx from private.institutional_context(false);
  if (p_expected_chapter, p_expected_organization) is distinct from (ctx.chapter_id, ctx.organization_id) then
    raise exception 'chapter context changed' using errcode = '42501';
  end if;
  if p_offset is null or p_offset < 0 or p_limit is null or p_limit < 1 or p_limit > 101 then
    raise exception 'invalid archive page' using errcode = '22023';
  end if;

  return query
    -- Plain rows, so PostgREST returns each record as its own object.
    select r.id::uuid, r.record_type::text, r.title::text, r.body::text,
      r.occurred_at::timestamptz, r.visibility::text, r.pinned_at::timestamptz,
      r.gap_note::text, r.version::integer, r.access_unit_id::uuid,
      r.access_committee_id::uuid, r.archived_at::timestamptz
    from public.chapter_records r
    where r.chapter_id = ctx.chapter_id and r.record_type = 'minutes'
      and r.archived_at is not null
      and private.chapter_record_manageable(r.chapter_id, r.access_unit_id, r.access_committee_id)
    order by r.archived_at desc, r.id desc
    offset p_offset limit p_limit;
end;
$function$;

revoke all on function public.list_archived_chapter_minutes(text, uuid, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_archived_chapter_minutes(text, uuid, integer, integer) to authenticated;
comment on function public.list_archived_chapter_minutes(text, uuid, integer, integer) is
  'List archived meeting minutes for the caller''s chapter under the same context guards and per-record authority that set_chapter_minutes_archived uses to archive and restore them.';

commit;
