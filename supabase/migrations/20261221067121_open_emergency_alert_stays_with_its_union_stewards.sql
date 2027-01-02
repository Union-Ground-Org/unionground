-- BUG-UNIONGROUND-OPEN-EMERGENCY-ALERT-STAYS-WITH-THE-STEWARDS-OF-ITS-UNION-20261224 (#16029).
--
-- Follows #15944 (20261221067050): Member support records belong to one union
-- (their organization_id), not to whichever union the member currently has open.
--
-- 1. private.steward_reader_covers_member_in_org evaluates Steward coverage in
--    the record's own organization (using the member's standing chapter in that
--    union when the member currently has another union open), and
--    private.member_support_covers_member, private.member_support_policy_covers
--    and private.member_support_covered_members all use the same union-aware
--    rule. Emergency alerts, accommodation requests, HR contacts, mentorship
--    pairs/notes/goals and support events therefore all stay with the Stewards
--    who cover the member in that union, whichever union the member has open,
--    and never cross into another union.
-- 2. For open emergency alerts (member_emergency_checklists.status = 'alerted'):
--    - private.member_emergency_alert_recipients records the Stewards notified
--      by private.notify_stewards_of_request() for the latest alert attempt,
--      and public.member_emergency_checklists.alert_chapter_id records the
--      member's chapter in the alert's union when the alert was sent.
--    - Any Steward who was told of an open alert keeps it on their list and can
--      resolve it while they remain an active assigned Steward of that union
--      with current-session two-step verification, including when the member
--      opens another chapter of the same union, opens another union, or leaves
--      the union.
--    - If the member has left the union and no eligible notified Steward
--      remains (for example, an alert from before this change or after notified
--      Stewards left), active Stewards of the alert's chapter — or, if none
--      remain, any active assigned Steward of the union with current-session
--      two-step verification — see and can resolve the open alert so no open
--      alert is stranded.
-- 3. public.resolve_member_emergency_checklist returns specific, non-leaking
--    refusal DETAIL tokens (emergency_alert_already_resolved,
--    emergency_alert_mfa_required, emergency_alert_steward_required,
--    emergency_alert_not_open, emergency_alert_not_in_coverage) so a Steward
--    who cannot resolve an alert is told why, without disclosing foreign-union
--    or uncovered records.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
declare changed text;
begin
  select expected.signature into changed
  from (values
    ('private.member_support_covers_member(uuid,uuid)', '1d42437102f7721319142a27c3208176'),
    ('private.member_support_policy_covers(uuid,uuid)', 'bc4237b2b7b8b2d38356352dcce577f0'),
    ('private.member_support_covered_members(uuid)', '71a665ffe49e0db671d0348afa1b1328'),
    ('private.notify_stewards_of_request()', 'ddc0af49d99129e55c7d0d10f4a60791'),
    ('public.alert_member_emergency_steward(text,integer[],text,uuid)', '30221d470e535e69ddafffb70d1142d0'),
    ('public.get_member_support_workspace(text)', '9bc719db4c1fc39bb410e410bb940080'),
    ('public.resolve_member_emergency_checklist(uuid,uuid)', '34e5749e9da84a4f8261a8c3db502931'),
    ('private.member_chapter_in_union(uuid,uuid)', '9060b1764b2dd0cf76b8000ac88f437c'),
    ('private.steward_reader_covers_member(uuid,uuid)', 'fcc56eeda59e0ec40d11d37be7c06a17')
  ) expected(signature, source_md5)
  left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
  where pg_catalog.md5(p.prosrc) is distinct from expected.source_md5
  limit 1;
  if changed is not null then
    raise exception 'unreviewed predecessor: %', changed using errcode = '55000';
  end if;
  if exists (
    select 1 from pg_catalog.pg_attribute a
    where a.attrelid = 'public.member_emergency_checklists'::regclass
      and a.attname = 'alert_chapter_id' and not a.attisdropped
  ) then
    raise exception 'member_emergency_checklists.alert_chapter_id already exists' using errcode = '55000';
  end if;
  if pg_catalog.to_regclass('private.member_emergency_alert_recipients') is not null then
    raise exception 'private.member_emergency_alert_recipients already exists' using errcode = '55000';
  end if;
end;
$preflight$;

-- Private recipient record for the latest urgent alert attempt on a checklist.
-- Kept in private schema so neither members nor other Stewards can query who
-- was notified or infer away-coverage arrangements.
create table private.member_emergency_alert_recipients (
  checklist_id uuid not null references public.member_emergency_checklists(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on update cascade on delete restrict,
  steward_user_id uuid not null references auth.users(id) on delete cascade,
  notified_at timestamptz not null default pg_catalog.now(),
  primary key (checklist_id, steward_user_id)
);
create index member_emergency_alert_recipients_org_steward_idx
  on private.member_emergency_alert_recipients (organization_id, steward_user_id);
alter table private.member_emergency_alert_recipients enable row level security;
alter table private.member_emergency_alert_recipients force row level security;
revoke all on table private.member_emergency_alert_recipients from public, anon, authenticated, service_role;
comment on table private.member_emergency_alert_recipients is
  '#16029: Stewards notified by the latest urgent alert attempt on a member_emergency_checklists row, so a notified Steward keeps access to an open alert when the member switches chapters or unions or leaves the union.';

create trigger a00_case_graph_lock before insert or update or delete on private.member_emergency_alert_recipients
for each statement execute function private.lock_case_graph_statement();
create trigger z99_case_graph_keys before insert or update or delete on private.member_emergency_alert_recipients
for each row execute function private.lock_case_graph_row_keys('{steward_user_id}', '');

insert into private.account_lifecycle_manifest
  (schema_name, table_name, user_column, delete_disposition, export_disposition, export_inventory_basis, exclusion_reason, note)
values (
  'private', 'member_emergency_alert_recipients', 'steward_user_id', 'cascade', 'excluded_with_reason', 'auth_user_fk',
  'Internal Steward recipient list for an open emergency alert in one organization. Holds no member personal data beyond the checklist link.',
  'Remove the recipient row when the Steward account or checklist is deleted.'
);

-- Nullable chapter column (instant metadata-only add, no rewrite) recording
-- the chapter in organization_id from which the alert was sent.
alter table public.member_emergency_checklists
  add column alert_chapter_id text references public.chapters(id) on delete set null;
comment on column public.member_emergency_checklists.alert_chapter_id is
  '#16029: chapter in organization_id that the member had open when the latest urgent alert was sent; null for draft checklists or alerts sent before this column existed.';

-- Union-aware twin of private.steward_reader_covers_member(p_reader, p_member):
-- evaluates Steward coverage in p_organization_id rather than whichever union
-- the member currently has open. When the member currently has another union
-- open, their standing chapter in p_organization_id is the active chapter in
-- p_organization_id they last had open (same order as private.member_chapter_in_union).
create function private.steward_reader_covers_member_in_org(
  p_reader uuid,
  p_organization_id uuid,
  p_member uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when p_organization_id is null then private.steward_reader_covers_member(p_reader, p_member)
    else exists (
      select 1
      from (
        select case
          when open_chapter.organization_id = p_organization_id then target.chapter_id
          else (
            select cm.chapter_id
            from public.member_chapter_memberships cm
            join public.chapters ch on ch.id = cm.chapter_id and ch.organization_id = p_organization_id
            where cm.user_id = target.id and cm.status = 'active'
            order by cm.last_selected_at desc nulls last, cm.joined_at, cm.chapter_id
            limit 1
          )
        end as standing_chapter_id
        from public.member_profiles target
        left join public.chapters open_chapter on open_chapter.id = target.chapter_id
        where target.id = p_member
      ) target_scope
      where exists (
          select 1
          from public.member_profiles reader_profile
          join public.chapters reader_chapter
            on reader_chapter.id = reader_profile.chapter_id
           and reader_chapter.organization_id = p_organization_id
          join public.member_chapter_memberships reader_membership
            on reader_membership.user_id = reader_profile.id
           and reader_membership.chapter_id = reader_chapter.id
           and reader_membership.status = 'active'
          where reader_profile.id = p_reader
        )
        and exists (
          select 1 from public.organizations o
          where o.id = p_organization_id and o.status = 'active'
        )
        and exists (
          select 1 from public.organization_memberships om
          where om.organization_id = p_organization_id
            and om.user_id = p_reader and om.status = 'active'
        )
        and private.steward_reader_second_factor(p_reader, p_organization_id)
        and (
          -- Organization steward grant on the member's standing chapter.
          (target_scope.standing_chapter_id is not null and exists (
            select 1
            from public.organization_role_grants grant_row
            join private.steward_assignment_scopes(p_reader, target_scope.standing_chapter_id) scope
              on scope.user_id = p_reader
             and scope.chapter_id = target_scope.standing_chapter_id
             and scope.role = 'steward'
            where grant_row.organization_id = p_organization_id
              and grant_row.user_id = p_reader
              and grant_row.role = 'steward'
              and (
                scope.legacy_chapter_coverage
                or (
                  exists (
                    select 1
                    from public.member_chapter_memberships target_membership
                    join public.organization_memberships target_org
                      on target_org.user_id = target_membership.user_id
                     and target_org.organization_id = p_organization_id
                     and target_org.status = 'active'
                    where target_membership.user_id = p_member
                      and target_membership.chapter_id = target_scope.standing_chapter_id
                      and target_membership.status = 'active'
                  )
                  and private.chapter_unit_has_member(scope.unit_id, scope.chapter_id, p_member)
                )
              )
          ))
          -- Group anchor at or above the member's standing chapter.
          or (target_scope.standing_chapter_id is not null
            and private.group_anchor_covers(p_reader, 'steward', target_scope.standing_chapter_id, null))
          -- Chapter steward role on the member's standing chapter.
          or (target_scope.standing_chapter_id is not null and exists (
            select 1
            from public.member_role_chapters rc
            join public.member_chapter_memberships cm
              on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
            where rc.user_id = p_reader
              and rc.chapter_id = target_scope.standing_chapter_id
              and rc.role = 'steward'
              and (
                not exists (
                  select 1
                  from (select * from private.steward_assignment_scopes(p_reader, target_scope.standing_chapter_id) where not legacy_chapter_coverage) scope
                  where scope.user_id = rc.user_id and scope.chapter_id = rc.chapter_id and scope.role = rc.role
                )
                or exists (
                  select 1
                  from (select * from private.steward_assignment_scopes(p_reader, target_scope.standing_chapter_id) where not legacy_chapter_coverage) scope
                  join public.organization_memberships target_org
                    on target_org.user_id = p_member
                   and target_org.organization_id = p_organization_id
                   and target_org.status = 'active'
                  join public.member_chapter_memberships target_membership
                    on target_membership.user_id = p_member
                   and target_membership.chapter_id = target_scope.standing_chapter_id
                   and target_membership.status = 'active'
                  where scope.user_id = rc.user_id and scope.chapter_id = rc.chapter_id and scope.role = rc.role
                    and (
                      private.chapter_unit_has_member(scope.unit_id, target_scope.standing_chapter_id, p_member)
                      or exists (
                        select 1
                        from private.chapter_committees committee
                        join private.chapter_committee_members committee_member
                          on committee_member.committee_id = committee.id
                         and committee_member.chapter_id = committee.chapter_id
                        where committee.id = scope.committee_id
                          and committee.chapter_id = target_scope.standing_chapter_id
                          and committee_member.user_id = p_member
                          and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
                          and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
                      )
                    )
                )
              )
          ))
          -- Steward assignment in any chapter of p_organization_id where the
          -- member holds an active membership.
          or exists (
            select 1
            from private.steward_assignment_scopes(p_reader, null) scope
            join public.chapters scope_chapter
              on scope_chapter.id = scope.chapter_id
             and scope_chapter.organization_id = p_organization_id
            join public.member_chapter_memberships target_membership
              on target_membership.user_id = p_member
             and target_membership.chapter_id = scope.chapter_id
             and target_membership.status = 'active'
            join public.organization_memberships target_org
              on target_org.user_id = p_member
             and target_org.organization_id = p_organization_id
             and target_org.status = 'active'
            where scope.user_id = p_reader
              and scope.role = 'steward'
              and (
                exists (
                  select 1 from public.member_chapter_memberships actor
                  where actor.user_id = p_reader and actor.chapter_id = scope.chapter_id and actor.status = 'active'
                )
                or exists (
                  select 1 from public.organization_role_grants grant_row
                  where grant_row.organization_id = p_organization_id
                    and grant_row.user_id = p_reader
                    and grant_row.role = 'steward'
                )
              )
              and (
                scope.legacy_chapter_coverage
                or (scope.unit_id is not null and private.chapter_unit_has_member(scope.unit_id, scope.chapter_id, p_member))
                or (
                  scope.committee_id is not null
                  and exists (
                    select 1
                    from private.chapter_committees committee
                    join private.chapter_committee_members committee_member
                      on committee_member.committee_id = committee.id
                     and committee_member.chapter_id = committee.chapter_id
                    where committee.id = scope.committee_id
                      and committee.chapter_id = scope.chapter_id
                      and committee_member.user_id = p_member
                      and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
                      and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
                  )
                )
              )
          )
          -- Group anchor in any chapter of p_organization_id where the member
          -- holds an active membership.
          or exists (
            select 1
            from private.group_anchor_chapters(p_reader) anchor
            where anchor.organization_id = p_organization_id
              and private.group_anchor_covers(p_reader, 'steward', anchor.chapter_id, p_member)
          )
        )
    )
  end;
$function$;
revoke all on function private.steward_reader_covers_member_in_org(uuid, uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.steward_reader_covers_member_in_org(uuid, uuid, uuid) is
  '#16029: private.steward_reader_covers_member evaluated in p_organization_id rather than whichever union the member currently has open.';

-- Whether p_actor currently holds an active assigned Steward role in p_organization_id.
-- p_mfa_mode:
--   'current' : caller check (requires p_actor's open chapter in p_organization_id + current-session MFA)
--   'none'    : caller check without MFA (used only to explain missing MFA on resolve refusal)
--   'reader'  : eligibility check for another Steward (sign-in-able account + reader MFA; does not require p_organization_id open at this instant)
create function private.member_support_is_steward_in_org(
  p_actor uuid,
  p_organization_id uuid,
  p_mfa_mode text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_actor is not null
    and p_organization_id is not null
    and exists (
      select 1 from public.organizations o
      where o.id = p_organization_id and o.status = 'active'
    )
    and exists (
      select 1 from public.organization_memberships om
      where om.organization_id = p_organization_id and om.user_id = p_actor and om.status = 'active'
    )
    and (
      p_mfa_mode = 'reader'
      or exists (
        select 1
        from public.member_profiles reader_profile
        join public.chapters reader_chapter
          on reader_chapter.id = reader_profile.chapter_id
         and reader_chapter.organization_id = p_organization_id
        join public.member_chapter_memberships reader_membership
          on reader_membership.user_id = reader_profile.id
         and reader_membership.chapter_id = reader_chapter.id
         and reader_membership.status = 'active'
        where reader_profile.id = p_actor
      )
    )
    and (
      p_mfa_mode <> 'reader'
      or (
        not exists (
          select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = p_actor
        )
        and exists (
          select 1 from auth.users account
          where account.id = p_actor
            and account.deleted_at is null
            and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now()
        )
      )
    )
    and case p_mfa_mode
      when 'current' then not private.staff_mfa_required(p_organization_id) or private.has_second_factor(p_actor)
      when 'reader' then private.steward_reader_second_factor(p_actor, p_organization_id)
      when 'none' then true
      else false
    end
    and (
      exists (
        select 1
        from public.member_role_chapters rc
        join public.chapters c on c.id = rc.chapter_id and c.organization_id = p_organization_id
        join public.member_chapter_memberships cm
          on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
        where rc.user_id = p_actor and rc.role = 'steward'
      )
      or exists (
        select 1
        from public.organization_role_grants g
        where g.organization_id = p_organization_id
          and g.user_id = p_actor
          and g.role = 'steward'
          and (
            exists (
              select 1
              from private.steward_assignment_scopes(p_actor, null) scope
              join public.chapters c on c.id = scope.chapter_id and c.organization_id = p_organization_id
              where scope.role = 'steward'
            )
            or exists (
              select 1
              from private.group_anchor_chapters(p_actor) anchor
              where anchor.organization_id = p_organization_id
            )
          )
      )
    );
$function$;
revoke all on function private.member_support_is_steward_in_org(uuid, uuid, text) from public, anon, authenticated, service_role;
comment on function private.member_support_is_steward_in_org(uuid, uuid, text) is
  '#16029: whether p_actor currently holds an active assigned Steward role in p_organization_id under the requested MFA mode (current, none, or reader).';

create function private.member_support_steward_covers_chapter(
  p_actor uuid,
  p_organization_id uuid,
  p_chapter_id text,
  p_mfa_mode text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_chapter_id is not null
    and exists (
      select 1 from public.chapters c
      where c.id = p_chapter_id and c.organization_id = p_organization_id
    )
    and private.member_support_is_steward_in_org(p_actor, p_organization_id, p_mfa_mode)
    and (
      exists (
        select 1
        from public.member_role_chapters rc
        join public.member_chapter_memberships cm
          on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
        where rc.user_id = p_actor and rc.chapter_id = p_chapter_id and rc.role = 'steward'
      )
      or exists (
        select 1
        from public.organization_role_grants g
        where g.organization_id = p_organization_id
          and g.user_id = p_actor
          and g.role = 'steward'
          and (
            exists (
              select 1
              from private.steward_assignment_scopes(p_actor, p_chapter_id) scope
              where scope.role = 'steward'
            )
            or exists (
              select 1
              from private.group_anchor_chapters(p_actor) anchor
              where anchor.organization_id = p_organization_id
                and anchor.chapter_id = p_chapter_id
            )
          )
      )
    );
$function$;
revoke all on function private.member_support_steward_covers_chapter(uuid, uuid, text, text) from public, anon, authenticated, service_role;
comment on function private.member_support_steward_covers_chapter(uuid, uuid, text, text) is
  '#16029: whether p_actor is an active assigned Steward covering p_chapter_id in p_organization_id (used only for the departed-member open-alert fallback when no notified Steward remains).';

create function private.member_support_alert_retained_for_steward(
  p_actor uuid,
  p_checklist_id uuid,
  p_organization_id uuid,
  p_member uuid,
  p_alert_chapter_id text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.member_support_is_steward_in_org(p_actor, p_organization_id, 'current')
    and (
      -- 1. A Steward who was told of this alert keeps it until it is resolved,
      --    also when the member opens another chapter of the same union, opens
      --    another union, or leaves the union.
      exists (
        select 1
        from private.member_emergency_alert_recipients recipient
        where recipient.checklist_id = p_checklist_id
          and recipient.organization_id = p_organization_id
          and recipient.steward_user_id = p_actor
      )
      -- 2. Member left this union and no eligible notified Steward remains:
      --    Stewards of the alert's chapter — or, if none remain, any active
      --    assigned Steward of this union — keep access so no open alert is stranded.
      or (
        not exists (
          select 1
          from public.organization_memberships om
          where om.organization_id = p_organization_id
            and om.user_id = p_member
            and om.status = 'active'
        )
        and not exists (
          select 1
          from private.member_emergency_alert_recipients recipient
          where recipient.checklist_id = p_checklist_id
            and recipient.organization_id = p_organization_id
            and private.member_support_is_steward_in_org(recipient.steward_user_id, p_organization_id, 'reader')
        )
        and (
          (p_alert_chapter_id is not null
            and private.member_support_steward_covers_chapter(p_actor, p_organization_id, p_alert_chapter_id, 'current'))
          or not (
            p_alert_chapter_id is not null
            and exists (
              select 1
              from (
                select rc.user_id
                from public.member_role_chapters rc
                join public.chapters c on c.id = rc.chapter_id and c.organization_id = p_organization_id
                where rc.role = 'steward'
                union
                select g.user_id
                from public.organization_role_grants g
                where g.organization_id = p_organization_id and g.role = 'steward'
              ) candidate
              where private.member_support_steward_covers_chapter(candidate.user_id, p_organization_id, p_alert_chapter_id, 'reader')
            )
          )
        )
      )
    );
$function$;
revoke all on function private.member_support_alert_retained_for_steward(uuid, uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
comment on function private.member_support_alert_retained_for_steward(uuid, uuid, uuid, uuid, text) is
  '#16029: whether p_actor retains access to an open emergency alert by having been notified of it, or via the departed-member fallback when the member left the union and no eligible notified Steward remains.';

-- Updated union-aware single-member predicate (used by workspace RPCs, transitions,
-- history/reasons reads, mentorship pair gate, HR contact writes, and sealed-envelope trigger).
create or replace function private.member_support_covers_member(p_organization_id uuid, p_member uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select p_organization_id = private.member_support_selected_organization()
    and exists (select 1 from public.organization_memberships m
      where m.organization_id = p_organization_id and m.user_id = p_member and m.status = 'active')
    and private.steward_reader_covers_member_in_org((select auth.uid()), p_organization_id, p_member)
    -- #14011 r1: the staff second factor in THIS session, as the replaced
    -- has_organization_role gate required; a key session elsewhere on the
    -- account (which steward_reader_second_factor accepts) is not enough.
    and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
$function$;
revoke all on function private.member_support_covers_member(uuid,uuid) from public, anon, authenticated, service_role;

-- Updated union-aware non-raising policy predicate (used by Member support table RLS policies).
create or replace function private.member_support_policy_covers(p_organization_id uuid, p_member uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select (select auth.uid()) is not null
    and p_organization_id = (select private.current_member_organization())
    and exists (select 1 from public.organization_memberships m
      where m.organization_id = p_organization_id and m.user_id = p_member and m.status = 'active')
    and private.steward_reader_covers_member_in_org((select auth.uid()), p_organization_id, p_member)
    and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
$function$;
revoke all on function private.member_support_policy_covers(uuid,uuid) from public, anon, service_role;
grant execute on function private.member_support_policy_covers(uuid,uuid) to authenticated;

-- Non-raising policy predicate for public.member_emergency_checklists open alerts:
-- union-aware coverage OR alert-specific retention (notified Steward / departed-member fallback).
create function private.member_support_policy_can_access_emergency_alert(
  p_checklist_id uuid,
  p_organization_id uuid,
  p_member uuid,
  p_alert_chapter_id text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (select auth.uid()) is not null
    and p_organization_id = (select private.current_member_organization())
    and (
      private.member_support_policy_covers(p_organization_id, p_member)
      or private.member_support_alert_retained_for_steward(
        (select auth.uid()), p_checklist_id, p_organization_id, p_member, p_alert_chapter_id
      )
    );
$function$;
revoke all on function private.member_support_policy_can_access_emergency_alert(uuid, uuid, uuid, text) from public, anon, service_role;
grant execute on function private.member_support_policy_can_access_emergency_alert(uuid, uuid, uuid, text) to authenticated;
comment on function private.member_support_policy_can_access_emergency_alert(uuid, uuid, uuid, text) is
  '#16029: non-raising table-policy predicate for alerted emergency checklists: union-aware Steward coverage or open-alert retention for notified Stewards and the departed-member fallback.';

-- Updated union-aware set form of private.member_support_covers_member (#16040 + #16029):
-- resolves each active organization member's standing chapter in p_organization_id
-- instead of dropping members whose profile chapter currently names another union.
create or replace function private.member_support_covered_members(p_organization_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $function$
  with caller as materialized (
    -- Every test that depends on the caller alone, made once. tenant_id is
    -- null for a caller whose own chapter belongs to no organization.
    select (select auth.uid()) as id, home.organization_id as tenant_id,
      home.organization_id is not null
        and exists (select 1 from public.member_chapter_memberships own
          where own.user_id = profile.id and own.chapter_id = home.id and own.status = 'active')
        and exists (select 1 from public.organizations o
          where o.id = home.organization_id and o.status = 'active')
        and exists (select 1 from public.organization_memberships om
          where om.organization_id = home.organization_id and om.user_id = profile.id and om.status = 'active')
        and private.steward_reader_second_factor(profile.id, home.organization_id) as reads_tenant,
      home.organization_id is not null
        and exists (select 1 from public.organization_role_grants grant_row
          where grant_row.organization_id = home.organization_id and grant_row.user_id = profile.id
            and grant_row.role = 'steward') as holds_grant
    from public.member_profiles profile
    left join public.chapters home on home.id = profile.chapter_id
    where profile.id = (select auth.uid())
      and p_organization_id = private.member_support_selected_organization()
      and (not private.staff_mfa_required(p_organization_id) or private.has_second_factor((select auth.uid())))
  ), candidates as materialized (
    -- #16029: keep active members of p_organization_id even while they have
    -- another union open, standing in the active chapter in p_organization_id
    -- they last had open.
    select membership.user_id,
      case
        when home.organization_id = p_organization_id then profile.chapter_id
        else (
          select cm.chapter_id
          from public.member_chapter_memberships cm
          join public.chapters ch on ch.id = cm.chapter_id and ch.organization_id = p_organization_id
          where cm.user_id = membership.user_id and cm.status = 'active'
          order by cm.last_selected_at desc nulls last, cm.joined_at, cm.chapter_id
          limit 1
        )
      end as chapter_id,
      p_organization_id as tenant_id
    from public.organization_memberships membership
    join public.member_profiles profile on profile.id = membership.user_id
    left join public.chapters home on home.id = profile.chapter_id
    where membership.organization_id = p_organization_id and membership.status = 'active'
  ), scopes as materialized (
    select scope.chapter_id, scope.unit_id, scope.committee_id, scope.legacy_chapter_coverage
    from caller
    cross join lateral private.steward_assignment_scopes(caller.id, null) scope
    join public.chapters chapter on chapter.id = scope.chapter_id and chapter.organization_id = caller.tenant_id
    where caller.reads_tenant and scope.role = 'steward'
  ), anchors as materialized (
    select anchor.chapter_id
    from caller
    cross join lateral private.group_anchor_chapters(caller.id) anchor
    where caller.reads_tenant and anchor.organization_id = caller.tenant_id
  ), whole_chapters as materialized (
    -- Chapters read in full: everybody whose standing chapter in p_organization_id this is.
    select scopes.chapter_id from scopes cross join caller
    where caller.holds_grant and scopes.legacy_chapter_coverage
    union
    select anchors.chapter_id from anchors
    union
    select held.chapter_id
    from caller
    join public.member_role_chapters held on held.user_id = caller.id and held.role = 'steward'
    join public.member_chapter_memberships own
      on own.user_id = held.user_id and own.chapter_id = held.chapter_id and own.status = 'active'
    where caller.reads_tenant
      and not exists (select 1 from scopes
        where scopes.chapter_id = held.chapter_id and not scopes.legacy_chapter_coverage)
  ), live_scopes as materialized (
    select scopes.*, unit.organization_id as unit_organization_id, coalesce(unit.is_default, false) as unit_is_default,
      unit.id is not null as unit_stands,
      committee.id is not null as committee_sits
    from scopes
    cross join caller
    left join private.chapter_units unit on unit.id = scopes.unit_id and unit.chapter_id = scopes.chapter_id
    left join private.chapter_committees committee on committee.id = scopes.committee_id
      and committee.chapter_id = scopes.chapter_id
      and committee.starts_on <= private.chapter_local_day(committee.chapter_id)
      and (committee.ends_on is null or committee.ends_on >= private.chapter_local_day(committee.chapter_id))
    where caller.holds_grant or exists (select 1 from public.member_chapter_memberships own
      where own.user_id = caller.id and own.chapter_id = scopes.chapter_id and own.status = 'active')
  ), reached as (
    -- Members of a chapter an assignment names, whichever chapter is their own.
    select member.user_id
    from live_scopes scope
    join public.member_chapter_memberships member on member.chapter_id = scope.chapter_id and member.status = 'active'
    where scope.legacy_chapter_coverage
      or (scope.unit_stands and (
        exists (select 1 from private.chapter_unit_members placed
          where placed.unit_id = scope.unit_id and placed.chapter_id = scope.chapter_id and placed.user_id = member.user_id)
        -- The default unit holds whoever has no unit in the chapter.
        or (scope.unit_is_default
          and exists (select 1 from public.organization_memberships om
            where om.organization_id = scope.unit_organization_id and om.user_id = member.user_id and om.status = 'active')
          and not exists (select 1 from private.chapter_unit_members placed
            where placed.user_id = member.user_id and placed.chapter_id = scope.chapter_id))))
      or (scope.committee_sits and exists (select 1 from private.chapter_committee_members sitting
        where sitting.committee_id = scope.committee_id and sitting.chapter_id = scope.chapter_id
          and sitting.user_id = member.user_id))
    union
    select member.user_id
    from anchors
    join public.member_chapter_memberships member on member.chapter_id = anchors.chapter_id and member.status = 'active'
  )
  select candidate.user_id
  from caller
  join candidates candidate on candidate.tenant_id = caller.tenant_id
  where caller.reads_tenant
    and (candidate.chapter_id in (select whole_chapters.chapter_id from whole_chapters)
      or (candidate.user_id in (select reached.user_id from reached)
        and exists (select 1 from public.organization_memberships om
          where om.organization_id = caller.tenant_id and om.user_id = candidate.user_id and om.status = 'active')));
$function$;
revoke all on function private.member_support_covered_members(uuid) from public, anon, authenticated, service_role;
comment on function private.member_support_covered_members(uuid) is
  '#16040 + #16029: everyone the signed-in Steward covers in this organization, as a set: the same answer as private.member_support_covers_member for each active member, including when a member currently has another union open. Change both together.';

-- Record the notified Steward UUIDs in a transaction-local setting alongside
-- the existing notified count so alert_member_emergency_steward can persist
-- who was told of the alert (#16029).
CREATE OR REPLACE FUNCTION private.notify_stewards_of_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  req_chapter text;
  r record;
  notified integer := 0;
  notified_ids uuid[] := array[]::uuid[];
begin
  -- #13805: the writer of the request reads how many people this notice
  -- reached from this transaction-local count. It stays 0 when the notice
  -- fails, because the failure rolls back the block that raised it.
  perform pg_catalog.set_config('union_ground.steward_request_notified', '0', true);
  perform pg_catalog.set_config('union_ground.steward_request_notified_ids', '', true);
  begin
    select p.chapter_id into req_chapter
    from public.member_profiles p where p.id = new.user_id;

    for r in
      -- #8311: the request's chapter stewards, not legacy role rows.
      select distinct coalesce(private.steward_away_recipient(req_chapter,steward.steward_id,new.user_id),
        steward.steward_id) as user_id
      from private.member_stewards_for_chapter(req_chapter) steward
      where steward.steward_id <> new.user_id
        and private.steward_reader_covers_member(steward.steward_id, new.user_id)
    loop
      perform private.notify_member(r.user_id, 'steward.request.new', '{}'::jsonb, 'cases');
      -- private.notify_member writes no 'cases' notice for a stress-test
      -- account, so that recipient is not counted as notified.
      if not exists (select 1 from private.member_stress_ledger l where l.user_id = r.user_id) then
        notified := notified + 1;
        notified_ids := pg_catalog.array_append(notified_ids, r.user_id);
      end if;
    end loop;
    perform pg_catalog.set_config('union_ground.steward_request_notified', notified::text, true);
    perform pg_catalog.set_config('union_ground.steward_request_notified_ids', pg_catalog.array_to_string(notified_ids, ','), true);
  exception
    when query_canceled then
      raise warning 'notify_stewards_of_request cancelled for request %', new.id;
    when others then
      raise warning 'notify_stewards_of_request failed for request %: % (%)',
        new.id, sqlerrm, sqlstate;
  end;

  return new;
end;
end;
$function$;

-- Persist alert_chapter_id and private.member_emergency_alert_recipients for
-- each non-coalesced alert attempt (#16029).
CREATE OR REPLACE FUNCTION public.alert_member_emergency_steward(p_scenario text, p_completed_steps integer[], p_notes text, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.member_support_selected_organization();
  alert_chapter text := private.member_chapter_in_union(caller, org);
  row_out record;
  request_key uuid := p_idempotency_key;
  steward_request_id uuid;
  prior_status text;
  prior_notified integer;
  notified integer;
  notified_ids_raw text;
  recent_alerts integer;
  -- Five first-alert notifications per rolling hour per member per
  -- organization. Three documented scenarios can each open once, plus a
  -- small allowance for a genuine re-alert after resolution, while a burst
  -- of new urgent pings is refused. Coalesced repeats of an unresolved
  -- (organization, member, scenario) alert do not consume this budget.
  emergency_alert_hour_limit constant integer := 5;
begin
  if p_scenario not in ('disciplinary_meeting', 'pre_discipline_response', 'unsafe_work')
    or coalesce(pg_catalog.cardinality(p_completed_steps), 0) > 16
    or exists (select 1 from pg_catalog.unnest(coalesce(p_completed_steps, '{}')) step where step not between 0 and 3)
    or pg_catalog.char_length(coalesce(p_notes, '')) > 4000 then
    raise exception 'invalid emergency alert' using errcode = '22023';
  end if;

  -- Unknown and foreign keys use the same scope-qualified operation mapping.
  -- A legacy key is retained only after proving that this scope owns it.
  if not exists (select 1 from public.member_support_events used
    where used.id = p_idempotency_key and used.organization_id = org and used.member_user_id = caller) then
    p_idempotency_key := private.scoped_operation_key('emergency-steward-alert', org::text || ':' || caller::text, p_idempotency_key, org, caller);
  end if;

  if exists (select 1 from public.member_support_events used
    where used.id=request_key and used.organization_id=org and used.member_user_id=caller) then
    -- Authorized legacy receipts used the request ID for both identities.
    steward_request_id := request_key;
  else
    steward_request_id := private.scoped_operation_key('emergency-steward-request', org::text || ':' || caller::text, request_key, org, caller);
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'emergency-steward-alert:' || org::text || ':' || caller::text || ':' || p_scenario,
      509
    )
  );

  select checklist.status, checklist.stewards_notified
    into prior_status, prior_notified
  from public.member_emergency_checklists checklist
  where checklist.organization_id = org
    and checklist.member_user_id = caller
    and checklist.scenario = p_scenario
  for update;

  insert into public.member_emergency_checklists (
    organization_id, member_user_id, scenario, status, completed_steps, notes, alerted_at, alert_chapter_id
  ) values (org, caller, p_scenario, 'alerted', coalesce(p_completed_steps, '{}')::smallint[], coalesce(p_notes, ''), pg_catalog.now(), alert_chapter)
  on conflict (organization_id, member_user_id, scenario) do update set
    status = 'alerted', completed_steps = excluded.completed_steps, notes = excluded.notes,
    -- #13805: a coalesced repeat keeps its alert's time; every new attempt
    -- (a resolved, draft or unreached checklist sent again) takes this one,
    -- so its answer is never older than the state it replaces.
    alerted_at = case
      when prior_status is not distinct from 'alerted' and coalesce(prior_notified, 0) <> 0
        then coalesce(public.member_emergency_checklists.alerted_at, pg_catalog.now())
      else pg_catalog.now()
    end,
    alert_chapter_id = case
      when prior_status is not distinct from 'alerted' and coalesce(prior_notified, 0) <> 0
        then public.member_emergency_checklists.alert_chapter_id
      else excluded.alert_chapter_id
    end,
    resolved_at = null, updated_at = pg_catalog.now()
  returning id, alerted_at into row_out;

  -- #13805: only an open alert that notified someone is coalesced. One that
  -- reached nobody, or one sent before the count existed, is sent again, so
  -- the member gets a definite answer.
  if prior_status is distinct from 'alerted' or coalesce(prior_notified, 0) = 0 then
    select count(*)::integer
      into recent_alerts
    from public.member_support_events events
    where events.organization_id = org
      and events.member_user_id = caller
      and events.entity_type = 'emergency_checklist'
      and events.event_type = 'alerted'
      and events.occurred_at > pg_catalog.now() - interval '1 hour';
    if recent_alerts >= emergency_alert_hour_limit then
      raise exception 'emergency steward alert rate limited' using errcode = '22023';
    end if;

    if exists (
      select 1
      from public.member_support_events used
      where used.id = p_idempotency_key
        and (used.organization_id, used.member_user_id, used.entity_type, used.entity_id, used.event_type)
          is distinct from (org, caller, 'emergency_checklist', row_out.id, 'alerted')
    ) then
      raise exception 'emergency steward alert key already used' using errcode = '22023';
    end if;

    -- The request's notice trigger sets this count and recipient list; a
    -- request that already existed fires no notice and leaves both empty.
    perform pg_catalog.set_config('union_ground.steward_request_notified', '', true);
    perform pg_catalog.set_config('union_ground.steward_request_notified_ids', '', true);
    insert into public.member_steward_requests (id, user_id, lesson_id)
    values (steward_request_id, caller, null)
    on conflict (id) do nothing;
    notified := coalesce(nullif(pg_catalog.current_setting('union_ground.steward_request_notified', true), '')::integer, 0);
    notified_ids_raw := nullif(pg_catalog.current_setting('union_ground.steward_request_notified_ids', true), '');
    perform pg_catalog.set_config('union_ground.steward_request_notified', '', true);
    perform pg_catalog.set_config('union_ground.steward_request_notified_ids', '', true);

    update public.member_emergency_checklists checklist
       set stewards_notified = notified
     where checklist.id = row_out.id;

    -- Replace any recipients from an earlier alert attempt with the Stewards
    -- actually notified for this alert (#16029).
    delete from private.member_emergency_alert_recipients recipient
     where recipient.checklist_id = row_out.id;
    if notified_ids_raw is not null then
      insert into private.member_emergency_alert_recipients (checklist_id, organization_id, steward_user_id, notified_at)
      select row_out.id, org, recipient_id::uuid, row_out.alerted_at
      from pg_catalog.unnest(pg_catalog.string_to_array(notified_ids_raw, ',')) as recipient_id
      where recipient_id <> ''
      on conflict (checklist_id, steward_user_id) do update set notified_at = excluded.notified_at;
    end if;

    perform private.member_support_record_event(p_idempotency_key, org, caller, 'emergency_checklist', row_out.id, 'alerted');
  else
    notified := prior_notified;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', row_out.id, 'status', 'alerted', 'alertedAt', row_out.alerted_at,
    'stewardsNotified', notified
  );
end;
end;
$function$;

-- Updated workspace read: keeps #16040 set-wise coverage for every member
-- support table, and adds open-alert retention for notified Stewards and the
-- departed-member fallback (#16029).
CREATE OR REPLACE FUNCTION public.get_member_support_workspace(p_selected_hat text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.member_pin_require_full_session();
  if p_selected_hat is null
     or p_selected_hat not in ('member', 'steward', 'coordinator', 'advisor', 'admin', 'vp') then
    raise exception 'invalid hat' using errcode = '22023';
  end if;

declare
  caller uuid := (select auth.uid());
  org uuid := private.member_support_selected_organization();
  -- #13791: the worn hat, not a held role, decides what staff rows leave.
  staff boolean := p_selected_hat <> 'member'
    and (private.has_organization_role(org, array[p_selected_hat])
      or (p_selected_hat = 'steward' and exists (
        select 1 from public.member_role_chapters rc
        join public.chapters c on c.id = rc.chapter_id and c.organization_id = org
        join public.member_chapter_memberships cm
          on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
        where rc.user_id = caller and rc.role = 'steward')
        and (not private.staff_mfa_required(org) or private.has_second_factor(caller))));
  floor_size integer := greatest(25, coalesce(private.organization_limit(org, 'limits.analytics.anonymity_floor'), 25));
begin
  -- The same people feed HR targets and mentorship: everyone this Steward
  -- covers, worked out once as a set (#16040). The caller is in it only when
  -- they cover themselves: owning a request lets them read it, but only actual
  -- coverage can make canReview true.
  return (
  with covered as materialized (
    select m.user_id
    from private.member_support_covered_members(org) m(user_id)
    where staff and p_selected_hat = 'steward'
  ), readable_requests as materialized (
    select a.id, a.member_user_id, a.request_type, a.description, a.status, a.staff_note,
           a.submitted_at, a.resolved_at, a.updated_at
    from public.member_accommodation_requests a
    where a.organization_id = org
      and ((not staff and a.member_user_id = caller)
        or (staff and p_selected_hat = 'steward' and
          (a.member_user_id = caller or a.member_user_id in (select user_id from covered))))
  )
  select pg_catalog.jsonb_build_object(
    'state', 'ready',
    'organizationId', org,
    'staff', staff,
    'configurationStaff', private.has_organization_role(org, array[p_selected_hat]),
    'supportAccess', pg_catalog.jsonb_build_object(
      'mode', case when not staff then 'member' when p_selected_hat = 'steward' then 'steward' else 'totals' end,
      'hasCoveringSteward', case when not staff then exists (
        select 1 from (
          select g.user_id from public.organization_role_grants g where g.organization_id = org and g.role = 'steward'
          union
          select r.user_id from public.member_role_chapters r
          join public.chapters c on c.id = r.chapter_id and c.organization_id = org
          where r.role = 'steward') candidate
        where private.steward_reader_covers_member(candidate.user_id, caller)) end),
    'supportSummary', case when staff and p_selected_hat <> 'steward' then pg_catalog.jsonb_build_object(
      'floor', floor_size,
      'accommodations', (select case when pg_catalog.count(distinct a.member_user_id) >= floor_size then pg_catalog.count(*) end
        from public.member_accommodation_requests a where a.organization_id = org),
      'hrContacts', (select case when pg_catalog.count(distinct h.member_user_id) >= floor_size then pg_catalog.count(*) end
        from public.member_hr_contacts h where h.organization_id = org),
      'emergencyAlerts', (select case when pg_catalog.count(distinct c.member_user_id) >= floor_size then pg_catalog.count(*) end
        from public.member_emergency_checklists c where c.organization_id = org and c.status = 'alerted')) end,
    'emergencyChecklists', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', c.id, 'memberUserId', c.member_user_id,
        'memberLabel', private.member_support_member_label(c.member_user_id),
        'scenario', c.scenario, 'status', c.status,
        'completedSteps', c.completed_steps, 'notes', c.notes,
        'alertedAt', c.alerted_at, 'resolvedAt', c.resolved_at, 'updatedAt', c.updated_at,
        -- #13805: how many people the latest urgent alert notified.
        'stewardsNotified', c.stewards_notified
      ) order by c.updated_at desc)
      from public.member_emergency_checklists c
      where c.organization_id = org
        and ((not staff and c.member_user_id = caller) or (staff and p_selected_hat = 'steward'
          and (c.member_user_id = caller or (c.status = 'alerted'
            and (c.member_user_id in (select user_id from covered)
              or private.member_support_alert_retained_for_steward(caller, c.id, org, c.member_user_id, c.alert_chapter_id))))))
    ), '[]'::jsonb),
    'accommodations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'memberUserId', a.member_user_id,
        'memberLabel', private.member_support_member_label(a.member_user_id),
        'requestType', a.request_type, 'description', a.description,
        'status', a.status, 'staffNote', a.staff_note,
        'canReview', staff and p_selected_hat = 'steward' and a.member_user_id in (select user_id from covered),
        'submittedAt', a.submitted_at, 'resolvedAt', a.resolved_at, 'updatedAt', a.updated_at
      ) order by a.submitted_at desc)
      from readable_requests a
    ), '[]'::jsonb),
    'accommodationSummary', case when staff and p_selected_hat <> 'steward' then pg_catalog.jsonb_build_object(
      'total', null, 'open', null, 'approved', null, 'denied', null, 'withdrawn', null) else (
      select pg_catalog.jsonb_build_object(
        'total', pg_catalog.count(*),
        'open', pg_catalog.count(*) filter (where a.status in ('submitted', 'under_review')),
        'approved', pg_catalog.count(*) filter (where a.status = 'approved'),
        'denied', pg_catalog.count(*) filter (where a.status = 'denied'),
        'withdrawn', pg_catalog.count(*) filter (where a.status = 'withdrawn')
      ) from readable_requests a
    ) end,
    'hrDirectory', (
      select pg_catalog.jsonb_build_object(
        'id', d.organization_id, 'name', d.name, 'title', d.title,
        'department', d.department, 'email', d.email, 'phone', d.phone,
        'hours', d.hours, 'notes', d.notes, 'enabled', d.enabled
      ) from public.organization_hr_directory d
      where d.organization_id = org and d.enabled
    ),
    -- #13808: staff learn that a contact exists but is switched off, so a
    -- save from the apps keeps it off; members learn nothing of it.
    'hrDirectoryHidden', private.has_organization_role(org, array[p_selected_hat]) and exists (
      select 1 from public.organization_hr_directory d
      where d.organization_id = org and not d.enabled
    ),
    'hrContacts', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', h.id, 'memberUserId', h.member_user_id,
        'memberLabel', private.member_support_member_label(h.member_user_id),
        'writtenByMe', p_selected_hat = 'member' and h.organization_id = org
          and h.member_user_id = caller and coalesce(h.actor_user_id = caller, false),
        'channel', h.channel, 'purpose', h.purpose, 'disposition', h.disposition,
        'note', h.note, 'occurredAt', h.occurred_at,
        'followUpOn', h.follow_up_on, 'createdAt', h.created_at
      ) order by h.occurred_at desc)
      from public.member_hr_contacts h
      where h.organization_id = org and ((not staff and h.member_user_id = caller) or (staff and p_selected_hat = 'steward' and
        (h.member_user_id = caller or h.member_user_id in (select user_id from covered))))
    ), '[]'::jsonb),
    'onboardingProgram', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', s.id, 'title', s.title, 'description', s.description,
        'position', s.position, 'active', s.active
      ) order by s.position, s.id)
      from public.organization_onboarding_steps s
      where s.organization_id = org and (s.active or private.has_organization_role(org, array[p_selected_hat]))
    ), '[]'::jsonb),
    'onboardingPlan', (
      select pg_catalog.jsonb_build_object(
        'id', p.id, 'memberUserId', p.member_user_id, 'status', p.status,
        'completedStepIds', p.completed_step_ids, 'startedAt', p.started_at,
        'completedAt', p.completed_at,
        'assignedByLabel', private.member_support_member_label(p.assigned_by)
      ) from public.member_onboarding_plans p
      where p.organization_id = org and p.member_user_id = caller
    ),
    'onboardingRoster', case when private.has_organization_role(org, array[p_selected_hat]) then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'memberUserId', p.member_user_id,
        'memberLabel', private.member_support_member_label(p.member_user_id),
        'status', p.status, 'completedStepIds', p.completed_step_ids,
        'startedAt', p.started_at, 'completedAt', p.completed_at
      ) order by p.updated_at desc)
      from public.member_onboarding_plans p where p.organization_id = org
    ), '[]'::jsonb) else '[]'::jsonb end,
    'mentorshipPairs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'mentorUserId', p.mentor_user_id, 'menteeUserId', p.mentee_user_id,
        'mentorLabel', private.member_support_member_label(p.mentor_user_id),
        'menteeLabel', private.member_support_member_label(p.mentee_user_id),
        'status', p.status, 'startedOn', p.started_on, 'endedOn', p.ended_on,
        'outcome', p.outcome,
        'goals', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', g.id, 'title', g.title, 'completed', g.completed,
          'completedAt', g.completed_at
        ) order by g.created_at) from public.member_mentorship_goals g where g.pair_id = p.id), '[]'::jsonb),
        'notes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'id', n.id, 'authorLabel', private.member_support_member_label(n.author_user_id),
          'body', n.body, 'createdAt', n.created_at
        ) order by n.created_at desc) from public.member_mentorship_notes n where n.pair_id = p.id), '[]'::jsonb)
      ) order by p.updated_at desc)
      from public.member_mentorship_pairs p
      where p.organization_id = org
        and ((not staff and (p.mentor_user_id = caller or p.mentee_user_id = caller))
          or (staff and p_selected_hat = 'steward' and
            (p.mentor_user_id = caller or p.mentee_user_id = caller
              or p.mentee_user_id in (select user_id from covered))))
    ), '[]'::jsonb),
    -- #14011 r1: whom this steward may record an HR contact for (the members
    -- they cover); the website picker offers only these and the caller.
    'hrTargets', case when staff and p_selected_hat = 'steward' then coalesce((
      select pg_catalog.jsonb_agg(m.user_id order by m.user_id)
      from covered m where m.user_id <> caller
    ), '[]'::jsonb) else '[]'::jsonb end,
    'mentorshipDirectory', case when staff then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', m.user_id, 'label', private.member_support_member_label(m.user_id),
        'chapterId', own_chapter.id
      ) order by private.member_support_member_label(m.user_id), m.user_id)
      from public.organization_memberships m
      join public.member_profiles p on p.id = m.user_id
      -- #8368: the selected chapter only when it belongs to this organization.
      left join public.chapters own_chapter
        on own_chapter.id = p.chapter_id and own_chapter.organization_id = org
      where m.organization_id = org and m.status = 'active'
        -- #13948 final r8s1: under the Steward hat the roster is the caller and
        -- the members they cover, whether the steward is chapter-only or holds
        -- an organization grant; a higher held hat keeps the whole roster that
        -- pairing and onboarding setup choose from.
        and (p_selected_hat <> 'steward' or m.user_id = caller
          or m.user_id in (select user_id from covered))
    ), '[]'::jsonb) else '[]'::jsonb end
  ) || case when p_selected_hat = 'member' then pg_catalog.jsonb_build_object(
    'memberCopyAvailable', true,
    'memberUserId', caller,
    'memberDisplayName', (select p.full_name from public.member_profiles p where p.id = caller),
    'organizationName', (select o.name from public.organizations o where o.id = org)
  ) else '{}'::jsonb end);
end;
end;
$function$;
revoke all on function public.get_member_support_workspace(text) from public, anon, service_role;
grant execute on function public.get_member_support_workspace(text) to authenticated;

-- Updated resolution RPC: authorizes union-aware covering Stewards and
-- retained Stewards (notified / departed-member fallback), and returns
-- specific non-leaking refusal DETAIL tokens (#16029).
create or replace function public.resolve_member_emergency_checklist(
  p_checklist_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  -- The case-graph gate comes before the declarations read anything.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  org uuid := private.member_support_selected_organization();
  row_out record;
begin
  perform private.member_pin_require_full_session();
  update public.member_emergency_checklists checklist
  set status = 'resolved', resolved_at = pg_catalog.now(), updated_at = pg_catalog.now()
  where checklist.id = p_checklist_id
    and checklist.organization_id = org
    and checklist.status = 'alerted'
    and (
      checklist.member_user_id = caller
      or private.member_support_covers_member(org, checklist.member_user_id)
      or private.member_support_alert_retained_for_steward(
        caller, checklist.id, org, checklist.member_user_id, checklist.alert_chapter_id
      )
    )
  returning checklist.id, checklist.member_user_id, checklist.resolved_at into row_out;

  if row_out.id is not null then
    perform private.member_support_record_event(
      p_idempotency_key, org, row_out.member_user_id,
      'emergency_checklist', row_out.id, 'transitioned'
    );
    return pg_catalog.jsonb_build_object(
      'id', row_out.id, 'status', 'resolved', 'resolvedAt', row_out.resolved_at
    );
  end if;

  -- Explain why the alert could not be resolved without revealing foreign-union
  -- or uncovered records (#16029).
  if exists (
    select 1 from public.member_emergency_checklists checklist
    where checklist.id = p_checklist_id
      and checklist.organization_id = org
      and checklist.status = 'resolved'
      and (
        checklist.member_user_id = caller
        or private.member_support_covers_member(org, checklist.member_user_id)
        or private.member_support_alert_retained_for_steward(
          caller, checklist.id, org, checklist.member_user_id, checklist.alert_chapter_id
        )
      )
  ) then
    raise exception 'emergency alert is already resolved'
      using errcode = '22023', detail = 'emergency_alert_already_resolved';
  end if;

  if exists (
    select 1 from public.member_emergency_checklists checklist
    where checklist.id = p_checklist_id
      and checklist.organization_id = org
      and checklist.member_user_id = caller
  ) then
    raise exception 'emergency alert is not open'
      using errcode = '22023', detail = 'emergency_alert_not_open';
  end if;

  if private.staff_mfa_required(org)
    and not private.has_second_factor(caller)
    and private.member_support_is_steward_in_org(caller, org, 'none') then
    raise exception 'mfa required'
      using errcode = '42501', detail = 'emergency_alert_mfa_required';
  end if;

  if not private.member_support_is_steward_in_org(caller, org, 'current') then
    raise exception 'only a covering steward in this union can resolve an emergency alert'
      using errcode = '22023', detail = 'emergency_alert_steward_required';
  end if;

  raise exception 'open emergency alert not found in your steward coverage for this union'
    using errcode = '22023', detail = 'emergency_alert_not_in_coverage';
end;
end;
$function$;
revoke all on function public.resolve_member_emergency_checklist(uuid, uuid) from public, anon, service_role;
grant execute on function public.resolve_member_emergency_checklist(uuid, uuid) to authenticated;

-- Update the read policy last so its table lock is brief.
alter policy member_emergency_checklists_authorized_read on public.member_emergency_checklists
  using (organization_id = (select private.current_member_organization())
    and (member_user_id = (select auth.uid())
      or (status = 'alerted'
        and private.member_support_policy_can_access_emergency_alert(id, organization_id, member_user_id, alert_chapter_id))));
comment on policy member_emergency_checklists_authorized_read on public.member_emergency_checklists is
  '#13841 + #16029: an emergency checklist is read by its member; an alerted checklist is read by a covering Steward in its own union, a Steward who was notified of it, or the departed-member fallback.';

-- Refresh reviewed account-lifecycle trigger paths (including the new
-- recipients table triggers and the helper reached by require_sensitive_envelopes).
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and schema_name = 'private' and table_name = 'member_emergency_alert_recipients'
    and object_name in ('a00_case_graph_lock', 'z99_case_graph_keys'))
  or (kind = 'function' and schema_name = 'private'
    and object_name ~ '^(member_support_covers_member|steward_reader_covers_member_in_org|notify_stewards_of_request)\(')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

notify pgrst, 'reload schema';
commit;
