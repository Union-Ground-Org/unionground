-- #15112: follow-up to the Regional rep name-only mention notice (#14987,
-- T1C, 20261218264000), from the gate on #15102. The ten-minute limit is keyed
-- on the author, the rep and the channel by id, and the mention list keeps room
-- for covered Regional reps when more readers match than its limit. Every
-- function below is redefined from its catalog definition at current Main.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

do $guard$
begin
  if md5(pg_get_functiondef('private.produce_channel_post_alerts(uuid)'::regprocedure)) is distinct from '8bc25df452f92c834af45137f08707b4' then
    raise exception 'unreviewed predecessor: private.produce_channel_post_alerts(uuid)' using errcode = '55000';
  end if;
  if md5(pg_get_functiondef('public.list_channel_mention_candidates(uuid, text, integer)'::regprocedure)) is distinct from '651a9391e95ce714ce33bc98daa79979' then
    raise exception 'unreviewed predecessor: public.list_channel_mention_candidates(uuid, text, integer)' using errcode = '55000';
  end if;
end;
$guard$;

CREATE OR REPLACE FUNCTION private.produce_channel_post_alerts(p_post_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = ''
AS $function$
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
    limit 1;
    if not found then
      raise exception 'unknown notification copy key: channel.%', candidate.reason;
    end if;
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
        copy.body, copy.key
        into regional_title, regional_body, regional_key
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
      values (regional_id, regional_title, regional_body, 'messages', regional_key, post.organization_id, post.chapter_id);
      delivered := delivered + 1;
    end loop;
  end if;
  return delivered;
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_channel_mention_candidates(p_space_id uuid, p_query text DEFAULT NULL::text, p_limit integer DEFAULT 8)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = ''
AS $function$
declare
  caller uuid := (select auth.uid());
  space public.chapter_spaces%rowtype;
  org uuid;
  needle text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_query, '')));
  cap integer := least(greatest(coalesce(p_limit, 8), 1), 10);
  staff boolean;
  ordinary jsonb;
  regional jsonb := '[]'::jsonb;
  ordinary_keep integer;
  regional_keep integer;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  if pg_catalog.char_length(needle) > 60 then
    raise exception 'query too long' using errcode = '22023';
  end if;
  org := private.channel_settings_target(p_space_id);
  select s.* into space from public.chapter_spaces s where s.id = p_space_id;
  if not private.organization_feature_enabled(org, 'features.messaging.mentions') then
    return '[]'::jsonb;
  end if;
  needle := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(needle, '\', '\\'), '%', '\%'), '_', '\_');
  staff := public.member_has_role(array['steward', 'coordinator', 'advisor', 'admin', 'vp']);
  ordinary := coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', picked.id, 'name', picked.name, 'initials', picked.initials) order by picked.name, picked.id)
    from (
      select p.id, coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'Chapter member') as name,
        coalesce(nullif(pg_catalog.btrim(p.initials), ''), '·') as initials
      from public.member_profiles p
      where p.id <> caller
        and (
          (staff and exists (
            select 1 from public.member_chapter_memberships cm
            where cm.user_id = p.id and cm.chapter_id = space.chapter_id and cm.status = 'active')
            and (
              p.id in (select private.staff_visible_member_ids(readable_role)
                from pg_catalog.unnest(array['steward', 'coordinator', 'advisor', 'admin', 'vp']) readable_role)
              or p.id = space.created_by
              or exists (
                select 1 from public.chapter_space_members sm
                where sm.space_id = space.id and sm.user_id = p.id)))
          or exists (
            select 1 from public.chapter_thread_posts post
            join public.chapter_threads thread on thread.id = post.thread_id
            where thread.space_id = space.id and post.author_id = p.id and post.deleted_at is null)
          or exists (
            select 1 from private.member_roster_stewards_for_chapter(space.chapter_id) roster
            where roster.steward_id = p.id)
        )
        and (needle = ''
          or pg_catalog.lower(coalesce(p.full_name, '')) like needle || '%' escape '\'
          or pg_catalog.lower(coalesce(p.full_name, '')) like '% ' || needle || '%' escape '\')
        and private.channel_member_can_read_space(p.id, space.id)
      order by pg_catalog.lower(coalesce(p.full_name, '')), p.id
      limit cap
    ) picked
  ), '[]'::jsonb);
  -- #14987: in a whole-chapter channel, anyone who can
  -- post may also mention a Regional rep whose region covers the chapter; it
  -- gets the author's name and the channel's name only (nameOnly), never the
  -- message, and the composer tells the author so.
  if space.visibility = 'chapter' and space.archived_at is null then
    regional := coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', picked.id, 'name', picked.name, 'initials', picked.initials, 'nameOnly', true) order by picked.name, picked.id)
      from (
        select p.id, coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'Chapter member') as name,
          coalesce(nullif(pg_catalog.btrim(p.initials), ''), '·') as initials
        from public.member_profiles p
        where p.id <> caller
          and exists (select 1 from public.organization_role_grants g
            where g.organization_id = org and g.user_id = p.id and g.role = 'regional_rep')
          and (needle = ''
            or pg_catalog.lower(coalesce(p.full_name, '')) like needle || '%' escape '\'
            or pg_catalog.lower(coalesce(p.full_name, '')) like '% ' || needle || '%' escape '\')
          and not private.channel_member_can_read_space(p.id, space.id)
          and private.regional_rep_covers_chapter(p.id, org, space.chapter_id)
        order by pg_catalog.lower(coalesce(p.full_name, '')), p.id
        limit cap
      ) picked
    ), '[]'::jsonb);
  end if;
  -- #15112: keep room for covered Regional reps when more readers match than
  -- the limit (up to half the list, at least one), and give unused room to
  -- the other part. Readers come first, then the name-only reps. Every person
  -- offered is one prepare_chapter_post_mentions keeps: readers as mentions,
  -- covered reps who cannot read as name-only notices; the caller, who would
  -- be the post's author, is never offered.
  regional_keep := least(pg_catalog.jsonb_array_length(regional), greatest(1, cap / 2));
  ordinary_keep := least(pg_catalog.jsonb_array_length(ordinary), cap - regional_keep);
  regional_keep := least(pg_catalog.jsonb_array_length(regional), cap - ordinary_keep);
  return coalesce((
    select pg_catalog.jsonb_agg(entry.value order by entry.part, entry.ordinality)
    from (
      select 1 as part, value, ordinality from pg_catalog.jsonb_array_elements(ordinary) with ordinality
      where ordinality <= ordinary_keep
      union all
      select 2 as part, value, ordinality from pg_catalog.jsonb_array_elements(regional) with ordinality
      where ordinality <= regional_keep
    ) entry
  ), '[]'::jsonb);
end;
$function$;

-- Refresh the lifecycle trigger receipts of any redefined function the
-- account-lifecycle trigger surface reaches; add none.
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid = any(array[
     'private.produce_channel_post_alerts(uuid)'::regprocedure,
     'public.list_channel_mention_candidates(uuid, text, integer)'::regprocedure
   ]::regprocedure[])
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

commit;
