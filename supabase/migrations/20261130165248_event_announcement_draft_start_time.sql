-- UX-UNIONGROUND-TIMES-SHOWN-WITHOUT-A-ZONE-AND-IN-SEVERAL-FORMATS-20261122 (#9530).
-- A shared draft names the meeting's own chapter clock. Existing drafts stay editable as saved.
begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- The installed sweep was last replaced by migration 20261117121800.
do $reviewed_predecessor$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
       where oid = 'private.engagement_follow_up_sweep(integer)'::regprocedure)
    is distinct from 'ccb677b237e06062f05b6488bf84a0e4' then
    raise exception 'unreviewed predecessor: private.engagement_follow_up_sweep' using errcode = '55000';
  end if;
end;
$reviewed_predecessor$;

create or replace function private.engagement_follow_up_sweep(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  since timestamptz;
  ev record;
  poll record;
  voter uuid;
  voters integer;
  notified integer;
  threshold integer;
  drafts integer := 0;
  polls integer := 0;
  location_line text;
  event_zone text;
begin
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid follow-up limit' using errcode = '22023';
  end if;
  select s.installed_at into since from private.automation_follow_up_state s where s.singleton;
  if since is null then
    return pg_catalog.jsonb_build_object('drafts', 0, 'polls', 0);
  end if;

  -- New event -> one draft announcement for the event chapter's stewards.
  for ev in
    select e.id, e.title, e.starts_at, e.location, e.chapter_id, ch.organization_id
    from public.member_events e
    join public.chapters ch on ch.id = e.chapter_id
    join public.organizations o on o.id = ch.organization_id and o.status = 'active'
    where e.cancelled_at is null
      and e.created_at >= since
      and e.created_at >= pg_catalog.now() - interval '1 day'
      and e.starts_at > pg_catalog.now()
      and not exists (
        select 1 from private.engagement_follow_ups f
        where f.source_kind = 'event' and f.source_id = e.id and f.kind = 'announcement_draft'
      )
      and private.organization_feature_enabled(ch.organization_id, 'features.automation.event_announcement_drafts')
    order by e.created_at, e.id
    limit p_limit
  loop
    event_zone := private.group_time_zone(ev.organization_id, ev.chapter_id);
    location_line := case when pg_catalog.btrim(coalesce(ev.location, '')) <> ''
      then pg_catalog.chr(10) || 'Location: ' || pg_catalog.btrim(ev.location) else '' end;
    insert into private.engagement_follow_ups (
      organization_id, chapter_id, source_kind, source_id, kind, state, title, body
    ) values (
      ev.organization_id, ev.chapter_id, 'event', ev.id, 'announcement_draft', 'draft',
      pg_catalog.left('Upcoming: ' || pg_catalog.btrim(ev.title), 120),
      pg_catalog.left(pg_catalog.btrim(ev.title) || pg_catalog.chr(10) || pg_catalog.chr(10)
        || 'Starts: ' || pg_catalog.to_char(ev.starts_at at time zone event_zone, 'Mon FMDD, YYYY, FMHH12:MI AM')
        || ' (' || event_zone || ')'
        || location_line || pg_catalog.chr(10) || pg_catalog.chr(10)
        || 'RSVP in the app under Events.', 4000)
    ) on conflict (source_kind, source_id, kind) do nothing;
    if found then drafts := drafts + 1; end if;
  end loop;

  -- Closed live poll -> results notice to voters, low-participation alert to
  -- its creator.
  for poll in
    select p.id, p.organization_id, p.chapter_id, p.created_by, p.results_visibility
    from public.organization_live_polls p
    join public.organizations o on o.id = p.organization_id and o.status = 'active'
    where p.state = 'closed'
      and p.closed_at >= since
      and p.closed_at >= pg_catalog.now() - interval '7 days'
      and not exists (
        select 1 from private.engagement_follow_ups f
        where f.source_kind = 'live_poll' and f.source_id = p.id::text and f.kind = 'poll_results_notice'
      )
    order by p.closed_at, p.id
    limit p_limit
  loop
    select pg_catalog.count(distinct v.voter_user_id) into voters
    from public.organization_live_poll_votes v
    where v.poll_id = poll.id and v.organization_id = poll.organization_id;

    notified := 0;
    if poll.results_visibility <> 'staff_only'
       and private.organization_feature_enabled(poll.organization_id, 'features.automation.poll_results_notice') then
      for voter in
        select distinct v.voter_user_id
        from public.organization_live_poll_votes v
        join public.organization_memberships m
          on m.organization_id = v.organization_id and m.user_id = v.voter_user_id
         and m.status = 'active' and m.revoked_at is null
        where v.poll_id = poll.id and v.organization_id = poll.organization_id
      loop
        perform private.notify_member(voter, 'poll.results', '{}'::jsonb, 'votes');
        notified := notified + 1;
      end loop;
    end if;
    insert into private.engagement_follow_ups (organization_id, chapter_id, source_kind, source_id, kind, state, recipients)
    values (poll.organization_id, poll.chapter_id, 'live_poll', poll.id::text, 'poll_results_notice',
      case when notified > 0 then 'sent' else 'skipped' end, notified)
    on conflict (source_kind, source_id, kind) do nothing;

    threshold := private.organization_limit(poll.organization_id, 'limits.automation.poll_low_participation_threshold');
    notified := 0;
    if voters < threshold
       and poll.created_by is not null
       and private.organization_feature_enabled(poll.organization_id, 'features.automation.poll_low_participation_alert')
       and exists (
         select 1 from public.organization_memberships m
         where m.organization_id = poll.organization_id and m.user_id = poll.created_by
           and m.status = 'active' and m.revoked_at is null
       )
       and (
         exists (
           select 1 from public.organization_role_grants g
           where g.organization_id = poll.organization_id and g.user_id = poll.created_by
             and g.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
         )
         or exists (
           select 1 from public.member_role_chapters r
           join public.chapters ch on ch.id = r.chapter_id and ch.organization_id = poll.organization_id
           join public.member_chapter_memberships cm
             on cm.user_id = r.user_id and cm.chapter_id = r.chapter_id and cm.status = 'active'
           where r.user_id = poll.created_by
             and r.role in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
         )
       ) then
      perform private.notify_member(poll.created_by, 'poll.low_participation', '{}'::jsonb, 'general');
      notified := 1;
    end if;
    insert into private.engagement_follow_ups (organization_id, chapter_id, source_kind, source_id, kind, state, recipients)
    values (poll.organization_id, poll.chapter_id, 'live_poll', poll.id::text, 'poll_low_participation_alert',
      case when notified > 0 then 'sent' else 'skipped' end, notified)
    on conflict (source_kind, source_id, kind) do nothing;
    polls := polls + 1;
  end loop;

  return pg_catalog.jsonb_build_object('drafts', drafts, 'polls', polls);
end;
end;
$function$;

commit;
