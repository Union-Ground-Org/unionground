-- #15919 (BUG-UNIONGROUND-NOBODY-CAN-REMOVE-OR-REPORT-A-CHANNEL-POST-20261224)
-- and the second step of #15863 (who may post in a channel).
-- the project decided on December 24, 2026, 10:33 AM ET (1A 2A 3A 4A):
--   1. Any staff role of the channel's chapter removes a post there, with a
--      written reason that the author reads.
--   2. A member removes their own post at any time. What somebody wrote in a
--      staff role stays; that author cannot take it back alone.
--   3. Everybody who can read a post can report it. The same staff read the
--      reports; nobody reads who reported; a leader who wrote the post neither
--      decides its report nor learns of it.
--   4. In a conversation that belongs to a case only staff remove, and only
--      private information.
-- Removed words are destroyed, not hidden: one fixed sentence stands in their
-- place, so replies keep theirs and the apps already in the stores show it.
-- Staff always means staff of the CHANNEL's chapter, whichever chapter or union
-- the person has open. Posting: an archived channel takes no thread, reply or
-- poll; Read only takes none from anybody; Staff only takes them from staff of
-- the chapter. Slow mode and approval stay without effect.
-- No row is rewritten here: two columns start empty.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessor$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.guard_chapter_post_body_mutation()'::pg_catalog.regprocedure)) is distinct from 'bd7a3e022857b8d78005baa2102b61f1' then
    raise exception 'unreviewed predecessor: private.guard_chapter_post_body_mutation()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.bump_chapter_thread_on_post()'::pg_catalog.regprocedure)) is distinct from '9e962f14f1945fca2170679e092abe94' then
    raise exception 'unreviewed predecessor: private.bump_chapter_thread_on_post()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.stamp_channel_post_author()'::pg_catalog.regprocedure)) is distinct from '22931816c09579385db4ea7717da4eb1' then
    raise exception 'unreviewed predecessor: private.stamp_channel_post_author()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.demo_seed_case_graph_digest(uuid)'::pg_catalog.regprocedure)) is distinct from '565c023a8d886a81ba3578820d8572a1' then
    raise exception 'unreviewed predecessor: private.demo_seed_case_graph_digest(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.demo_seed_case_activity(uuid)'::pg_catalog.regprocedure)) is distinct from '3a76cf6cc6eaa4714e6b4ddfadb740f9' then
    raise exception 'unreviewed predecessor: private.demo_seed_case_activity(uuid)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.set_chapter_space_controls(uuid, text, integer, boolean)'::pg_catalog.regprocedure)) is distinct from '8f4fafbc0078c7a55f63a0f5f1e0b773' then
    raise exception 'unreviewed predecessor: public.set_chapter_space_controls(uuid, text, integer, boolean)' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.mark_repeated_insert()'::pg_catalog.regprocedure)) is distinct from 'c73286adc5d65343ddf74dba5e2fae21' then
    raise exception 'unreviewed predecessor: private.mark_repeated_insert()' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.get_member_message_replies(text,uuid,uuid,timestamp with time zone,uuid,integer)'::pg_catalog.regprocedure)) is distinct from '41be88b6f988626ce29000fafd30fa75' then
    raise exception 'unreviewed predecessor: public.get_member_message_replies(text,uuid,uuid,timestamp with time zone,uuid,integer)' using errcode = '55000';
  end if;
end;
$predecessor$;

-- Every table this file changes or refers to, together and in short tries, before
-- the first change: a post writes its topic too, and a sign-in or a new chapter
-- must not wait behind a file that waits for somebody else. A try waits at most
-- 0.1 seconds for each busy table and then lets go of all. After eight seconds the
-- file gives up with a code of its own: nothing is changed, apply it again.
-- Topics and posts are closed to the end; at the others only writes wait.
do $lock$
declare
  give_up timestamptz := pg_catalog.clock_timestamp() + interval '8 seconds';
begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  loop
    begin
      lock table public.chapter_threads, public.chapter_thread_posts in access exclusive mode;
      lock table public.chapter_channel_polls, public.chapters, public.organizations, auth.users in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available or deadlock_detected then
      if pg_catalog.clock_timestamp() >= give_up then
        raise exception 'the tables stayed busy for 8 seconds; nothing was changed, apply the file again' using errcode = 'UGLK1';
      end if;
    end;
    perform pg_catalog.pg_sleep(0.02 + 0.08 * pg_catalog.random());
  end loop;
end;
$lock$;

-- Filled by the triggers and functions below; clients hold no insert or update
-- grant on either column. Both start empty, so no row is rewritten.
alter table public.chapter_thread_posts
  add column written_as_staff boolean,
  add column removed_at timestamptz;
alter table public.chapter_threads add column title_removed_at timestamptz;
comment on column public.chapter_thread_posts.written_as_staff is 'Whether the author held a staff role of the channel''s chapter when they wrote the post. Empty for posts written before this column; private.channel_post_written_as_staff answers for those.';
comment on column public.chapter_thread_posts.removed_at is 'When the words were destroyed. The body then holds one fixed sentence; who, why and the digest are in private.chapter_post_removals.';

-- Who removed what, when and why. Never the words. Every reader of a channel
-- can fetch every column of a post, so this stands apart: a digest of a short
-- text, such as a phone number, can be guessed.
create table private.chapter_post_removals (
  id uuid primary key default extensions.gen_random_uuid(),
  kind text not null check (kind in ('post', 'title')),
  post_id uuid references public.chapter_thread_posts(id) on delete cascade,
  thread_id uuid not null references public.chapter_threads(id) on delete cascade,
  organization_id uuid references public.organizations(id) on delete cascade,
  chapter_id text not null references public.chapters(id) on update cascade on delete cascade,
  removed_by uuid references auth.users(id) on delete set null,
  removed_as text not null check (removed_as in ('author', 'staff')),
  reason_code text not null check (reason_code in ('author_removed', 'staff_removed', 'address_or_phone', 'health_information', 'another_persons_name')),
  reason text check (reason is null or pg_catalog.char_length(reason) between 1 and 1000),
  text_sha256 text not null,
  text_length integer not null,
  removed_at timestamptz not null,
  constraint chapter_post_removals_target check ((kind = 'post') = (post_id is not null)),
  constraint chapter_post_removals_written_reason check ((reason_code = 'staff_removed') = (reason is not null))
);
create unique index chapter_post_removals_post_once on private.chapter_post_removals(post_id) where kind = 'post';
create unique index chapter_post_removals_title_once on private.chapter_post_removals(thread_id) where kind = 'title';
create index chapter_post_removals_removed_by_idx on private.chapter_post_removals(removed_by);

-- A report. reporter_id leaves this table only as a notice to the reporter:
-- no function returns it, and no audit entry is written for a report, because a
-- leader who wrote the post may read the change trail.
create table private.chapter_post_reports (
  id uuid primary key default extensions.gen_random_uuid(),
  post_id uuid not null references public.chapter_thread_posts(id) on delete cascade,
  reporter_id uuid references auth.users(id) on delete set null,
  category text not null check (category in ('insult_or_threat', 'private_information', 'something_else')),
  note text check (note is null or pg_catalog.char_length(note) between 1 and 1000),
  created_at timestamptz not null default pg_catalog.now(),
  outcome text check (outcome in ('kept', 'removed')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  constraint chapter_post_reports_decided check ((outcome is null) = (decided_at is null))
);
create unique index chapter_post_reports_open_once on private.chapter_post_reports(post_id, reporter_id) where outcome is null;
create index chapter_post_reports_reporter_idx on private.chapter_post_reports(reporter_id, created_at);
create index chapter_post_reports_decided_by_idx on private.chapter_post_reports(decided_by);

alter table private.chapter_post_removals enable row level security;
alter table private.chapter_post_removals force row level security;
alter table private.chapter_post_reports enable row level security;
alter table private.chapter_post_reports force row level security;
revoke all on private.chapter_post_removals, private.chapter_post_reports from public, anon, authenticated, service_role;
create trigger a00_case_graph_lock before insert or update or delete on private.chapter_post_removals
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_post_removals
for each row execute function private.lock_case_graph_row_keys('{removed_by}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.chapter_post_reports
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.chapter_post_reports
for each row execute function private.lock_case_graph_row_keys('{decided_by},{reporter_id}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values
  ('private', 'chapter_post_removals', 'removed_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'The record that a channel post was removed belongs to the union; it holds no words of the post, and the reference to the person who removed it is cleared with their account.'),
  ('private', 'chapter_post_reports', 'reporter_id', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'Who reported a channel post is shown to nobody, so no export carries it; the reference is cleared with the reporter''s account.'),
  ('private', 'chapter_post_reports', 'decided_by', 'pseudonymize', 'excluded_with_reason', 'auth_user_fk',
   'The decision on a reported post is the chapter staff''s record; the reference to the person who decided is cleared with their account.');

insert into private.notification_copy (key, lang, title, body) values
  ('channel.post_removed', 'en', 'Something you wrote was removed', 'Staff of your chapter removed a post or the title of a topic you wrote in a channel. Open the conversation to read the reason.'),
  ('channel.post_removed', 'es', 'Se eliminó algo que escribiste', 'El personal de tu capítulo eliminó una publicación o el título de un tema que escribiste en un canal. Abre la conversación para leer el motivo.'),
  ('channel.post_reported', 'en', 'A channel post was reported', 'Someone reported a post in a channel of your chapter. Read it and decide whether it stays.'),
  ('channel.post_reported', 'es', 'Se denunció una publicación de un canal', 'Alguien denunció una publicación en un canal de tu capítulo. Léela y decide si se queda.'),
  ('channel.report_kept', 'en', 'Your report was looked at', 'Staff of the chapter looked at the post you reported. The post stays.'),
  ('channel.report_kept', 'es', 'Se revisó tu denuncia', 'El personal del capítulo revisó la publicación que denunciaste. La publicación se queda.'),
  ('channel.report_removed', 'en', 'The post you reported was removed', 'Its words are gone for everybody.'),
  ('channel.report_removed', 'es', 'Se eliminó la publicación que denunciaste', 'Sus palabras ya no están para nadie.');

create function private.removed_channel_post_words(p_lang text)
returns text language sql immutable set search_path = '' as $function$
  select case when p_lang = 'es' then 'Esta publicación fue eliminada.' else 'This post was removed.' end
$function$;

-- Whether somebody wrote the post in a staff role of the channel's chapter. The
-- column says it since this file. For an older post, in this order:
--   1. a staff role here that the author holds today and was given before it;
--   2. a staff role here then, ended since: the change history of the chapter's
--      and the organization's roles, and the terms of acting officers;
--   3. author_role, a mark that a Steward or President of ANY chapter got. It
--      makes a member's post only when a role elsewhere explains it and the
--      history could have told of one here. Where it cannot tell, the post stays.
create function private.channel_post_written_as_staff(p_post public.chapter_thread_posts)
returns boolean language plpgsql stable security definer set search_path = '' as $function$
begin
  -- PL/pgSQL keeps the plan of this query from post to post; as SQL it is planned
  -- anew for each, which a page of the reader's own posts feels.
  return (
  with place as (
    select chapter.organization_id from public.chapters chapter where chapter.id = p_post.chapter_id
  ), held as (
    select roles.role, roles.chapter_id = p_post.chapter_id as here from private.effective_chapter_roles roles
      where roles.user_id = p_post.author_id and roles.granted_at <= p_post.created_at
        and roles.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    union all
    select grants.role, grants.organization_id is not distinct from (select place.organization_id from place)
      from public.organization_role_grants grants
      where grants.user_id = p_post.author_id and grants.granted_at <= p_post.created_at
        and grants.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    union all
    -- A Coordinator or President of one chapter whose group covers this one. An
    -- assignment carries no date, so it counts as it stands today.
    select above.role, private.group_anchor_covers(above.user_id, above.role, p_post.chapter_id, null)
      from private.organization_group_steward_roots above
      join private.effective_chapter_roles home on home.user_id = above.user_id and home.role = above.role and home.chapter_id = above.chapter_id
      where above.user_id = p_post.author_id and above.role in ('coordinator', 'vp') and home.granted_at <= p_post.created_at
  ), told as (
    -- For each role here the last change before the post, or else the first after it.
    select distinct on (change.scope, change.role) change.granted, change.changed, change.at <= p_post.created_at as earlier
    from (
      select 'chapter' as scope, entry.detail ->> 'role' as role, entry.action = 'grant_role' as granted,
          coalesce(entry.detail ->> 'changed', 'true') <> 'false' as changed, entry.created_at as at, entry.id
        from public.member_admin_audit entry
        where entry.target_user = p_post.author_id and entry.action in ('grant_role', 'revoke_role') and entry.detail ->> 'chapterId' = p_post.chapter_id
      union all
      select 'organization', entry.metadata ->> 'role', entry.event_type = 'organization_role_granted', true, entry.created_at, entry.id
        from public.organization_audit_events entry
        where entry.organization_id = (select place.organization_id from place)
          and entry.event_type in ('organization_role_granted', 'organization_role_revoked') and entry.metadata ->> 'userId' = p_post.author_id::text
    ) change
    where change.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
    order by change.scope, change.role, change.at <= p_post.created_at desc,
      pg_catalog.abs(extract(epoch from change.at - p_post.created_at)), change.id
  )
  select case
    when p_post.written_as_staff is not null then p_post.written_as_staff
    when exists (select 1 from held where held.here) then true
    -- After the post: an ended role was held until then, and one that was given
    -- without changing anything was held already.
    when exists (select 1 from told where case when told.earlier then told.granted else told.granted <> told.changed end) then true
    when exists (select 1 from private.acting_officer_terms term
      where term.user_id = p_post.author_id and term.chapter_id = p_post.chapter_id and term.starts_at <= p_post.created_at
        and p_post.created_at < least(term.ends_at, coalesce(term.ended_at, term.ends_at))) then true
    when p_post.author_role is null then false
    else not (
      exists (select 1 from held where held.role = case p_post.author_role when 'president' then 'vp' else p_post.author_role end)
      and exists (select 1 from public.member_admin_audit entry where entry.created_at <= p_post.created_at)
      -- Leaving the chapter ends its roles without an entry for each of them.
      and exists (select 1 from public.member_chapter_memberships membership where membership.user_id = p_post.author_id
        and membership.chapter_id = p_post.chapter_id and membership.status = 'active' and membership.joined_at <= p_post.created_at)
      and not exists (select 1 from public.member_admin_audit entry where entry.target_user = p_post.author_id
        and entry.action = 'revoke_chapter_membership' and entry.detail ->> 'chapterId' = p_post.chapter_id and entry.created_at > p_post.created_at))
  end);
end;
$function$;

-- Whether a report about a post in this thread is for this person: the one test
-- for the list, the notice, the decision and the removal that follows. Staff of
-- the channel's chapter, and: they are in the channel; or it is an ordinary
-- private channel, where a report opens the one reported post to them; or the
-- thread belongs to a case that they may read by the ordinary rule for cases. A
-- report never opens a case, and a case thread without its case opens to nobody
-- outside the channel.
create function private.channel_report_reaches(p_actor uuid, p_thread_id uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1
    from public.chapter_threads thread
    join public.chapter_spaces space on space.id = thread.space_id
    where thread.id = p_thread_id and p_actor is not null
      and private.actor_has_chapter_staff_role(p_actor, thread.chapter_id)
      and case
        when space.visibility in ('chapter', 'staff') or space.created_by = p_actor then true
        when exists (select 1 from public.chapter_space_members member where member.space_id = space.id and member.user_id = p_actor) then true
        -- Two rules, both must agree: the first takes any person, for the notice,
        -- but admits staff who cannot open the case of a member who left (#15900);
        -- the second opens the case itself and knows only the person who is asking.
        when thread.case_id is not null then private.casework_reminder_owner_can_read(p_actor, thread.case_id)
          and (p_actor is distinct from (select auth.uid()) or exists (select 1 from public.member_cases opened
            where opened.id = thread.case_id and (private.chapter_case_readable(opened) or private.casework_can_read(opened.id))))
        else thread.kind <> 'case'
      end)
$function$;

-- What one person may do with one post: the one place that knows the rules of
-- project decision. Staff means staff of the channel's chapter,
-- whichever chapter or union the person has open. No row: the person may not
-- know that the post exists.
create function private.channel_post_access(p_actor uuid, p_post_id uuid)
returns table (post_id uuid, thread_id uuid, space_id uuid, chapter_id text, organization_id uuid, first_post boolean,
  is_author boolean, is_staff boolean, case_thread boolean, removed boolean, reported boolean,
  may_remove_own boolean, may_remove_as_staff boolean, may_report boolean, may_decide boolean)
language sql stable security definer set search_path = '' as $function$
  with found as (
    select post.id, post.thread_id, thread.space_id, post.chapter_id, chapter.organization_id,
      post.id = (select first.id from public.chapter_thread_posts first where first.thread_id = post.thread_id
        order by first.created_at, first.id limit 1) as first_post,
      post.author_id is not distinct from p_actor as is_author,
      -- Asked only about the reader's own post: nobody else's answer depends on it.
      case when post.author_id is not distinct from p_actor then private.channel_post_written_as_staff(post) end as staff_post,
      private.actor_has_chapter_staff_role(p_actor, post.chapter_id) is true as is_staff,
      thread.case_id is not null or thread.kind = 'case' as case_thread,
      post.removed_at is not null as removed,
      exists (select 1 from private.chapter_post_reports report where report.post_id = post.id and report.outcome is null) as reported,
      exists (select 1 from private.chapter_post_reports report where report.post_id = post.id and report.outcome is null
        and report.reporter_id = p_actor) as reported_by_me,
      private.can_read_message_source(p_actor, 'channel', null, post.id, null) is true as reads,
      space.visibility in ('chapter', 'staff') or space.created_by = p_actor
        or exists (select 1 from public.chapter_space_members member where member.space_id = space.id and member.user_id = p_actor) as in_channel,
      private.channel_report_reaches(p_actor, thread.id) as reaches
    from public.chapter_thread_posts post
    join public.chapter_threads thread on thread.id = post.thread_id
    join public.chapter_spaces space on space.id = thread.space_id
    join public.chapters chapter on chapter.id = post.chapter_id
    where post.id = p_post_id and p_actor is not null
  )
  select found.id, found.thread_id, found.space_id, found.chapter_id, found.organization_id, found.first_post,
    found.is_author, found.is_staff, found.case_thread, found.removed, found.reported_by_me,
    found.is_author and not found.staff_post and not found.case_thread and not found.removed,
    found.is_staff and not found.is_author and not found.removed and (found.in_channel or (found.reported and found.reaches)),
    found.reads and not found.is_author and not found.removed and not found.reported_by_me,
    not found.is_author and not found.removed and found.reported and found.reaches
  from found
  where found.reads or found.is_author or (found.is_staff and (found.in_channel or (found.reported and found.reaches)))
$function$;

-- The staff who read a report about a post in this thread, except the person who
-- wrote the post.
create function private.channel_post_report_readers(p_thread_id uuid, p_author uuid)
returns setof uuid language sql stable security definer set search_path = '' as $function$
  select distinct held.user_id
  from public.chapter_threads thread
  cross join lateral (
    select roles.user_id from private.effective_chapter_roles roles where roles.chapter_id = thread.chapter_id
    union all
    select grants.user_id from public.organization_role_grants grants
      join public.chapters chapter on chapter.organization_id = grants.organization_id where chapter.id = thread.chapter_id
    union all
    -- Coordinators and Presidents whose group covers the chapter; the reach below decides which.
    select above.user_id from private.organization_group_steward_roots above
      join public.chapters chapter on chapter.organization_id = above.organization_id
      where chapter.id = thread.chapter_id and above.role in ('coordinator', 'vp')
  ) held
  where thread.id = p_thread_id and held.user_id is distinct from p_author
    and private.channel_report_reaches(held.user_id, thread.id)
$function$;

create function private.notify_channel_post_event(p_user_id uuid, p_key text, p_organization_id uuid, p_chapter_id text)
returns void language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if p_user_id is null then
    return;
  end if;
  insert into public.member_notifications (user_id, title, body, kind, copy_key, organization_id, source_chapter_id)
  select p_user_id, copy.title, copy.body, 'messages', copy.key, p_organization_id, p_chapter_id
  from private.notification_copy copy
  left join public.member_profiles profile on profile.id = p_user_id
  where copy.key = p_key and copy.lang in (coalesce(profile.language, 'en'), 'en')
  order by (copy.lang = coalesce(profile.language, 'en')) desc
  limit 1;
  if not found then
    raise exception 'unknown notification copy key: %', p_key;
  end if;
end;
$function$;

-- Closes the open reports of a post and tells each reporter, and nobody else.
create function private.close_channel_post_reports(p_post_id uuid, p_outcome text, p_decided_by uuid, p_organization_id uuid, p_chapter_id text)
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  closed record;
  closed_count integer;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  closed_count := 0;
  for closed in
    update private.chapter_post_reports report
      set outcome = p_outcome, decided_by = p_decided_by, decided_at = pg_catalog.now()
      where report.post_id = p_post_id and report.outcome is null
      returning report.reporter_id
  loop
    closed_count := closed_count + 1;
    perform private.notify_channel_post_event(closed.reporter_id, 'channel.report_' || p_outcome, p_organization_id, p_chapter_id);
  end loop;
  return closed_count;
end;
$function$;

-- The only path that destroys the words of a channel post. The caller has
-- checked the right to do it.
create function private.remove_channel_post_row(p_post_id uuid, p_actor uuid, p_removed_as text, p_reason_code text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  target public.chapter_thread_posts%rowtype;
  org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  select post.* into target from public.chapter_thread_posts post where post.id = p_post_id for update;
  if target.id is null or target.removed_at is not null then
    raise exception 'post already removed' using errcode = 'P0002', hint = 'channel-post-removed';
  end if;
  select chapter.organization_id into org from public.chapters chapter where chapter.id = target.chapter_id;
  insert into private.chapter_post_removals
    (kind, post_id, thread_id, organization_id, chapter_id, removed_by, removed_as, reason_code, reason, text_sha256, text_length, removed_at)
  values ('post', target.id, target.thread_id, org, target.chapter_id, p_actor, p_removed_as, p_reason_code, p_reason,
    pg_catalog.encode(extensions.digest(target.body, 'sha256'), 'hex'), pg_catalog.char_length(target.body), pg_catalog.now());
  -- A poll belongs to its post, and its question and choices are words too. They
  -- go first: private.guard_removed_post_poll keeps them once the post is removed.
  update public.chapter_channel_poll_options choice set label = 'Removed / Eliminado ' || (choice.position + 1)
    from public.chapter_channel_polls poll where poll.id = choice.poll_id and poll.post_id = target.id;
  update public.chapter_channel_polls poll
    set question = 'Poll removed / Encuesta eliminada', closes_at = least(poll.closes_at, pg_catalog.now())
    where poll.post_id = target.id;
  update public.chapter_thread_posts post
    set body = private.removed_channel_post_words('en'), body_es = private.removed_channel_post_words('es'),
      mentioned_user_ids = '{}'::uuid[], regional_notice_user_ids = '{}'::uuid[], removed_at = pg_catalog.now()
    where post.id = target.id;
  perform private.close_channel_post_reports(target.id, 'removed', case when p_removed_as = 'staff' then p_actor end, org, target.chapter_id);
  if org is not null then
    insert into public.organization_audit_ledger
      (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
    values (org, 'privacy', 'message.channel_post_removed', 'delete', p_actor, 'message', target.id::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('chapterId', target.chapter_id, 'sourceKind', 'channel', 'reasonCode', p_reason_code, 'operation', 'redact', 'count', 1));
  end if;
  perform private.broadcast_channel_removal(target.chapter_id, target.thread_id);
end;
$function$;

create function private.remove_channel_thread_title_row(p_thread_id uuid, p_actor uuid, p_removed_as text, p_reason_code text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $function$
declare
  target public.chapter_threads%rowtype;
  org uuid;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  select thread.* into target from public.chapter_threads thread where thread.id = p_thread_id for update;
  if target.id is null or target.title_removed_at is not null then
    raise exception 'title already removed' using errcode = 'P0002', hint = 'channel-title-removed';
  end if;
  select chapter.organization_id into org from public.chapters chapter where chapter.id = target.chapter_id;
  insert into private.chapter_post_removals
    (kind, post_id, thread_id, organization_id, chapter_id, removed_by, removed_as, reason_code, reason, text_sha256, text_length, removed_at)
  values ('title', null, target.id, org, target.chapter_id, p_actor, p_removed_as, p_reason_code, p_reason,
    pg_catalog.encode(extensions.digest(target.title, 'sha256'), 'hex'), pg_catalog.char_length(target.title), pg_catalog.now());
  update public.chapter_threads thread set title = 'Topic removed / Tema eliminado', title_removed_at = pg_catalog.now()
    where thread.id = target.id;
  if org is not null then
    insert into public.organization_audit_ledger
      (organization_id, domain, event_type, action, actor_user_id, entity_type, entity_id, idempotency_key, metadata)
    values (org, 'privacy', 'message.channel_title_removed', 'delete', p_actor, 'message', target.id::text, extensions.gen_random_uuid(),
      pg_catalog.jsonb_build_object('chapterId', target.chapter_id, 'sourceKind', 'channel', 'reasonCode', p_reason_code, 'operation', 'redact', 'count', 1));
  end if;
  perform private.broadcast_channel_removal(target.chapter_id, target.id);
end;
$function$;

-- Tells pages that are open to read a thread again. The live feed of
-- chapter_thread_posts carries new rows only, so this uses the chapter's private
-- broadcast topic, whose rule admits members of the chapter. The id of the
-- thread is all it says: no words, no person, no channel.
create function private.broadcast_channel_removal(p_chapter_id text, p_thread_id uuid)
returns void language plpgsql security definer set search_path = '' as $function$
begin
  perform realtime.send(pg_catalog.jsonb_build_object('threadId', p_thread_id),
    'channel_post_removed', 'chapter-tasks:' || p_chapter_id, true);
exception when others then
  raise warning 'channel removal broadcast failed: % (%)', sqlerrm, sqlstate;
end;
$function$;

-- The reason of a removal, checked for its kind of thread. In a thread that
-- belongs to a case only private information goes, and the reason is one of
-- three: nothing is typed that could repeat it.
create function private.channel_removal_reason(p_case_thread boolean, p_reason_code text, p_reason text)
returns text language plpgsql immutable set search_path = '' as $function$
begin
  if p_case_thread then
    if p_reason_code is null or p_reason_code not in ('address_or_phone', 'health_information', 'another_persons_name') or p_reason is not null then
      raise exception 'only private information is removed from a case conversation' using errcode = '22023', hint = 'channel-case-reason';
    end if;
    return null;
  end if;
  if p_reason_code is distinct from 'staff_removed' then
    raise exception 'unsupported removal reason' using errcode = '22023', hint = 'channel-reason-required';
  end if;
  return private.mi1_qa_removal_reason(p_reason);
end;
$function$;

-- Removes a post. Without a reason: the author, a post they wrote as a member.
-- With one: staff of the channel's chapter, somebody else's post.
create function public.remove_chapter_post(p_post_id uuid, p_reason_code text default null, p_reason text default null, p_with_title boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  caller uuid;
  access record;
  reason text;
  code text;
  capacity text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  if caller is null or private.mfa_satisfied() is not true then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if private.is_shared_demo_persona_user(caller) then
    raise exception 'Practice only' using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  perform 1 from public.chapter_thread_posts post where post.id = p_post_id for update;
  select * into access from private.channel_post_access(caller, p_post_id);
  if access.post_id is null then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if access.removed then
    raise exception 'post already removed' using errcode = 'P0002', hint = 'channel-post-removed';
  end if;
  if access.is_author then
    if access.may_remove_own is not true then
      raise exception 'not permitted' using errcode = '42501',
        hint = case when access.case_thread then 'channel-case-staff-only' else 'channel-staff-post-stays' end;
    end if;
    capacity := 'author'; code := 'author_removed';
  else
    if access.may_remove_as_staff is not true then
      raise exception 'not permitted' using errcode = '42501';
    end if;
    capacity := 'staff'; code := p_reason_code;
    reason := private.channel_removal_reason(access.case_thread, p_reason_code, p_reason);
  end if;
  perform private.message_action_admit();
  if p_with_title and access.first_post and exists (select 1 from public.chapter_threads thread
      where thread.id = access.thread_id and thread.title_removed_at is null and (capacity = 'staff' or thread.created_by = caller)) then
    perform private.remove_channel_thread_title_row(access.thread_id, caller, capacity, code, reason);
  end if;
  perform private.remove_channel_post_row(access.post_id, caller, capacity, code, reason);
  if capacity = 'staff' then
    perform private.notify_channel_post_event(post.author_id, 'channel.post_removed', access.organization_id, access.chapter_id)
      from public.chapter_thread_posts post where post.id = access.post_id;
  end if;
  return (select pg_catalog.jsonb_build_object('removed', true, 'postId', post.id, 'threadId', post.thread_id, 'body', post.body, 'bodyEs', post.body_es,
      'removedAt', post.removed_at, 'title', thread.title, 'titleRemovedAt', thread.title_removed_at)
    from public.chapter_thread_posts post join public.chapter_threads thread on thread.id = post.thread_id where post.id = access.post_id);
end;
$function$;

-- Removes the title of a thread; its posts stay. Staff of the chapter only.
create function public.remove_chapter_thread_title(p_thread_id uuid, p_reason_code text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  caller uuid;
  target record;
  reason text;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  if caller is null or private.mfa_satisfied() is not true then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if private.is_shared_demo_persona_user(caller) then
    raise exception 'Practice only' using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  select thread.id, thread.created_by, thread.chapter_id, thread.case_id is not null or thread.kind = 'case' as case_thread, chapter.organization_id
    into target
    from public.chapter_threads thread
    join public.chapter_spaces space on space.id = thread.space_id
    join public.chapters chapter on chapter.id = thread.chapter_id
    where thread.id = p_thread_id and thread.created_by is distinct from caller
      and private.actor_has_chapter_staff_role(caller, thread.chapter_id)
      and (space.visibility in ('chapter', 'staff') or space.created_by = caller
        or exists (select 1 from public.chapter_space_members member where member.space_id = space.id and member.user_id = caller))
    for update of thread;
  if target.id is null then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  reason := private.channel_removal_reason(target.case_thread, p_reason_code, p_reason);
  perform private.message_action_admit();
  perform private.remove_channel_thread_title_row(target.id, caller, 'staff', p_reason_code, reason);
  perform private.notify_channel_post_event(target.created_by, 'channel.post_removed', target.organization_id, target.chapter_id);
  return (select pg_catalog.jsonb_build_object('removed', true, 'threadId', thread.id, 'title', thread.title, 'titleRemovedAt', thread.title_removed_at)
    from public.chapter_threads thread where thread.id = target.id);
end;
$function$;

-- Reports a post. Everybody who can read it may, except its author.
create function public.report_chapter_post(p_post_id uuid, p_category text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  caller uuid;
  access record;
  author uuid;
  clean text;
  first_report boolean;
  readers uuid[];
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  if caller is null or private.mfa_satisfied() is not true then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if private.is_shared_demo_persona_user(caller) then
    raise exception 'Practice only' using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  select post.author_id into author from public.chapter_thread_posts post where post.id = p_post_id for update;
  select * into access from private.channel_post_access(caller, p_post_id);
  if access.removed then
    raise exception 'post already removed' using errcode = 'P0002', hint = 'channel-post-removed';
  end if;
  if access.reported then
    return pg_catalog.jsonb_build_object('reported', true, 'already', true);
  end if;
  if access.may_report is not true then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if p_category is null or p_category not in ('insult_or_threat', 'private_information', 'something_else') then
    raise exception 'choose what is wrong with the post' using errcode = '22023', hint = 'channel-report-category';
  end if;
  if nullif(pg_catalog.btrim(coalesce(p_note, '')), '') is not null then
    clean := private.mi1_qa_removal_reason(p_note);
  end if;
  if (select pg_catalog.count(*) from private.chapter_post_reports report
      where report.reporter_id = caller and report.created_at > pg_catalog.now() - interval '1 day') >= 20 then
    raise exception 'report limit reached: 20 a day' using errcode = '54000', hint = 'channel-report-limit';
  end if;
  first_report := not exists (select 1 from private.chapter_post_reports report where report.post_id = access.post_id and report.outcome is null);
  insert into private.chapter_post_reports (post_id, reporter_id, category, note) values (access.post_id, caller, p_category, clean);
  readers := array(select reader from private.channel_post_report_readers(access.thread_id, author) reader order by reader);
  -- One notice a post, however many people report it. A staff person who
  -- reported gets it like the others: its absence would give them away.
  if first_report then
    perform private.notify_channel_post_event(reader, 'channel.post_reported', access.organization_id, access.chapter_id)
      from pg_catalog.unnest(readers) reader;
  end if;
  return pg_catalog.jsonb_build_object('reported', true, 'already', false, 'staffReads', pg_catalog.cardinality(readers) > 0);
end;
$function$;

-- The open reports for the caller to decide, in the chapters of the open union
-- where the caller is staff. A post of the caller's own is missing without a
-- word. No reporter, and only the day of a report: a time could name one.
create function public.list_chapter_post_reports()
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  caller uuid;
  org uuid;
begin
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  if caller is null or private.mfa_satisfied() is not true then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.current_mobile_staff_organization();
  return coalesce((select pg_catalog.jsonb_agg(listed.item order by listed.first_day, listed.id) from (
    select post.id, pg_catalog.min(report.day) as first_day,
      pg_catalog.jsonb_build_object('postId', post.id, 'threadId', post.thread_id, 'chapterId', chapter.id, 'chapterName', chapter.name,
        'channelName', space.name, 'channelNameEs', space.name_es, 'threadTitle', thread.title,
        'caseThread', thread.case_id is not null or thread.kind = 'case',
        'authorName', post.author_name, 'authorRole', post.author_role, 'body', post.body, 'bodyEs', post.body_es, 'postedAt', post.created_at,
        'reports', pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('category', report.category, 'note', report.note,
          'day', report.day) order by report.day, report.id)) as item
    from (select filed.id, filed.post_id, filed.category, filed.note,
        private.local_day(private.group_time_zone(org, reported.chapter_id), filed.created_at) as day
      from private.chapter_post_reports filed join public.chapter_thread_posts reported on reported.id = filed.post_id
      where filed.outcome is null) report
    join public.chapter_thread_posts post on post.id = report.post_id and post.author_id is distinct from caller
    join public.chapter_threads thread on thread.id = post.thread_id
    join public.chapter_spaces space on space.id = thread.space_id
    join public.chapters chapter on chapter.id = post.chapter_id and chapter.organization_id = org
    where private.channel_report_reaches(caller, thread.id)
    group by post.id, thread.id, space.id, chapter.id
    order by first_day, post.id limit 200
  ) listed), '[]'::jsonb);
end;
$function$;

-- Staff leave a reported post as it is. Removing it answers the reports too.
create function public.keep_reported_chapter_post(p_post_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare
  caller uuid;
  access record;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  perform private.lock_message_lifecycle();
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  if caller is null or private.mfa_satisfied() is not true then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if private.is_shared_demo_persona_user(caller) then
    raise exception 'Practice only' using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  perform 1 from public.chapter_thread_posts post where post.id = p_post_id for update;
  select * into access from private.channel_post_access(caller, p_post_id);
  if access.may_decide is not true then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  return pg_catalog.jsonb_build_object('kept', true, 'postId', access.post_id,
    'reports', private.close_channel_post_reports(access.post_id, 'kept', caller, access.organization_id, access.chapter_id));
end;
$function$;

-- What the caller may do with each of these posts, for the menu of a post. The
-- reason of a removal goes to the author and to the chapter's staff only.
create function public.get_chapter_post_rights(p_post_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  caller uuid;
begin
  perform private.member_pin_require_full_session();
  caller := (select auth.uid());
  if caller is null or private.mfa_satisfied() is not true then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_post_ids is null or pg_catalog.cardinality(p_post_ids) > 200 then
    raise exception 'ask about at most 200 posts' using errcode = '22023';
  end if;
  return coalesce((select pg_catalog.jsonb_object_agg(access.post_id, pg_catalog.jsonb_build_object(
      'removeOwn', access.may_remove_own, 'removeAsStaff', access.may_remove_as_staff, 'report', access.may_report,
      'reportedByMe', access.reported, 'caseThread', access.case_thread, 'firstPost', access.first_post,
      'removal', case when access.is_author or access.is_staff then (
        select pg_catalog.jsonb_build_object('as', removal.removed_as, 'code', removal.reason_code, 'reason', removal.reason)
        from private.chapter_post_removals removal where removal.post_id = access.post_id) end))
    from (select distinct asked.id from pg_catalog.unnest(p_post_ids) asked(id) where asked.id is not null) wanted
    cross join lateral private.channel_post_access(caller, wanted.id) access), '{}'::jsonb);
end;
$function$;

-- #15863, second step: why a person may not start a thread, reply or put a poll
-- into a channel now. Empty: they may.
create function private.channel_posting_refusal(p_actor uuid, p_space_id uuid)
returns text language sql stable security definer set search_path = '' as $function$
  select case
    when space.archived_at is not null then 'channel-archived'
    when controls.posting_mode = 'read_only' then 'channel-read-only'
    when controls.posting_mode = 'staff_only' and private.actor_has_chapter_staff_role(p_actor, space.chapter_id) is not true then 'channel-staff-only'
  end
  from public.chapter_spaces space
  left join public.chapter_space_controls controls on controls.space_id = space.id
  where space.id = p_space_id
$function$;

create function private.enforce_channel_posting_rule()
returns trigger language plpgsql security definer set search_path = '' as $function$
declare
  target_space uuid;
  topic_status text;
  beside_removed boolean;
  refusal text;
begin
  -- A person's request always carries the role authenticated. Imports and the
  -- demo's seed run as the database itself, some with an author's claims set,
  -- and write the history of channels that are archived today.
  if (select auth.uid()) is null
     or coalesce(pg_catalog.current_setting('role', true), 'none') in ('none', 'postgres', 'supabase_admin') then
    return new;
  end if;
  if tg_table_name = 'chapter_thread_posts' then
    select thread.space_id, thread.status into target_space, topic_status from public.chapter_threads thread
      where thread.id = (pg_catalog.to_jsonb(new) ->> 'thread_id')::uuid;
  else
    target_space := (pg_catalog.to_jsonb(new) ->> 'space_id')::uuid;
  end if;
  -- A poll brings words of its own: none is put beside a post that was removed,
  -- and a closed topic takes one as little as a reply.
  if tg_table_name = 'chapter_channel_polls' then
    select post.removed_at is not null, thread.status into beside_removed, topic_status
      from public.chapter_thread_posts post join public.chapter_threads thread on thread.id = post.thread_id
      where post.id = (pg_catalog.to_jsonb(new) ->> 'post_id')::uuid;
    if beside_removed then
      raise exception 'a removed post takes no poll' using errcode = '42501', hint = 'channel-post-removed';
    end if;
  end if;
  -- The insert rule refuses a reply in a closed topic anyway; here it gets its reason.
  refusal := coalesce(private.channel_posting_refusal((select auth.uid()), target_space),
    case when topic_status <> 'open' then 'channel-topic-closed' end);
  if refusal is not null then
    raise exception 'this channel takes no post from you now' using errcode = '42501', hint = refusal;
  end if;
  return new;
end;
$function$;
create trigger b10_channel_posting_rule before insert on public.chapter_thread_posts
for each row execute function private.enforce_channel_posting_rule();
create trigger b10_channel_posting_rule before insert on public.chapter_threads
for each row execute function private.enforce_channel_posting_rule();
create trigger b10_channel_posting_rule before insert on public.chapter_channel_polls
for each row execute function private.enforce_channel_posting_rule();

-- The rule of each channel, for the page to say before the person types.
create function public.get_chapter_space_posting_rules(p_space_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = '' as $function$
declare
  org uuid;
  whole_union boolean;
begin
  if (select auth.uid()) is null or private.mfa_satisfied() is not true then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  -- Who works in the engagement studio sees the channels of every chapter there,
  -- with their rules (public.get_staff_engagement_snapshot): so here too.
  org := private.engagement_selected_organization();
  whole_union := private.has_organization_role(org, array['steward', 'coordinator', 'advisor', 'admin', 'vp']) is true;
  if p_space_ids is null or pg_catalog.cardinality(p_space_ids) > 200 then
    raise exception 'ask about at most 200 channels' using errcode = '22023';
  end if;
  return coalesce((select pg_catalog.jsonb_object_agg(space.id, pg_catalog.jsonb_build_object(
      'mode', coalesce(controls.posting_mode, 'members'), 'refusal', private.channel_posting_refusal((select auth.uid()), space.id),
      'maySet', private.actor_has_chapter_staff_role((select auth.uid()), space.chapter_id) is true,
      -- Why a title went: for the person who started the topic, and for staff.
      'removedTitles', case when private.can_read_chapter_space(space) then coalesce((select pg_catalog.jsonb_object_agg(thread.id, pg_catalog.jsonb_build_object('code', removal.reason_code, 'reason', removal.reason))
        from public.chapter_threads thread
        join private.chapter_post_removals removal on removal.thread_id = thread.id and removal.kind = 'title'
        where thread.space_id = space.id and (thread.created_by = (select auth.uid())
          or private.actor_has_chapter_staff_role((select auth.uid()), space.chapter_id) is true)), '{}'::jsonb) else '{}'::jsonb end))
    from public.chapter_spaces space
    left join public.chapter_space_controls controls on controls.space_id = space.id
    where space.id = any(p_space_ids) and (private.can_read_chapter_space(space)
      or (whole_union and private.mi1_w2_same_org_chapter(org, space.chapter_id)))), '{}'::jsonb);
end;
$function$;

-- A removed title stays removed: the person who started the thread, and staff,
-- could otherwise write the same words again.
create function private.guard_removed_thread_title()
returns trigger language plpgsql set search_path = '' as $function$
begin
  if old.title_removed_at is not null
     and (new.title is distinct from old.title or new.title_removed_at is distinct from old.title_removed_at) then
    raise exception 'a removed title stays removed' using errcode = '42501', hint = 'channel-title-removed';
  end if;
  -- A removal is no news: the topic keeps its place in the list. The trigger's
  -- name sorts behind chapter_threads_touch_updated_at, which sets the time.
  if old.title_removed_at is null and new.title_removed_at is not null then
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$function$;
create trigger chapter_threads_z_removed_title before update on public.chapter_threads
for each row execute function private.guard_removed_thread_title();

-- The poll of a removed post stays removed and closed: staff may change a poll's
-- question and its end, and could otherwise put the words back. The database's
-- own writes (the demo's seed moves the end of its polls) leave it as it is.
create function private.guard_removed_post_poll()
returns trigger language plpgsql security definer set search_path = '' as $function$
begin
  if (new.question is distinct from old.question or new.closes_at is distinct from old.closes_at)
     and exists (select 1 from public.chapter_thread_posts post where post.id = old.post_id and post.removed_at is not null) then
    if coalesce(pg_catalog.current_setting('role', true), 'none') not in ('none', 'postgres', 'supabase_admin') then
      raise exception 'the poll of a removed post stays removed' using errcode = '42501', hint = 'channel-post-removed';
    end if;
    new.question := old.question;
    new.closes_at := old.closes_at;
  end if;
  return new;
end;
$function$;
create trigger chapter_channel_polls_guard_removed before update on public.chapter_channel_polls
for each row execute function private.guard_removed_post_poll();

revoke all on function private.removed_channel_post_words(text) from public, anon, authenticated, service_role;
revoke all on function private.channel_post_written_as_staff(public.chapter_thread_posts) from public, anon, authenticated, service_role;
revoke all on function private.channel_report_reaches(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.channel_post_access(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.channel_post_report_readers(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.notify_channel_post_event(uuid, text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.close_channel_post_reports(uuid, text, uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.remove_channel_post_row(uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
revoke all on function private.remove_channel_thread_title_row(uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
revoke all on function private.broadcast_channel_removal(text, uuid) from public, anon, authenticated, service_role;
revoke all on function private.channel_removal_reason(boolean, text, text) from public, anon, authenticated, service_role;
revoke all on function private.channel_posting_refusal(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.enforce_channel_posting_rule() from public, anon, authenticated, service_role;
revoke all on function private.guard_removed_thread_title() from public, anon, authenticated, service_role;
revoke all on function private.guard_removed_post_poll() from public, anon, authenticated, service_role;
revoke all on function public.remove_chapter_post(uuid, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.remove_chapter_thread_title(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.report_chapter_post(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.list_chapter_post_reports() from public, anon, authenticated, service_role;
revoke all on function public.keep_reported_chapter_post(uuid) from public, anon, authenticated, service_role;
revoke all on function public.get_chapter_post_rights(uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.get_chapter_space_posting_rules(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.remove_chapter_post(uuid, text, text, boolean) to authenticated;
grant execute on function public.remove_chapter_thread_title(uuid, text, text) to authenticated;
grant execute on function public.report_chapter_post(uuid, text, text) to authenticated;
grant execute on function public.list_chapter_post_reports() to authenticated;
grant execute on function public.keep_reported_chapter_post(uuid) to authenticated;
grant execute on function public.get_chapter_post_rights(uuid[]) to authenticated;
grant execute on function public.get_chapter_space_posting_rules(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION private.guard_chapter_post_body_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if private.chapter_post_edit_contract_active() then
    return new;
  end if;
  -- #15919: the one permitted change is a removal. The words become one fixed
  -- sentence in both languages, removed_at is set once, and nothing is put back.
  if old.removed_at is null and new.removed_at is not null
     and new.body = private.removed_channel_post_words('en') and new.body_es = private.removed_channel_post_words('es')
     and new.edited_at is not distinct from old.edited_at and new.deleted_at is not distinct from old.deleted_at then
    return new;
  end if;
  if new.removed_at is distinct from old.removed_at then
    raise exception 'chapter post body mutation is not permitted' using errcode = '42501';
  end if;
  -- SCOPE: the post's content and tombstone columns (body, body_es,
  -- edited_at, deleted_at). Identity columns are deliberately not compared:
  -- author_id, parent_post_id and chapter_id carry referential actions that
  -- PostgreSQL performs as row-trigger-firing UPDATEs (account deletion, the
  -- deletion of a post with replies, a change of chapter id), and
  -- private.stamp_product_identity plus the revoked UPDATE grant keep them
  -- immutable.
  if new.body is distinct from old.body
     or new.body_es is distinct from old.body_es
     or new.edited_at is distinct from old.edited_at
     or new.deleted_at is distinct from old.deleted_at then
    raise exception 'chapter post body mutation is not permitted'
      using errcode = '42501';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION private.bump_chapter_thread_on_post()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  -- #15919: a removal is no news: the thread keeps its place in the list.
  if tg_op = 'UPDATE' and new.removed_at is distinct from old.removed_at then
    return new;
  end if;
  update public.chapter_threads
  set updated_at = pg_catalog.now()
  where id = new.thread_id;
  return new;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.stamp_channel_post_author()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- BEFORE-trigger name ordering runs this ahead of stamp_product_identity,
  -- so author_id may still be unset here; resolve the author the same way it
  -- will be stamped.
  post_author uuid := coalesce(new.author_id, (select auth.uid()));
  display_name text;
  display_initials text;
  display_role text;
begin
  if tg_op = 'UPDATE' then
    -- Author identity is immutable once written, with one exception: deleting
    -- the author's account empties author_id, and the name goes with it
    -- (#15592). Nothing else may empty it (private.stamp_product_identity).
    new.author_name := old.author_name;
    new.author_initials := old.author_initials;
    new.author_role := old.author_role;
    new.written_as_staff := old.written_as_staff;
    if pg_catalog.pg_trigger_depth() > 1 and old.author_id is not null and new.author_id is null
       and not exists (select 1 from auth.users u where u.id = old.author_id) then
      new.author_name := 'Deleted account';
      new.author_initials := '';
    end if;
    return new;
  end if;

  select p.full_name, p.initials into display_name, display_initials
  from public.member_profiles p
  where p.id = post_author;

  select case
      when exists (
        select 1 from public.member_roles r
        where r.user_id = post_author and r.role = 'vp'
      ) then 'president'
      when exists (
        select 1 from public.member_roles r
        where r.user_id = post_author and r.role = 'steward'
      ) then 'steward'
    end into display_role;

  new.author_name := coalesce(display_name, 'Chapter member');
  new.author_initials := coalesce(display_initials, '·');
  new.author_role := display_role;
  -- #15919: a staff role of the channel's own chapter, held now. What was
  -- written in one stays as the union's record; a later change of role changes
  -- nothing about it.
  new.written_as_staff := private.actor_has_chapter_staff_role(post_author,
    (select t.chapter_id from public.chapter_threads t where t.id = new.thread_id)) is true;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION private.demo_seed_case_graph_digest(p_case_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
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
    select 'private.chapter_post_removals' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_post_removals x
      where x.thread_id in (select id from threads)
    union all
    select 'private.chapter_post_reports' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_post_reports x
      where x.post_id in (select id from posts)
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
    select 'private.case_filing_states' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_filing_states x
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
    union all
    select 'public.member_evidence_log_entries' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'private.chapter_workplace_issues' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.case_settlements' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from private.case_settlements x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_requests' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_information_requests x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_request_files' as tbl, pg_catalog.md5(coalesce(pg_catalog.string_agg(
      pg_catalog.to_jsonb(x)::text, '|' order by pg_catalog.to_jsonb(x)::text), '')) as part
      from public.casework_information_request_files x
      where x.case_id = p_case_id
  )
  select pg_catalog.md5(pg_catalog.string_agg(tbl || ':' || part, ',' order by tbl)) from parts
$function$;

CREATE OR REPLACE FUNCTION private.demo_seed_case_activity(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  evidence_entries as (select e.id from public.member_evidence_log_entries e where e.attached_case_id = p_case_id),
  evidence_files as (select f.id from public.member_evidence_log_files f where f.entry_id in (select id from evidence_entries)),
  workplace_issues as (select w.id from private.chapter_workplace_issues w where w.case_id = p_case_id),
  -- The seed's own file rows: the exact row each receipt's begin inserted
  -- (id, creation time and object name), never just a reused id.
  seed_files as (select r.file_id as id, r.row_created_at, r.object_name, r.uploaded_by
    from private.demo_seed_case_files r where r.case_id = p_case_id),
  other_files as (select f.id from public.member_case_files f where f.case_id = p_case_id
    and not exists (select 1 from seed_files s where s.id = f.id and s.row_created_at = f.created_at
      and s.object_name = f.object_name and s.uploaded_by = f.uploaded_by)),
  parts as (
    select 'versions:' || v.record_table as tbl, max(v.at) as at from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
      group by v.record_table
    union all
    select 'versions:other', max(v.at) from private.casework_record_versions v
      where v.case_id = p_case_id and v.actor is not null
        and v.record_table not in ('member_cases','casework_access_grants','casework_alerts','casework_alert_acknowledgements',
        'casework_audit_events','casework_checklists','casework_checklist_items','casework_deadlines',
        'casework_deadline_extensions','casework_entity_links','casework_intake_drafts','casework_management_entries',
        'casework_management_addenda','casework_reminders','casework_retaliation_reports','casework_retaliation_pattern_reports',
        'casework_step_transitions','casework_strength_analyses')
    union all
    select 'public.casework_retaliation_flags', max(greatest(x.created_at, x.updated_at, x.reviewed_at))
      from public.casework_retaliation_flags x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_updates', max(x.created_at)
      from public.member_case_updates x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_contacts', max(x.created_at)
      from public.member_case_contacts x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_outcomes', max(greatest(x.recorded_at, x.updated_at))
      from public.member_case_outcomes x
      where x.case_id = p_case_id
    union all
    select 'public.coordinator_case_audit', max(x.created_at)
      from public.coordinator_case_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_assignment_audit', max(x.created_at)
      from public.member_case_assignment_audit x
      where x.case_id = p_case_id
    union all
    select 'public.member_admin_audit:case-switches', max(x.created_at)
      from public.member_admin_audit x
      where x.action in ('case_row_topic_updated', 'grievance_identity_visibility_updated')
        and x.detail ->> 'caseId' = p_case_id::text
    union all
    select 'public.member_vp_case_reviews', max(x.reviewed_at)
      from public.member_vp_case_reviews x
      where x.case_id = p_case_id
    union all
    select 'public.member_intake_reports', max(greatest(x.created_at, x.updated_at))
      from public.member_intake_reports x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.steward_email_intakes', max(greatest(x.created_at, x.reviewed_at))
      from public.steward_email_intakes x
      where x.routed_case_id = p_case_id
    union all
    select 'public.chapter_contact_log', max(greatest(x.created_at, x.updated_at, x.archived_at))
      from public.chapter_contact_log x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_contact_log_versions', max(x.changed_at)
      from public.chapter_contact_log_versions x
      where x.case_id = p_case_id or x.contact_id in (select id from contacts)
    union all
    select 'public.member_forms', max(greatest(x.created_at, x.updated_at, x.submitted_at, x.reviewed_at, x.filer_signed_at, x.artifact_approved_at))
      from public.member_forms x
      where x.case_id = p_case_id
    union all
    select 'public.member_form_cosigners', max(greatest(x.invited_at, x.responded_at, x.signed_at))
      from public.member_form_cosigners x
      where x.form_id in (select id from forms)
    union all
    select 'public.member_form_files', max(greatest(x.created_at, x.confirmed_at, x.deletion_requested_at))
      from public.member_form_files x
      where x.form_id in (select id from forms)
    union all
    select 'private.member_form_signatures', max(greatest(x.created_at, x.consented_at))
      from private.member_form_signatures x
      where x.form_id in (select id from forms) or x.cosigner_id in (select id from cosigners)
    union all
    select 'public.chapter_threads', max(greatest(x.created_at, x.updated_at, x.resolved_at))
      from public.chapter_threads x
      where x.case_id = p_case_id
    union all
    select 'public.chapter_thread_posts', max(greatest(x.created_at, x.edited_at, x.deleted_at))
      from public.chapter_thread_posts x
      where x.thread_id in (select id from threads)
    union all
    select 'public.member_message_reactions', max(x.created_at)
      from public.member_message_reactions x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_saved_messages', max(x.saved_at)
      from public.member_saved_messages x
      where x.channel_post_id in (select id from posts)
    union all
    select 'public.member_message_reminders', max(greatest(x.created_at, x.delivered_at))
      from public.member_message_reminders x
      where x.channel_post_id in (select id from posts)
    union all
    select 'private.channel_here_reminder_deliveries', max(x.delivered_at)
      from private.channel_here_reminder_deliveries x
      where x.reminder_id in (select id from reminders)
    union all
    select 'private.chapter_post_removals', max(x.removed_at)
      from private.chapter_post_removals x
      where x.thread_id in (select id from threads)
    union all
    select 'private.chapter_post_reports', max(greatest(x.created_at, x.decided_at))
      from private.chapter_post_reports x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_polls', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_polls x
      where x.post_id in (select id from posts)
    union all
    select 'public.chapter_channel_poll_options', max(x.created_at)
      from public.chapter_channel_poll_options x
      where x.poll_id in (select id from polls)
    union all
    select 'public.chapter_channel_poll_votes', max(greatest(x.created_at, x.updated_at))
      from public.chapter_channel_poll_votes x
      where x.poll_id in (select id from polls)
    union all
    select 'public.member_notifications', max(greatest(x.created_at, x.read_at))
      from public.member_notifications x
      where x.message_reminder_id in (select id from reminders)
    union all
    select 'public.member_notification_deliveries', max(greatest(x.created_at, x.updated_at, x.sent_at))
      from public.member_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'private.member_notification_push_target_receipts', max(x.delivered_at)
      from private.member_notification_push_target_receipts x
      where x.delivery_id in (select id from deliveries)
    union all
    select 'public.dues_notification_deliveries', max(greatest(x.created_at, x.updated_at))
      from public.dues_notification_deliveries x
      where x.notification_id in (select id from notices)
    union all
    select 'public.organization_automation_effects', max(greatest(x.created_at, x.rolled_back_at))
      from public.organization_automation_effects x
      where x.notification_id in (select id from notices)
    union all
    select 'public.chapter_records', max(greatest(x.created_at, x.updated_at, x.archived_at, x.published_at, x.pinned_at))
      from public.chapter_records x
      where x.case_id = p_case_id or x.thread_id in (select id from threads)
    union all
    select 'public.chapter_record_versions', max(x.created_at)
      from public.chapter_record_versions x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_attendance', max(x.recorded_at)
      from public.meeting_attendance x
      where x.record_id in (select id from records)
    union all
    select 'public.meeting_minutes_dispatches', max(greatest(x.created_at, x.delivered_at))
      from public.meeting_minutes_dispatches x
      where x.record_id in (select id from records)
    union all
    select 'private.meeting_minutes_event_notices', max(greatest(x.created_at, x.updated_at, x.processed_at))
      from private.meeting_minutes_event_notices x
      where x.record_id in (select id from records)
    union all
    select 'private.chapter_connection_source_tags', max(greatest(x.created_at, x.updated_at))
      from private.chapter_connection_source_tags x
      where x.case_id = p_case_id
    union all
    select 'private.steward_private_reminders', max(greatest(x.created_at, x.updated_at, x.attached_at))
      from private.steward_private_reminders x
      where x.case_id = p_case_id
    union all
    select 'private.case_filing_states', max(x.updated_at)
      from private.case_filing_states x
      where x.case_id = p_case_id
    union all
    select 'public.member_case_files', max(greatest(x.created_at, x.confirmed_at, x.cleanup_requested_at, x.removal_requested_at))
      from public.member_case_files x
      where x.id in (select id from other_files)
    union all
    select 'public.sensitive_case_chunks', max(x.expires_at - interval '1 hour')
      from public.sensitive_case_chunks x
      where x.file_id in (select id from other_files)
    union all
    select 'public.member_evidence_log_entries', max(greatest(x.created_at, x.updated_at, x.attached_at))
      from public.member_evidence_log_entries x
      where x.id in (select id from evidence_entries)
    union all
    select 'public.member_evidence_log_files', max(greatest(x.created_at, x.confirmed_at, x.cleanup_requested_at, x.removal_requested_at))
      from public.member_evidence_log_files x
      where x.id in (select id from evidence_files)
    union all
    select 'public.sensitive_evidence_log_chunks', max(x.expires_at - interval '1 hour')
      from public.sensitive_evidence_log_chunks x
      where x.file_id in (select id from evidence_files)
    union all
    select 'public.casework_audit_events:actor', max(x.created_at) from public.casework_audit_events x
      where x.case_id = p_case_id and x.actor_user_id is not null
    union all
    select 'public.casework_entity_links:target', max(x.created_at) from public.casework_entity_links x where x.target_case_id = p_case_id
    union all
    select 'public.member_case_files:seed-file-removed', max(greatest(x.removal_requested_at, x.cleanup_requested_at)) from public.member_case_files x
      join private.demo_seed_case_files r on r.file_id = x.id and r.row_created_at = x.created_at
        and r.object_name = x.object_name and r.uploaded_by = x.uploaded_by
        and r.removal_id is null and r.closed_at is null where x.case_id = p_case_id
    union all
    select 'private.learning_action_journal:case', max(x.created_at) from private.learning_action_journal x
      where x.target_table = 'public.member_cases' and x.target_id = p_case_id::text and x.actor_user_id is not null
    union all
    select 'private.demo_seed_case_transient_activity', x.changed_at
      from private.demo_seed_case_transient_activity x where x.case_id = p_case_id
    union all
    select 'private.chapter_workplace_issues', max(greatest(x.created_at, x.updated_at, x.closed_at))
      from private.chapter_workplace_issues x
      where x.id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_members', max(x.added_at)
      from private.chapter_workplace_issue_members x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.chapter_workplace_issue_events', max(x.at)
      from private.chapter_workplace_issue_events x
      where x.issue_id in (select id from workplace_issues)
    union all
    select 'private.case_settlements', max(greatest(x.created_at, x.updated_at))
      from private.case_settlements x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_requests', max(greatest(x.created_at, x.updated_at))
      from public.casework_information_requests x
      where x.case_id = p_case_id
    union all
    select 'public.casework_information_request_files', max(x.linked_at)
      from public.casework_information_request_files x
      where x.case_id = p_case_id
  )
  select coalesce(pg_catalog.jsonb_object_agg(tbl, at order by tbl) filter (where at is not null), '{}'::jsonb) from parts
$function$;

create or replace function public.set_chapter_space_controls(p_space_id uuid, p_posting_mode text, p_slow_mode_seconds integer, p_approvals_required boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  org uuid := private.engagement_selected_organization();
  space public.chapter_spaces%rowtype;
begin
  perform private.engagement_require_staff(org);
  select * into space from public.chapter_spaces where id = p_space_id;
  if not found or not private.mi1_w2_same_org_chapter(org, space.chapter_id) then
    raise exception 'not found' using errcode = 'P0002';
  end if;
  -- #15863: the choice is enforced now, so it takes the right that editing the
  -- channel takes: a staff role of the channel's own chapter.
  if private.actor_has_chapter_staff_role((select auth.uid()), space.chapter_id) is not true then
    raise exception 'not authorized' using errcode = '42501', hint = 'channel-other-chapter';
  end if;
  if private.is_shared_demo_persona_user((select auth.uid())) then
    raise exception 'Practice only' using errcode = '42501', hint = 'shared-demo-practice-only';
  end if;
  if p_posting_mode not in ('members', 'staff_only', 'read_only')
     or p_slow_mode_seconds not between 0 and 86400 then
    raise exception 'invalid channel controls' using errcode = '22023';
  end if;
  insert into public.chapter_space_controls (
    organization_id, space_id, posting_mode, slow_mode_seconds, approvals_required, updated_by
  ) values (org, space.id, p_posting_mode, p_slow_mode_seconds, coalesce(p_approvals_required, false), (select auth.uid()))
  on conflict (space_id) do update
    set posting_mode = excluded.posting_mode,
        slow_mode_seconds = excluded.slow_mode_seconds,
        approvals_required = excluded.approvals_required,
        updated_by = excluded.updated_by,
        updated_at = pg_catalog.now();
  perform private.mi1_w2_write_audit(org, 'chapter_space_controls_updated', pg_catalog.jsonb_build_object(
    'organizationId', org,
    'spaceId', space.id,
    'userId', (select auth.uid()),
    'postingMode', p_posting_mode,
    'slowModeSeconds', p_slow_mode_seconds,
    'approvalsRequired', coalesce(p_approvals_required, false)
  ));
  return pg_catalog.jsonb_build_object(
    'spaceId', space.id, 'postingMode', p_posting_mode,
    'slowModeSeconds', p_slow_mode_seconds,
    'approvalsRequired', coalesce(p_approvals_required, false)
  );
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.mark_repeated_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  sent_key bytea;
  first_answer jsonb;
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  sent_key := private.repeated_write_key('/' || tg_table_name, pg_catalog.to_jsonb(new) - array['id', 'created_at', 'updated_at']);
  first_answer := private.kept_write_answer(sent_key);
  -- As above: a post or report that is gone again does not count.
  if tg_table_name = 'chapter_thread_posts' then
    if not exists (select 1 from public.chapter_thread_posts p where p.id = (first_answer ->> 'id')::uuid and p.deleted_at is null and p.removed_at is null) then
      first_answer := null;
    end if;
  elsif not exists (select 1 from public.member_intake_reports r where r.id = (first_answer ->> 'id')::uuid) then
    first_answer := null;
  end if;
  if first_answer is null then
    perform private.keep_write_answer(sent_key, pg_catalog.jsonb_build_object('id', new.id, 'createdAt', new.created_at));
  else
    new.created_at := (first_answer ->> 'createdAt')::timestamptz;
  end if;
  perform pg_catalog.set_config('union_ground.repeated_insert', case when first_answer is null then '' else new.id::text end, true);
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_member_message_replies(p_source_kind text, p_parent_id uuid, p_target_id uuid, p_after_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();

declare caller uuid := (select auth.uid()); parent jsonb; page jsonb; total bigint; target uuid;
begin
  perform private.lock_case_graph_read();
  if caller is null or private.mfa_satisfied() is not true
     or p_source_kind is null or p_source_kind not in ('private', 'channel')
     or p_target_id is null or p_limit is null or p_limit not between 1 and 100
     or (p_after_at is null) is distinct from (p_after_id is null)
     or private.can_read_message_source(caller, p_source_kind,
       case when p_source_kind = 'private' then p_parent_id end,
       case when p_source_kind = 'channel' then p_parent_id end, null) is not true then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  if p_source_kind = 'private' then
    select m.conversation_id into target from public.member_messages m where m.id = p_parent_id and m.learning_removal_held_at is null;
  else
    select t.space_id into target from public.chapter_thread_posts p
      join public.chapter_threads t on t.id = p.thread_id where p.id = p_parent_id;
  end if;
  if target is distinct from p_target_id then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  if p_source_kind = 'private' then
    select pg_catalog.jsonb_build_object('id', m.id, 'body', m.body, 'created_at', m.created_at,
      'author_name', m.sender_name, 'parent_id', m.parent_message_id, 'edited_at', m.edited_at,
      'redacted_at', m.redacted_at, 'redaction_reason', m.redaction_reason)
      into parent from public.member_messages m where m.id = p_parent_id and m.learning_removal_held_at is null;
    select coalesce(pg_catalog.jsonb_agg(row.value order by row.created_at, row.id), '[]'::jsonb) into page from (
      select m.id, m.created_at, pg_catalog.jsonb_build_object('id', m.id, 'body', m.body,
        'created_at', m.created_at, 'author_name', m.sender_name, 'parent_id', m.parent_message_id,
        'edited_at', m.edited_at, 'redacted_at', m.redacted_at, 'redaction_reason', m.redaction_reason) value
      from public.member_messages m where m.parent_message_id = p_parent_id and m.conversation_id = target and m.learning_removal_held_at is null
        and (p_after_at is null or (m.created_at, m.id) > (p_after_at, p_after_id))
      order by m.created_at, m.id limit p_limit + 1
    ) row;
  else
    select pg_catalog.jsonb_build_object('id', p.id, 'body', p.body, 'created_at', p.created_at,
      'author_name', p.author_name, 'parent_id', p.parent_post_id, 'removed_at', p.removed_at)
      into parent from public.chapter_thread_posts p where p.id = p_parent_id;
    select coalesce(pg_catalog.jsonb_agg(row.value order by row.created_at, row.id), '[]'::jsonb) into page from (
      select p.id, p.created_at, pg_catalog.jsonb_build_object('id', p.id, 'body', p.body,
        'created_at', p.created_at, 'author_name', p.author_name, 'parent_id', p.parent_post_id, 'removed_at', p.removed_at) value
      from public.chapter_thread_posts p join public.chapter_thread_posts root on root.id = p_parent_id
      where p.parent_post_id = root.id and p.thread_id = root.thread_id and p.deleted_at is null
        and (p_after_at is null or (p.created_at, p.id) > (p_after_at, p_after_id))
      order by p.created_at, p.id limit p_limit + 1
    ) row;
  end if;
  total := (public.get_member_message_reply_counts(p_source_kind, array[p_parent_id])->>p_parent_id::text)::bigint;
  return pg_catalog.jsonb_build_object('parent', parent, 'replies',
    case when pg_catalog.jsonb_array_length(page) > p_limit then page - p_limit else page end,
    'count', total, 'hasMore', pg_catalog.jsonb_array_length(page) > p_limit);
end;

end;
$function$;

-- The deletion of an account passes these triggers: their text is reviewed here.
delete from private.account_lifecycle_trigger_review reviewed
where reviewed.kind = 'function' and reviewed.object_name in ('guard_chapter_post_body_mutation()', 'bump_chapter_thread_on_post()', 'stamp_channel_post_author()', 'mark_repeated_insert()',
    'demo_seed_case_graph_digest(p_case_id uuid)', 'demo_seed_case_activity(p_case_id uuid)');
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where not exists (select 1 from private.account_lifecycle_trigger_review reviewed
  where reviewed.kind = surface.kind and reviewed.schema_name = surface.schema_name and reviewed.table_name = surface.table_name and reviewed.object_name = surface.object_name)
  and (surface.object_name in ('guard_chapter_post_body_mutation()', 'bump_chapter_thread_on_post()', 'stamp_channel_post_author()', 'mark_repeated_insert()',
      'demo_seed_case_graph_digest(p_case_id uuid)', 'demo_seed_case_activity(p_case_id uuid)',
      'b10_channel_posting_rule', 'chapter_threads_z_removed_title', 'enforce_channel_posting_rule()', 'guard_removed_thread_title()', 'chapter_channel_polls_guard_removed', 'guard_removed_post_poll()',
      'channel_posting_refusal(p_actor uuid, p_space_id uuid)', 'removed_channel_post_words(p_lang text)', 'actor_has_chapter_staff_role(p_actor uuid, p_chapter text)')
    or surface.table_name in ('chapter_post_removals', 'chapter_post_reports'));

commit;
