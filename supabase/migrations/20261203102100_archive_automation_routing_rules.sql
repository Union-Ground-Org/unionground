-- REQ-UNIONGROUND-DELETE-ARCHIVES-INSTEAD-20261130 (Refs #11120).
-- Archive and restore organization automation alert-routing rules instead of
-- deleting them. Archived rules stay disabled, leave active lists and routing
-- resolution, remain visible only to authorized approvers, and restore
-- inactive after rechecking current chapter scope and rule constraints.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';

do $predecessors$
declare
  r record;
  source text;
  digest text;
begin
  for r in select * from (values
    ('private.automation_route_effect(uuid)', '83974d2d06e8d095bba90f3211f7471737591b50726d067bb13f4d03214f2175'),
    ('public.mi1_get_automation_routing_rules()', 'e186bcec6a22868009611cc842ec6a04ad59282dbbd283f235a188441563b189'),
    ('public.mi1_save_automation_routing_rule(jsonb)', '33a7d6c787e67cc8af51b536031893757517eaa08fed5c8a812d9143b900e173'),
    ('public.mi1_delete_automation_routing_rule(uuid)', '17732436e52ed965e3e4496dd54b3ed6afe7de6b7388088653c5307e6377597c')
  ) as reviewed(signature, source_sha256) loop
    select p.prosrc into strict source
      from pg_catalog.pg_proc p
     where p.oid = pg_catalog.to_regprocedure(r.signature);
    digest := pg_catalog.encode(
      extensions.digest(pg_catalog.convert_to(source, 'UTF8'), 'sha256'),
      'hex'
    );
    if digest is distinct from r.source_sha256 then
      raise exception 'unreviewed % predecessor: %', r.signature, digest
        using errcode = '55000';
    end if;
  end loop;
end;
$predecessors$;

alter table public.organization_automation_routing_rules
  add column archived_at timestamptz,
  add column archived_by uuid references auth.users(id) on delete set null,
  add constraint organization_automation_routing_rules_archived_disabled
    check (archived_at is null or not enabled);

create index organization_automation_routing_rules_archived_by_idx
  on public.organization_automation_routing_rules (archived_by);

create index organization_automation_routing_rules_archived_idx
  on public.organization_automation_routing_rules (organization_id, archived_at desc, id desc)
  where archived_at is not null;

drop index public.organization_automation_routing_rules_name_idx;
create unique index organization_automation_routing_rules_name_idx
  on public.organization_automation_routing_rules (organization_id, pg_catalog.lower(pg_catalog.btrim(name)))
  where archived_at is null;

drop index public.organization_automation_routing_rules_match_idx;
create index organization_automation_routing_rules_match_idx
  on public.organization_automation_routing_rules (organization_id, event_kind, sort_order)
  where enabled and archived_at is null;

create or replace trigger z99_case_graph_keys
before insert or update or delete on public.organization_automation_routing_rules
for each row execute function private.lock_case_graph_row_keys('{archived_by}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason)
values (
  'public', 'organization_automation_routing_rules', 'archived_by',
  'not_applicable', 'excluded_with_reason', 'auth_user_fk',
  'Archive attribution belongs to the organization routing rule; account erasure clears its actor reference.'
);

create policy organization_automation_routing_rules_active_only
  on public.organization_automation_routing_rules
  as restrictive for select to authenticated
  using (archived_at is null);

comment on policy organization_automation_routing_rules_active_only on public.organization_automation_routing_rules is
  'Active routing reads exclude archived rules. Archived rules are read only through the approver archive RPC.';

create or replace function private.automation_route_effect(p_effect_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  ef public.organization_automation_effects%rowtype;
  def public.organization_automation_definitions%rowtype;
  rule public.organization_automation_routing_rules%rowtype;
  routed_case uuid;
  recipient uuid;
  sent integer := 0;
begin
  select e.* into ef
  from public.organization_automation_effects e
  where e.id = p_effect_id and e.status = 'created' and e.action_kind = 'create_standard_task';
  if ef.id is null
     or not private.organization_feature_enabled(ef.organization_id, 'features.automation.alert_routing') then
    return 0;
  end if;
  select d.* into def
  from public.organization_automation_definitions d
  where d.id = ef.definition_id and d.organization_id = ef.organization_id;
  if def.id is null
     or def.trigger_kind not in ('overdue_task', 'case_deadline', 'unassigned_case', 'stale_member_contact') then
    return 0;
  end if;

  -- First active enabled rule: chapter rules before organization rules, then
  -- sort order and name (old lib/notifications/alert-routing.ts resolveAlertRoute).
  select r.* into rule
  from public.organization_automation_routing_rules r
  where r.organization_id = ef.organization_id
    and r.archived_at is null
    and r.enabled
    and r.event_kind = def.trigger_kind
    and (
      r.chapter_id is null
      or (
        r.chapter_id = ef.chapter_id
        and exists (
          select 1 from public.chapters ch
          where ch.id = r.chapter_id and ch.organization_id = ef.organization_id
        )
      )
    )
    and (r.match_priorities is null or ef.task_priority = any (r.match_priorities))
  order by (r.chapter_id is null), r.sort_order, pg_catalog.lower(r.name), r.id
  limit 1;
  if rule.id is null then
    return 0;
  end if;

  if ef.source_kind = 'case' then
    routed_case := ef.source_id::uuid;
  end if;

  for recipient in
    select distinct candidate.user_id
    from (
      select t.assignee_id as user_id
      from public.chapter_tasks t
      where rule.route_to = 'source_owner' and ef.source_kind = 'task' and t.id::text = ef.source_id
      union all
      select a.assignee_id
      from public.chapter_task_assignments a
      where rule.route_to = 'source_owner' and ef.source_kind = 'task' and a.task_id::text = ef.source_id
      union all
      select coalesce(c.steward_user_id, c.coordinator_user_id)
      from public.member_cases c
      where rule.route_to = 'source_owner' and c.id = routed_case
      union all
      select g.user_id
      from public.member_role_chapters g
      join public.member_chapter_memberships cm
        on cm.user_id = g.user_id and cm.chapter_id = g.chapter_id and cm.status = 'active'
      where g.chapter_id = ef.chapter_id
        and g.role = any (case rule.route_to
          when 'chapter_stewards' then array['steward']
          when 'chapter_admins' then array['admin', 'vp']
          when 'coordinators' then array['coordinator']
          else array[]::text[] end)
      union all
      select g.user_id
      from public.organization_role_grants g
      where g.organization_id = ef.organization_id
        and g.role = any (case rule.route_to
          when 'chapter_stewards' then array['steward']
          when 'chapter_admins' then array['admin', 'vp']
          when 'coordinators' then array['coordinator']
          else array[]::text[] end)
    ) candidate
    where candidate.user_id is not null
      and exists (
        select 1 from public.organization_memberships m
        where m.organization_id = ef.organization_id and m.user_id = candidate.user_id and m.status = 'active'
      )
      -- Only people who could already open the source are told about it.
      and private.actor_has_chapter_staff_role(candidate.user_id, ef.chapter_id)
      and (routed_case is null or private.automation_v2_case_visible(candidate.user_id, ef.organization_id, routed_case))
    order by candidate.user_id
    limit 20
  loop
    -- In-app only ('general' is outside the external delivery vocabulary),
    -- like the old routed notifications.
    perform private.notify_member(recipient, 'automation.routed', '{}'::jsonb, 'general');
    sent := sent + 1;
  end loop;
  return sent;
end;
end;
$function$;

create or replace function public.mi1_get_automation_routing_rules()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  actor uuid := (select auth.uid());
  org uuid;
  rules jsonb;
begin
  if not private.mfa_satisfied() then
    raise exception 'multi-factor authentication required' using errcode = '42501';
  end if;
  org := private.automation_v3_require_author();
  select coalesce(pg_catalog.jsonb_agg(private.automation_routing_rule_json(r) order by r.sort_order, pg_catalog.lower(r.name), r.id), '[]'::jsonb)
    into rules
  from (
    select * from public.organization_automation_routing_rules r
    where r.organization_id = org
      and r.archived_at is null
    order by r.sort_order, pg_catalog.lower(r.name), r.id
    limit 50
  ) r;
  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'enabled', private.organization_feature_enabled(org, 'features.automation.alert_routing'),
    'canManage', private.automation_v3_actor_is_approver(actor, org),
    'rules', rules
  );
end;
$function$;

create or replace function public.mi1_save_automation_routing_rule(p_rule jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  org uuid;
  rule_id uuid;
  priorities text[];
  chapter text;
  saved public.organization_automation_routing_rules%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'multi-factor authentication required' using errcode = '42501';
  end if;
  org := private.automation_v3_require_approver();
  if pg_catalog.jsonb_typeof(p_rule) is distinct from 'object'
     or not (p_rule ?& array['name', 'eventKind', 'routeTo', 'enabled'])
     or exists (
       select 1 from pg_catalog.jsonb_object_keys(p_rule) k
       where k not in ('id', 'name', 'eventKind', 'routeTo', 'enabled', 'priorities', 'chapterId', 'sortOrder')
     )
     or pg_catalog.jsonb_typeof(p_rule->'name') is distinct from 'string'
     or pg_catalog.char_length(pg_catalog.btrim(p_rule->>'name')) not between 3 and 80
     or p_rule->>'name' ~ '[[:cntrl:]]'
     or p_rule->>'eventKind' is null
     or p_rule->>'eventKind' not in ('overdue_task', 'case_deadline', 'unassigned_case', 'stale_member_contact')
     or p_rule->>'routeTo' is null
     or p_rule->>'routeTo' not in ('source_owner', 'chapter_stewards', 'chapter_admins', 'coordinators')
     or pg_catalog.jsonb_typeof(p_rule->'enabled') is distinct from 'boolean'
     or (p_rule ? 'sortOrder' and (pg_catalog.jsonb_typeof(p_rule->'sortOrder') is distinct from 'number'
       or (p_rule->>'sortOrder') !~ '^[0-9]{1,4}$' or (p_rule->>'sortOrder')::integer > 1000))
     or (p_rule ? 'id' and (pg_catalog.jsonb_typeof(p_rule->'id') is distinct from 'string'
       or p_rule->>'id' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'))
     or (p_rule ? 'chapterId' and pg_catalog.jsonb_typeof(p_rule->'chapterId') not in ('string', 'null')) then
    raise exception 'invalid routing rule' using errcode = '22023';
  end if;
  if p_rule ? 'priorities' and pg_catalog.jsonb_typeof(p_rule->'priorities') <> 'null' then
    if pg_catalog.jsonb_typeof(p_rule->'priorities') <> 'array'
       or exists (select 1 from pg_catalog.jsonb_array_elements(p_rule->'priorities') v where pg_catalog.jsonb_typeof(v) <> 'string') then
      raise exception 'invalid routing rule' using errcode = '22023';
    end if;
    select pg_catalog.array_agg(v order by v) into priorities
    from pg_catalog.jsonb_array_elements_text(p_rule->'priorities') v;
    if pg_catalog.cardinality(priorities) not between 1 and 3
       or not (priorities <@ array['low', 'medium', 'high']::text[])
       or (select pg_catalog.count(distinct v) from pg_catalog.unnest(priorities) v) <> pg_catalog.cardinality(priorities) then
      raise exception 'invalid routing rule' using errcode = '22023';
    end if;
  end if;
  chapter := nullif(p_rule->>'chapterId', '');
  if chapter is not null and not exists (
    select 1 from public.chapters ch where ch.id = chapter and ch.organization_id = org
  ) then
    raise exception 'chapter unavailable' using errcode = '42501';
  end if;
  rule_id := (p_rule->>'id')::uuid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-automation:' || org::text, 0));
  if rule_id is null then
    if (select pg_catalog.count(*) from public.organization_automation_routing_rules r where r.organization_id = org and r.archived_at is null) >= 50 then
      raise exception 'routing rule limit reached' using errcode = '54000';
    end if;
    insert into public.organization_automation_routing_rules (
      organization_id, chapter_id, name, enabled, event_kind, match_priorities, route_to, sort_order, is_default
    ) values (
      org, chapter, pg_catalog.btrim(p_rule->>'name'), (p_rule->>'enabled')::boolean, p_rule->>'eventKind',
      priorities, p_rule->>'routeTo', coalesce((p_rule->>'sortOrder')::integer, 100), false
    ) returning * into saved;
  else
    update public.organization_automation_routing_rules r
       set chapter_id = chapter,
           name = pg_catalog.btrim(p_rule->>'name'),
           enabled = (p_rule->>'enabled')::boolean,
           event_kind = p_rule->>'eventKind',
           match_priorities = priorities,
           route_to = p_rule->>'routeTo',
           sort_order = coalesce((p_rule->>'sortOrder')::integer, r.sort_order),
           updated_at = pg_catalog.now()
     where r.id = rule_id and r.organization_id = org and r.archived_at is null
     returning * into saved;
    if saved.id is null then
      raise exception 'routing rule unavailable' using errcode = '22023';
    end if;
  end if;
  perform private.cr108_record_audit(
    org, 'automation_routing_rule_saved', case when rule_id is null then 'create' else 'update' end,
    'automation_routing_rule', saved.id::text, actor,
    pg_catalog.jsonb_build_object('status', case when saved.enabled then 'enabled' else 'disabled' end),
    extensions.gen_random_uuid()
  );
  return private.automation_routing_rule_json(saved) || pg_catalog.jsonb_build_object('organizationId', org);
end;
end;
$function$;

create or replace function public.mi1_delete_automation_routing_rule(p_rule_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  org uuid;
  archived_id uuid;
begin
  if not private.mfa_satisfied() then
    raise exception 'multi-factor authentication required' using errcode = '42501';
  end if;
  org := private.automation_v3_require_approver();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-automation:' || org::text, 0));
  update public.organization_automation_routing_rules r
     set archived_at = pg_catalog.now(),
         archived_by = actor,
         enabled = false,
         updated_at = pg_catalog.now()
   where r.id = p_rule_id
     and r.organization_id = org
     and r.archived_at is null
  returning r.id into archived_id;
  if archived_id is null then
    raise exception 'routing rule unavailable' using errcode = '22023';
  end if;
  perform private.cr108_record_audit(
    org, 'automation_routing_rule_archived', 'update', 'automation_routing_rule', archived_id::text, actor,
    '{}'::jsonb, extensions.gen_random_uuid()
  );
  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'id', archived_id,
    'deleted', true,
    'archived', true
  );
end;
end;
$function$;

create function public.mi1_list_archived_automation_routing_rules(
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  org uuid;
  rules jsonb := '[]'::jsonb;
  has_more boolean := false;
  next_before timestamptz := null;
  next_before_id uuid := null;
begin
  if not private.mfa_satisfied() then
    raise exception 'multi-factor authentication required' using errcode = '42501';
  end if;
  org := private.automation_v3_require_approver();
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid archive cursor' using errcode = '22023';
  end if;

  with page as (
    select r.id, r.archived_at, pg_catalog.row_number() over (order by r.archived_at desc, r.id desc) as rn
    from public.organization_automation_routing_rules r
    where r.organization_id = org
      and r.archived_at is not null
      and (p_before is null or (r.archived_at, r.id) < (p_before, p_before_id))
    order by r.archived_at desc, r.id desc
    limit 51
  ),
  trimmed as (
    select id, archived_at, rn from page where rn <= 50
  ),
  last_row as (
    select archived_at, id from trimmed order by rn desc limit 1
  )
  select
    coalesce((
      select pg_catalog.jsonb_agg(
        private.automation_routing_rule_json(r) || pg_catalog.jsonb_build_object('archivedAt', r.archived_at)
        order by t.rn
      )
      from trimmed t
      join public.organization_automation_routing_rules r on r.id = t.id
    ), '[]'::jsonb),
    exists (select 1 from page where rn > 50),
    (select lr.archived_at from last_row lr),
    (select lr.id from last_row lr)
  into rules, has_more, next_before, next_before_id;

  return pg_catalog.jsonb_build_object(
    'organizationId', org,
    'rules', rules,
    'hasMore', has_more,
    'nextBefore', case when has_more then next_before else null end,
    'nextBeforeId', case when has_more then next_before_id else null end
  );
end;
$function$;

create function public.mi1_restore_automation_routing_rule(p_rule_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  actor uuid := (select auth.uid());
  org uuid;
  archived_rule public.organization_automation_routing_rules%rowtype;
  restored public.organization_automation_routing_rules%rowtype;
begin
  if not private.mfa_satisfied() then
    raise exception 'multi-factor authentication required' using errcode = '42501';
  end if;
  org := private.automation_v3_require_approver();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('organization-automation:' || org::text, 0));

  select r.* into archived_rule
  from public.organization_automation_routing_rules r
  where r.id = p_rule_id
    and r.organization_id = org
    and r.archived_at is not null
  for update;
  if archived_rule.id is null then
    raise exception 'routing rule unavailable' using errcode = '22023';
  end if;

  if (select pg_catalog.count(*) from public.organization_automation_routing_rules r
      where r.organization_id = org and r.archived_at is null) >= 50 then
    raise exception 'routing rule limit reached' using errcode = '54000';
  end if;

  if archived_rule.chapter_id is not null and not exists (
    select 1 from public.chapters ch
    where ch.id = archived_rule.chapter_id and ch.organization_id = org
  ) then
    raise exception 'chapter unavailable' using errcode = '42501';
  end if;

  if pg_catalog.char_length(pg_catalog.btrim(coalesce(archived_rule.name, ''))) not between 3 and 80
     or archived_rule.name ~ '[[:cntrl:]]'
     or archived_rule.event_kind not in ('overdue_task', 'case_deadline', 'unassigned_case', 'stale_member_contact')
     or archived_rule.route_to not in ('source_owner', 'chapter_stewards', 'chapter_admins', 'coordinators')
     or archived_rule.sort_order not between 0 and 1000
     or (archived_rule.match_priorities is not null and (
       pg_catalog.cardinality(archived_rule.match_priorities) not between 1 and 3
       or not (archived_rule.match_priorities <@ array['low', 'medium', 'high']::text[])
       or (select pg_catalog.count(distinct v) from pg_catalog.unnest(archived_rule.match_priorities) v)
          <> pg_catalog.cardinality(archived_rule.match_priorities)
     )) then
    raise exception 'invalid routing rule' using errcode = '22023';
  end if;

  update public.organization_automation_routing_rules r
     set archived_at = null,
         archived_by = null,
         enabled = false,
         updated_at = pg_catalog.now()
   where r.id = archived_rule.id
  returning * into restored;

  perform private.cr108_record_audit(
    org, 'automation_routing_rule_restored', 'update', 'automation_routing_rule', restored.id::text, actor,
    pg_catalog.jsonb_build_object('status', 'disabled'), extensions.gen_random_uuid()
  );
  return private.automation_routing_rule_json(restored) || pg_catalog.jsonb_build_object(
    'organizationId', org,
    'restored', true
  );
end;
end;
$function$;

revoke all on function private.automation_route_effect(uuid) from public, anon, authenticated, service_role;
revoke all on function public.mi1_get_automation_routing_rules() from public, anon, authenticated, service_role;
revoke all on function public.mi1_save_automation_routing_rule(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.mi1_delete_automation_routing_rule(uuid) from public, anon, authenticated, service_role;
revoke all on function public.mi1_list_archived_automation_routing_rules(timestamptz, uuid) from public, anon, authenticated, service_role;
revoke all on function public.mi1_restore_automation_routing_rule(uuid) from public, anon, authenticated, service_role;

grant execute on function public.mi1_get_automation_routing_rules() to authenticated;
grant execute on function public.mi1_save_automation_routing_rule(jsonb) to authenticated;
grant execute on function public.mi1_delete_automation_routing_rule(uuid) to authenticated;
grant execute on function public.mi1_list_archived_automation_routing_rules(timestamptz, uuid) to authenticated;
grant execute on function public.mi1_restore_automation_routing_rule(uuid) to authenticated;

comment on function public.mi1_delete_automation_routing_rule(uuid) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-INSTEAD-20261130 (#11120): approvers archive and disable a routing rule in their selected organization instead of deleting it; audited.';
comment on function public.mi1_list_archived_automation_routing_rules(timestamptz, uuid) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-INSTEAD-20261130 (#11120): approvers list archived routing rules in their selected organization, newest archived first.';
comment on function public.mi1_restore_automation_routing_rule(uuid) is
  'REQ-UNIONGROUND-DELETE-ARCHIVES-INSTEAD-20261130 (#11120): approvers restore an archived routing rule in their selected organization as disabled after rechecking chapter scope, active rule cap, and rule bounds; audited.';

insert into private.account_lifecycle_trigger_review
  (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and schema_name = 'public'
    and table_name = 'organization_automation_routing_rules' and object_name = 'z99_case_graph_keys')
  or (kind = 'function' and schema_name = 'private'
    and split_part(object_name, '(', 1) = 'automation_route_effect')
  or (kind = 'function' and schema_name = 'public'
    and split_part(object_name, '(', 1) in (
      'mi1_save_automation_routing_rule',
      'mi1_delete_automation_routing_rule',
      'mi1_restore_automation_routing_rule'
    ))
on conflict (kind, schema_name, table_name, object_name) do update
  set definition_hash = excluded.definition_hash;

do $$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after routing rules archive';
  end if;
end;
$$;

notify pgrst, 'reload schema';

commit;
