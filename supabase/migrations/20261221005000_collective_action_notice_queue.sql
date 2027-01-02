-- L1859 / #14583 r3o3. Keep the platform hold and organization opt-in unchanged.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

do $guard$
begin
  if pg_catalog.md5(pg_catalog.pg_get_functiondef('private.notify_collective_action_publication(uuid,uuid)'::regprocedure))
     is distinct from '99b486097292219b17f351ae948383b5' then
    raise exception 'unreviewed publication producer' using errcode = '55000';
  end if;
end;
$guard$;

-- One transient key per eligible member, never authored text, device or contact data.
-- Membership deletion cascades through the tenant-bound FK, including account deletion.
create table private.collective_action_notice_queue (
  organization_id uuid not null,
  action_id uuid not null,
  user_id uuid not null,
  chapter_id text,
  available_at timestamptz not null default pg_catalog.statement_timestamp(),
  primary key (organization_id, action_id, user_id),
  constraint action_queue_publication_fk foreign key (organization_id, action_id)
    references private.collective_action_publications(organization_id, action_id) on delete cascade,
  constraint action_queue_membership_fk foreign key (organization_id, user_id)
    references public.organization_memberships(organization_id, user_id) on delete cascade
);
create index action_queue_member_idx on private.collective_action_notice_queue(organization_id, user_id);
create index action_queue_due_idx on private.collective_action_notice_queue(available_at, organization_id, action_id, user_id);
alter table private.collective_action_notice_queue enable row level security;
alter table private.collective_action_notice_queue force row level security;
revoke all on private.collective_action_notice_queue from public, anon, authenticated, service_role;

create trigger a00_case_graph_lock before insert or update or delete on private.collective_action_notice_queue
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.collective_action_notice_queue
for each row execute function private.lock_case_graph_row_keys('', '');

insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where kind = 'trigger' and schema_name = 'private' and table_name = 'collective_action_notice_queue'
  and object_name in ('a00_case_graph_lock', 'z99_case_graph_keys');

create or replace function private.notify_collective_action_publication(p_org uuid,p_action uuid)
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

  insert into private.collective_action_notice_queue(organization_id,action_id,user_id,chapter_id)
    select p_org,p_action,u.recipient,u.chapter
    from private.collective_action_notice_audience(p_org,p_action,null) u;
end;
$function$;
revoke all on function private.notify_collective_action_publication(uuid,uuid) from public,anon,authenticated,service_role;

-- One RPC per transaction. The graph gate orders this against membership,
-- action, setting and lifecycle changes. An aborted call leaves all keys due.
-- Return keys processed, not inbox writes: retiring or deferring an entire
-- batch still makes progress toward eligible recipients behind it.
create function public.drain_collective_action_notices()
returns integer language plpgsql security definer set search_path = '' as $function$
declare
  item record;
  notice uuid;
  processed integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
  if pg_catalog.current_setting('session_replication_role') <> 'origin' then return 0; end if;
  processed := 0;

  for item in
    select q.* from private.collective_action_notice_queue q
    where q.available_at <= pg_catalog.statement_timestamp()
    order by q.available_at, q.organization_id, q.action_id, q.user_id
    limit 25 for update skip locked
  loop
    processed := processed + 1;
    begin
      -- A closed window, changed scope, lost eligibility or new hold retires
      -- this key. The inbox is independent of Events opt-out and quiet hours:
      -- enqueue_notification_deliveries reads current prefs; claim and native
      -- authorization recheck focus, prefs and the linked source before push.
      insert into public.member_notifications(user_id,title,body,kind,copy_key,source_chapter_id,organization_id)
      select u.recipient,
        case when u.lang='es' then 'Se publicó una acción en la que puedes participar'
             else 'An action you can join was published' end,
        '', 'general', 'digital_action.published', u.chapter, item.organization_id
      from private.collective_action_notice_audience(item.organization_id,item.action_id,item.user_id) u
      where u.chapter is not distinct from item.chapter_id
      returning id into notice;

      if found then
        insert into private.collective_action_notice_sources(notification_id,organization_id,action_id)
          values(notice,item.organization_id,item.action_id);
      end if;
      delete from private.collective_action_notice_queue
        where organization_id=item.organization_id and action_id=item.action_id and user_id=item.user_id;
    exception when others then
      -- The subtransaction undoes both writes. Move a failing key behind
      -- healthy work without losing it or logging a person's details.
      update private.collective_action_notice_queue
        set available_at=pg_catalog.clock_timestamp() + interval '1 minute'
        where organization_id=item.organization_id and action_id=item.action_id and user_id=item.user_id;
      raise warning 'collective action notice deferred (%)', sqlstate;
    end;
  end loop;
  return processed;
end;
$function$;
revoke all on function public.drain_collective_action_notices() from public, anon, authenticated;
grant execute on function public.drain_collective_action_notices() to service_role;

commit;
