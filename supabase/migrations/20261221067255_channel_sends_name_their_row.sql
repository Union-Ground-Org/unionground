-- BUG-UNIONGROUND-CHANNEL-SEND-REPEATED-AFTER-A-LOST-ANSWER-IS-STORED-TWICE-20261225
-- (#16467): a channel post and a new topic are plain inserts, so one whose answer
-- was lost was stored a second time when the person sent it again.
-- 20261221067086 catches a repeat within 10 seconds, and only of a post.
--
-- The app now makes the row's id once per send. The primary key refuses the
-- second insert; what the triggers before it did is rolled back with it, so
-- nobody is told twice, and the app reads the first row under that id
-- (src/lib/keyedInsert.js). An id is known to nobody before its row is stored.
--
-- A topic may not take a channel's id. The phones list a channel without a topic
-- under the channel's own id, beside the topics: a topic with the id of a private
-- channel would draw what is written there into another channel. The rule also
-- sees channels the writer cannot read. A channel's own id stays the server's.
--
-- Author, chapter, times and the 10-second rule stay as they are, and an insert
-- without an id, which installed apps send, gets one from the database as before.
-- Rollback: supabase/rollback/20261221067255_channel_sends_name_their_row.sql
begin;
set local lock_timeout = '2s';
set local statement_timeout = '60s';

do $preflight$
declare reviewed record;
begin
  for reviewed in select * from (values
    ('public.chapter_threads', 'case_id,kind,resolved_at,space_id,task_id,title'),
    ('public.chapter_thread_posts', 'body,body_es,mentioned_user_ids,parent_post_id,thread_id')
  ) as v(relation, columns) loop
    if (select pg_catalog.string_agg(a.attname, ',' order by a.attname) from pg_catalog.pg_attribute a
      where a.attrelid = reviewed.relation::pg_catalog.regclass and a.attnum > 0 and not a.attisdropped
        and pg_catalog.has_column_privilege('authenticated', a.attrelid, a.attnum, 'INSERT')) is distinct from reviewed.columns then
      raise exception 'unreviewed insert rights: %', reviewed.relation using errcode = '55000';
    end if;
  end loop;
  if exists (select 1 from public.chapter_threads as topic join public.chapter_spaces as channel on channel.id = topic.id) then
    raise exception 'a topic already has a channel id' using errcode = '55000';
  end if;
end;
$preflight$;

create function private.is_channel_id(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (select 1 from public.chapter_spaces as channel where channel.id = p_id)
$function$;
revoke all on function private.is_channel_id(uuid) from public, anon, authenticated, service_role;
-- The row rule below runs as the person who sends.
grant execute on function private.is_channel_id(uuid) to authenticated;
comment on function private.is_channel_id(uuid) is
  '#16467: whether an id belongs to a channel, for the rule that a topic may not take one. Answers yes or no, never which.';

create policy chapter_threads_not_a_channel_id on public.chapter_threads
  as restrictive for insert to authenticated
  with check (not private.is_channel_id(id));
comment on policy chapter_threads_not_a_channel_id on public.chapter_threads is
  '#16467: the app names a new topic, and the phones keep topics and channels without a topic in one list by id.';

grant insert (id) on public.chapter_threads, public.chapter_thread_posts to authenticated;

notify pgrst, 'reload schema';
commit;
