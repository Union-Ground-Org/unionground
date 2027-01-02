-- Goes after 20261221067253 (#16428), which adds author_id to get_member_message_replies.
--
-- #16465 (UX-UNIONGROUND-BLOCKED-PERSONS-CHANNEL-POSTS-STILL-SHOW-20261224).
-- A member who blocked somebody (private.member_peer_blocks, #9189) no longer
-- sees that person's posts, replies and mentions in chapter channels. In a
-- channel the post keeps its place as one quiet line that the person can open;
-- notices, counts, unread marks and lists leave it out. Unblocking brings
-- everything back at once, because nothing is stored per post.
--
-- One rule, private.channel_post_hidden_for(viewer, post): the viewer blocked
-- the author, and the post is not official. A post is official when its author
-- held an office in the channel's chapter when it was written: Steward,
-- President, Secretary-Treasurer or another officer with a title, Admin,
-- Grievance coordinator, Advisor, or a Regional rep, Grievance coordinator or
-- President whose group covers the chapter. A member must not miss an official notice. The office is written on the post
-- when it is saved, so it stays visible after the office ends. A post from
-- before this file has no office mark; it stays visible when it was written as
-- staff (written_as_staff, 20261221067225), carries the Steward or President
-- label, or while its author holds such an office today.
--
-- The blocked person is never told: no answer to anybody but the person who
-- blocked changes, and nothing here says that a block exists.
--
-- Locks: an empty column and one trigger need public.chapter_thread_posts alone
-- (access exclusive) from that statement to the commit. No row is rewritten or
-- read. It waits at most 3 seconds for the table and then gives up unchanged.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessor$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('private.my_reply_thread_rows(uuid)', '595df3d876f045a1e380fc75855aea13'),
    ('private.produce_channel_post_alerts(uuid)', 'ff49174481ceb673cc7f16624c5399e5'),
    ('public.get_member_message_replies(text,uuid,uuid,timestamp with time zone,uuid,integer)', '91e07c3138546b6fd2ea20d1c2825b59'),
    ('public.get_member_message_reply_counts(text,uuid[])', '717f94f3ae75d17c72cc9bae4fa0e1f6'),
    ('public.list_member_later(text,timestamp with time zone,uuid,integer)', 'd591ff79306df77e706ca73520272df0'),
    ('public.mark_chapter_space_unread(uuid)', 'e062735cda7a5587e8d363c43e634609'),
    ('public.mark_chapter_space_unread_top_level(uuid)', '244cbe9d59e23ed8330365ee0e698778'),
    ('public.search_my_channel_mentions(text,integer)', '1850f00fd2d0182d650f497fb4655e15'),
    ('public.set_peer_conversation_block(uuid,boolean)', '167fc40ceeea97f71f1f77fb598f01c0')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'unreviewed predecessor: %', changed using errcode = '55000';
  end if;
end;
$predecessor$;

-- Whether the person holds an office in the chapter today. Unlike
-- private.actor_has_chapter_staff_role this gives no right to anything, so it
-- does not ask for a second factor, and it counts officers with a title and the
-- Regional rep.
create function private.holds_chapter_office(p_user uuid, p_chapter text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_user is not null and exists (
    select 1
    from public.chapters chapter
    where chapter.id = p_chapter
      and case when chapter.organization_id is null then
        exists (select 1 from public.member_roles held
          where held.user_id = p_user and held.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
            and (held.chapter_id is null or held.chapter_id = chapter.id))
      else
        exists (select 1 from public.organization_memberships member
          where member.organization_id = chapter.organization_id and member.user_id = p_user and member.status = 'active')
        and (
          exists (select 1 from public.organization_role_grants held
            where held.organization_id = chapter.organization_id and held.user_id = p_user
              and held.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp'))
          or exists (select 1 from public.member_chapter_memberships own
            where own.chapter_id = chapter.id and own.user_id = p_user and own.status = 'active'
              and (own.display_title is not null
                or exists (select 1 from private.effective_chapter_roles held
                  where held.user_id = p_user and held.chapter_id = chapter.id
                    and held.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp', 'treasurer'))))
          -- A Coordinator's or President's group assignment covers the chapters below it, by
          -- the same rule as in private.actor_has_chapter_staff_role (20261221034000).
          or exists (select 1 from private.organization_group_steward_roots held
            where held.user_id = p_user and held.organization_id = chapter.organization_id and held.role in ('coordinator', 'vp')
              and private.group_anchor_covers(p_user, held.role, chapter.id, null))
          or private.regional_rep_covers_chapter(p_user, chapter.organization_id, chapter.id))
      end)
$function$;
revoke all on function private.holds_chapter_office(uuid, text) from public, anon, authenticated, service_role;
comment on function private.holds_chapter_office(uuid, text) is
  '#16465: the person is a Steward, President, Secretary-Treasurer or other titled officer, Admin, Grievance coordinator or Advisor of the chapter today, a Grievance coordinator or President whose group assignment covers it, or a Regional rep who covers it. Used only to tell an official channel post; it grants nothing.';

-- Writes the office on a new post, and keeps a later write from changing it.
create function private.stamp_channel_post_office()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'UPDATE' then
    new.written_in_office := old.written_in_office;
    return new;
  end if;
  new.written_in_office := private.holds_chapter_office(
    coalesce(new.author_id, (select auth.uid())),
    (select thread.chapter_id from public.chapter_threads thread where thread.id = new.thread_id));
  return new;
end;
$function$;
revoke all on function private.stamp_channel_post_office() from public, anon, authenticated, service_role;
-- The people this person blocked. Never the other direction.
create function private.blocked_channel_authors(p_viewer uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.array_agg(block.blocked_id order by block.blocked_id), '{}'::uuid[])
  from private.member_peer_blocks block
  where block.blocker_id = p_viewer
$function$;
revoke all on function private.blocked_channel_authors(uuid) from public, anon, authenticated, service_role;

-- What the apps need to apply the rule to posts they read themselves: the ids
-- of the people the caller blocked, and which of those hold an office in the
-- chapter the caller has open (for posts without a mark). No name, no number of
-- anybody else's blocks, and never who blocked the caller.
create function public.get_my_channel_blocks()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  blocked uuid[];
  chapter_id text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  blocked := private.blocked_channel_authors(caller);
  chapter_id := private.current_member_chapter();
  return pg_catalog.jsonb_build_object(
    'chapterId', chapter_id,
    'people', pg_catalog.to_jsonb(blocked),
    'official', coalesce((
      select pg_catalog.jsonb_agg(person.id order by person.id)
      from pg_catalog.unnest(blocked) person(id)
      where private.holds_chapter_office(person.id, chapter_id)
    ), '[]'::jsonb));
end;
$function$;
revoke all on function public.get_my_channel_blocks() from public, anon, authenticated, service_role;
grant execute on function public.get_my_channel_blocks() to authenticated;
comment on function public.get_my_channel_blocks() is
  '#16465: ids of the people the caller blocked, and those of them who hold an office in the open chapter. Only about the caller''s own blocks.';

create or replace function private.produce_channel_post_alerts(p_post_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
as $function$
declare
  post record;
  mentions_on boolean;
  here_on boolean;
  keywords_on boolean;
  levels_on boolean;
  here_live boolean;
  author_label text;
  candidate record;
  delivered integer;
  regional_id uuid;
  regional_title text;
  regional_body text;
  regional_key text;
  hidden_from uuid[];
  notice_id uuid;
  nameless_title text;
begin
  -- Notices are case-graph writes (member_notifications): enter the gate
  -- before the first row read, as every graph writer does.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  here_live := false;
  delivered := 0;
  select p.id, p.thread_id, p.author_id, p.body, p.body_es, p.mentioned_user_ids, p.created_at, p.author_name,
         t.space_id, s.chapter_id, c.organization_id,
         p.regional_notice_user_ids, s.visibility as space_visibility, s.name as space_name, s.name_es as space_name_es
    into post
  from public.chapter_thread_posts p
  join public.chapter_threads t on t.id = p.thread_id
  join public.chapter_spaces s on s.id = t.space_id and s.archived_at is null
  join public.chapters c on c.id = s.chapter_id
  where p.id = p_post_id and p.deleted_at is null;
  if post.id is null or post.organization_id is null then
    return 0;
  end if;

  -- #15989: whoever blocked the author gets no notice of any kind, unless the
  -- post is official (private.channel_post_hidden_for).
  hidden_from := private.channel_post_hidden_from(post.id);

  mentions_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.mentions');
  here_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.here_mentions');
  keywords_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.keyword_alerts');
  levels_on := private.organization_feature_enabled(post.organization_id, 'features.messaging.channel_notification_levels');

  -- @here: the message always posts; only the ping is rate-limited. One per
  -- author per channel per ten minutes; six per hour and twenty per day per
  -- author across the organization (old here-dispatch.ts cooldown + Patch2DA).
  -- A post's Spanish version counts like its original (body_es,
  -- REQ-UNIONGROUND-SPANISH-SPACES-AND-POSTS-20261030), for the ping and for
  -- the earlier pings that rate-limit it.
  if here_on and (private.channel_body_has_here(post.body) or private.channel_body_has_here(post.body_es)) then
    here_live := not exists (
      select 1 from public.chapter_thread_posts earlier
      join public.chapter_threads et on et.id = earlier.thread_id
      where earlier.author_id = post.author_id and earlier.id <> post.id
        and et.space_id = post.space_id
        and earlier.created_at >= post.created_at - interval '10 minutes'
        and earlier.created_at <= post.created_at
        and ((earlier.body ilike '%@here%' and private.channel_body_has_here(earlier.body))
          or (earlier.body_es ilike '%@here%' and private.channel_body_has_here(earlier.body_es)))
    );
    if here_live then
      here_live := (
        select pg_catalog.count(*) filter (where earlier.created_at >= post.created_at - interval '1 hour') < 6
          and pg_catalog.count(*) < 20
        from public.chapter_thread_posts earlier
        join public.chapter_threads et on et.id = earlier.thread_id
        join public.chapter_spaces es on es.id = et.space_id
        join public.chapters ec on ec.id = es.chapter_id and ec.organization_id = post.organization_id
        where earlier.author_id = post.author_id and earlier.id <> post.id
          and earlier.created_at >= post.created_at - interval '24 hours'
          and earlier.created_at <= post.created_at
          and ((earlier.body ilike '%@here%' and private.channel_body_has_here(earlier.body))
            or (earlier.body_es ilike '%@here%' and private.channel_body_has_here(earlier.body_es)))
      );
    end if;
  end if;

  author_label := coalesce(nullif(pg_catalog.btrim(post.author_name), ''), 'A chapter member');

  for candidate in
    with reasons(user_id, reason, priority) as (
      select m.id, 'mention'::text, 1
      from pg_catalog.unnest(case when mentions_on then post.mentioned_user_ids else '{}'::uuid[] end) m(id)
      union all
      select online.user_id, 'here', 2
      from (
        select presence.user_id
        from public.member_presence presence
        where here_live
          and presence.organization_id = post.organization_id
          and presence.status = 'online'
          and presence.last_seen_at >= pg_catalog.now() - interval '5 minutes'
          and presence.user_id <> post.author_id
          and private.channel_member_can_read_space(presence.user_id, post.space_id)
        order by presence.last_seen_at desc, presence.user_id
        limit 200
      ) online
      union all
      select s.user_id, 'keyword', 3
      from public.chapter_space_notification_settings s
      where keywords_on
        and s.organization_id = post.organization_id and s.space_id = post.space_id
        and pg_catalog.cardinality(s.keywords) > 0
        and (private.channel_keywords_match(post.body, s.keywords)
          or (post.body_es is not null and private.channel_keywords_match(post.body_es, s.keywords)))
      union all
      select s.user_id, 'post', 4
      from public.chapter_space_notification_settings s
      where levels_on
        and s.organization_id = post.organization_id and s.space_id = post.space_id
        and s.notification_level = 'all'
    )
    select distinct on (r.user_id) r.user_id, r.reason
    from reasons r
    where r.user_id is not null and r.user_id <> post.author_id
      and r.user_id <> all (hidden_from)
    order by r.user_id, r.priority
    limit 1000
  loop
    continue when not private.channel_member_can_read_space(candidate.user_id, post.space_id);
    continue when private.channel_alert_decision(post.organization_id, post.space_id, candidate.user_id, candidate.reason) <> 'deliver';
    insert into public.member_notifications
      (user_id, title, body, kind, copy_key, organization_id, source_chapter_id, notice_channel_thread_id)
    select candidate.user_id,
      pg_catalog.replace(copy.title, '{name}', author_label),
      pg_catalog.replace(copy.body, '{name}', author_label),
      'messages', copy.key, post.organization_id, post.chapter_id, post.thread_id
    from private.notification_copy copy
    left join public.member_profiles profile on profile.id = candidate.user_id
    where copy.key = 'channel.' || candidate.reason
      and copy.lang in (coalesce(profile.language, 'en'), 'en')
    order by (copy.lang = coalesce(profile.language, 'en')) desc
    limit 1
    returning id into notice_id;
    if notice_id is null then
      raise exception 'unknown notification copy key: channel.%', candidate.reason;
    end if;
    -- #15601: a keyword alert names nobody.
    insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
    select notice_id, post.author_id,
      pg_catalog.replace(copy.title, '{name}', private.deleted_account_label(copy.lang)),
      pg_catalog.replace(copy.body, '{name}', private.deleted_account_label(copy.lang))
    from private.notification_copy copy
    left join public.member_profiles profile on profile.id = candidate.user_id
    where copy.key = 'channel.' || candidate.reason
      and copy.lang in (coalesce(profile.language, 'en'), 'en')
      and pg_catalog.strpos(copy.title || copy.body, '{name}') > 0
    order by (copy.lang = coalesce(profile.language, 'en')) desc
    limit 1;
    delivered := delivered + 1;
  end loop;

  -- #14987: a covered Regional rep mentioned in a
  -- whole-chapter channel gets a name-only notice: the author's name and the
  -- channel's name, never the post's words, and no channel target, so it
  -- opens nothing. Coverage is checked again now; the rep's mention settings
  -- and the notice preferences and limits of every notice still apply; and
  -- one author reaches one rep about one channel at most once in ten minutes.
  if mentions_on and post.space_visibility = 'chapter' then
    for regional_id in
      select distinct r.id from pg_catalog.unnest(coalesce(post.regional_notice_user_ids, '{}'::uuid[])) r(id)
      where r.id is not null and r.id <> post.author_id
        and r.id <> all (hidden_from)
      order by r.id
      limit 20
    loop
      continue when private.channel_member_can_read_space(regional_id, post.space_id);
      continue when not private.regional_rep_covers_chapter(regional_id, post.organization_id, post.chapter_id);
      continue when private.channel_alert_decision(post.organization_id, post.space_id, regional_id, 'mention') <> 'deliver';
      regional_key := null;
      select pg_catalog.replace(pg_catalog.replace(copy.title, '{name}', author_label), '{channel}',
          case when copy.lang = 'es' then coalesce(nullif(pg_catalog.btrim(post.space_name_es), ''), post.space_name)
            else post.space_name end),
        copy.body, copy.key,
        pg_catalog.replace(pg_catalog.replace(copy.title, '{name}', private.deleted_account_label(copy.lang)), '{channel}',
          case when copy.lang = 'es' then coalesce(nullif(pg_catalog.btrim(post.space_name_es), ''), post.space_name)
            else post.space_name end)
        into regional_title, regional_body, regional_key, nameless_title
      from private.notification_copy copy
      left join public.member_profiles profile on profile.id = regional_id
      where copy.key = 'channel.regional_mention'
        and copy.lang in (coalesce(profile.language, 'en'), 'en')
      order by (copy.lang = coalesce(profile.language, 'en')) desc
      limit 1;
      if regional_key is null then
        raise exception 'unknown notification copy key: channel.regional_mention';
      end if;
      -- #15112: one notice per author, rep and channel in ten minutes, by id:
      -- an earlier post by the same author in the same channel that kept this
      -- rep for a name-only notice. Same-named authors or channels do not share
      -- it, and a rename does not reset it.
      continue when exists (
        select 1 from public.chapter_thread_posts earlier
        join public.chapter_threads earlier_thread on earlier_thread.id = earlier.thread_id
        where earlier_thread.space_id = post.space_id
          and earlier.author_id = post.author_id
          and earlier.id <> post.id
          and regional_id = any(earlier.regional_notice_user_ids)
          and earlier.created_at >= post.created_at - interval '10 minutes'
          and earlier.created_at <= post.created_at);
      insert into public.member_notifications
        (user_id, title, body, kind, copy_key, organization_id, source_chapter_id)
      values (regional_id, regional_title, regional_body, 'messages', regional_key, post.organization_id, post.chapter_id)
      returning id into notice_id;
      insert into private.member_notification_named_accounts (notification_id, account_id, title, body)
      values (notice_id, post.author_id, nameless_title, regional_body);
      delivered := delivered + 1;
    end loop;
  end if;
  return delivered;
end;
$function$;
revoke all on function private.produce_channel_post_alerts(uuid) from public, anon, authenticated, service_role;

create or replace function public.search_my_channel_mentions(p_query text default null, p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_member_organization();
  needle text := pg_catalog.btrim(coalesce(p_query, ''));
  cap integer := least(greatest(coalesce(p_limit, 30), 1), 50);
  here_on boolean;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if org is null or not private.is_organization_member(org) then
    raise exception 'organization membership required' using errcode = '42501';
  end if;
  if not private.organization_feature_enabled(org, 'features.messaging.mention_search') then
    perform private.raise_channel_control_disabled('Mention search');
  end if;
  if pg_catalog.char_length(needle) > 80 then
    raise exception 'query too long' using errcode = '22023';
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  here_on := private.organization_feature_enabled(org, 'features.messaging.here_mentions');
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'postId', hit.id, 'threadId', hit.thread_id, 'spaceId', hit.space_id,
      'threadTitle', hit.thread_title, 'spaceName', hit.space_name,
      'body', hit.body, 'bodyEs', hit.body_es, 'spaceNameEs', hit.space_name_es, 'authorName', hit.author_name, 'authorInitials', hit.author_initials,
      'createdAt', hit.created_at, 'reason', hit.reason) order by hit.created_at desc, hit.id desc)
    from (
      select post.id, post.thread_id, thread.space_id, thread.title as thread_title, space.name as space_name,
        space.name_es as space_name_es, post.body, post.body_es, post.author_name, post.author_initials, post.created_at,
        case when caller = any(post.mentioned_user_ids) then 'mention' else 'here' end as reason
      from public.chapter_thread_posts post
      join public.chapter_threads thread on thread.id = post.thread_id
      join public.chapter_spaces space on space.id = thread.space_id
      join public.chapters chapter on chapter.id = space.chapter_id and chapter.organization_id = org
      where post.deleted_at is null
        and space.archived_at is null
        and private.can_read_chapter_space(space)
        and post.author_id <> caller
        and not ((post.author_id = any ((select private.blocked_channel_authors(caller))::uuid[])) is true and private.channel_post_hidden_for(caller, post))
        and (
          caller = any(post.mentioned_user_ids)
          or (here_on and post.body ilike '%@here%' and private.channel_body_has_here(post.body))
          or (here_on and post.body_es ilike '%@here%' and private.channel_body_has_here(post.body_es))
        )
        and (needle = '' or post.body ilike '%' || needle || '%' escape '\'
          or post.body_es ilike '%' || needle || '%' escape '\')
      order by post.created_at desc, post.id desc
      limit cap
    ) hit
  ), '[]'::jsonb);
end;
$function$;
revoke all on function public.search_my_channel_mentions(text,integer) from public, anon, authenticated, service_role;
grant execute on function public.search_my_channel_mentions(text,integer) to authenticated;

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
      'author_name', p.author_name, 'parent_id', p.parent_post_id, 'removed_at', p.removed_at, 'author_id', p.author_id)
      || case when not ((p.author_id = any ((select private.blocked_channel_authors(caller))::uuid[])) is true and private.channel_post_hidden_for(caller, p)) then '{}'::jsonb else '{"hidden": true}'::jsonb end
      into parent from public.chapter_thread_posts p where p.id = p_parent_id;
    select coalesce(pg_catalog.jsonb_agg(row.value order by row.created_at, row.id), '[]'::jsonb) into page from (
      select p.id, p.created_at, pg_catalog.jsonb_build_object('id', p.id, 'body', p.body,
        'created_at', p.created_at, 'author_name', p.author_name, 'parent_id', p.parent_post_id, 'removed_at', p.removed_at, 'author_id', p.author_id)
        || case when not ((p.author_id = any ((select private.blocked_channel_authors(caller))::uuid[])) is true and private.channel_post_hidden_for(caller, p)) then '{}'::jsonb else '{"hidden": true}'::jsonb end value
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
revoke all on function public.get_member_message_replies(text,uuid,uuid,timestamp with time zone,uuid,integer) from public, anon, authenticated, service_role;
grant execute on function public.get_member_message_replies(text,uuid,uuid,timestamp with time zone,uuid,integer) to authenticated;

create or replace function public.get_member_message_reply_counts(p_source_kind text, p_message_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
as $function$
begin
  perform private.member_pin_require_full_session();

declare caller uuid := (select auth.uid()); message_id uuid; result jsonb := '{}'::jsonb; total bigint;
begin
  perform private.lock_case_graph_read();
  if caller is null or private.mfa_satisfied() is not true
     or p_source_kind is null or p_source_kind not in ('private', 'channel')
     or p_message_ids is null or pg_catalog.cardinality(p_message_ids) > 200 then
    raise exception 'message unavailable' using errcode = '42501';
  end if;
  foreach message_id in array p_message_ids loop
    if private.can_read_message_source(caller, p_source_kind,
        case when p_source_kind = 'private' then message_id end,
        case when p_source_kind = 'channel' then message_id end, null) is not true then
      raise exception 'message unavailable' using errcode = '42501';
    end if;
    if p_source_kind = 'private' then
      select count(*) into total from public.member_messages m
      join public.member_messages parent on parent.id = message_id
      where m.parent_message_id = parent.id and m.conversation_id = parent.conversation_id
        and m.learning_removal_held_at is null and parent.learning_removal_held_at is null;
    else
      select count(*) into total from public.chapter_thread_posts p
      join public.chapter_thread_posts parent on parent.id = message_id
      where p.parent_post_id = parent.id and p.thread_id = parent.thread_id and p.deleted_at is null
        and not ((p.author_id = any ((select private.blocked_channel_authors(caller))::uuid[])) is true and private.channel_post_hidden_for(caller, p));
    end if;
    result := result || pg_catalog.jsonb_build_object(message_id::text, total);
  end loop;
  return result;
end;

end;
$function$;
revoke all on function public.get_member_message_reply_counts(text,uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.get_member_message_reply_counts(text,uuid[]) to authenticated;

create or replace function public.list_member_later(
  p_status text,
  p_before_saved_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph_read();
declare
  caller uuid := (select auth.uid());
  page_size integer := coalesce(p_limit, 50);
  page_items jsonb;
  last_row jsonb;
  more boolean;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('in_progress', 'archived', 'completed')
     or page_size not between 1 and 100
     or (p_before_saved_at is null) <> (p_before_id is null) then
    raise exception 'invalid later page' using errcode = '22023';
  end if;
  with visible as (
    select s.id, s.status, s.saved_at, s.status_changed_at, s.source_kind,
      s.private_message_id, s.channel_post_id, s.task_message_id
    from public.member_saved_messages s
    where s.owner_id = caller and s.status = p_status
      and (p_before_saved_at is null or (s.saved_at, s.id) < (p_before_saved_at, p_before_id))
      and private.member_later_visible(caller, s.source_kind, s.private_message_id, s.channel_post_id, s.task_message_id)
    order by s.saved_at desc, s.id desc
    limit page_size + 1
  ), shaped as (
    select v.id, v.saved_at, pg_catalog.row_number() over (order by v.saved_at desc, v.id desc) as rank_in_page,
      pg_catalog.jsonb_build_object(
        'id', v.id,
        'status', v.status,
        'savedAt', v.saved_at,
        'statusChangedAt', v.status_changed_at,
        'sourceKind', v.source_kind,
        'messageId', coalesce(v.private_message_id, v.channel_post_id, v.task_message_id),
        'targetId', coalesce(m.conversation_id, post.thread_id, task_message.task_id),
        'author', case when hiding.yes then '' else coalesce(m.sender_name, post.author_name, profile.full_name, '') end,
        'authorInitials', case when hiding.yes then '' else coalesce(post.author_initials, profile.initials, '') end,
        'place', coalesce(conversation.title, thread.title, task.title, ''),
        'sentAt', coalesce(m.created_at, post.created_at, task_message.created_at),
        'firstLine', case when hiding.yes and post.removed_at is null then '' else pg_catalog."left"(pg_catalog.split_part(
          pg_catalog.btrim(coalesce(m.body, post.body, task_message.body, '')), pg_catalog.chr(10), 1), 140) end,
        'firstLineEs', case when post.body_es is not null and not (hiding.yes and post.removed_at is null) then pg_catalog."left"(pg_catalog.split_part(
          pg_catalog.btrim(post.body_es), pg_catalog.chr(10), 1), 140) end)
        || case when hiding.yes and post.removed_at is null then '{"hidden": true}'::jsonb else '{}'::jsonb end as item
    from visible v
    left join public.member_messages m on v.source_kind = 'private' and m.id = v.private_message_id
    left join public.member_conversations conversation on conversation.id = m.conversation_id
    left join public.chapter_thread_posts post on v.source_kind = 'channel' and post.id = v.channel_post_id
    -- #15989: a saved post of a blocked person keeps its place without words or name.
    cross join lateral (select not (not ((post.author_id = any ((select private.blocked_channel_authors(caller))::uuid[])) is true and private.channel_post_hidden_for(caller, post))) as yes) hiding
    left join public.chapter_threads thread on thread.id = post.thread_id
    left join public.chapter_task_messages task_message on v.source_kind = 'task' and task_message.id = v.task_message_id
    left join public.chapter_tasks task on task.id = task_message.task_id
    left join public.member_profiles profile on v.source_kind = 'task' and profile.id = task_message.sender_id
  )
  select coalesce(pg_catalog.jsonb_agg(shaped.item order by shaped.rank_in_page) filter (where shaped.rank_in_page <= page_size), '[]'::jsonb),
    (pg_catalog.array_agg(pg_catalog.jsonb_build_object('savedAt', shaped.saved_at, 'id', shaped.id) order by shaped.rank_in_page)
      filter (where shaped.rank_in_page <= page_size))[page_size],
    pg_catalog.count(*) > page_size
  into page_items, last_row, more
  from shaped;
  return pg_catalog.jsonb_build_object(
    'items', page_items,
    'next', case when more then last_row end,
    'counts', public.count_member_later());
end;
end;
$function$;
revoke all on function public.list_member_later(text,timestamp with time zone,uuid,integer) from public, anon, authenticated, service_role;
grant execute on function public.list_member_later(text,timestamp with time zone,uuid,integer) to authenticated;

create or replace function public.mark_chapter_space_unread(p_space_id uuid)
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
    and post.deleted_at is null
    and not ((post.author_id = any ((select private.blocked_channel_authors(caller))::uuid[])) is true and private.channel_post_hidden_for(caller, post));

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
revoke all on function public.mark_chapter_space_unread(uuid) from public, anon, authenticated, service_role;
grant execute on function public.mark_chapter_space_unread(uuid) to authenticated;

create or replace function public.mark_chapter_space_unread_top_level(p_space_id uuid)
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
    and post.deleted_at is null and post.parent_post_id is null
    and not ((post.author_id = any ((select private.blocked_channel_authors(caller))::uuid[])) is true and private.channel_post_hidden_for(caller, post));
  if newest is null then return; end if;
  update public.chapter_space_reads reads set last_read_at = newest - interval '1 millisecond'
  where reads.space_id = p_space_id and reads.user_id = caller
    and reads.last_read_at > newest - interval '1 millisecond';
end;
$function$;
revoke all on function public.mark_chapter_space_unread_top_level(uuid) from public, anon, authenticated, service_role;
grant execute on function public.mark_chapter_space_unread_top_level(uuid) to authenticated;

create or replace function public.set_peer_conversation_block(p_conversation_id uuid, p_blocked boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid(), (select case when c.user_low = auth.uid() then c.user_high else c.user_low end
    from public.member_peer_conversations c
    where private.mfa_satisfied() and c.id = p_conversation_id
      and (c.user_low = auth.uid() or c.user_high = auth.uid()))], array[]::uuid[]);
  perform private.member_pin_require_full_session();

declare
  caller uuid := (select auth.uid());
  conversation_row public.member_peer_conversations%rowtype;
  peer uuid;
  chapter_id text;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if p_blocked is null then
    raise exception 'blocked flag required' using errcode = '22023';
  end if;

  -- The lock public.send_reward_peer_message takes, so a send and a block
  -- on one conversation are ordered.
  select c.* into conversation_row
  from public.member_peer_conversations c
  where c.id = p_conversation_id
    and (c.user_low = caller or c.user_high = caller)
  for update;
  if not found then
    raise exception 'message unavailable' using errcode = '22023', detail = 'peer_conversation_unavailable';
  end if;
  peer := case when conversation_row.user_low = caller then conversation_row.user_high else conversation_row.user_low end;

  if p_blocked then
    insert into private.member_peer_blocks (blocker_id, blocked_id) values (caller, peer)
    on conflict (blocker_id, blocked_id) do nothing;
    chapter_id := private.current_member_chapter();
  else
    delete from private.member_peer_blocks where blocker_id = caller and blocked_id = peer;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', conversation_row.id,
    'state', private.member_peer_conversation_state(conversation_row.id, caller))
    -- #16465: whose channel posts the caller's app puts away at once, before it
    -- reads again. An officer of the chapter the caller has open is named in a
    -- field of its own: an installed app knows only blockedId, and it must not
    -- put an official notice from before the office mark away. Without an open
    -- chapter nobody can say so, and nobody is named: the app reads again.
    || case
         when not p_blocked then pg_catalog.jsonb_build_object('unblockedId', peer)
         when chapter_id is null then '{}'::jsonb
         when private.holds_chapter_office(peer, chapter_id) then pg_catalog.jsonb_build_object('chapterId', chapter_id, 'blockedOfficialId', peer)
         else pg_catalog.jsonb_build_object('chapterId', chapter_id, 'blockedId', peer)
       end;
end;
end;
$function$;
revoke all on function public.set_peer_conversation_block(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_peer_conversation_block(uuid,boolean) to authenticated;

-- From here to the commit public.chapter_thread_posts is closed to readers and
-- writers. Everything above only replaced functions.
alter table public.chapter_thread_posts add column written_in_office boolean;
comment on column public.chapter_thread_posts.written_in_office is
  '#16465: whether the author held an office in the channel''s chapter (private.holds_chapter_office) when the post was written. Set by the server only. Empty for posts from before this column.';

-- The one rule. Readers ask private.blocked_channel_authors first only to spare
-- the call for the many who blocked nobody. The high cost makes a search ask
-- the rule last, for the few posts that match everything else.
create function private.channel_post_hidden_for(p_viewer uuid, p_post public.chapter_thread_posts)
returns boolean
language sql
stable
security definer
cost 10000
set search_path = ''
as $function$
  select exists (
    select 1 from private.member_peer_blocks block
    where block.blocker_id = p_viewer and block.blocked_id = p_post.author_id)
  -- Posts from before the office mark: the staff mark they may carry
  -- (20261221067225), the label, or the office held today. A label can come
  -- from a different chapter, so the office mark goes first.
  and not coalesce(p_post.written_in_office,
    p_post.written_as_staff is true or p_post.author_role is not null
      or private.holds_chapter_office(p_post.author_id, p_post.chapter_id))
$function$;
revoke all on function private.channel_post_hidden_for(uuid, public.chapter_thread_posts) from public, anon, authenticated, service_role;
comment on function private.channel_post_hidden_for(uuid, public.chapter_thread_posts) is
  '#16465: the viewer blocked the author and the post is not official. The one rule for notices, counts, unread marks, mention search, Threads and Later; the apps apply the same rule to the posts they read themselves with public.get_my_channel_blocks().';

-- The same rule from the post's side, for the notices of one new post.
create function private.channel_post_hidden_from(p_post_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.array_agg(block.blocker_id order by block.blocker_id), '{}'::uuid[])
  from public.chapter_thread_posts post
  join private.member_peer_blocks block on block.blocked_id = post.author_id
  where post.id = p_post_id
    and private.channel_post_hidden_for(block.blocker_id, post)
$function$;
revoke all on function private.channel_post_hidden_from(uuid) from public, anon, authenticated, service_role;

create or replace function private.my_reply_thread_rows(p_actor uuid)
returns table (
  root_id uuid, channel_id uuid, channel_name text, channel_name_es text, thread_id uuid,
  root_message jsonb, people jsonb, reply_count bigint, newest_reply jsonb,
  activity_at timestamptz, unread_replies bigint
)
language sql stable security definer set search_path = ''
as $function$
  select root.id, space.id, space.name, space.name_es, root.thread_id,
    case when root_shown.yes then
      pg_catalog.jsonb_build_object('id', root.id, 'body', root.body,
        'body_es', root.body_es, 'author_name', root.author_name, 'created_at', root.created_at)
    when root.removed_at is not null then
      pg_catalog.jsonb_build_object('id', root.id, 'body', root.body,
        'body_es', root.body_es, 'author_name', '', 'created_at', root.created_at)
    else
      pg_catalog.jsonb_build_object('id', root.id, 'body', '', 'body_es', null, 'author_name', '',
        'created_at', root.created_at, 'hidden', true)
    end,
    coalesce(participants.people, '[]'::jsonb), replies.n, newest.message, newest.created_at,
    replies.unread
  from public.chapter_thread_posts root
  join public.chapter_threads thread on thread.id = root.thread_id
  join public.chapter_spaces space on space.id = thread.space_id
  left join private.chapter_thread_reply_reads seen
    on seen.root_post_id = root.id and seen.user_id = p_actor
  -- Prefer the newest visible reply. If none is visible, retain the thread
  -- and its real read cursor without exposing a sender, text or unread count.
  cross join lateral (
    select not ((root.author_id = any ((select private.blocked_channel_authors(p_actor))::uuid[])) is true and private.channel_post_hidden_for(p_actor, root)) as yes
  ) root_shown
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
      and not ((reply.author_id = any ((select private.blocked_channel_authors(p_actor))::uuid[])) is true and private.channel_post_hidden_for(p_actor, reply))
  ) replies
  cross join lateral (
    select reply.created_at, case when replies.n = 0 and reply.removed_at is not null then
      pg_catalog.jsonb_build_object('id', reply.id, 'body', reply.body, 'body_es', reply.body_es,
        'author_name', '', 'created_at', reply.created_at)
    when replies.n = 0 then
      pg_catalog.jsonb_build_object('id', reply.id, 'body', '', 'body_es', null, 'author_name', '',
        'created_at', reply.created_at, 'hidden', true)
    else pg_catalog.jsonb_build_object(
      'id', reply.id, 'body', reply.body, 'body_es', reply.body_es, 'author_name', reply.author_name,
      'created_at', reply.created_at) end message
    from public.chapter_thread_posts reply
    where reply.parent_post_id = root.id and reply.thread_id = root.thread_id
      and reply.deleted_at is null
      and (replies.n = 0 or not ((reply.author_id = any ((select private.blocked_channel_authors(p_actor))::uuid[])) is true and private.channel_post_hidden_for(p_actor, reply)))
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
          and not ((post.author_id = any ((select private.blocked_channel_authors(p_actor))::uuid[])) is true and private.channel_post_hidden_for(p_actor, post))
        union
        select member.id, coalesce(nullif(pg_catalog.btrim(member.full_name), ''), 'Chapter member')
        from public.chapter_thread_posts post
        cross join lateral pg_catalog.unnest(post.mentioned_user_ids) mention(user_id)
        join public.member_profiles member on member.id = mention.user_id
        where (post.id = root.id or post.parent_post_id = root.id)
          and post.thread_id = root.thread_id and post.deleted_at is null
          and private.can_read_message_source(member.id, 'channel', null, post.id, null)
          and not ((post.author_id = any ((select private.blocked_channel_authors(p_actor))::uuid[])) is true and private.channel_post_hidden_for(p_actor, post))
          and (member.id = any ((select private.blocked_channel_authors(p_actor))::uuid[])) is not true
      ) participant
      order by participant.name, participant.author_id limit 20
    ) person
  ) participants
  where p_actor = (select auth.uid())
    and root.deleted_at is null
    and (root.author_id = p_actor or (p_actor = any(root.mentioned_user_ids) and root_shown.yes) or exists (
      select 1 from public.chapter_thread_posts participant
      where participant.parent_post_id = root.id and participant.thread_id = root.thread_id
        and participant.deleted_at is null
        and (participant.author_id = p_actor or (p_actor = any(participant.mentioned_user_ids)
          and not ((participant.author_id = any ((select private.blocked_channel_authors(p_actor))::uuid[])) is true and private.channel_post_hidden_for(p_actor, participant))))
    ))
    and private.can_read_chapter_space(space)
    and private.can_read_message_source(p_actor, 'channel', null, root.id, null);
$function$;
revoke all on function private.my_reply_thread_rows(uuid) from public, anon, authenticated, service_role;

create trigger chapter_thread_posts_stamp_office
before insert or update of written_in_office on public.chapter_thread_posts
for each row execute function private.stamp_channel_post_office();

-- The post trigger and what it calls stand on the path of an account deletion.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select s.kind, s.schema_name, s.table_name, s.object_name, s.definition_hash
from private.account_lifecycle_trigger_surface() s
where (s.kind = 'trigger' and s.schema_name = 'public' and s.table_name = 'chapter_thread_posts' and s.object_name = 'chapter_thread_posts_stamp_office')
  or (s.kind = 'function' and s.schema_name = 'private' and s.object_name in (
    'stamp_channel_post_office()', 'produce_channel_post_alerts(p_post_id uuid)', 'holds_chapter_office(p_user uuid, p_chapter text)',
    'channel_post_hidden_from(p_post_id uuid)', 'channel_post_hidden_for(p_viewer uuid, p_post public.chapter_thread_posts)'))
on conflict (kind, schema_name, table_name, object_name) do update set definition_hash = excluded.definition_hash;
do $reviewed$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account deletion path not reviewed: %', (select pg_catalog.string_agg(issue.object_name, ', ') from private.account_lifecycle_referential_action_trigger_issues() issue) using errcode = '55000';
  end if;
end;
$reviewed$;

notify pgrst, 'reload schema';
commit;
