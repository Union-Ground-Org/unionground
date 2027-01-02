-- UX-UNIONGROUND-CASE-TYPES-EDITOR-HISTORY-AND-HELD-KEY-WORDING-20261219
-- (#14800, from the gate on #14786): Recent admin activity
-- (public.get_admin_audit) named a case type change only by its raw audit key
-- (case_types.add, case_types.retire, case_types.restore) and left a rename
-- (label_updated, case_types.relabel) out. public.save_organization_case_type
-- (20261218194000) audits each change with the type's key, English and Spanish
-- names and active state before and after. The reader now adds those names,
-- and for a rename the old names, to the case type rows, and lists renames.
-- Every other row, the guard, the tenant filter and the cap are unchanged;
-- the body is otherwise the live definition from
-- 20261113131000_admin_activity_lists_organization_role_grants.sql.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $predecessors$ begin
if (select pg_catalog.md5(prosrc) from pg_catalog.pg_proc where oid = 'public.get_admin_audit(integer)'::regprocedure) is distinct from 'eedd230a27a8859a26a74867bdb94017' then
  raise exception 'unreviewed get_admin_audit predecessor' using errcode = '55000';
end if;
end; $predecessors$;

create or replace function public.get_admin_audit(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  caller uuid := (select auth.uid());
  audit_org uuid := private.current_member_organization();
  cap integer := greatest(1, least(coalesce(p_limit, 50), 200));
begin
  if caller is null
     or audit_org is null
     or not private.member_has_chapter_role(private.current_member_chapter(), array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', s.id,
      'action', s.action,
      'actorName', s.actor_name,
      'targetName', s.target_name,
      'targetId', s.target_user,
      'detail', s.detail,
      'createdAt', s.created_at) order by s.created_at desc, s.id)
    from (
      select merged.*
      from (
        select m.id, m.action, m.target_user, m.detail, m.created_at,
               coalesce(a.full_name, 'System') as actor_name,
               case when m.target_user is null then null
                    else coalesce(t.full_name, 'Removed member') end as target_name
        from public.member_admin_audit m
        left join public.member_profiles a on a.id = m.actor
        left join public.member_profiles t on t.id = m.target_user
        where m.organization_id is not null
          and m.organization_id = audit_org
        union all
        -- An organization setting saved or reset: the setting's key and its
        -- registry label, never its values. A case type change (#14800) is
        -- audited under case_types.<action>; it also carries the type's key
        -- and its English and Spanish names (the old names too for a rename,
        -- which is a label change and is listed here as well), so the feed
        -- names the type instead of a raw key.
        select c.id,
               case c.action when 'setting_reset' then 'organization_setting_reset' else 'organization_setting_updated' end,
               null::uuid,
               pg_catalog.jsonb_build_object('item', c.item_key, 'label', definition.label)
                 || case when c.item_key in ('case_types.add', 'case_types.relabel', 'case_types.retire', 'case_types.restore')
                      then pg_catalog.jsonb_build_object('caseType', pg_catalog.jsonb_build_object(
                        'key', coalesce(c.new_value, c.previous_value) ->> 'key',
                        'labelEn', coalesce(c.new_value, c.previous_value) ->> 'labelEn',
                        'labelEs', coalesce(c.new_value, c.previous_value) ->> 'labelEs',
                        'fromLabelEn', case when c.item_key = 'case_types.relabel' then c.previous_value ->> 'labelEn' end,
                        'fromLabelEs', case when c.item_key = 'case_types.relabel' then c.previous_value ->> 'labelEs' end))
                      else '{}'::jsonb end,
               c.created_at,
               coalesce(a.full_name, 'System'),
               null::text
        from public.organization_configuration_audit c
        left join public.member_profiles a on a.id = c.actor_user_id
        left join public.platform_setting_definitions definition on definition.key = c.item_key
        where c.organization_id = audit_org
          and (c.action in ('setting_updated', 'setting_reset')
               or (c.action = 'label_updated' and c.item_key = 'case_types.relabel'))
        union all
        -- An organization-wide role granted or revoked. The organization
        -- ledger keeps these; the admin audit table has chapter roles only.
        select e.id,
               case e.event_type when 'organization_role_granted' then 'grant_role' else 'revoke_role' end,
               target.user_id,
               pg_catalog.jsonb_build_object('role', e.metadata ->> 'role', 'scope', 'organization', 'organizationId', e.organization_id),
               e.created_at,
               coalesce(a.full_name, 'System'),
               t.full_name
        from public.organization_audit_events e
        cross join lateral (
          select case when (e.metadata ->> 'userId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                      then (e.metadata ->> 'userId')::uuid end as user_id
        ) target
        left join public.member_profiles a on a.id = e.actor_user_id
        left join public.member_profiles t on t.id = target.user_id
        where e.organization_id = audit_org
          and e.event_type in ('organization_role_granted', 'organization_role_revoked')
          and not (e.metadata ? 'chapterId')
      ) merged
      order by merged.created_at desc, merged.id
      limit cap
    ) s
  ), '[]'::jsonb);
end;
$function$;

commit;
