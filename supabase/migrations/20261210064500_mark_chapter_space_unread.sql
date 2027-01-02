-- REQ-UNIONGROUND-MESSAGES-CATCH-UP-STACK-AND-MARK-UNREAD-20261209 (#13572),
-- area 1: a person can mark a channel unread, the same on every device.
--
-- A channel's unread state is the caller's read cursor,
-- public.chapter_space_reads.last_read_at: a post is unread when it is newer
-- than the cursor and written by someone else (src/features/messaging/unread.js,
-- the one rule both clients use). The table is select-only for clients, and the
-- one writer, public.mark_chapter_space_read, only moves the cursor to now().
-- This adds the other direction.
--
-- public.mark_chapter_space_unread(p_space_id) moves the caller's own cursor to
-- just before the newest post in the channel that someone else wrote and that
-- is not deleted, so that post (and anything newer) counts as unread again.
-- It never moves the cursor forward: a cursor already older stays as it is.
-- A caller with no cursor row has never read the channel, so all of it is
-- already unread and nothing is written. A channel with no post by someone
-- else has nothing to mark, and nothing is written either.
--
-- The same checks as mark_chapter_space_read: a signed-in caller with a
-- satisfied second factor, and the same 'space unavailable' refusal for a
-- missing space and for one the caller cannot read
-- (private.can_read_chapter_space, pinned below), so the call is no existence
-- oracle. It writes only the caller's own row, reads no post body and returns
-- nothing. Only authenticated can run it. The read cursor belongs to the
-- person (chapter_space_reads.user_id references auth.users), so the function
-- takes the account and case graph lock first, as every writer of that graph
-- does (scripts/account-case-graph-inventory.mjs, helperFirst).

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.can_read_chapter_space(public.chapter_spaces)'::regprocedure) is distinct from '18244262c93c1c21cef57c423df8c244' then
    raise exception 'unreviewed chapter space visibility check' using errcode = '55000';
  end if;
end;
$preflight$;

create function public.mark_chapter_space_unread(p_space_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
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
  if not exists (
    select 1 from public.chapter_spaces s
    where s.id = p_space_id and private.can_read_chapter_space(s)
  ) then
    raise exception 'space unavailable' using errcode = '22023';
  end if;

  select pg_catalog.max(post.created_at) into newest
  from public.chapter_thread_posts post
  join public.chapter_threads thread on thread.id = post.thread_id
  where thread.space_id = p_space_id
    and post.author_id is distinct from caller
    and post.deleted_at is null;

  if newest is null then
    return;
  end if;

  -- One millisecond, not one microsecond: both clients read timestamps with
  -- Date.parse, which keeps milliseconds only, and count a post unread when
  -- it is strictly newer than the cursor (src/features/messaging/unread.js).
  -- A cursor already at or before the target is left as it is and written
  -- not at all, so no update trigger fires for a call that changes nothing.
  update public.chapter_space_reads reads
  set last_read_at = newest - interval '1 millisecond'
  where reads.space_id = p_space_id
    and reads.user_id = caller
    and reads.last_read_at > newest - interval '1 millisecond';
end;
$function$;

revoke all on function public.mark_chapter_space_unread(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.mark_chapter_space_unread(uuid) to authenticated;

comment on function public.mark_chapter_space_unread(uuid) is
  '#13572: moves the caller''s own channel read cursor to just before the newest undeleted post someone else wrote, never forward; no row (never read) or no such post writes nothing. Same visibility gate and refusal as mark_chapter_space_read.';

notify pgrst, 'reload schema';

commit;
