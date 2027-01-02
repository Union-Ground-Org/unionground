-- BUG-UNIONGROUND-NOTICES-PUSH-AND-EMAIL-MISLEAD-20261129 (#10958).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
      where oid = pg_catalog.to_regprocedure('private.produce_channel_post_alerts(uuid)'))
      is distinct from '23e6fea649b834165f2786c181e5ce45' then
    raise exception 'unreviewed predecessor: private.produce_channel_post_alerts(uuid)' using errcode = '55000';
  end if;
end;
$preflight$;

-- A routing hint, never an authorization grant. Old notices have no target.
-- If a channel disappears, the reader's inner join falls back to Activity.
alter table public.member_notifications add column notice_channel_thread_id uuid
  constraint member_notifications_channel_target_kind check (
    notice_channel_thread_id is null or (
      kind = 'messages' and peer_conversation_id is null and copy_key is not null
      and copy_key in ('channel.post', 'channel.mention', 'channel.here', 'channel.keyword')
    )
  );

create or replace function private.produce_channel_post_alerts(p_post_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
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
begin
  -- Notices are case-graph writes (member_notifications): enter the gate
  -- before the first row read, as every graph writer does.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  here_live := false;
  delivered := 0;
  select p.id, p.thread_id, p.author_id, p.body, p.body_es, p.mentioned_user_ids, p.created_at, p.author_name,
         t.space_id, s.chapter_id, c.organization_id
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
    limit 1;
    if not found then
      raise exception 'unknown notification copy key: channel.%', candidate.reason;
    end if;
    delivered := delivered + 1;
  end loop;
  return delivered;
end;
$function$;

-- Only a member who owns the push and can still read its channel gets an ID.
-- The selected chapter prevents opening a channel outside the current view.
create function private.resolve_chapter_channel_push(p_delivery_id uuid, p_chapter_id text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller uuid := (select auth.uid());
  target uuid;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    return null;
  end if;
  select t.id into target
  from public.member_notification_deliveries d
  join public.member_notifications n on n.id = d.notification_id and n.user_id = caller
  join public.chapter_threads t on t.id = n.notice_channel_thread_id
  join public.chapter_spaces s on s.id = t.space_id
  join public.chapters c on c.id = s.chapter_id and c.organization_id = n.organization_id
  where d.id = p_delivery_id and d.user_id = caller and d.channel = 'push'
    and n.kind = 'messages' and n.peer_conversation_id is null
    and n.copy_key in ('channel.post', 'channel.mention', 'channel.here', 'channel.keyword')
    and s.chapter_id = p_chapter_id and s.chapter_id = n.source_chapter_id
    and n.organization_id = private.current_member_organization()
    and private.channel_member_can_read_space(caller, s.id);
  return target;
end;
$function$;

create function public.resolve_chapter_channel_push(p_delivery_id uuid, p_chapter_id text)
returns uuid
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.resolve_chapter_channel_push(p_delivery_id, p_chapter_id);
$function$;

revoke all on function private.resolve_chapter_channel_push(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.resolve_chapter_channel_push(uuid, text) from public, anon, authenticated, service_role;
grant execute on function private.resolve_chapter_channel_push(uuid, text) to authenticated;
grant execute on function public.resolve_chapter_channel_push(uuid, text) to authenticated;

update private.account_lifecycle_trigger_review r
set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
from pg_catalog.pg_proc p
where r.kind = 'function' and r.schema_name = 'private' and r.table_name = ''
  and r.object_name = 'produce_channel_post_alerts(p_post_id uuid)'
  and p.oid = 'private.produce_channel_post_alerts(uuid)'::regprocedure;

notify pgrst, 'reload schema';
commit;
