-- Rollback for supabase/migrations/20261221067208_clear_deleted_account_notice_names.sql
-- (#15601). It stops keeping track of whom a notification names, so from then on
-- deleting an account again leaves the person's name in notifications other
-- members already received. Fix forward instead unless sending notifications or
-- deleting an account is failing.
--
-- It CANNOT bring back a name that was cleared: nothing stores them, on purpose.
-- "Deleted account" and "Someone" stay in those notifications. Applying the
-- migration again links the remaining names to their accounts again.
--
-- After a removal, "Send again" on an invitation without an address ends in a
-- constraint error (23514) and sends nothing: the earlier function does not know
-- such a row, and the website and the apps offer no button for it.
--
-- It also stops the daily end dates for contact details. What was removed stays
-- removed, and so do the checks and the two columns that allow such a row, while
-- one exists; to apply the migration again after that, fix forward.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $gate$ begin perform private.lock_case_graph(array[]::uuid[], array[]::uuid[]); end; $gate$;

do $guard$
declare
  pin record;
begin
  for pin in select * from (values
    ('private.notify_member(uuid,text,jsonb,text)', '87c1884c563607211e46e363da019a90'),
    ('private.notify_appointment_steward(uuid,text,jsonb,text)', '2a6b3d639de601bed977a3e5c416b411'),
    ('private.dispatch_due_here_reminders(integer)', '76d4fbad6651dcce9f96bec7db37bb50'),
    ('private.issue_new_member_starter_items(uuid,uuid,uuid)', 'cf576a0c2931f693808d7157454be6b6'),
    ('private.produce_channel_post_alerts(uuid)', '430409e688cbe673ab8a5d9e14c8cc3e'),
    ('private.clear_deleted_account_identity(uuid[],text[],timestamp with time zone)', '3447e00f33d71384ae8bb72c83beab61'),
    ('private.clear_deleted_account_identity_before_delete()', 'f80c7318e091e8bd17c90e8b5d57e848'),
    ('public.resend_member_invitation(uuid,text)', 'b4bc0a91fbc16126e56e3e115c3a6346'),
    ('public.resend_organization_founder_invitation(uuid,text)', 'd19ba024168910b5f7e964f0218b7c0c')
  ) as installed(signature, digest) loop
    if pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure(pin.signature))) is distinct from pin.digest then
      raise exception 'not the definition this migration installed: %', pin.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
end;
$guard$;

do $retention$
declare
  job_id bigint;
  old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    select jobid, command into job_id, old_command from cron.job
     where jobname = 'union-ground-organization-retention';
    if job_id is not null then
      perform cron.alter_job(job_id, command := pg_catalog.replace(pg_catalog.replace(old_command, ' select private.clear_deleted_account_notice_names(null, 20000);', ''), ' select private.clear_expired_contact_details();', ''));
    end if;
  end if;
end;
$retention$;

CREATE OR REPLACE FUNCTION private.notify_member(p_user_id uuid, p_key text, p_args jsonb DEFAULT '{}'::jsonb, p_kind text DEFAULT 'general'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_user_id is null then
    return;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  recipient_lang text;
  copy_row private.notification_copy;
  rendered_title text;
  rendered_body text;
  arg record;
begin
  if p_kind in ('deadlines', 'cases', 'forms', 'votes', 'events', 'tasks', 'appointments')
    and exists (
      select 1
      from private.member_stress_ledger l
      where l.user_id = p_user_id
    )
  then
    return;
  end if;

  select coalesce(p.language, 'en') into recipient_lang
  from public.member_profiles p where p.id = p_user_id;

  select * into copy_row
  from private.notification_copy c
  where c.key = p_key and c.lang = coalesce(recipient_lang, 'en');

  if copy_row.key is null then
    select * into copy_row
    from private.notification_copy c
    where c.key = p_key and c.lang = 'en';
  end if;

  if copy_row.key is null then
    raise exception 'unknown notification copy key: %', p_key;
  end if;

  rendered_title := copy_row.title;
  rendered_body := copy_row.body;

  for arg in select key, value from pg_catalog.jsonb_each_text(coalesce(p_args, '{}'::jsonb) - 'notice_ballot_id')
  loop
    rendered_title := pg_catalog.replace(rendered_title, '{' || arg.key || '}', arg.value);
    rendered_body := pg_catalog.replace(rendered_body, '{' || arg.key || '}', arg.value);
  end loop;

  insert into public.member_notifications (user_id, title, body, kind, copy_key, source_chapter_id, notice_ballot_id)
  values (p_user_id, rendered_title, rendered_body, p_kind, p_key, private.current_member_chapter(),
    case when p_kind = 'votes' and p_key in ('vote.opened', 'vote.closing', 'vote.results')
      then nullif(p_args ->> 'notice_ballot_id', '') end);
end;
end;
$function$;
revoke all on function private.notify_member(uuid,text,jsonb,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.notify_appointment_steward(p_user_id uuid, p_key text, p_args jsonb DEFAULT '{}'::jsonb, p_kind text DEFAULT 'appointments'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  actor uuid := (select auth.uid());
  coalesce_window constant interval := interval '7 days';
  open_window private.appointment_steward_notice_windows%rowtype;
  recipient_lang text;
  copy_row private.notification_copy;
  rendered_title text;
  rendered_body text;
  arg record;
  inserted_id uuid;
begin
  if p_user_id is null
     or actor is null
     or actor = p_user_id
     or p_kind is distinct from 'appointments'
     or p_key not in (
       'appointment.booked.steward',
       'appointment.cancelled.steward',
       'appointment.rescheduled.steward'
     )
  then
    perform private.notify_member(p_user_id, p_key, p_args, p_kind);
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'appointment_steward_notice:' || p_user_id::text || ':' || actor::text, 0));

  delete from private.appointment_steward_notice_windows w
   where w.window_started_at <= pg_catalog.now() - coalesce_window;

  select w.* into open_window
    from private.appointment_steward_notice_windows w
   where w.steward_id = p_user_id and w.member_id = actor
   for update;

  if open_window.notification_id is not null then
    select coalesce(p.language, 'en') into recipient_lang
      from public.member_profiles p where p.id = p_user_id;
    select * into copy_row from private.notification_copy c
     where c.key = p_key and c.lang = coalesce(recipient_lang, 'en');
    if copy_row.key is null then
      select * into copy_row from private.notification_copy c
       where c.key = p_key and c.lang = 'en';
    end if;
    if copy_row.key is null then
      raise exception 'unknown notification copy key: %', p_key;
    end if;
    rendered_title := copy_row.title;
    rendered_body := copy_row.body;
    for arg in select key, value from pg_catalog.jsonb_each_text(coalesce(p_args, '{}'::jsonb))
    loop
      rendered_title := pg_catalog.replace(rendered_title, '{' || arg.key || '}', arg.value);
      rendered_body := pg_catalog.replace(rendered_body, '{' || arg.key || '}', arg.value);
    end loop;

    update public.member_notifications n
       set title = rendered_title,
           body = rendered_body,
           read_at = null,
           created_at = pg_catalog.now()
     where n.id = open_window.notification_id
       and n.user_id = p_user_id;
    if found then
      update private.appointment_steward_notice_windows w
         set coalesced_actions = w.coalesced_actions + 1
       where w.steward_id = p_user_id and w.member_id = actor;
      return;
    end if;
    -- The steward deleted the notice; start a new window below.
    delete from private.appointment_steward_notice_windows w
     where w.steward_id = p_user_id and w.member_id = actor;
  end if;

  perform private.notify_member(p_user_id, p_key, p_args, p_kind);
  -- notify_member returns nothing; this pair's advisory lock is held and each
  -- appointment RPC writes one steward-facing notice, so the newest
  -- appointments notice this transaction wrote for the steward is ours. None
  -- exists when notify_member dropped it (stress ledger).
  select n.id into inserted_id
    from public.member_notifications n
   where n.user_id = p_user_id
     and n.kind = 'appointments'
     and n.created_at = pg_catalog.now()
     and not exists (
       select 1 from private.appointment_steward_notice_windows w
        where w.notification_id = n.id
     )
   order by n.id desc
   limit 1;
  if inserted_id is not null then
    insert into private.appointment_steward_notice_windows (steward_id, member_id, notification_id)
    values (p_user_id, actor, inserted_id);
  end if;
end;
end;
$function$;
revoke all on function private.notify_appointment_steward(uuid,text,jsonb,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.dispatch_due_here_reminders(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  reminder record;
  target_space uuid;
  space_chapter text;
  org uuid;
  author_name text;
  recipient uuid;
  preference_decision text;
  reached integer;
  suppressed integer;
  delivered_count integer := 0;
  failed_count integer := 0;
  delivery_error boolean := false;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid dispatch limit' using errcode = '22023';
  end if;
  begin
    for reminder in
      select due.*
      from public.member_message_reminders due
      where due.status = 'scheduled'
        and due.audience = 'here'
        and due.source_kind = 'space'
        and due.remind_at <= pg_catalog.now()
      order by due.remind_at, due.id
      limit p_limit
      for update skip locked
    loop
      begin
        target_space := case
          when reminder.source_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then reminder.source_ref::uuid end;
        select s.chapter_id, c.organization_id into space_chapter, org
        from public.chapter_spaces s
        join public.chapters c on c.id = s.chapter_id
        where s.id = target_space and s.archived_at is null;
        -- The switch and the creator's standing are re-checked at fire time:
        -- a creator who left the channel's staff no longer reaches it.
        if org is null
           or not private.organization_feature_enabled(org, 'features.messaging.remind_here')
           or not private.remind_here_staff_reads_space(reminder.owner_id, target_space) then
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
          failed_count := failed_count + 1;
          continue;
        end if;

        select coalesce(nullif(pg_catalog.btrim(p.full_name), ''), 'A steward') into author_name
        from public.member_profiles p where p.id = reminder.owner_id;
        author_name := coalesce(author_name, 'A steward');

        reached := 0;
        suppressed := 0;
        for recipient in
          select candidate.user_id
          from (
            select g.user_id from public.organization_role_grants g
            where g.organization_id = org
              and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
            union
            select rc.user_id from public.member_role_chapters rc
            where rc.chapter_id = space_chapter
              and rc.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
          ) candidate
          where private.remind_here_staff_reads_space(candidate.user_id, target_space)
          order by candidate.user_id
          limit 200
        loop
          preference_decision := private.channel_alert_decision(org, target_space, recipient, 'here');
          insert into private.channel_here_reminder_deliveries
            (reminder_id, recipient_id, delivery_status, suppression_reason)
          values (reminder.id, recipient,
            case when preference_decision = 'deliver' then 'delivered' else 'suppressed' end,
            case when preference_decision = 'deliver' then null else preference_decision end)
          on conflict (reminder_id, recipient_id) do nothing;
          if found then
            if preference_decision = 'deliver' then
              perform private.notify_member(
                recipient, 'reminder.here',
                pg_catalog.jsonb_build_object('name', author_name), 'messages');
              reached := reached + 1;
            else
              suppressed := suppressed + 1;
            end if;
          end if;
        end loop;

        update public.member_message_reminders
        set status = 'delivered', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
        where id = reminder.id;

        insert into public.organization_audit_ledger (
          organization_id, domain, event_type, action, actor_user_id,
          entity_type, entity_id, idempotency_key, metadata
        ) values (
          org, 'messages', 'message.remind_here.delivered', 'send', reminder.owner_id,
          'message', reminder.id::text, extensions.gen_random_uuid(),
          pg_catalog.jsonb_build_object('sourceKind', 'space', 'sourceId', target_space::text,
            'deliveredCount', reached, 'suppressedCount', suppressed)
        );
        delivered_count := delivered_count + 1;
      exception when others then
        failed_count := failed_count + 1;
        delivery_error := true;
        raise warning 'here reminder delivery failed (%)', sqlstate;
        begin
          update public.member_message_reminders
          set status = 'failed', delivered_at = pg_catalog.now(), updated_at = pg_catalog.now()
          where id = reminder.id;
        exception when others then
          null;
        end;
      end;
    end loop;
  exception when others then
    raise warning 'here reminder dispatch failed (%)', sqlstate;
    return pg_catalog.jsonb_build_object('delivered', 0, 'failed', 0, 'error', true);
  end;
  return pg_catalog.jsonb_build_object('delivered', delivered_count, 'failed', failed_count, 'error', delivery_error);
end;
end;
end;
$function$;
revoke all on function private.dispatch_due_here_reminders(integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.issue_new_member_starter_items(p_organization_id uuid, p_user_id uuid, p_added_by uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_organization_id is null or p_user_id is null then
    return false;
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  v_chapter text;
  v_chapter_name text;
  v_name text;
  v_lang text;
  v_checklist text;
  v_line text;
  v_workstream text;
  v_claims text;
  v_claim_sub text;
begin
  if not private.organization_feature_enabled(p_organization_id, 'features.guidance_onboarding.new_member_starter_items') then
    return false;
  end if;
  -- Resolve the member's active chapter before claiming issuance. A member
  -- without one can be retried after chapter assignment.
  select nullif(pg_catalog.btrim(p.full_name), ''), case when p.language = 'es' then 'es' else 'en' end, c.id, c.name
  into v_name, v_lang, v_chapter, v_chapter_name
  from public.member_profiles p
  left join public.chapters c on c.id = p.chapter_id and c.organization_id = p_organization_id
    and exists (select 1 from public.member_chapter_memberships m
      where m.user_id = p.id and m.chapter_id = c.id and m.status = 'active')
  where p.id = p_user_id;

  if v_chapter is null then
    return false;
  end if;
  -- Exactly one set per membership, claimed only when a task can be created.
  update public.organization_memberships
  set starter_items_issued_at = pg_catalog.clock_timestamp()
  where organization_id = p_organization_id and user_id = p_user_id
    and status = 'active' and starter_items_issued_at is null;
  if not found then
    return false;
  end if;

    -- The organization's own active onboarding steps become the checklist,
    -- within the task description bound.
    v_checklist := '';
    for v_line in
      select '- [ ] ' || pg_catalog.btrim(s.title) from public.organization_onboarding_steps s
      where s.organization_id = p_organization_id and s.active
      order by s.position, s.id limit 100
    loop
      exit when pg_catalog.char_length(v_checklist) + pg_catalog.char_length(v_line) + 1 > 2000;
      v_checklist := v_checklist || case when v_checklist = '' then '' else pg_catalog.chr(10) end || v_line;
    end loop;
    -- A task must name one of the chapter's workstreams. 'General' is the
    -- column default every chapter was given when workstreams were introduced
    -- (20260728221223); a chapter created since then that has none gets it
    -- here, exactly as that migration did, rather than a task that cannot be
    -- filed.
    select w.name into v_workstream from public.chapter_workstreams w
    where w.chapter_id = v_chapter and w.archived_at is null
    order by (w.name = 'General') desc, w.created_at, w.name
    limit 1;
    if v_workstream is null then
      insert into public.chapter_workstreams (chapter_id, name, created_by)
      values (v_chapter, 'General', null)
      on conflict (chapter_id, name) do nothing;
      v_workstream := 'General';
    end if;
    v_claims := pg_catalog.current_setting('request.jwt.claims', true);
    v_claim_sub := pg_catalog.current_setting('request.jwt.claim.sub', true);
    perform pg_catalog.set_config('request.jwt.claims',
      pg_catalog.jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text, true);
    perform pg_catalog.set_config('request.jwt.claim.sub', p_user_id::text, true);
    insert into public.chapter_tasks (
      chapter_id, title, description, status, priority, workstream,
      assignee_id, start_date, due_date, progress, blocked, milestone, order_index, task_type
    ) values (
      v_chapter, case when v_lang = 'es' then 'Primeros pasos' else 'Get started' end,
      v_checklist, 'to_do', 'medium', v_workstream,
      p_user_id, null, null, 0, false, false, 0, 'general'
    );
    perform pg_catalog.set_config('request.jwt.claims', coalesce(v_claims, ''), true);
    perform pg_catalog.set_config('request.jwt.claim.sub', coalesce(v_claim_sub, ''), true);
  -- The mentor prompt goes to the person who added the member, only while
  -- they are still an active member of the same organization.
  if p_added_by is not null and p_added_by <> p_user_id and v_name is not null and exists (
    select 1 from public.organization_memberships om
    where om.organization_id = p_organization_id and om.user_id = p_added_by and om.status = 'active'
  ) then
    perform private.notify_member(p_added_by, 'member.mentor_pairing',
      pg_catalog.jsonb_build_object('name', v_name, 'chapter', coalesce(v_chapter_name, '')), 'general');
  end if;
  return true;
end;

end;
$function$;
revoke all on function private.issue_new_member_starter_items(uuid,uuid,uuid) from public, anon, authenticated, service_role;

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
revoke all on function private.produce_channel_post_alerts(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.clear_deleted_account_identity(p_user_ids uuid[], p_emails text[], p_through timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(p_user_ids, array[]::uuid[]);
  update public.member_invitations i
  set normalized_email = '', full_name = 'Deleted account', first_name = 'Deleted', initials = 'D',
    status = case when i.status in ('accepted', 'revoked') then i.status else 'superseded' end,
    token_hash = null, failure_code = null, learning_revoke_held_at = null
  where i.normalized_email <> ''
    and case
      when i.status = 'accepted' then i.auth_user_id = any(p_user_ids)
        or (i.auth_user_id is null and i.normalized_email = any(p_emails))
      when i.status in ('pending', 'accepting') then i.auth_user_id = any(p_user_ids)
        or (i.kind = 'reactivation' and i.normalized_email = any(p_emails))
      else i.normalized_email = any(p_emails) and i.created_at <= p_through
    end;
  update public.member_requests r
  set invitee_name = null, invitee_email = null, note = null
  where r.kind = 'invitation_suggestion' and r.status <> 'pending'
    and r.invitee_email = any(p_emails) and r.created_at <= p_through;
  update public.organization_import_rows row_item
  set normalized_data = '{}'::jsonb
  where row_item.normalized_data <> '{}'::jsonb
    and (row_item.normalized_data ->> '_resolved_member_id' = any(p_user_ids::text[])
      or pg_catalog.lower(pg_catalog.btrim(row_item.normalized_data ->> 'member_id')) = any(p_user_ids::text[])
      or (row_item.created_at <= p_through
        and pg_catalog.lower(pg_catalog.btrim(coalesce(row_item.normalized_data ->> 'email',
          row_item.normalized_data ->> 'member_email'))) = any(p_emails)));
end;
$function$;
revoke all on function private.clear_deleted_account_identity(uuid[],text[],timestamp with time zone) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.clear_deleted_account_identity_before_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  addresses text[];
begin
  perform private.lock_case_graph(array[old.id], array[]::uuid[]);
  -- An account being set up for an invitation is removed when that fails; the
  -- invitation is still open and keeps what it was sent with.
  if coalesce(old.raw_app_meta_data ->> 'union_ground_provisioning', '') = 'pending'
    and not exists (select 1 from public.member_invitations i where i.auth_user_id = old.id and i.status = 'accepted') then
    return old;
  end if;
  -- The address now, and the one each accepted invitation went to: a person
  -- may have changed it since.
  select coalesce(pg_catalog.array_agg(distinct known.address), array[]::text[]) into addresses
  from (
    select pg_catalog.lower(pg_catalog.btrim(old.email::text)) as address
    union all
    select i.normalized_email from public.member_invitations i
    where i.auth_user_id = old.id and i.status = 'accepted'
  ) known
  where known.address <> '' and not exists (
    select 1 from auth.users other
    where other.id <> old.id and pg_catalog.lower(pg_catalog.btrim(other.email::text)) = known.address
  );
  perform private.clear_deleted_account_identity(array[old.id], addresses, 'infinity'::timestamptz);
  return old;
end;
$function$;
revoke all on function private.clear_deleted_account_identity_before_delete() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.resend_member_invitation(p_invitation_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Installed Main carries this routine wrapped by the reviewed case-graph
  -- entry block of 20260907151000 (gate before declaration initializers);
  -- re-emitting it keeps that outer gate.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  caller_chapter text := private.require_member_invitation_manager_chapter();
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  old_row public.member_invitations%rowtype;
  new_row public.member_invitations%rowtype;
begin
  if caller is null
     or not (private.member_has_chapter_role(caller_chapter, array['admin'])
             or private.member_invitation_chapter_presided(caller_chapter)
             or private.advisor_reaches_chapter(caller_chapter)) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  select p.chapter_id into caller_chapter
  from public.member_profiles p where p.id = caller;
  if caller_chapter is null then
    raise exception 'invitation not permitted' using errcode = '42501';
  end if;
  if not private.consume_member_invitation_admin_limit(
    'admin:' || caller::text, 'resend-hour', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_resend_admin_hourly'), interval '1 hour'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;
  if clean_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid invitation request' using errcode = '22023';
  end if;

  -- An invitation of any chapter the caller administers in the selected
  -- organization; every other id gets the same no-op answer as a missing one.
  select * into old_row
  from public.member_invitations
  where id = p_invitation_id
    and (private.member_invitation_chapter_administrable(chapter_id)
         or (initial_role is null and kind = 'provision'
             and private.member_invitation_chapter_presided(chapter_id))
         -- #14661: an Advisor manages invitations they could have sent.
         or (kind = 'provision' and (initial_role is null or initial_role in ('steward','coordinator','advisor'))
             and private.advisor_reaches_chapter(chapter_id)))
  for update;
  if not found or old_row.status not in ('pending', 'delivery_failed', 'expired') then
    return pg_catalog.jsonb_build_object('accepted', true, 'send', false);
  end if;
  if not private.consume_member_invitation_admin_limit(
    'invitation:' || old_row.id::text, 'invitation-resend-hour', private.organization_limit(private.current_member_organization(), 'limits.security.invitation_resend_per_invite_hourly'), interval '1 hour'
  ) then
    raise exception 'invitation rate limited' using errcode = 'P0001';
  end if;

  update public.member_invitations
  set status = 'superseded', token_hash = null, failure_code = null
  where id = old_row.id;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     replaces_id, expires_at, kind, source)
  values
    (old_row.normalized_email, old_row.full_name, old_row.first_name,
     old_row.initials, old_row.chapter_id, old_row.initial_role, old_row.locale,
     clean_hash, 'pending', old_row.delivery_version + 1, caller, old_row.id,
     clock_timestamp() + case when old_row.source = 'roster' then interval '7 days' else interval '15 minutes' end,
     old_row.kind, old_row.source)
  returning * into new_row;
  perform private.learning_journal_append('invitation_send', 'public.member_invitations', new_row.id::text);

  perform private.audit_member_invitation(
    new_row.id, new_row.chapter_id, caller, 'invite_resent',
    pg_catalog.jsonb_build_object('chapterId', new_row.chapter_id,
      'deliveryVersion', new_row.delivery_version,
      'replacesInvitationId', old_row.id)
  );

  return pg_catalog.jsonb_build_object(
    'accepted', true,
    'send', true,
    'invitationId', new_row.id,
    'deliveryVersion', new_row.delivery_version,
    'expiresAt', new_row.expires_at,
    'normalizedEmail', new_row.normalized_email,
    'fullName', new_row.full_name,
    'locale', new_row.locale,
    'source', new_row.source
  );
end;
end;
$function$;
revoke all on function public.resend_member_invitation(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.resend_member_invitation(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION public.resend_organization_founder_invitation(p_invitation_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  clean_hash text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_token_hash, '')));
  org_id uuid;
  old_row public.member_invitations%rowtype;
  new_row public.member_invitations%rowtype;
begin
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if clean_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid founder invitation' using errcode = '22023';
  end if;

  select * into old_row
  from public.member_invitations
  where id = p_invitation_id and kind = 'founder' and invited_by is null
  for update;
  if not found or old_row.status not in ('pending', 'delivery_failed', 'expired') then
    return pg_catalog.jsonb_build_object('status', 'unavailable', 'send', false);
  end if;

  -- Every operator-issued founder resend honors the platform stop ledger,
  -- including an accepting invitation whose acceptance failed after a stop.
  -- The graph gate already serializes this predicate with both stop paths.
  if exists (
    select 1 from private.public_interest_suppressions s
    where s.suppression_scope_hash = private.public_interest_suppression_scope(old_row.normalized_email)
  ) then
    return pg_catalog.jsonb_build_object('status', 'unavailable', 'send', false);
  end if;

  -- Once the organization has an administrator, the founder step is over:
  -- the administrator invites everyone else from the admin desk.
  select c.organization_id into org_id from public.chapters c where c.id = old_row.chapter_id;
  if exists (
    select 1 from public.organization_role_grants g
    where g.organization_id = org_id and g.role = 'admin'
  ) then
    return pg_catalog.jsonb_build_object('status', 'unavailable', 'send', false);
  end if;

  update public.member_invitations
  set status = 'superseded', token_hash = null, failure_code = null
  where id = old_row.id;

  insert into public.member_invitations
    (normalized_email, full_name, first_name, initials, chapter_id,
     initial_role, locale, token_hash, status, delivery_version, invited_by,
     replaces_id, expires_at, kind)
  values
    (old_row.normalized_email, old_row.full_name, old_row.first_name,
     old_row.initials, old_row.chapter_id, null, old_row.locale,
     clean_hash, 'pending', old_row.delivery_version + 1, null, old_row.id,
     pg_catalog.clock_timestamp() + interval '15 minutes', 'founder')
  returning * into new_row;

  perform private.audit_member_invitation(
    new_row.id, new_row.chapter_id, null, 'invite_resent',
    pg_catalog.jsonb_build_object('chapterId', new_row.chapter_id,
      'deliveryVersion', new_row.delivery_version,
      'replacesInvitationId', old_row.id)
  );

  return pg_catalog.jsonb_build_object(
    'status', 'invited',
    'send', true,
    'organizationId', org_id,
    'invitationId', new_row.id,
    'deliveryVersion', new_row.delivery_version,
    'expiresAt', new_row.expires_at,
    'normalizedEmail', new_row.normalized_email,
    'fullName', new_row.full_name,
    'locale', new_row.locale);
end;
end;
$function$;
revoke all on function public.resend_organization_founder_invitation(uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.resend_organization_founder_invitation(uuid,text) to service_role;

drop function private.clear_expired_contact_details();
drop function private.clear_suggestion_notice_names(uuid[], boolean);
drop function private.clear_deleted_account_notice_names(uuid, integer);
drop function private.deleted_account_label(text);
drop table private.member_notification_named_accounts;

delete from private.account_lifecycle_trigger_review r
where (r.kind = 'trigger' and r.schema_name = 'private' and r.table_name = 'member_notification_named_accounts')
  or (r.kind = 'function' and r.schema_name = 'private'
    and (r.object_name like 'clear\_deleted\_account\_notice\_names(%' or r.object_name like 'deleted\_account\_label(%'
      or r.object_name like 'clear\_suggestion\_notice\_names(%'));

-- The checks go back unless a row whose details were removed needs the new ones.
do $checks$
begin
  if not exists (select 1 from public.member_invitations where normalized_email = '' and status in ('expired', 'delivery_failed')) then
    alter table public.member_invitations drop constraint member_invitations_normalized_email_check;
    alter table public.member_invitations add constraint member_invitations_normalized_email_check check (
      (normalized_email = '' and status in ('accepted', 'revoked', 'superseded') and token_hash is null)
      or (
        normalized_email = pg_catalog.lower(pg_catalog.btrim(normalized_email))
        and pg_catalog.char_length(normalized_email) between 3 and 254
        and normalized_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
      )
    );
  end if;
  if not exists (select 1 from public.union_document_contributions where contact_removed_at is not null or notify_details_removed_at is not null) then
    alter table public.union_document_contributions
      drop constraint union_document_contributions_contact_shape,
      drop constraint union_document_contributions_notify_shape,
      drop column notify_details_removed_at,
      drop column contact_removed_at,
      alter column contact_name set not null,
      alter column contact_role set not null,
      alter column contact_email set not null,
      add constraint union_document_contributions_notify_shape check (
        (notify_via = 'email' and notify_phone is null and notify_mail_address is null)
        or (notify_via = 'text' and notify_phone is not null and notify_mail_address is null)
        or (notify_via = 'mail' and notify_mail_address is not null and notify_phone is null)
      );
  end if;
end;
$checks$;
update private.account_lifecycle_trigger_review r
set definition_hash = s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = r.kind and s.schema_name = r.schema_name and s.table_name = r.table_name and s.object_name = r.object_name
  and s.kind = 'function' and s.schema_name = 'private'
  and s.object_name like any (array['notify\_member(%', 'notify\_appointment\_steward(%', 'dispatch\_due\_here\_reminders(%', 'issue\_new\_member\_starter\_items(%', 'produce\_channel\_post\_alerts(%', 'clear\_deleted\_account\_identity(%', 'clear\_deleted\_account\_identity\_before\_delete(%']);

commit;
