-- L1859 / #14583 r3o3. Keep the platform hold and organization opt-in unchanged.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);

-- Do not revert to synchronous fan-out after release or discard work.
do $guard$
begin
  if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
        where oid='private.notify_collective_action_publication(uuid,uuid)'::regprocedure)
       is distinct from 'fa55518cf64d375487dbdef2e28b8b4f'
     or (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc
        where oid='public.drain_collective_action_notices()'::regprocedure)
       is distinct from '5c70d86e51e4651a9d0c77704582ed2b' then
    raise exception 'unreviewed action notice functions' using errcode = '55000';
  end if;
  if not exists (select 1 from public.platform_setting_definitions
    where key='features.notifications.collective_action_published'
      and release_at='infinity' and default_value='false'::jsonb for update)
    or exists (select 1 from private.collective_action_notice_queue) then
    raise exception 'publication notices released or pending; forward repair required' using errcode = '55000';
  end if;
end;
$guard$;

drop function public.drain_collective_action_notices();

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

delete from private.account_lifecycle_trigger_review
where kind='trigger' and schema_name='private' and table_name='collective_action_notice_queue'
  and object_name in ('a00_case_graph_lock','z99_case_graph_keys');
drop table private.collective_action_notice_queue;
commit;
