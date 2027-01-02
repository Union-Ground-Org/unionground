-- #13574: channel reply threads, shared by the website and native apps.
-- Project decision: started/replied/mentioned; replies unread once
-- in Threads; Reply opens the channel thread with its field ready to type.
-- Website channel unread counts top-level posts only. Native clients adopt
-- the same predicate with their deferred Threads tile/list implementation.
-- Stamp assigned by the maintainers for the reviewed migration line.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create table private.chapter_thread_reply_reads (
  user_id uuid not null references auth.users(id) on delete cascade,
  root_post_id uuid not null references public.chapter_thread_posts(id) on delete cascade,
  last_read_at timestamptz not null,
  last_read_id uuid not null,
  primary key (user_id, root_post_id)
);
create index chapter_thread_reply_reads_root_idx on private.chapter_thread_reply_reads(root_post_id);
alter table private.chapter_thread_reply_reads enable row level security;
alter table private.chapter_thread_reply_reads force row level security;
revoke all on table private.chapter_thread_reply_reads from public, anon, authenticated, service_role;
comment on table private.chapter_thread_reply_reads is
  '#13574: caller-owned reply watermark, shared across devices; no message bodies. RPC-only; channel read state is independent.';

create trigger a00_case_graph_lock before insert or update or delete on private.chapter_thread_reply_reads
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_thread_reply_reads
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');

-- One predicate feeds list, badge and Mark as read, including current channel
-- access. Merely being able to read a channel does not enroll someone in all
-- its threads. A thread is the same immediate-parent group that the existing
-- get_member_message_replies RPC reads, including a reply with replies of its
-- own. Deleted posts supply neither participation nor unread state.
create function private.my_reply_thread_rows(p_actor uuid)
returns table (
  root_id uuid, channel_id uuid, channel_name text, channel_name_es text, thread_id uuid,
  root_message jsonb, people jsonb, reply_count bigint, newest_reply jsonb,
  activity_at timestamptz, unread_replies bigint
)
language sql stable security definer set search_path = ''
as $function$
  select root.id, space.id, space.name, space.name_es, root.thread_id,
    pg_catalog.jsonb_build_object('id', root.id, 'body', root.body,
      'body_es', root.body_es, 'author_name', root.author_name, 'created_at', root.created_at),
    participants.people, replies.n, newest.message, newest.created_at,
    replies.unread
  from public.chapter_thread_posts root
  join public.chapter_threads thread on thread.id = root.thread_id
  join public.chapter_spaces space on space.id = thread.space_id
  left join private.chapter_thread_reply_reads seen
    on seen.root_post_id = root.id and seen.user_id = p_actor
  cross join lateral (
    select pg_catalog.count(*) n,
      pg_catalog.count(*) filter (
        where reply.author_id is distinct from p_actor
          and (seen.last_read_at is null
            or (reply.created_at, reply.id) > (seen.last_read_at, seen.last_read_id))
      ) unread
    from public.chapter_thread_posts reply
    where reply.parent_post_id = root.id and reply.thread_id = root.thread_id
      and reply.deleted_at is null
  ) replies
  cross join lateral (
    select reply.created_at, pg_catalog.jsonb_build_object(
      'id', reply.id, 'body', reply.body, 'body_es', reply.body_es, 'author_name', reply.author_name,
      'created_at', reply.created_at) message
    from public.chapter_thread_posts reply
    where reply.parent_post_id = root.id and reply.thread_id = root.thread_id
      and reply.deleted_at is null
    order by reply.created_at desc, reply.id desc limit 1
  ) newest
  cross join lateral (
    select pg_catalog.jsonb_agg(person.name order by person.name, person.author_id) people
    from (
      select distinct participant.author_id, participant.name
      from (
        select post.author_id, post.author_name name
        from public.chapter_thread_posts post
        where (post.id = root.id or post.parent_post_id = root.id)
          and post.thread_id = root.thread_id and post.deleted_at is null
        union
        select member.id, coalesce(nullif(pg_catalog.btrim(member.full_name), ''), 'Chapter member')
        from public.chapter_thread_posts post
        cross join lateral pg_catalog.unnest(post.mentioned_user_ids) mention(user_id)
        join public.member_profiles member on member.id = mention.user_id
        where (post.id = root.id or post.parent_post_id = root.id)
          and post.thread_id = root.thread_id and post.deleted_at is null
          and private.can_read_message_source(member.id, 'channel', null, post.id, null)
      ) participant
      order by participant.name, participant.author_id limit 20
    ) person
  ) participants
  where p_actor = (select auth.uid())
    and root.deleted_at is null and replies.n > 0
    and (root.author_id = p_actor or p_actor = any(root.mentioned_user_ids) or exists (
      select 1 from public.chapter_thread_posts participant
      where participant.parent_post_id = root.id and participant.thread_id = root.thread_id
        and participant.deleted_at is null
        and (participant.author_id = p_actor or p_actor = any(participant.mentioned_user_ids))
    ))
    and private.can_read_chapter_space(space)
    and private.can_read_message_source(p_actor, 'channel', null, root.id, null);
$function$;
revoke all on function private.my_reply_thread_rows(uuid) from public, anon, authenticated, service_role;

create function public.list_my_reply_threads(
  p_after_at timestamptz default null, p_after_id uuid default null, p_limit integer default 20
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  result jsonb;
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or private.mfa_satisfied() is not true then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100
    or (p_after_at is null) is distinct from (p_after_id is null) then
    raise exception 'invalid thread page' using errcode = '22023';
  end if;
  with eligible as materialized (
    select * from private.my_reply_thread_rows((select auth.uid()))
  ), page as materialized (
    select * from eligible
    where p_after_at is null or (activity_at, root_id) < (p_after_at, p_after_id)
    order by activity_at desc, root_id desc limit p_limit + 1
  ), shown as (
    select * from page order by activity_at desc, root_id desc limit p_limit
  )
  select pg_catalog.jsonb_build_object(
    'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'rootId', root_id, 'channelId', channel_id, 'channelName', channel_name, 'channelNameEs', channel_name_es,
      'threadId', thread_id, 'root', root_message, 'people', people,
      'replyCount', reply_count, 'newestReply', newest_reply,
      'lastActivityAt', activity_at, 'unreadReplies', unread_replies
    ) order by activity_at desc, root_id desc) from shown), '[]'::jsonb),
    'unreadCount', (select pg_catalog.count(*) from eligible where unread_replies > 0),
    'hasMore', (select pg_catalog.count(*) > p_limit from page),
    'nextCursor', case when (select pg_catalog.count(*) > p_limit from page) then
      (select pg_catalog.jsonb_build_object('lastActivityAt', activity_at, 'rootId', root_id)
       from shown order by activity_at, root_id limit 1) else null end
  ) into result;
  return result;
end;
$function$;

-- The existing reply reader remains the authorization/pagination authority.
-- Add the channel posts' own Spanish versions for this new website reader;
-- neither locale invents a translation or gains a different message scope.
create function public.get_my_reply_thread_page(
  p_root_id uuid, p_channel_id uuid, p_after_at timestamptz default null,
  p_after_id uuid default null, p_limit integer default 50
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  page jsonb;
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or private.mfa_satisfied() is not true then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  page := public.get_member_message_replies('channel', p_root_id, p_channel_id, p_after_at, p_after_id, p_limit);
  return page || pg_catalog.jsonb_build_object(
    'parent', (page -> 'parent') || pg_catalog.jsonb_build_object('body_es',
      (select p.body_es from public.chapter_thread_posts p where p.id = p_root_id)),
    'replies', coalesce((
      select pg_catalog.jsonb_agg(item.value || pg_catalog.jsonb_build_object('body_es', p.body_es) order by item.ord)
      from pg_catalog.jsonb_array_elements(page -> 'replies') with ordinality item(value, ord)
      join public.chapter_thread_posts p on p.id = (item.value ->> 'id')::uuid
    ), '[]'::jsonb)
  );
end;
$function$;

create function public.count_my_unread_reply_threads()
returns bigint language plpgsql security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or private.mfa_satisfied() is not true then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  return (select pg_catalog.count(*) from private.my_reply_thread_rows((select auth.uid()))
    where unread_replies > 0);
end;
$function$;

-- The client supplies the exact newest reply it actually displayed, never
-- its clock or an arbitrary future timestamp. A newer reply stays unread,
-- even when it arrives between the read and this call. An old tab cannot
-- move the watermark backwards; the tuple handles equal timestamps too.
create function public.mark_reply_thread_read(
  p_root_id uuid, p_read_through_at timestamptz, p_read_through_id uuid
)
returns void language plpgsql security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[(select auth.uid())], array[]::uuid[]);
  perform private.member_pin_require_full_session();
  if (select auth.uid()) is null or private.mfa_satisfied() is not true
    or not exists (select 1 from private.my_reply_thread_rows((select auth.uid())) r where r.root_id = p_root_id)
    or not exists (
      select 1 from public.chapter_thread_posts reply
      join public.chapter_thread_posts root on root.id = p_root_id and root.thread_id = reply.thread_id
      where reply.id = p_read_through_id and reply.parent_post_id = root.id
        and reply.created_at = p_read_through_at and reply.deleted_at is null
    ) then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  insert into private.chapter_thread_reply_reads(user_id, root_post_id, last_read_at, last_read_id)
  values ((select auth.uid()), p_root_id, p_read_through_at, p_read_through_id)
  on conflict (user_id, root_post_id) do update
    set last_read_at = excluded.last_read_at, last_read_id = excluded.last_read_id
    where (chapter_thread_reply_reads.last_read_at, chapter_thread_reply_reads.last_read_id)
      < (excluded.last_read_at, excluded.last_read_id);
end;
$function$;

revoke all on function public.list_my_reply_threads(timestamptz, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.get_my_reply_thread_page(uuid, uuid, timestamptz, uuid, integer) from public, anon, authenticated, service_role;
revoke all on function public.count_my_unread_reply_threads() from public, anon, authenticated, service_role;
revoke all on function public.mark_reply_thread_read(uuid, timestamptz, uuid) from public, anon, authenticated, service_role;
grant execute on function public.list_my_reply_threads(timestamptz, uuid, integer) to authenticated;
grant execute on function public.get_my_reply_thread_page(uuid, uuid, timestamptz, uuid, integer) to authenticated;
grant execute on function public.count_my_unread_reply_threads() to authenticated;
grant execute on function public.mark_reply_thread_read(uuid, timestamptz, uuid) to authenticated;

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values ('private', 'chapter_thread_reply_reads', 'user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'UI reply read watermark only; no authored content. The underlying channel messages keep their existing export and retention rules.',
  '#13574: removed with the account or the source post.');

insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'trigger' and s.schema_name = 'private' and s.table_name = 'chapter_thread_reply_reads'
  and s.object_name in ('a00_case_graph_lock', 'z99_case_graph_keys')
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;

-- The website's Mark as unread targets a top-level post, because the website
-- counts top-level posts only and reads replies in Threads. Installed phones
-- and older clients keep public.mark_chapter_space_unread unchanged (newest
-- post by someone else, replies included), so this is a separate call with
-- the same caller checks, lock, space scope and privileges. Reply read
-- markers are independent: neither call changes Threads.
do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.can_read_chapter_space(public.chapter_spaces)'::regprocedure) is distinct from '18244262c93c1c21cef57c423df8c244' then
    raise exception 'unreviewed chapter space visibility check' using errcode = '55000';
  end if;
end;
$preflight$;

create function public.mark_chapter_space_unread_top_level(p_space_id uuid)
returns void language plpgsql security definer set search_path = ''
as $function$
declare
  caller uuid;
  newest timestamptz;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  caller := (select auth.uid());
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if not exists (select 1 from public.chapter_spaces s where s.id = p_space_id and private.can_read_chapter_space(s)) then
    raise exception 'space unavailable' using errcode = '22023';
  end if;
  select pg_catalog.max(post.created_at) into newest
  from public.chapter_thread_posts post
  join public.chapter_threads thread on thread.id = post.thread_id
  where thread.space_id = p_space_id and post.author_id is distinct from caller
    and post.deleted_at is null and post.parent_post_id is null;
  if newest is null then return; end if;
  update public.chapter_space_reads reads set last_read_at = newest - interval '1 millisecond'
  where reads.space_id = p_space_id and reads.user_id = caller
    and reads.last_read_at > newest - interval '1 millisecond';
end;
$function$;

revoke all on function public.mark_chapter_space_unread_top_level(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.mark_chapter_space_unread_top_level(uuid) to authenticated;

comment on function public.mark_chapter_space_unread_top_level(uuid) is
  '#13574: the website''s channel Mark as unread. Moves the caller''s own read cursor to just before the newest undeleted top-level post someone else wrote, never forward; no row or no such post writes nothing. Same checks, lock and refusal as mark_chapter_space_unread, which keeps every post for installed phones. Reply read markers are untouched.';

-- A read marker is durable person state on a case-linked channel post.
-- Include it in the seed census digest so a later read prevents refreshing
-- that case's seed evidence. The watermark is the reply's time, not a read
-- activity clock, so it has no independent activity timestamp.
-- no activity column: private.chapter_thread_reply_reads: covered by its parent post and the case graph digest
create or replace function private.demo_seed_case_graph_digest(p_case_id uuid)
returns text language sql stable security definer set search_path = '' as $function$
  with
  forms as (select f.id from public.member_forms f where f.case_id = p_case_id),
  cosigners as (select c.id from public.member_form_cosigners c where c.form_id in (select id from forms)),
  threads as (select t.id from public.chapter_threads t where t.case_id = p_case_id),
  posts as (select q.id from public.chapter_thread_posts q where q.thread_id in (select id from threads)),
  records as (select r.id from public.chapter_records r where r.case_id = p_case_id or r.thread_id in (select id from threads)),
  polls as (select l.id from public.chapter_channel_polls l where l.post_id in (select id from posts)),
  reminders as (select m.id from public.member_message_reminders m where m.channel_post_id in (select id from posts)),
  notices as (select n.id from public.member_notifications n where n.message_reminder_id in (select id from reminders)),
  deliveries as (select d.id from public.member_notification_deliveries d where d.notification_id in (select id from notices)),
  deadlines as (select d.id from public.casework_deadlines d where d.case_id = p_case_id),
  checklists as (select k.id from public.casework_checklists k where k.case_id = p_case_id),
  alerts as (select a.id from public.casework_alerts a where a.case_id = p_case_id),
  entries as (select e.id from public.casework_management_entries e where e.case_id = p_case_id),
  reports as (select r.id from public.casework_retaliation_reports r where r.case_id = p_case_id),
  contacts as (select c.id from public.chapter_contact_log c where c.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'public.member_cases' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      (pg_catalog.to_jsonb(x) - array['updated_at', 'deadline_notice_7_sent_at', 'deadline_notice_3_sent_at', 'deadline_notice_1_sent_at'])::text,
      '|'), '')) as part
      from public.member_cases x
      where x.id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), ''))
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.casework_access_grants' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_access_grants x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alerts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alerts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_alert_acknowledgements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_alert_acknowledgements x
      where x.alert_id in (select id from alerts)
    union all
    select 'public.casework_audit_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_audit_events x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklists' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklists x
      where x.case_id = p_case_id
    union all
    select 'public.casework_checklist_items' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_checklist_items x
      where x.checklist_id in (select id from checklists)
    union all
    select 'public.casework_deadlines' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadlines x
      where x.case_id = p_case_id
    union all
    select 'public.casework_deadline_extensions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_deadline_extensions x
      where x.deadline_id in (select id from deadlines)
    union all
    select 'public.casework_entity_links' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_entity_links x
      where x.source_case_id = p_case_id or x.target_case_id = p_case_id
    union all
    select 'public.casework_intake_drafts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_intake_drafts x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_entries x
      where x.case_id = p_case_id
    union all
    select 'public.casework_management_addenda' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_management_addenda x
      where x.entry_id in (select id from entries)
    union all
    select 'public.casework_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_reminders x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_reports x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_pattern_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_pattern_reports x
      where x.report_id in (select id from reports)
    union all
    select 'public.casework_step_transitions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_step_transitions x
      where x.case_id = p_case_id
    union all
    select 'public.casework_strength_analyses' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_strength_analyses x
      where x.case_id = p_case_id
    union all
    select 'public.casework_retaliation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_vp_case_reviews' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'private.member_draft_steward_shares' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_draft_steward_shares x
      where x.form_id in (select id from forms)
    union all
    select 'public.chapter_threads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'private.chapter_thread_reply_reads' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_thread_reply_reads x
      where x.root_post_id in (select id from posts)
    union all
    select 'public.member_message_reactions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'public.chapter_channel_polls' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'private.member_notification_event_sources' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_event_sources x
      where x.notification_id in (select id from notices)
    union all
    select 'public.member_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.learning_held_meeting_minutes_event_notices' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.learning_held_meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_identity_privacy' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_identity_privacy x
      where x.case_id = p_case_id
    union all
    select 'private.case_row_topic_marks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_row_topic_marks x
      where x.case_id = p_case_id
    union all
    select 'private.casework_escalation_flags' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.casework_escalation_flags x
      where x.case_id = p_case_id
    union all
    -- Also sign the marker so a write still in flight during the census
    -- invalidates the plan even if its timestamp predates the census.
    select 'private.demo_seed_case_transient_activity' as tbl,
      coalesce((select extract(epoch from x.changed_at)::text
        from private.demo_seed_case_transient_activity x where x.case_id = p_case_id), '') as part
    union all
    select 'public.member_case_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
  )
  select pg_catalog.md5(pg_catalog.string_agg(tbl || ':' || part, ',' order by tbl)) from parts
$function$;

notify pgrst, 'reload schema';
commit;
