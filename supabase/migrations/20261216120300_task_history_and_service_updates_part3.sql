begin;
-- Part 3 of 4 of the former single file 20261216010000_task_history_and_service_updates.sql,
-- which was never applied: it exceeded the hosted apply route's time limit as one transaction.
-- Sections 10, 11, statements unchanged. Parts apply in stamp order; roll back in reverse.
set local search_path = pg_catalog;
-- One atomic apply. The catalog, per-function guards and local settings
-- follow the source sections. Locks are transaction-scoped, not section-scoped.
-- The two organization_job_runs indexes must be prebuilt outside this file.
-- Roll back only before activation and after draining writers.

do $settings$
begin
  perform pg_catalog.set_config('batch_20261216.lock_timeout', pg_catalog.current_setting('lock_timeout'), true);
  perform pg_catalog.set_config('batch_20261216.statement_timeout', pg_catalog.current_setting('statement_timeout'), true);
  perform pg_catalog.set_config('batch_20261216.quote_all_identifiers', pg_catalog.current_setting('quote_all_identifiers'), true);
end;
$settings$;

-- Take the same transaction lock used by the reward and message sections
-- before locking any application table. Otherwise a task writer holding the
-- graph lock could block on our activity CHECK while we wait for that writer.
set local lock_timeout = '3s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: qa_reply_and_action_publication_notices | #13855 | forward source 432620277693c53e7048e3a8ca6a1dd316640670
-- #13855: official answers and first action publications.
-- No outbound control or preference change. Only the new Events setting is inserted.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- Guard all five replacements against the installed, pre-notice definitions.
do $review$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.general_notice_outbound_topic(text)'::regprocedure))
     is distinct from '843d294a195fa8af15e753ab5c9459e1' then
    raise exception 'unreviewed predecessor: private.general_notice_outbound_topic' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.enqueue_notification_deliveries()'::regprocedure))
     is distinct from '2d5df6d6e523db3e8ed4f6a24756bb94' then
    raise exception 'unreviewed predecessor: private.enqueue_notification_deliveries' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.claim_notification_deliveries(text,integer)'::regprocedure))
     is distinct from '6aaf3881c106353864d11720912c6e4c' then
    raise exception 'unreviewed predecessor: public.claim_notification_deliveries' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('public.authorize_native_push_dispatch(uuid,integer,bigint,uuid,text,text,text,text)'::regprocedure))
     is distinct from '7705421479e328cff99dfe8c4aef7d60' then
    raise exception 'unreviewed predecessor: public.authorize_native_push_dispatch' using errcode = '55000';
  end if;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef(
      'public.save_digital_action(text,uuid,text,text,text,text,text,integer,timestamptz,timestamptz)'::regprocedure))
      is distinct from 'd327995350e33f82d65bd926de67ba85' then
    raise exception 'unreviewed predecessor: public.save_digital_action' using errcode='55000';
  end if;
end;
$review$;

-- Serialize cutover with saves. Unlike published_at, this survives a return to draft.
lock table public.digital_actions in share row exclusive mode;
create table private.collective_action_publications (
  organization_id uuid not null,
  action_id uuid not null,
  primary key (organization_id, action_id),
  foreign key (organization_id, action_id) references public.digital_actions(organization_id, id) on delete cascade
);
create table private.collective_action_notice_sources (
  notification_id uuid primary key,
  organization_id uuid not null,
  action_id uuid not null,
  foreign key (organization_id, action_id) references private.collective_action_publications(organization_id, action_id) on delete cascade
);
create index collective_action_notice_sources_action_idx on private.collective_action_notice_sources(organization_id,action_id);
alter table private.collective_action_publications enable row level security;
alter table private.collective_action_publications force row level security;
alter table private.collective_action_notice_sources enable row level security;
alter table private.collective_action_notice_sources force row level security;
revoke all on private.collective_action_publications, private.collective_action_notice_sources from public,anon,authenticated,service_role;

-- Do not replay legacy publications. A draft with no reliable save history
-- is ambiguous: only known never-published drafts are eligible after cutover.
insert into private.collective_action_publications (organization_id,action_id)
select a.organization_id,a.id from public.digital_actions a
left join (
  select organization_id,entity_id,pg_catalog.bool_or(metadata->>'status'='published') as published
  from public.organization_intelligence_audit_events
  where entity_kind='digital_action' and event_type='digital_action_saved'
  group by organization_id,entity_id
) h on h.organization_id=a.organization_id and h.entity_id=a.id::text
where a.status<>'draft' or h.published is distinct from false;

create trigger a00_case_graph_lock before insert or update or delete on private.collective_action_publications
for each statement execute function private.lock_case_graph_statement();
create trigger a00_case_graph_lock before insert or update or delete on private.collective_action_notice_sources
for each statement execute function private.lock_case_graph_statement();

-- Neither child has a direct Auth or case column. Both are in the FK closure.
create trigger z99_case_graph_keys before insert or update or delete on private.collective_action_notice_sources
for each row execute function private.lock_case_graph_row_keys('', '');
create trigger z99_case_graph_keys before insert or update or delete on private.collective_action_publications
for each row execute function private.lock_case_graph_row_keys('', '');

-- Join's selected membership and window, evaluated per recipient rather
-- than against the publisher's auth.uid(). No participant/manager expansion.
create function private.collective_action_notice_audience(p_org uuid,p_action uuid,p_member uuid)
returns table (recipient uuid, lang text, chapter text)
language sql stable security definer set search_path = '' as $function$
  select distinct p.id,p.language,a.chapter_id
  from public.digital_actions a
  join public.organizations o on o.id=a.organization_id and o.status='active'
  join public.chapters c on c.organization_id=o.id and (a.chapter_id is null or c.id=a.chapter_id)
  join public.member_profiles p on p.chapter_id=c.id
  join public.member_chapter_memberships cm on cm.user_id=p.id and cm.chapter_id=c.id and cm.status='active'
  join public.organization_memberships om on om.user_id=p.id and om.organization_id=o.id and om.status='active'
  where a.organization_id=p_org and a.id=p_action and a.status='published'
    and (p_member is null or p.id=p_member)
    and (a.starts_at is null or a.starts_at<=pg_catalog.now())
    and (a.ends_at is null or a.ends_at>=pg_catalog.now())
    and private.organization_feature_enabled(p_org,'features.notifications.collective_action_published');
$function$;
revoke all on function private.collective_action_notice_audience(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function private.notify_collective_action_publication(p_org uuid,p_action uuid)
returns void language plpgsql security definer set search_path = '' as $function$
begin
  perform private.lock_case_graph(array[auth.uid()],array[]::uuid[]);
  -- Consume even when off, empty, expired or not open yet. Never backfill.
  insert into private.collective_action_publications(organization_id,action_id)
    values(p_org,p_action) on conflict do nothing;
  if not found then return; end if;
  if pg_catalog.current_setting('session_replication_role') <> 'origin'
     or not private.organization_feature_enabled(p_org,'features.notifications.collective_action_published')
     or exists (select 1 from private.member_stress_ledger where user_id=auth.uid()) then return; end if;

  with notices as (
    insert into public.member_notifications(user_id,title,body,kind,copy_key,source_chapter_id,organization_id)
    select u.recipient,
      case when u.lang='es' then 'Se publicó una acción en la que puedes participar'
           else 'An action you can join was published' end,
      '', 'general', 'digital_action.published', u.chapter, p_org
    from private.collective_action_notice_audience(p_org,p_action,null) u
    order by u.recipient
    returning id
  )
  insert into private.collective_action_notice_sources(notification_id,organization_id,action_id)
    select id,p_org,p_action from notices;
end;
$function$;
revoke all on function private.notify_collective_action_publication(uuid,uuid) from public,anon,authenticated,service_role;

create function private.collective_action_push_allowed(p_notification uuid,p_member uuid,p_org uuid,p_chapter text)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from private.collective_action_notice_sources s
    cross join lateral private.collective_action_notice_audience(s.organization_id,s.action_id,p_member) u
    join public.member_profiles p on p.id=u.recipient
    where s.notification_id=p_notification and s.organization_id=p_org
      and u.recipient=p_member and u.chapter is not distinct from p_chapter
      and (p.notification_prefs->'events') is distinct from 'false'::jsonb);
$function$;
revoke all on function private.collective_action_push_allowed(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;


create function private.notify_member_qa_official_reply()
returns trigger
language plpgsql security definer set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  -- Historical imports and maintenance without a signed-in officer stay silent.
  if new.kind <> 'official' or new.deleted_at is not null
     or new.author_user_id is distinct from auth.uid()
     or private.mfa_satisfied() is not true then
    return new;
  end if;

  insert into public.member_notifications
    (user_id, title, body, kind, copy_key, source_chapter_id, organization_id)
  select q.author_user_id,
         case when p.language = 'es' then 'Tu pregunta tiene una respuesta oficial'
              else 'Your question has an official reply' end,
         '', 'general', 'member_qa.official_reply', q.chapter_id, q.organization_id
  from public.member_qa_questions q
  join public.member_profiles p on p.id = q.author_user_id
  join public.organization_memberships om on om.user_id = p.id
    and om.organization_id = q.organization_id and om.status = 'active'
  join public.member_chapter_memberships cm on cm.user_id = p.id
    and cm.chapter_id = q.chapter_id and cm.status = 'active'
  where q.id = new.question_id and q.organization_id = new.organization_id
    and q.author_user_id is distinct from new.author_user_id
    and q.deleted_at is null and q.organization_id = private.mi1_require_selected_organization()
    and private.mi1_qa_is_officer(q.organization_id, q.chapter_id);
  return new;
end;
$function$;
revoke all on function private.notify_member_qa_official_reply() from public, anon, authenticated, service_role;
create trigger notify_member_qa_official_reply after insert on public.member_qa_replies
for each row execute function private.notify_member_qa_official_reply();


create or replace function public.save_digital_action(
  p_selected_hat text,
  p_id uuid,
  p_chapter_id text,
  p_action_kind text,
  p_title text,
  p_summary text,
  p_status text,
  p_target_count integer,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  org uuid := private.mi1_require_selected_organization();
  caller uuid := (select auth.uid());
  record_id uuid := coalesce(p_id, extensions.gen_random_uuid());
  published timestamptz;
  existing_creator uuid;
  existing_chapter text;
  existing_status text;
  organization_grant boolean;
  chapter_grant boolean;
begin
  if not private.mfa_satisfied() then raise exception 'mfa required' using errcode = '42501'; end if;
  organization_grant := coalesce(private.has_organization_role(org, array[p_selected_hat]), false);
  -- #9166: a hat granted for the caller's selected chapter (the votes rule,
  -- private.can_manage_vote_scope) writes only actions of that chapter. An
  -- organization-wide grant keeps every right it had.
  chapter_grant := not organization_grant
    and coalesce(p_chapter_id = private.current_member_chapter(), false)
    and coalesce(private.member_has_chapter_role(p_chapter_id, array[p_selected_hat]), false);
  if p_selected_hat not in ('steward', 'coordinator', 'advisor', 'admin', 'vp')
     or not (organization_grant or chapter_grant) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_action_kind not in ('petition', 'rally', 'picket', 'meeting', 'other')
     or p_status not in ('draft', 'published', 'closed', 'cancelled')
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 3 and 180
     or pg_catalog.char_length(pg_catalog.btrim(coalesce(p_summary, ''))) not between 3 and 2000
     or coalesce(p_target_count, 0) not between 1 and 1000000
     or (p_ends_at is not null and p_starts_at is not null and p_ends_at < p_starts_at) then
    raise exception 'invalid digital action' using errcode = '22023';
  end if;
  if p_chapter_id is not null and not exists (
    select 1 from public.chapters c where c.id = p_chapter_id and c.organization_id = org
  ) then raise exception 'invalid chapter' using errcode = '22023'; end if;
  if p_id is not null then
    select a.created_by, a.chapter_id, a.status into existing_creator, existing_chapter, existing_status
    from public.digital_actions a
    where a.id = p_id and a.organization_id = org
    for update;
    if not found then
      raise exception 'digital action not found' using errcode = 'P0002';
    end if;
    -- #9166: a chapter grant edits only an action already in that chapter,
    -- never an organization-wide one or another chapter's.
    if chapter_grant and existing_chapter is distinct from p_chapter_id then
      raise exception 'not authorized' using errcode = '42501';
    end if;
    -- Object-level rule for an update: the caller wrote this action, or the
    -- selected hat is an organization officer hat (advisor/admin/vp, the
    -- ORGANIZATION_INTELLIGENCE_WRITE_HATS). A steward or coordinator hat
    -- edits only its own actions.
    if p_selected_hat not in ('advisor', 'admin', 'vp')
       and existing_creator is distinct from caller then
      raise exception 'not authorized' using errcode = '42501';
    end if;
  end if;
  -- Replica imports can introduce already-published rows after cutover.
  -- Consume before any edit, including a return to draft, under the row lock.
  if existing_status = 'published' and p_status <> 'published' then
    insert into private.collective_action_publications(organization_id,action_id)
      values(org,record_id) on conflict do nothing;
  end if;
  select a.published_at into published from public.digital_actions a
  where a.id = record_id and a.organization_id = org;
  if p_status = 'draft' then published := null;
  elsif published is null then published := pg_catalog.now(); end if;
  insert into public.digital_actions (
    id, organization_id, chapter_id, action_kind, title, summary, status,
    target_count, starts_at, ends_at, published_at, created_by, updated_by
  ) values (
    record_id, org, p_chapter_id, p_action_kind, pg_catalog.btrim(p_title),
    pg_catalog.btrim(p_summary), p_status, p_target_count, p_starts_at,
    p_ends_at, published, caller, caller
  ) on conflict (id) do update set
    chapter_id = excluded.chapter_id,
    action_kind = excluded.action_kind,
    title = excluded.title,
    summary = excluded.summary,
    status = excluded.status,
    target_count = excluded.target_count,
    starts_at = excluded.starts_at,
    ends_at = excluded.ends_at,
    published_at = excluded.published_at,
    updated_by = caller,
    updated_at = pg_catalog.now()
  where digital_actions.organization_id = org;
  if p_status='published' and existing_status is distinct from 'published' then
    perform private.notify_collective_action_publication(org,record_id);
  end if;
  perform private.write_organization_intelligence_audit(
    org, 'digital_action_saved', 'digital_action', record_id::text,
    pg_catalog.jsonb_build_object('actionKind', p_action_kind, 'status', p_status, 'chapterId', p_chapter_id)
  );
  return pg_catalog.jsonb_build_object('id', record_id, 'organizationId', org, 'status', p_status);
end;
end;
$function$;


CREATE OR REPLACE FUNCTION private.general_notice_outbound_topic(p_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case p_key
    when 'governance.leadership_claim.submitted' then 'deadlines'
    when 'member_support.steward_changed' then 'cases'
    when 'member_qa.official_reply' then 'messages'
    when 'digital_action.published' then 'events'
    when 'workflow.reminder.task' then 'tasks'
    when 'workflow.reminder.event' then 'events'
    when 'bid.results.posted' then 'deadlines'
    when 'bid.results.corrected' then 'deadlines'
    when 'contract.expiry.180' then 'deadlines'
    when 'contract.expiry.60' then 'deadlines'
  end;
$function$;

CREATE OR REPLACE FUNCTION private.enqueue_notification_deliveries()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  prefs jsonb;
  pref_value jsonb;
  delivery_kind text := case when new.kind = 'general' then private.general_notice_outbound_topic(new.copy_key) else new.kind end;
  outbound_on boolean;
  recent_hour integer;
  recent_day integer;
  recent_week integer := 0;
  org_today integer;
  limit_reason text;
  transactional_receipt boolean := new.kind = 'workload' and new.workload_event = 'receipt';
  notification_org uuid;
  max_per_recipient_hour integer;
  max_per_recipient_day integer;
  max_per_recipient_week integer;
  max_org_day integer;
begin
  -- Only a receipt created/locked by this very transaction can suppress task
  -- transport. A caller-set GUC alone, an old receipt, or another backend's
  -- pending receipt grants nothing. In-app notifications and audit still run.
  if new.kind='tasks' and exists(
    select 1 from public.organization_automation_effects e
    join public.organization_automation_runs r on r.id=e.run_id and r.organization_id=e.organization_id and r.status='in_progress'
    join public.organization_automation_definitions d on d.id=e.definition_id and d.schema_version=2
    where e.id::text=current_setting('app.automation_task_receipt',true)
    and e.status='pending' and e.mutation_xid=pg_current_xact_id()
    and e.action_kind in ('create_standard_task','assign_task','raise_task_priority')
    and (d.version=r.definition_version or e.rollback_target is not null)
  ) then return new; end if;
  if delivery_kind is null or delivery_kind not in (
    'deadlines', 'cases', 'forms', 'votes', 'events', 'tasks',
    'appointments', 'workload', 'dues', 'messages'
  ) then
    return new;
  end if;
  if exists (
    select 1 from private.member_stress_ledger l
    where l.user_id = new.user_id
  ) then
    return new;
  end if;
  begin
    select controls.outbound_enabled into outbound_on
    from private.notification_controls controls where controls.id;
    if not coalesce(outbound_on, false) then return new; end if;
    select p.notification_prefs into prefs
    from public.member_profiles p where p.id = new.user_id;
    pref_value := prefs -> delivery_kind;
    -- The recipient's active primary chapter is the durable tenant for this
    -- legacy notification row, which itself has no organization_id column.
    select c.organization_id into notification_org
    from public.member_profiles p
    join public.chapters c on c.id = p.chapter_id
    join public.member_chapter_memberships cm
      on cm.chapter_id = c.id and cm.user_id = p.id and cm.status = 'active'
    join public.organization_memberships om
      on om.organization_id = c.organization_id and om.user_id = p.id and om.status = 'active'
    where p.id = new.user_id;
    if new.kind = 'general' and new.copy_key in ('member_qa.official_reply','digital_action.published') then
      notification_org := new.organization_id;
    end if;
    max_per_recipient_hour := private.organization_limit(notification_org, 'limits.notifications.member_hourly');
    max_per_recipient_day := private.organization_limit(notification_org, 'limits.notifications.member_daily');
    max_per_recipient_week := private.organization_limit(notification_org, 'limits.notifications.member_weekly_nudges');
    max_org_day := private.organization_limit(notification_org, 'limits.notifications.organization_daily');
    if pref_value = 'false'::jsonb then return new; end if;

    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('member_notification_rate:' || new.user_id::text, 0)
    );
    select pg_catalog.count(*) into recent_hour
    from public.member_notification_deliveries d
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '1 hour';
    select pg_catalog.count(*) into recent_day
    from public.member_notification_deliveries d
    where d.user_id = new.user_id
      and d.created_at > pg_catalog.now() - interval '24 hours';
    if delivery_kind not in ('deadlines', 'cases') and not transactional_receipt then
      select pg_catalog.count(*) into recent_week
      from public.member_notification_deliveries d
      join public.member_notifications n2 on n2.id = d.notification_id
      where d.user_id = new.user_id
        and d.channel = 'email'
        and d.status <> 'skipped'
        and d.created_at > pg_catalog.now() - interval '7 days'
        and coalesce(case when n2.kind = 'general' then private.general_notice_outbound_topic(n2.copy_key) end, n2.kind)
          not in ('deadlines', 'cases')
        and not (
          n2.kind = 'workload' and n2.workload_event = 'receipt'
      );
    end if;
    -- Serialize the organization total across counter shards. Every enqueue
    -- takes the member lock first, then this tenant lock, in the same order.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'organization_notification_rate:' || coalesce(notification_org::text, 'legacy'), 0
      )
    );
    select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
    from private.notification_outbound_counters c
    -- fixed-zone: Preserve the legacy counter's shared read/write bucket until #9446 migrates it.
    where c.day = (select private.eastern_day()) and notification_org is null;
    if notification_org is not null then
      select coalesce(pg_catalog.sum(c.enqueued), 0) into org_today
      from private.organization_notification_outbound_counters c
      -- fixed-zone: Preserve existing tenant rate buckets until #9446 migrates their readers and writers together.
      where c.organization_id = notification_org and c.day = (select private.eastern_day());
    end if;
    if recent_hour >= max_per_recipient_hour then
      limit_reason := 'rate limited: recipient hour';
    elsif recent_day >= max_per_recipient_day then
      limit_reason := 'rate limited: recipient day';
    elsif delivery_kind not in ('deadlines', 'cases') and not transactional_receipt
      and recent_week >= max_per_recipient_week then
      limit_reason := 'rate limited: weekly nudge cap';
    elsif org_today >= max_org_day then
      limit_reason := 'rate limited: org day';
    end if;
    if limit_reason is not null then
      insert into public.member_notification_deliveries (
        notification_id, user_id, channel, status, last_error
      ) values (
        new.id, new.user_id, case when new.kind = 'general' and new.copy_key in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published') then 'push' else 'email' end, 'skipped', limit_reason
      ) on conflict (notification_id, channel) do nothing;
      return new;
    end if;
    if notification_org is null then
      insert into private.notification_outbound_counters (day, shard, enqueued)
      -- fixed-zone: Preserve the legacy counter's shared read/write bucket until #9446 migrates it.
      values ((select private.eastern_day()), (pg_catalog.pg_backend_pid() % 16)::smallint, 1)
      on conflict (day, shard) do update
        set enqueued = private.notification_outbound_counters.enqueued + 1;
    else
      insert into private.organization_notification_outbound_counters
        (organization_id, day, shard, enqueued)
      -- fixed-zone: Preserve existing tenant rate buckets until #9446 migrates their readers and writers together.
      values (notification_org, (select private.eastern_day()), (pg_catalog.pg_backend_pid() % 16)::smallint, 1)
      on conflict (organization_id, day, shard) do update
        set enqueued = private.organization_notification_outbound_counters.enqueued + 1;
    end if;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel
    )
    select new.id, new.user_id, 'email'
    where not (new.kind = 'general' and coalesce(new.copy_key, '') in ('member_support.steward_changed', 'member_qa.official_reply', 'digital_action.published'))
    on conflict (notification_id, channel) do nothing;
    insert into public.member_notification_deliveries (
      notification_id, user_id, channel
    )
    select new.id, new.user_id, 'push'
    where exists (
      select 1 from public.member_push_subscriptions s
      where s.user_id = new.user_id
    ) or exists (
      select 1 from public.member_native_push_installations i
      where i.user_id = new.user_id
    )
    on conflict (notification_id, channel) do nothing;
  exception
    when query_canceled then
      raise warning 'enqueue_notification_deliveries cancelled for notification %', new.id;
    when others then
      raise warning 'enqueue_notification_deliveries failed for notification %: % (%)',
        new.id, sqlerrm, sqlstate;
  end;
  return new;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.claim_notification_deliveries(p_channel text, p_limit integer DEFAULT 200)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_channel is null or p_channel not in ('email', 'push', 'sms') then
    raise exception 'unknown channel' using errcode = '22023';
  end if;
  -- Preserve the installed case-graph wrapper before any defaults or row locks.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  cap integer := greatest(1, least(coalesce(p_limit, 200), 500));
  max_subscriptions constant integer := 10;
  max_native_installations constant integer := 10;
  outbound_on boolean;
  claimed jsonb;
begin
  select c.outbound_enabled into outbound_on from private.notification_controls c where c.id;
  if not coalesce(outbound_on, false) then return '[]'::jsonb; end if;

  with candidates as (
    select d.id from public.member_notification_deliveries d
    join public.member_notifications n on n.id = d.notification_id
    left join public.member_profiles recipient on recipient.id = d.user_id
    cross join lateral (
      select case when n.kind = 'general' then private.general_notice_outbound_topic(n.copy_key) else n.kind end as kind
    ) transport
    where transport.kind is not null
      and (n.kind <> 'general' or n.copy_key is distinct from 'member_support.steward_changed' or p_channel = 'push')
      and (n.kind <> 'general' or (recipient.notification_prefs -> transport.kind) is distinct from 'false'::jsonb)
      and (n.kind <> 'general' or n.copy_key is distinct from 'member_qa.official_reply'
        or (p_channel = 'push' and n.user_id = d.user_id and exists (
          select 1 from public.organization_memberships om
          join public.organizations o on o.id = om.organization_id and o.status = 'active'
          join public.member_chapter_memberships cm on cm.user_id = om.user_id
          where om.user_id = d.user_id and om.organization_id = n.organization_id
            and cm.chapter_id = n.source_chapter_id and om.status = 'active' and cm.status = 'active')))
      and (n.kind <> 'general' or n.copy_key is distinct from 'digital_action.published'
        or (p_channel='push' and n.user_id=d.user_id
          and private.collective_action_push_allowed(n.id,d.user_id,n.organization_id,n.source_chapter_id)))
      and d.channel = p_channel and (d.attempts < 6 or (d.channel = 'email' and d.created_at >= pg_catalog.now() - interval '23 hours'))
      and d.created_at >= pg_catalog.now() - interval '48 hours'
      and ((d.status = 'pending' and d.next_attempt_at <= pg_catalog.now())
        or (d.status = 'sending' and d.updated_at < pg_catalog.now() - interval '15 minutes'))
      and ((n.kind = 'workload' and n.workload_event = 'receipt')
        or not private.member_focus_blocks(d.user_id, case when n.kind = 'general' and n.copy_key = 'member_support.steward_changed' then 'general' else transport.kind end))
    order by d.next_attempt_at limit cap for update of d skip locked
  ), flipped as (
    update public.member_notification_deliveries d set
      status = 'sending', attempts = d.attempts + 1,
      delivery_lease_epoch = d.delivery_lease_epoch + 1,
      updated_at = pg_catalog.now()
    from candidates c where d.id = c.id
    returning d.id, d.notification_id, d.user_id, d.attempts, d.delivery_lease_epoch
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'deliveryId', f.id,
    'kind', n.kind,
    'lang', coalesce(pr.language, 'en'),
    -- Keys select fixed code-owned templates; never project source data or
    -- the rendered notification. A key for another kind grants nothing.
    'copyKey', case
      when n.kind = 'general' and private.general_notice_outbound_topic(n.copy_key) is not null then n.copy_key
      when p_channel = 'email' and n.kind = 'votes' and n.copy_key in
        ('vote.opened', 'vote.closing', 'vote.results', 'poll.results') then n.copy_key
      when p_channel = 'email' and n.kind = 'messages' and n.peer_conversation_id is null and n.copy_key in
        ('channel.post', 'channel.mention', 'channel.here', 'channel.keyword', 'reminder.here') then n.copy_key
    end,
    'attempt', f.attempts,
    'leaseEpoch', f.delivery_lease_epoch,
    'event', n.workload_event,
    'receiptCode', n.workload_receipt_code,
    'source', case when n.peer_conversation_id is not null then 'peer' end,
    -- #9507: the producing organization's own office address for the email
    -- footer; null when the notice has no organization or none is on file.
    'postalAddress', case when p_channel = 'email' then (
      select lp.office_address from private.organization_local_profiles lp
      where lp.organization_id = n.organization_id) end,
    'email', case when p_channel = 'email' then u.email end,
    'subscriptions', case when p_channel = 'push' then (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_key,
        'targetKey', s.target_key))
      from (select s2.endpoint, s2.p256dh, s2.auth_key,
          'web:' || pg_catalog.encode(extensions.digest(s2.endpoint, 'sha256'), 'hex') as target_key
        from public.member_push_subscriptions s2 where s2.user_id = f.user_id
          and not exists (
            select 1 from private.member_notification_push_target_receipts r
            where r.delivery_id = f.id
              and r.target_key = 'web:' || pg_catalog.encode(extensions.digest(s2.endpoint, 'sha256'), 'hex')
          )
        order by s2.last_seen_at desc limit max_subscriptions) s
    ) end,
    'nativeInstallations', case when p_channel = 'push' then (
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'installationId', i.installation_id,
        'provider', i.provider,
        'environment', i.environment,
        'token', i.device_token,
        'tokenHash', i.token_hash,
        'sessionHandle', i.session_handle,
        'targetKey', i.target_key))
      from (select i2.installation_id, i2.provider, i2.environment, i2.device_token, i2.token_hash, i2.session_handle,
          'native:' || i2.installation_id::text as target_key
        from public.member_native_push_installations i2 where i2.user_id = f.user_id
          and private.native_push_session_eligible(i2.user_id, i2.session_handle)
          and not exists (
            select 1 from private.member_notification_push_target_receipts r
            where r.delivery_id = f.id
              and r.target_key = 'native:' || i2.installation_id::text
          )
        order by i2.last_seen_at desc limit max_native_installations) i
    ) end)), '[]'::jsonb)
  into claimed from flipped f
  join public.member_notifications n on n.id = f.notification_id
  left join public.member_profiles pr on pr.id = f.user_id
  left join auth.users u on u.id = f.user_id;
  return claimed;
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.authorize_native_push_dispatch(p_delivery_id uuid, p_attempt integer, p_lease_epoch bigint, p_installation_id uuid, p_provider text, p_environment text, p_token_hash text, p_session_handle text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.member_notification_deliveries delivery
    join public.member_notifications notification on notification.id=delivery.notification_id
      and notification.user_id=delivery.user_id
    join public.member_native_push_installations installation on installation.user_id=delivery.user_id
    join private.notification_controls controls on controls.id and controls.outbound_enabled
    -- Apply the same topic as the claim at the provider boundary.
    cross join lateral (
      select case when notification.kind = 'general'
        then private.general_notice_outbound_topic(notification.copy_key)
        else notification.kind end as kind
    ) transport
    where transport.kind is not null
      and (notification.kind <> 'general' or notification.copy_key is distinct from 'member_support.steward_changed'
        or (select p.notification_prefs -> 'cases' from public.member_profiles p where p.id = delivery.user_id) is distinct from 'false'::jsonb)
      and (notification.kind <> 'general' or notification.copy_key is distinct from 'member_qa.official_reply'
        or exists (
          select 1 from public.member_profiles p
          join public.organization_memberships om on om.user_id = p.id
          join public.organizations o on o.id = om.organization_id and o.status = 'active'
          join public.member_chapter_memberships cm on cm.user_id = p.id
          where p.id = delivery.user_id and (p.notification_prefs -> 'messages') is distinct from 'false'::jsonb
            and om.organization_id = notification.organization_id and cm.chapter_id = notification.source_chapter_id
            and om.status = 'active' and cm.status = 'active'))
      and (notification.kind <> 'general' or notification.copy_key is distinct from 'digital_action.published'
        or private.collective_action_push_allowed(notification.id,delivery.user_id,notification.organization_id,notification.source_chapter_id))
      and delivery.id=p_delivery_id and delivery.channel='push' and delivery.status='sending'
      and delivery.attempts=p_attempt and delivery.delivery_lease_epoch=p_lease_epoch
      and delivery.updated_at > pg_catalog.statement_timestamp() - interval '15 minutes'
      and delivery.created_at >= pg_catalog.statement_timestamp() - interval '48 hours'
      and installation.installation_id=p_installation_id and installation.provider=p_provider
      and installation.environment=p_environment and installation.token_hash=p_token_hash
      and installation.session_handle=p_session_handle
      and private.native_push_session_eligible(installation.user_id,installation.session_handle)
      and ((notification.kind='workload' and notification.workload_event='receipt')
        or not private.member_focus_blocks(delivery.user_id,case when notification.kind = 'general' and notification.copy_key = 'member_support.steward_changed' then 'general' else transport.kind end))
      and not exists(select 1 from private.member_notification_push_target_receipts receipt
        where receipt.delivery_id=delivery.id and receipt.target_key='native:' || installation.installation_id::text)
  );
$function$;

-- Review the four graph locks, reply trigger, its callback, the existing read-only
-- officer predicate newly reachable from it, and the two modified transport
-- functions on the lifecycle graph. No new retention owner or copied payload.
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and schema_name = 'public' and table_name = 'member_qa_replies'
       and object_name = 'notify_member_qa_official_reply')
   or (kind = 'trigger' and schema_name = 'private' and object_name in ('a00_case_graph_lock', 'z99_case_graph_keys')
       and table_name in ('collective_action_publications', 'collective_action_notice_sources'))
   or (kind = 'function' and schema_name = 'private' and table_name = ''
       and object_name in ('notify_member_qa_official_reply()',
         'mi1_qa_is_officer(p_organization_id uuid, p_chapter_id text)',
         'enqueue_notification_deliveries()', 'general_notice_outbound_topic(p_key text)'))
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

-- Keep held until notification work can run in retryable batches
-- outside the publication transaction, without an audience size limit.
insert into public.platform_setting_definitions
  (key, value_kind, label, description, default_value, sort_order, category, member_visible, organization_editable, release_at)
values ('features.notifications.collective_action_published', 'boolean', 'Notify members of new actions',
  'When an action is first published, people who can join get one notice. Push follows Events and quiet hours.',
  'false', 80, 'notifications', false, true, 'infinity');

-- Take the notification writer lock last, after the audit scan, trigger
-- reviews and function DDL. The new child is still empty and private.
alter table private.collective_action_notice_sources
  add constraint collective_action_notice_sources_notification_id_fkey
  foreign key (notification_id) references public.member_notifications(id) on delete cascade;

notify pgrst, 'reload schema';
-- End section: qa_reply_and_action_publication_notices
set local search_path = pg_catalog;
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

-- Section: case_row_helpers_pulse_casework_and_undo_reschedule | #9496 and ledgers 1675, 1813 | forward source 2271ce44fc03310a0347a6c531d95d395b535673
-- #9496 / LEDGER-1675 / LEDGER-1813. One transaction; inverse in supabase/rollback.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $review$
declare
  prior record;
begin
  for prior in select * from (values
    ('private.case_row_title(uuid)', '381524824a90352e970c872983087552'),
    ('private.pulse_casework_rows(uuid,text)', 'c4059c9a904119d58fd892d267fe3398'),
    ('private.learning_scheduled_message_state(uuid)', 'd5a13abb2cd121140411bce6cd27e63f'),
    ('private.learning_action_journal_guard()', '78b849c2245fe4963a67968858aecffb'),
    ('public.update_scheduled_member_message(uuid,text,timestamptz)', 'b7ffa2f8d6fcb8555a5cd9c4b88d2481'),
    ('private.case_row_line(text, text)', '65407a18b026472b28304aac8c4901e4'),
    ('public.get_pulse_open_overdue(text)', 'c180c269eec683b87004e04ec76b6a5d'),
    ('public.get_pulse_casework(text)', '451278bc1e1ea4c6bb6842ed8760b7a1'),
    ('public.get_pulse_resolution_rate(text)', 'b1ee2298b6601f8a26f919fbdb4aef3a')
  ) as expected(signature, digest) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(prior.signature)) is distinct from prior.digest then
      raise exception 'unreviewed predecessor: %', prior.signature using errcode = '55000';
    end if;
  end loop;
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.case_row_title(uuid)'::regprocedure))
       is distinct from '695343a9b0f5e4c4ae450412ca5adccf' then
    raise exception 'case row title definition changed' using errcode = '55000';
  end if;
  -- SQL bodies stored as strings do not carry a dependency on their callees.
  if exists (select 1 from pg_catalog.pg_proc p
      where p.prosrc ~* '\mcase_row_line[[:space:]]*\('
        and p.oid <> 'private.case_row_title(uuid)'::regprocedure)
    or exists (select 1 from pg_catalog.pg_proc p
      where p.prosrc ~* '\mpulse_casework_rows[[:space:]]*\('
        and p.oid not in ('public.get_pulse_open_overdue(text)'::regprocedure,
          'public.get_pulse_resolution_rate(text)'::regprocedure, 'public.get_pulse_casework(text)'::regprocedure)) then
    raise exception 'review new case row consumers before replacing helpers' using errcode = '55000';
  end if;
end;
$review$;

-- #9496: historical rows retain even inactive labels. The seven public
-- readers still decide visibility before asking for the row title.
create function private.case_row_line(p_organization_id uuid, p_case_type text, p_step text)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
      select pg_catalog.btrim(t.label_en) from public.organization_case_types t
      where t.organization_id = p_organization_id and t.type_key = p_case_type
    ), nullif(pg_catalog.btrim(p_case_type), ''), 'Case')
    || coalesce(' · ' || nullif(pg_catalog.btrim(p_step), ''), '');
$function$;
revoke all on function private.case_row_line(uuid, text, text) from public, anon, authenticated, service_role;

create or replace function private.case_row_title(p_case_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select case when private.case_row_topic_shown(c.id) then c.title
              else private.case_row_line(c.organization_id, c.case_type, c.step) end
  from public.member_cases c
  where c.id = p_case_id;
$function$;
drop function private.case_row_line(text, text);

-- 1675: only the three owner-count readers above use this helper. They
-- consume sets of owners and bool_and, never case counts or ids. A single
-- readable witness per identical tuple preserves both, including a late
-- resolution alongside an on-time one. Never share a case's permission:
-- try each candidate until that same case passes BOTH checks.
CREATE OR REPLACE FUNCTION private.pulse_casework_rows(p_org uuid, p_chapter text)
 RETURNS TABLE(person uuid, is_open boolean, overdue boolean, trusted boolean, intake_on date, resolved_on date, case_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with facts(person, is_open, overdue, trusted, intake_on, resolved_on, case_id) as (
  select c.user_id,
    c.status = 'active',
    c.status = 'active' and (
      exists(select 1 from public.casework_deadlines d where d.case_id = c.id
        and d.status in ('active','extended','missed') and (d.due_at < pg_catalog.now() or d.status = 'missed'))
      or (c.deadline is not null
        and not exists(select 1 from public.casework_deadlines d where d.case_id = c.id)
        and c.deadline < private.local_day(c.time_zone))),
    intake.recorded_at is not null,
    (intake.recorded_at at time zone 'America/New_York')::date,  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
    case when intake.recorded_at is not null then (resolution.resolved_at at time zone 'America/New_York')::date end,  -- fixed-zone: report periods stay on New York's zone until part 5 of #9446 moves them
    c.id
  from public.member_cases c
  left join lateral (
    select v.at as recorded_at from private.casework_record_versions v
    where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'INSERT'
      and v.new_row->>'status' = 'active'
    order by v.id limit 1
  ) intake on true
  left join lateral (
    select pg_catalog.min(v.at) as resolved_at from private.casework_record_versions v
    where v.record_table = 'member_cases' and v.record_id = c.id::text and v.op = 'UPDATE'
      and v.old_row->>'status' = 'active' and v.new_row->>'status' = 'resolved'
  ) resolution on true
  where c.organization_id = p_org and c.chapter_id = p_chapter
    and c.learning_undone_at is null
    and c.user_id is distinct from (select auth.uid())
  ), buckets as (
    select person, is_open, overdue, trusted, intake_on, resolved_on,
      pg_catalog.array_agg(case_id) as ids
    from facts
    group by person, is_open, overdue, trusted, intake_on, resolved_on
  )
  select b.person, b.is_open, b.overdue, b.trusted, b.intake_on, b.resolved_on, readable.id
  from buckets b
  cross join lateral (
    -- The checks sit in a correlated scalar subquery's select list, which
    -- the planner never turns into a join. It runs once per candidate on
    -- that candidate's row only, and LIMIT 1 stops at the first readable
    -- one under any plan. A join here let a hash plan push the checks into
    -- a scan of every case in the database (CI run 50231030913).
    select candidate.id
    from pg_catalog.unnest(b.ids) candidate(id)
    where (
      select case when private.casework_resolve_procedure(c.organization_id, c.chapter_id, c.case_type) is not null
        then private.chapter_case_readable(c) else false end
      from public.member_cases c
      where c.id = candidate.id
    )
    limit 1
  ) readable;
$function$;

-- 1813: nullable working state, no rewrite or historical backfill. A
-- previously drifted create cannot be inferred from metadata-only edits.
alter table private.learning_action_journal
  add column schedule_original_at timestamptz,
  add column schedule_expected_at timestamptz;

create or replace function private.learning_action_journal_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.id is distinct from old.id or new.organization_id is distinct from old.organization_id
     or new.period_id is distinct from old.period_id or new.action_kind is distinct from old.action_kind
     or new.target_table is distinct from old.target_table or new.target_id is distinct from old.target_id
     or new.parent_entry_id is distinct from old.parent_entry_id or new.created_at is distinct from old.created_at
     or new.after_fingerprint is distinct from old.after_fingerprint or new.before_ref is distinct from old.before_ref
     or (new.actor_user_id is distinct from old.actor_user_id and new.actor_user_id is not null)
     or (new.before_image is distinct from old.before_image and (new.before_image is not null or new.state = 'active'))
     or (old.state <> 'active' and new.state is distinct from old.state)
     or (new.state is distinct from old.state and new.version <> old.version + 1)
     or (new.state is not distinct from old.state and new.version <> old.version) then
    raise exception 'learning journal entry is fixed' using errcode = '55000';
  end if;
  -- Continuity is working state, never kept history.
  if new.state <> 'active' or new.actor_user_id is null then
    new.schedule_original_at := null;
    new.schedule_expected_at := null;
  end if;
  return new;
end;
$function$;

create or replace function private.learning_scheduled_message_state(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  -- Only a pending create can be projected onto its verified original
  -- instant. A cancel still fingerprints the real cancelled time. Its
  -- before-image uses this same projection for a chained Undo.
  select pg_catalog.jsonb_build_object('status', s.status, 'scheduled_for',
    case when j.schedule_expected_at is null then s.scheduled_for
         when j.schedule_expected_at = s.scheduled_for then j.schedule_original_at
         -- Drift (even a return to the first instant) cannot verify.
         else null end, 'sent', s.sent_message_id is not null)
  from public.member_scheduled_messages s
  left join private.learning_action_journal j
    on s.status = 'pending' and s.sent_message_id is null and s.redacted_at is null
   and j.target_table = 'public.member_scheduled_messages' and j.target_id = s.id::text
   and j.actor_user_id = s.actor_id and s.actor_id = (select auth.uid())
   and j.organization_id = (select private.current_mobile_staff_organization())
   and j.period_id = private.learning_period_running(j.organization_id)
   and j.action_kind = 'scheduled_message_create' and j.state = 'active'
  where s.id = p_id;
$function$;

create or replace function public.update_scheduled_member_message(p_scheduled_message_id uuid, p_body text, p_scheduled_for timestamp with time zone)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

begin
  perform private.lock_message_lifecycle();

declare
  caller uuid := (select auth.uid());
  clean_body text := pg_catalog.btrim(coalesce(p_body, ''), ' ' || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(13) || pg_catalog.chr(12) || pg_catalog.chr(11));
  scheduled public.member_scheduled_messages%rowtype;
  conversation public.member_conversations%rowtype;
begin
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  perform private.member_pin_require_full_session();
  if pg_catalog.char_length(clean_body) not between 1 and 4000 then
    raise exception 'message must be between 1 and 4000 characters' using errcode = '22023';
  end if;
  if p_scheduled_for is null or p_scheduled_for <= now() or p_scheduled_for > now() + interval '1 year' then
    raise exception 'invalid schedule time' using errcode = '22023';
  end if;
  -- Lock the row before reading its status: a dispatch that already holds it
  -- finishes first, and the pending check then sees what it did.
  select * into scheduled from public.member_scheduled_messages s
  where s.id = p_scheduled_message_id and s.actor_id = caller
  for update;
  if not found or scheduled.status <> 'pending' or scheduled.redacted_at is not null then
    raise exception 'scheduled message unavailable' using errcode = '22023';
  end if;
  -- The caller must still be able to send in the conversation, as when it was
  -- scheduled.
  select * into conversation from public.member_conversations c where c.id = scheduled.conversation_id;
  if not found then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  if scheduled.sender_kind = 'member' then
    if not private.can_actor_send_private_message(caller, conversation.id, 'member') then
      raise exception 'conversation unavailable' using errcode = '22023';
    end if;
    if conversation.steward_user_id is null and not private.chapter_steward_reader_exists(caller) then
      raise exception 'no steward assigned' using errcode = '22023', detail = 'no_steward_assigned';
    end if;
  elsif not (public.member_has_role(array['steward'])
      and private.can_actor_send_private_message(caller, conversation.id, 'steward')) then
    raise exception 'conversation unavailable' using errcode = '22023';
  end if;
  -- The graph, message lifecycle and schedule row are already locked.
  -- Keep edits permanent. Only an unbroken sequence may carry the
  -- original pending fingerprint forward; null original means conflict.
  if p_scheduled_for is distinct from scheduled.scheduled_for then
    update private.learning_action_journal j
    set schedule_original_at = case
          when j.after_fingerprint = private.learning_fingerprint(private.learning_scheduled_message_state(scheduled.id))
          then coalesce(j.schedule_original_at, scheduled.scheduled_for)
          else null end,
        schedule_expected_at = p_scheduled_for
    where j.target_table = 'public.member_scheduled_messages' and j.target_id = scheduled.id::text
      and j.actor_user_id = caller and j.organization_id = conversation.organization_id
      and j.organization_id = (select private.current_mobile_staff_organization())
      and j.period_id = private.learning_period_running(j.organization_id)
      and j.action_kind = 'scheduled_message_create' and j.state = 'active';
  end if;
  update public.member_scheduled_messages
  set body = clean_body, scheduled_for = p_scheduled_for
  where id = scheduled.id;
  perform private.learning_journal_append('scheduled_message_update', 'public.member_scheduled_messages', scheduled.id::text);
  return pg_catalog.jsonb_build_object('id', scheduled.id, 'status', 'pending', 'scheduled_for', p_scheduled_for);
end;
end;
end;
$function$;

delete from private.account_lifecycle_trigger_review
where kind = 'function' and schema_name = 'private' and table_name = ''
  and object_name = 'case_row_line(p_case_type text, p_step text)';

insert into private.account_lifecycle_trigger_review(kind,schema_name,table_name,object_name,definition_hash)
select kind,schema_name,table_name,object_name,definition_hash from private.account_lifecycle_trigger_surface()
where kind = 'function' and table_name = '' and (
  (schema_name = 'private' and object_name in (
    'case_row_line(p_organization_id uuid, p_case_type text, p_step text)', 'case_row_title(p_case_id uuid)', 'pulse_casework_rows(p_org uuid, p_chapter text)',
    'learning_scheduled_message_state(p_id uuid)', 'learning_action_journal_guard()'))
  or (schema_name = 'public' and object_name =
    'update_scheduled_member_message(p_scheduled_message_id uuid, p_body text, p_scheduled_for timestamp with time zone)'))
on conflict(kind,schema_name,table_name,object_name) do update set definition_hash=excluded.definition_hash;
-- End section: case_row_helpers_pulse_casework_and_undo_reschedule
set local search_path = pg_catalog;
do $settings$
begin
  perform pg_catalog.set_config('lock_timeout', pg_catalog.current_setting('batch_20261216.lock_timeout'), true);
  perform pg_catalog.set_config('statement_timeout', pg_catalog.current_setting('batch_20261216.statement_timeout'), true);
end;
$settings$;

commit;
