-- Rollback for supabase/migrations/20261221067094_member_steward_message_notices.sql.
-- Notices of these messages go with their column. Messages already sent stay.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop trigger if exists member_messages_notify_reader on public.member_messages;
drop function if exists private.member_message_notify_after_insert();
drop function if exists private.member_message_steward_recipients(uuid);
drop function if exists private.steward_actor_opens_conversation(uuid, uuid);

-- The claim's text as 20261216120300 left it, before the column it would name goes.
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

delete from public.member_notifications where member_conversation_id is not null;
drop index if exists public.member_notifications_member_conversation_idx;
alter table public.member_notifications
  drop constraint if exists member_notifications_member_conversation_kind,
  drop column if exists member_conversation_id;
delete from private.notification_copy where key in ('steward.message', 'member.message');

delete from private.account_lifecycle_trigger_review
 where (kind = 'function' and pg_catalog.split_part(object_name, '(', 1) in (
    'steward_actor_opens_conversation', 'member_message_steward_recipients', 'member_message_notify_after_insert'))
  or (kind = 'trigger' and object_name = 'member_messages_notify_reader');
-- The trigger was the only thing that reached these. With it gone, a leftover
-- row would make the lifecycle check stop every later file. A function that
-- something else still reaches keeps its row.
delete from private.account_lifecycle_trigger_review reviewed
 where reviewed.kind = 'function' and reviewed.schema_name = 'private'
   and pg_catalog.split_part(reviewed.object_name, '(', 1) in (
     'case_note_mention_role_covers_member', 'item_union', 'member_chapter_in_union',
     'staff_actor_can_see_user', 'steward_actor_reads_conversation', 'steward_actor_reads_item',
     'steward_covers_member_away')
   and not exists (
     select 1 from private.account_lifecycle_trigger_surface() surface
      where surface.kind = reviewed.kind
        and surface.schema_name = reviewed.schema_name
        and surface.table_name = reviewed.table_name
        and surface.object_name = reviewed.object_name);
update private.account_lifecycle_trigger_review reviewed
   set definition_hash = pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))
  from pg_catalog.pg_proc p
 where reviewed.kind = 'function' and reviewed.table_name = ''
   and p.oid in (
     'public.claim_notification_deliveries(text,integer)'::regprocedure
   )
   and reviewed.schema_name = p.pronamespace::regnamespace::text
   and reviewed.object_name = p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')';

do $lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues())
     or exists (select 1 from private.account_lifecycle_unmanaged_restrictive_fks())
     or exists (select 1 from private.account_lifecycle_unmanaged_export_fks()) then
    raise exception 'account lifecycle review is incomplete after undoing the message notices' using errcode = '55000';
  end if;
end;
$lifecycle$;

notify pgrst, 'reload schema';
commit;
