-- Undo of 20261221067254_blocked_people_in_channels.sql (#16465).
-- Posts of a blocked person show, count and notify again as before. No block is
-- changed. The mark of an official post is lost with its column; a later second
-- apply treats the posts of that time like older ones.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '60s';
set local search_path = '';

do $predecessor$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('private.my_reply_thread_rows(uuid)', '0924aecfd7f1027426689435c7483df4'),
    ('private.produce_channel_post_alerts(uuid)', '7f325b41b7f1c5d18529bfa25c3855c7'),
    ('public.get_member_message_replies(text,uuid,uuid,timestamp with time zone,uuid,integer)', '8c6ac34ced926828c8fb9d0c46cb4075'),
    ('public.get_member_message_reply_counts(text,uuid[])', 'df012fb4f66b73412f1c7445a40cf7d6'),
    ('public.list_member_later(text,timestamp with time zone,uuid,integer)', 'c19d100dd60739cea4d76b07839f8f21'),
    ('public.mark_chapter_space_unread(uuid)', 'c70dd6e17aee1d49adadeae84dd3a5f0'),
    ('public.mark_chapter_space_unread_top_level(uuid)', '1deb1f6523e12a898655c066b20cd2a7'),
    ('public.search_my_channel_mentions(text,integer)', '678549202b14371cf46272138fc4c377'),
    ('public.set_peer_conversation_block(uuid,boolean)', 'a5f7d5208ed69cd0be63ffdf4e64c63f'),
    -- New with the file, dropped below.
    ('private.blocked_channel_authors(uuid)', '67d59b3683c2b420a2b6bf0545915398'),
    ('private.channel_post_hidden_for(uuid,public.chapter_thread_posts)', '67888e5eb37475c1b271ac22f586b2f0'),
    ('private.channel_post_hidden_from(uuid)', '8c9654a64987df6f128705c585c7cfdc'),
    ('private.holds_chapter_office(uuid,text)', '463295220e1db4b16bdedcda889d4106'),
    ('private.stamp_channel_post_office()', '16584d18b3c5de8a9eb766676193451d'),
    ('public.get_my_channel_blocks()', 'c24f186dc0bb694973c8f3330eaa41b8')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'channel function changed since: %', changed using errcode = '55000';
  end if;
end;
$predecessor$;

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

create or replace function private.my_reply_thread_rows(p_actor uuid)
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
      into parent from public.chapter_thread_posts p where p.id = p_parent_id;
    select coalesce(pg_catalog.jsonb_agg(row.value order by row.created_at, row.id), '[]'::jsonb) into page from (
      select p.id, p.created_at, pg_catalog.jsonb_build_object('id', p.id, 'body', p.body,
        'created_at', p.created_at, 'author_name', p.author_name, 'parent_id', p.parent_post_id, 'removed_at', p.removed_at, 'author_id', p.author_id) value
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
      where p.parent_post_id = parent.id and p.thread_id = parent.thread_id and p.deleted_at is null;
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
        'author', coalesce(m.sender_name, post.author_name, profile.full_name, ''),
        'authorInitials', coalesce(post.author_initials, profile.initials, ''),
        'place', coalesce(conversation.title, thread.title, task.title, ''),
        'sentAt', coalesce(m.created_at, post.created_at, task_message.created_at),
        'firstLine', pg_catalog."left"(pg_catalog.split_part(
          pg_catalog.btrim(coalesce(m.body, post.body, task_message.body, '')), pg_catalog.chr(10), 1), 140),
        'firstLineEs', case when post.body_es is not null then pg_catalog."left"(pg_catalog.split_part(
          pg_catalog.btrim(post.body_es), pg_catalog.chr(10), 1), 140) end) as item
    from visible v
    left join public.member_messages m on v.source_kind = 'private' and m.id = v.private_message_id
    left join public.member_conversations conversation on conversation.id = m.conversation_id
    left join public.chapter_thread_posts post on v.source_kind = 'channel' and post.id = v.channel_post_id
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
    and post.deleted_at is null and post.parent_post_id is null;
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
  else
    delete from private.member_peer_blocks where blocker_id = caller and blocked_id = peer;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', conversation_row.id,
    'state', private.member_peer_conversation_state(conversation_row.id, caller));
end;
end;
$function$;
revoke all on function public.set_peer_conversation_block(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_peer_conversation_block(uuid,boolean) to authenticated;

drop function public.get_my_channel_blocks();
drop trigger chapter_thread_posts_stamp_office on public.chapter_thread_posts;
drop function private.stamp_channel_post_office();
drop function private.channel_post_hidden_from(uuid);
drop function private.channel_post_hidden_for(uuid, public.chapter_thread_posts);
drop function private.blocked_channel_authors(uuid);
drop function private.holds_chapter_office(uuid, text);
alter table public.chapter_thread_posts drop column written_in_office;

delete from private.account_lifecycle_trigger_review
where (kind = 'trigger' and schema_name = 'public' and table_name = 'chapter_thread_posts' and object_name = 'chapter_thread_posts_stamp_office')
  or (kind = 'function' and schema_name = 'private' and object_name in (
    'stamp_channel_post_office()', 'holds_chapter_office(p_user uuid, p_chapter text)', 'channel_post_hidden_from(p_post_id uuid)',
    'channel_post_hidden_for(p_viewer uuid, p_post public.chapter_thread_posts)'));
update private.account_lifecycle_trigger_review r set definition_hash = s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private' and s.object_name = 'produce_channel_post_alerts(p_post_id uuid)'
  and r.kind = s.kind and r.schema_name = s.schema_name and r.object_name = s.object_name;

notify pgrst, 'reload schema';
commit;
