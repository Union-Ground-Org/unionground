-- #11120: Keep staff event drafts after removal from the active list.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table private.member_event_drafts add column archived_at timestamptz;
create index member_event_drafts_archive_idx
  on private.member_event_drafts (chapter_id, archived_at desc, id desc)
  where archived_at is not null;

create or replace function public.list_member_event_drafts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_chapter text := private.member_event_draft_chapter();
begin
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', d.id, 'fields', d.fields, 'createdAt', d.created_at, 'updatedAt', d.updated_at
    ) order by d.updated_at desc, d.id)
    from private.member_event_drafts d
    where d.chapter_id = caller_chapter and d.archived_at is null
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.save_member_event_draft(p_draft_id uuid, p_fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller_chapter text;
  saved private.member_event_drafts%rowtype;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller_chapter := private.member_event_draft_chapter();
  if p_fields is null or pg_catalog.jsonb_typeof(p_fields) <> 'object'
     or pg_catalog.octet_length(p_fields::text) > 8192
     or exists (
       select 1 from pg_catalog.jsonb_each(p_fields) f
       where f.key <> all (array['id', 'title', 'eventKind', 'startsAt', 'endsAt', 'eventDate', 'occurrences', 'repeatFrequency', 'repeatInterval', 'repeatThrough',
                                 'timezone', 'location', 'summary', 'checkInCode', 'isPublic',
                                 'isPublicAcrossAgencies', 'rsvpOpen'])
          or pg_catalog.jsonb_typeof(f.value) not in ('string', 'number', 'boolean', 'null')
          or (pg_catalog.jsonb_typeof(f.value) = 'string' and pg_catalog.char_length(f.value #>> '{}') > 500)
          or (f.key = 'repeatThrough' and pg_catalog.jsonb_typeof(f.value) <> 'null'
              and (pg_catalog.jsonb_typeof(f.value) <> 'string'
                or (f.value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
          -- Dates and times are ISO strings, so a reopened draft can be read.
          or (f.key in ('startsAt', 'endsAt', 'eventDate') and pg_catalog.jsonb_typeof(f.value) = 'string'
              and (f.value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:?[0-9]{2})?)?$')
     ) then
    raise exception 'invalid event draft' using errcode = '22023';
  end if;
  if pg_catalog.btrim(coalesce(p_fields ->> 'title', '')) = '' then
    raise exception 'an event draft needs a title' using errcode = '22023';
  end if;

  if p_draft_id is null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('member_event_drafts:' || caller_chapter, 509));
    if (select pg_catalog.count(*) from private.member_event_drafts where chapter_id = caller_chapter and archived_at is null) >= 100 then
      raise exception 'too many event drafts' using errcode = '22023';
    end if;
    insert into private.member_event_drafts (chapter_id, fields)
    values (caller_chapter, p_fields)
    returning * into saved;
  else
    update private.member_event_drafts
       set fields = p_fields, updated_at = pg_catalog.now()
     where id = p_draft_id and chapter_id = caller_chapter and archived_at is null
    returning * into saved;
    if not found then
      raise exception 'unknown event draft' using errcode = '22023';
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', saved.id, 'fields', saved.fields, 'createdAt', saved.created_at, 'updatedAt', saved.updated_at);
end;
$function$;

create function public.archive_member_event_draft(p_draft_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller_chapter text;
  archived_id uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller_chapter := private.member_event_draft_chapter();
  update private.member_event_drafts
     set archived_at = pg_catalog.now()
   where id = p_draft_id and chapter_id = caller_chapter and archived_at is null
   returning id into archived_id;
  return pg_catalog.jsonb_build_object('id', p_draft_id, 'archived', archived_id is not null);
end;
$function$;

-- Keep older clients working while the new archive control uses an RPC
-- that cannot invoke the historical deletion behavior during rollout.
-- The adapter needs no elevation; the archive RPC performs the staff and MFA checks.
create or replace function public.delete_member_event_draft(p_draft_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select receipt || pg_catalog.jsonb_build_object('deleted', receipt -> 'archived')
  from public.archive_member_event_draft(p_draft_id) as archived(receipt);
$function$;

create function public.list_archived_member_event_drafts(p_before timestamptz, p_before_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_chapter text := private.member_event_draft_chapter();
begin
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;
  return (
    with page as (
      select d.id, d.archived_at, d.fields ->> 'title' as title
      from private.member_event_drafts d
      where d.chapter_id = caller_chapter and d.archived_at is not null
        and (p_before is null or (d.archived_at, d.id) < (p_before, p_before_id))
      order by d.archived_at desc, d.id desc
      limit 51
    ), shown as (
      select * from page order by archived_at desc, id desc limit 50
    )
    select pg_catalog.jsonb_build_object(
      'rows', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', id, 'title', title, 'archivedAt', archived_at
      ) order by archived_at desc, id desc) from shown), '[]'::jsonb),
      'nextCursor', case when (select pg_catalog.count(*) from page) > 50 then (
        select pg_catalog.jsonb_build_object('archivedAt', archived_at, 'id', id)
        from shown order by archived_at, id limit 1
      ) end
    )
  );
end;
$function$;

create function public.restore_member_event_draft(p_draft_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller_chapter text;
  restored_id uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller_chapter := private.member_event_draft_chapter();
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('member_event_drafts:' || caller_chapter, 509));
  perform 1 from private.member_event_drafts
    where id = p_draft_id and chapter_id = caller_chapter and archived_at is not null
    for update;
  if not found then
    return pg_catalog.jsonb_build_object('id', p_draft_id, 'restored', false);
  end if;
  if (select pg_catalog.count(*) from private.member_event_drafts
      where chapter_id = caller_chapter and archived_at is null) >= 100 then
    raise exception 'too many event drafts' using errcode = '22023';
  end if;
  update private.member_event_drafts
     set archived_at = null, updated_at = pg_catalog.now()
   where id = p_draft_id and chapter_id = caller_chapter and archived_at is not null
   returning id into restored_id;
  return pg_catalog.jsonb_build_object('id', p_draft_id, 'restored', restored_id is not null);
end;
$function$;

revoke all on function public.archive_member_event_draft(uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_archived_member_event_drafts(timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.restore_member_event_draft(uuid) from public, anon, authenticated, service_role;
grant execute on function public.archive_member_event_draft(uuid) to authenticated;
grant execute on function public.list_archived_member_event_drafts(timestamptz, uuid) to authenticated;
grant execute on function public.restore_member_event_draft(uuid) to authenticated;

comment on function public.delete_member_event_draft(uuid) is
  '#11120: Archive a staff event draft in the caller''s chapter. Legacy deleted receipt indicates removal from the active list.';
comment on function public.archive_member_event_draft(uuid) is
  '#11120: Move a staff event draft out of the caller''s active chapter drafts while preserving its saved fields.';
comment on function public.list_archived_member_event_drafts(timestamptz, uuid) is
  '#11120: List archived staff draft titles and archive dates in the caller''s chapter, newest first.';
comment on function public.restore_member_event_draft(uuid) is
  '#11120: Return a staff event draft to its chapter''s active drafts without creating or changing an event.';

commit;
