-- This edition only. Small repairs after the January catch-up.
--
-- 1. Dues and passkey enrollment are not part of this edition, but their
--    switches answered on. They are held with no date, as single sign-on, the
--    member PIN and directory sync are (docs/contracts/staged-feature-releases.md).
-- 2. A chart shared with the whole organization opens for the roles that read
--    Pulse for an organization, the list private.pulse_chart_context uses.
-- 3. A bulk role change may include a campaign's Organizer, as a single change may.
-- 4. A channel alert about a writer without a name says so in the reader's
--    language.
-- 5. Seven more organizing calls are practice for the shared demo people, so
--    that the next visitor finds the demo as it was.
-- 6. The co-sign notices use the form's own name. Notices already sent keep
--    their text.
-- Rollback: supabase/rollback/20261221067277_left_out_switches_held_and_small_repairs.sql
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.pulse_chart_readable(uuid,uuid,text,text)', '1e90aa542abf457a550f8fc369d31556'),
    ('public.preview_bulk_role_changes(jsonb)', 'cfec16407f5e9791dd03902e8a12cbe1'),
    ('private.produce_channel_post_alerts(uuid)', '1bd9eb9a8499dc5902291be9c20ad839')
  ) as v(signature, digest)
  loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(reviewed.signature::regprocedure)) is distinct from reviewed.digest then
      raise exception 'unreviewed predecessor: %', reviewed.signature using errcode = '55000';
    end if;
  end loop;
end
$preflight$;

do $hold$
declare
  changed integer;
begin
  update public.platform_setting_definitions set release_at = 'infinity'
    where value_kind = 'boolean' and release_at is not distinct from null
      and key in ('features.dues.enabled', 'features.home.passkey_nudge', 'features.notifications.dues_reminders', 'features.passkey_enrollment');
  get diagnostics changed = row_count;
  if changed <> 4 then
    raise exception 'expected 4 switches, changed %', changed using errcode = '55000';
  end if;
end
$hold$;

CREATE OR REPLACE FUNCTION private.pulse_chart_readable(p_owner uuid, p_org uuid, p_chapter text, p_scope text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select auth.uid() is not null and private.mfa_satisfied()
    and private.current_member_organization() = p_org and private.is_organization_member(p_org)
    and exists (select 1 from public.chapters c where c.id = p_chapter and c.organization_id = p_org)
    and (p_owner = auth.uid() or (p_scope = 'chapter' and exists (
      select 1 from public.member_chapter_memberships m where m.user_id = auth.uid()
        and m.chapter_id = p_chapter and m.status = 'active'))
      or (p_scope = 'organization' and coalesce((
        -- The roles that read Pulse for an organization, as in private.pulse_chart_context.
        select staff.scope -> 'roles' ?| readers.roles or staff.scope -> 'chapterRoles' ?| readers.roles
        from (select public.get_my_mobile_staff_scope() as scope) staff,
          (select array['steward', 'coordinator', 'advisor', 'vp', 'president', 'secretary', 'admin', 'treasurer'] as roles) readers), false)));
$function$;

CREATE OR REPLACE FUNCTION public.preview_bulk_role_changes(p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  org uuid := private.current_mobile_staff_organization();
  approval boolean;
  item record;
  held boolean;
  reason text;
  managed_removal boolean;
  decisions jsonb := '[]'::jsonb;
  prior jsonb;
  state jsonb;
begin
  if caller is null or org is null or not private.mfa_satisfied()
     or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization admin required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array' or p_changes = '[]'::jsonb then
    raise exception 'role changes required' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(p_changes) > 500 then
    raise exception 'at most 500 changes per confirmation' using errcode = '22023';
  end if;
  if exists (select 1 from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid)
             group by x."userId" having pg_catalog.count(*) > 20) then
    raise exception 'at most 20 changes per person' using errcode = '22023';
  end if;
  if (select pg_catalog.count(distinct x."userId")
      from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid)) > 50 then
    raise exception 'at most 50 people per confirmation' using errcode = '22023';
  end if;
  approval := private.two_person_rule_on(org);

  for item in
    select x.*, pg_catalog.count(*) over (partition by x."userId", x.scope, x."chapterId", x.role) as copies
    from pg_catalog.jsonb_to_recordset(p_changes) x("userId" uuid, scope text, "chapterId" text, role text, action text)
    order by x."userId", x.scope, x."chapterId", x.role, x.action
  loop
    if item."userId" is null then
      raise exception 'person required' using errcode = '22023';
    end if;
    reason := null;
    managed_removal := item.action = 'remove' and (item.role = 'steward'
      or (item.scope = 'organization' and item.role = 'regional_rep'));
    if item.scope is null or item.scope not in ('organization', 'chapter')
       or (item.scope = 'chapter') <> (item."chapterId" is not null)
       or item.action is null or item.action not in ('add', 'remove') then
      reason := 'invalid scope or action';
    elsif managed_removal then
      reason := case when item.role = 'steward' then 'steward removal is managed in roles, units and committees'
                     else 'organization regional rep removal is managed in region delegation' end;
    -- #9491: the role in this chapter carries a group assignment, which would end with it unsaid.
    elsif item.action = 'remove' and item.scope = 'chapter' and item.role in ('coordinator', 'vp')
          and exists (select 1 from private.organization_group_steward_roots held
            where held.organization_id = org and held.user_id = item."userId" and held.role = item.role
              and held.chapter_id = item."chapterId") then
      reason := 'a group assignment rests on this role; remove it in organization groups first';
    elsif item.copies > 1 then
      reason := 'one change per role and scope';
    elsif item.role is null or not (
      item.role in ('steward', 'coordinator', 'regional_rep', 'advisor', 'admin', 'vp')
      or (item.scope = 'chapter' and item.role in ('organizer', 'secretary', 'records', 'treasurer', 'roster'))
    ) then
      reason := 'unknown role';
    elsif not exists (select 1 from public.organization_memberships m
      where m.organization_id = org and m.user_id = item."userId" and m.status = 'active') then
      reason := 'active organization membership required';
    elsif item.scope = 'chapter' and not private.member_offboarding_live_member(org, item."chapterId", item."userId") then
      reason := 'active chapter membership required';
    elsif item.role = 'roster' and not private.roster_office_session() then
      reason := 'second factor required';
    elsif item.role = 'roster' and item.action = 'add'
       and not private.organization_feature_enabled(org, 'features.member_invitations.roster_office') then
      reason := 'unknown role';
    elsif item.role = 'steward' and item.action = 'add' then
      reason := 'steward access requires a chapter and unit';
    elsif item.role = 'regional_rep' and item.scope = 'chapter' and item.action = 'add' then
      reason := 'a regional rep requires a region, not a chapter';
    elsif item.role = 'regional_rep' and item."userId" = caller then
      reason := 'another active member required';
    elsif item.role = 'regional_rep' then
      begin
        perform private.require_region_manager(org, item.role);
      exception when insufficient_privilege then
        reason := 'organization role management required';
      end;
    elsif item.role = 'admin' and item.action = 'remove' and item."userId" = caller
          and item."chapterId" = private.current_member_chapter() then
      reason := 'an admin cannot remove the active admin role from this session';
    end if;

    if reason is null then
      if item.scope = 'organization' then
        held := exists (select 1 from public.organization_role_grants g
          where g.organization_id = org and g.user_id = item."userId" and g.role = item.role);
      else
        held := exists (select 1 from public.member_role_chapters r
          where r.chapter_id = item."chapterId" and r.user_id = item."userId" and r.role = item.role);
      end if;
      if approval and item.role = 'admin' and item.action = 'add' and not held then
        reason := 'needs a second Admin''s approval';
      end if;
    end if;
    decisions := decisions || (pg_catalog.jsonb_build_object(
      'userId', item."userId", 'role', item.role, 'scope', item.scope,
      'chapterId', item."chapterId", 'action', item.action,
      'status', case when reason is not null then 'refused'
                     when held = (item.action = 'add') then 'unchanged' else 'change' end,
      'reason', case when reason is not null then reason
                     when held = (item.action = 'add') then 'already so' end)
      || case when reason is not null and reason <> 'second factor required'
              then '{"retry":false}'::jsonb else '{}'::jsonb end);
  end loop;

  -- A refused person cannot supply a successor in another chapter. Propagate
  -- refusals until stable (each round drops at least one proposed change).
  loop
    prior := decisions;
    with rows_in as (
      select value as row_data, ordinality as pos, value ->> 'userId' as person,
             value ->> 'chapterId' as chapter, value ->> 'status' as status
      from pg_catalog.jsonb_array_elements(prior) with ordinality
    ), admins as (
      select chapter, pg_catalog.sum(case when row_data ->> 'action' = 'add' then 1 else -1 end) as delta
      from rows_in where status = 'change' and row_data ->> 'role' = 'admin' group by chapter
    ), blocked as (
      select a.chapter from admins a where a.delta + case when a.chapter is null then
        (select pg_catalog.count(*) from public.organization_role_grants g
         join public.organization_memberships m on m.organization_id = g.organization_id and m.user_id = g.user_id
         where g.organization_id = org and g.role = 'admin' and m.status = 'active')
      else
        (select pg_catalog.count(*) from public.member_role_chapters r
         where r.chapter_id = a.chapter and r.role = 'admin'
           and private.member_offboarding_live_member(org, a.chapter, r.user_id))
      end <= 0
    )
    select pg_catalog.jsonb_agg(case
      when x.status <> 'change' then x.row_data
      when x.row_data ->> 'role' = 'admin' and x.row_data ->> 'action' = 'remove'
        and exists (select 1 from blocked b where b.chapter is not distinct from x.chapter)
        then x.row_data || pg_catalog.jsonb_build_object('status', 'refused', 'reason',
          case when x.chapter is null then 'cannot remove the last organization admin'
               else 'cannot remove the last chapter admin' end)
      when exists (select 1 from rows_in y where y.person = x.person and y.status = 'refused')
        then x.row_data || pg_catalog.jsonb_build_object('status', 'refused', 'reason', 'another change for this person was refused')
      else x.row_data end order by x.pos)
    into decisions from rows_in x;
    exit when decisions = prior;
  end loop;
  state := pg_catalog.jsonb_build_object('organizationId', org, 'actorId', caller, 'rows', decisions);
  return state || pg_catalog.jsonb_build_object('fingerprint', pg_catalog.md5(state::text));
end;
$function$;

CREATE OR REPLACE FUNCTION private.produce_channel_post_alerts(p_post_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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

  author_label := nullif(pg_catalog.btrim(post.author_name), '');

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
      pg_catalog.replace(copy.title, '{name}',
        coalesce(author_label, case when copy.lang = 'es' then 'Un trabajador de la campaña' else 'A campaign worker' end)),
      pg_catalog.replace(copy.body, '{name}',
        coalesce(author_label, case when copy.lang = 'es' then 'Un trabajador de la campaña' else 'A campaign worker' end)),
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
      select pg_catalog.replace(pg_catalog.replace(copy.title, '{name}',
        coalesce(author_label, case when copy.lang = 'es' then 'Un trabajador de la campaña' else 'A campaign worker' end)), '{channel}',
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

-- A function the account deletion review knows keeps its entry, with the new text.
update private.account_lifecycle_trigger_review r
set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where p.oid = any (array[
    'private.pulse_chart_readable(uuid,uuid,text,text)',
    'public.preview_bulk_role_changes(jsonb)',
    'private.produce_channel_post_alerts(uuid)'
  ]::pg_catalog.regprocedure[])
  and r.kind = 'function' and r.schema_name = n.nspname and r.table_name = ''
  and r.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $review$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle review incomplete' using errcode = '55000';
  end if;
end;
$review$;

insert into private.shared_demo_practice_calls (path) values
  ('/rpc/assign_learning_session'),
  ('/rpc/respond_learning_assignment'),
  ('/rpc/verify_learning_completion'),
  ('/rpc/respond_capacity_commitment'),
  ('/rpc/start_capacity_commitment'),
  ('/rpc/verify_capacity_commitment'),
  ('/rpc/record_member_recognition');

do $words$
declare
  entry record;
  held record;
begin
  for entry in select * from (values
      ('cosign.invited', 'en', 'Co-sign invitation', 'A worker invited you to co-sign an alliance issue. Open Forms to review and accept or decline.', 'Co-sign invitation', 'A worker invited you to co-sign a group workplace issue. Open Forms to review and accept or decline.'),
      ('cosign.invited', 'es', 'Invitación para cofirmar', 'Un trabajador te invitó a cofirmar un asunto en alianza. Abre Formularios para revisarlo y aceptar o rechazar.', 'Invitación para cofirmar', 'Un trabajador te invitó a cofirmar un asunto laboral de grupo. Abre Formularios para revisarlo y aceptar o rechazar.'),
      ('cosign.accepted', 'en', 'Co-signer accepted', 'A worker accepted your invitation to co-sign your alliance issue.', 'Co-signer accepted', 'A worker accepted your invitation to co-sign your group workplace issue.'),
      ('cosign.accepted', 'es', 'Cofirma aceptada', 'Un trabajador aceptó tu invitación para cofirmar tu asunto en alianza.', 'Cofirma aceptada', 'Un trabajador aceptó tu invitación para cofirmar tu asunto laboral de grupo.'),
      ('cosign.reaffirm', 'en', 'Re-affirm your co-signature', 'An alliance issue you co-signed was edited. Please review and re-affirm your co-signature.', 'Re-affirm your co-signature', 'A group workplace issue you co-signed was edited. Please review and re-affirm your co-signature.'),
      ('cosign.reaffirm', 'es', 'Reconfirma tu cofirma', 'Se editó un asunto en alianza que cofirmaste. Revísalo y reconfirma tu cofirma.', 'Reconfirma tu cofirma', 'Se editó un asunto laboral de grupo que cofirmaste. Revísalo y reconfirma tu cofirma.'),
      ('cosign.approved', 'en', 'Alliance issue approved', 'An alliance issue you co-signed was approved by a committee member.', 'Group workplace issue approved', 'A group workplace issue you co-signed was approved by a committee member.'),
      ('cosign.approved', 'es', 'Asunto en alianza aprobado', 'Un miembro del comité aprobó un asunto en alianza que cofirmaste.', 'Asunto laboral de grupo aprobado', 'Un miembro del comité aprobó un asunto laboral de grupo que cofirmaste.'),
      ('cosign.withdrew', 'en', 'Co-signer withdrew', 'Someone withdrew their signature from your alliance issue. Open Forms and ask a committee member to review the next step with you.', 'Co-signer withdrew', 'Someone withdrew their signature from your group workplace issue. Open Forms and ask a committee member to review the next step with you.'),
      ('cosign.withdrew', 'es', 'Una cofirma se retiró', 'Alguien retiró su firma de tu asunto de alianza. Abre Formularios y pide a un miembro del comité que revise contigo el siguiente paso.', 'Una cofirma se retiró', 'Alguien retiró su firma de tu asunto laboral de grupo. Abre Formularios y pide a un miembro del comité que revise contigo el siguiente paso.')
    ) as v(key, lang, old_title, old_body, new_title, new_body)
  loop
    select copy.title, copy.body into held from private.notification_copy copy
      where copy.key = entry.key and copy.lang = entry.lang for update;
    if not found or (held.title, held.body) is distinct from (entry.old_title, entry.old_body)
      and (held.title, held.body) is distinct from (entry.new_title, entry.new_body) then
      raise exception 'unreviewed notice words: % %', entry.key, entry.lang using errcode = '55000';
    end if;
    update private.notification_copy copy set title = entry.new_title, body = entry.new_body
      where copy.key = entry.key and copy.lang = entry.lang;
  end loop;
end
$words$;

commit;
