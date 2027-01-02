-- BUG-UNIONGROUND-STEWARD-READER-PROOF-IGNORES-UNIT-SCOPE-20261130 (#11078):
-- the steward reader proof matches the unit-aware read rule.
--
-- private.chapter_steward_reader_exists(member) decides whether a "Chapter
-- steward" message, reply, scheduled message or poll suggestion can be read by
-- anyone (send_member_message and the other writers refuse it otherwise) and
-- what get_member_steward_message_available tells the app. It still counted an
-- organization steward grant, or a chapter steward role, without the unit
-- assignment rules that row-level security has applied since #7663
-- (20261113115000_stewards_require_unit_with_carry_over.sql): the reader set is
-- private.staff_visible_member_ids('steward'): per person, the steward rule
-- of private.staff_actor_can_see_user(actor, member) plus the membership
-- coverage of private.chapter_scoped_member_ids. A steward narrowed to
-- another unit could therefore make the app promise a reader and the server
-- store a message nobody could open.
--
-- private.steward_reader_covers_member(reader, member) is that rule, arm for
-- arm: the reader's own profile chapter is in the member's organization with
-- an active membership; the organization is active and the reader an active
-- member of it; an organization steward grant counts only through the
-- chapter's steward assignment, with retained (carry-over) coverage or the
-- member in the assigned unit; a chapter steward role (with an active
-- membership in the chapter) counts unless a non-carry-over assignment limits
-- it to a unit or committee the member is not in; a steward assignment in any
-- chapter of the organization covers the member through an active membership
-- there (chapter_scoped_member_ids); the no-organization arm is unchanged
-- (a chapter-specific legacy role needs its mapped role and an active
-- membership in the chapter). The one difference is the second-factor test, read for another
-- person rather than the caller: an enrolled factor, or (as the old proof
-- allowed) a live security-key session. Eligible chapter, organization-wide
-- and retained chapter coverage keep counting.
--
-- The reader proof keeps its sign-in conditions (no MFA recovery lock, an
-- account that is not deleted or banned) and now asks the rule above for each
-- steward candidate of the member's organization or chapter. Callers are
-- unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p where p.oid = 'private.chapter_steward_reader_exists(uuid)'::regprocedure)
    is distinct from '4244d85f63e82d94f3c7c98f71801738' then
    raise exception 'unreviewed predecessor: private.chapter_steward_reader_exists' using errcode = '55000';
  end if;
end
$preflight$;

-- The reader's second factor, judged for someone other than the caller: not
-- required by the organization, an enrolled factor, or a live security-key
-- session (private.has_second_factor counts a key session only for the caller).
create function private.steward_reader_second_factor(p_reader uuid, p_organization uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select (case when p_organization is null then not private.staff_mfa_required() else not private.staff_mfa_required(p_organization) end)
    or private.has_second_factor(p_reader)
    or exists (
      select 1 from private.verified_key_sessions key
      where key.user_id = p_reader and private.verified_key_session(p_reader, key.session_id)
    );
$function$;
revoke all on function private.steward_reader_second_factor(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.steward_reader_second_factor(uuid, uuid) is
  'BUG-UNIONGROUND-STEWARD-READER-PROOF-IGNORES-UNIT-SCOPE-20261130 (#11078): staff two-step for a steward reader judged by someone else: not required, an enrolled factor, or a live security-key session.';

create function private.steward_reader_covers_member(p_reader uuid, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.member_profiles target
    join public.chapters target_chapter on target_chapter.id = target.chapter_id
    where target.id = p_member
      and (
        (
          target_chapter.organization_id is not null
          and exists (
            select 1
            from public.member_profiles reader_profile
            join public.chapters reader_chapter
              on reader_chapter.id = reader_profile.chapter_id
             and reader_chapter.organization_id = target_chapter.organization_id
            join public.member_chapter_memberships reader_membership
              on reader_membership.user_id = reader_profile.id
             and reader_membership.chapter_id = reader_chapter.id
             and reader_membership.status = 'active'
            where reader_profile.id = p_reader
          )
          and exists (
            select 1 from public.organizations o
            where o.id = target_chapter.organization_id and o.status = 'active'
          )
          and exists (
            select 1 from public.organization_memberships om
            where om.organization_id = target_chapter.organization_id
              and om.user_id = p_reader and om.status = 'active'
          )
          and private.steward_reader_second_factor(p_reader, target_chapter.organization_id)
          and (
            -- An organization steward grant reads only through the chapter's
            -- steward assignment: retained coverage, or the member in its unit.
            exists (
              select 1
              from public.organization_role_grants grant_row
              join private.steward_assignment_scopes(p_reader, target_chapter.id) scope
                on scope.user_id = p_reader and scope.chapter_id = target_chapter.id and scope.role = 'steward'
              where grant_row.organization_id = target_chapter.organization_id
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
                       and target_org.organization_id = target_chapter.organization_id
                       and target_org.status = 'active'
                      where target_membership.user_id = p_member
                        and target_membership.chapter_id = target_chapter.id
                        and target_membership.status = 'active'
                    )
                    and private.chapter_unit_has_member(scope.unit_id, scope.chapter_id, p_member)
                  )
                )
            )
            -- A chapter steward role reads its chapter unless a non-carry-over
            -- assignment limits it to a unit or committee the member is not in.
            or exists (
              select 1
              from public.member_role_chapters rc
              join public.member_chapter_memberships cm
                on cm.user_id = rc.user_id and cm.chapter_id = rc.chapter_id and cm.status = 'active'
              where rc.user_id = p_reader
                and rc.chapter_id = target_chapter.id
                and rc.role = 'steward'
                and (
                  not exists (
                    select 1
                    from (select * from private.steward_assignment_scopes(p_reader, target_chapter.id) where not legacy_chapter_coverage) scope
                    where scope.user_id = rc.user_id and scope.chapter_id = rc.chapter_id and scope.role = rc.role
                  )
                  or exists (
                    select 1
                    from (select * from private.steward_assignment_scopes(p_reader, target_chapter.id) where not legacy_chapter_coverage) scope
                    join public.organization_memberships target_org
                      on target_org.user_id = p_member
                     and target_org.organization_id = target_chapter.organization_id
                     and target_org.status = 'active'
                    join public.member_chapter_memberships target_membership
                      on target_membership.user_id = p_member
                     and target_membership.chapter_id = target_chapter.id
                     and target_membership.status = 'active'
                    where scope.user_id = rc.user_id and scope.chapter_id = rc.chapter_id and scope.role = rc.role
                      and (
                        private.chapter_unit_has_member(scope.unit_id, target_chapter.id, p_member)
                        or exists (
                          select 1
                          from private.chapter_committees committee
                          join private.chapter_committee_members committee_member
                            on committee_member.committee_id = committee.id
                           and committee_member.chapter_id = committee.chapter_id
                          where committee.id = scope.committee_id
                            and committee.chapter_id = target_chapter.id
                            and committee_member.user_id = p_member
                            -- fixed-zone: the committee window of private.actor_role_covers_member, unchanged; #9446 moves it to the group's zone.
                            and committee.starts_on <= (select private.eastern_day())
                            -- fixed-zone: the committee window of private.actor_role_covers_member, unchanged; #9446 moves it to the group's zone.
                            and (committee.ends_on is null or committee.ends_on >= (select private.eastern_day()))
                        )
                      )
                  )
                )
            )
            -- The read policy's other arm (private.chapter_scoped_member_ids):
            -- a steward assignment in any chapter of the organization reads the
            -- member through their active membership in that chapter, not only
            -- in the chapter their profile names.
            or exists (
              select 1
              from private.steward_assignment_scopes(p_reader, null) scope
              join public.chapters scope_chapter
                on scope_chapter.id = scope.chapter_id
               and scope_chapter.organization_id = target_chapter.organization_id
              join public.member_chapter_memberships target_membership
                on target_membership.user_id = p_member
               and target_membership.chapter_id = scope.chapter_id
               and target_membership.status = 'active'
              join public.organization_memberships target_org
                on target_org.user_id = p_member
               and target_org.organization_id = target_chapter.organization_id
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
                    where grant_row.organization_id = target_chapter.organization_id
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
                        -- fixed-zone: the committee window of private.chapter_scoped_member_ids, unchanged; #9446 moves it to the group's zone.
                        and committee.starts_on <= (select private.eastern_day())
                        -- fixed-zone: the committee window of private.chapter_scoped_member_ids, unchanged; #9446 moves it to the group's zone.
                        and (committee.ends_on is null or committee.ends_on >= (select private.eastern_day()))
                    )
                  )
                )
            )
          )
        )
        or (
          target_chapter.organization_id is null
          and exists (
            select 1
            from public.member_profiles reader_profile
            left join public.chapters reader_chapter on reader_chapter.id = reader_profile.chapter_id
            where reader_profile.id = p_reader
              and (reader_chapter.id is null or reader_chapter.organization_id is null)
          )
          and exists (
            select 1 from public.member_roles r
            where r.user_id = p_reader and r.role = 'steward'
              and (
                r.chapter_id is null
                or exists (
                  select 1
                  from public.member_role_chapters rc
                  join public.member_chapter_memberships m
                    on m.user_id = rc.user_id and m.chapter_id = rc.chapter_id and m.status = 'active'
                  where rc.user_id = r.user_id and rc.role = 'steward' and rc.chapter_id = target_chapter.id
                )
              )
          )
          and private.steward_reader_second_factor(p_reader, null)
        )
      )
  );
$function$;
revoke all on function private.steward_reader_covers_member(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.steward_reader_covers_member(uuid, uuid) is
  'BUG-UNIONGROUND-STEWARD-READER-PROOF-IGNORES-UNIT-SCOPE-20261130 (#11078): whether this steward could read the member''s steward conversation and Rights requests: the steward arms of private.staff_visible_member_ids (private.staff_actor_can_see_user''s steward rule and private.chapter_scoped_member_ids''s membership coverage), with the second factor judged by private.steward_reader_second_factor.';

create or replace function private.chapter_steward_reader_exists(p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  -- True when some other person could read the member's "Chapter steward"
  -- conversation: a steward of the member's organization or chapter whom
  -- private.steward_reader_covers_member admits (the unit-aware read rule),
  -- who is not under MFA recovery and whose account can sign in.
  select exists (
    select 1
    from public.member_profiles member
    join public.chapters chapter on chapter.id = member.chapter_id
    join (
      select grant_row.user_id as id, grant_row.organization_id, null::text as chapter_id
      from public.organization_role_grants grant_row
      where grant_row.role = 'steward'
      union
      select rc.user_id, null::uuid, rc.chapter_id
      from public.member_role_chapters rc
      where rc.role = 'steward'
      union
      select r.user_id, null::uuid, r.chapter_id
      from public.member_roles r
      where r.role = 'steward'
    ) candidate
      on candidate.id <> member.id
     and (
       candidate.organization_id = chapter.organization_id
       or candidate.chapter_id = chapter.id
       -- A chapter steward of another chapter of the organization can read
       -- the member through their membership there (#11289 gate r3g1).
       or exists (
         select 1 from public.chapters candidate_chapter
         where candidate_chapter.id = candidate.chapter_id
           and candidate_chapter.organization_id = chapter.organization_id
       )
       or (candidate.organization_id is null and candidate.chapter_id is null)
     )
    where member.id = p_member
      -- An account under MFA recovery cannot open any session.
      and not exists (
        select 1 from private.member_mfa_recovery_locks recovery where recovery.user_id = candidate.id
      )
      -- A deleted or currently banned account cannot sign in.
      and exists (
        select 1 from auth.users account
        where account.id = candidate.id
          and account.deleted_at is null
          and coalesce(account.banned_until, '-infinity'::timestamptz) <= pg_catalog.now()
      )
      and private.steward_reader_covers_member(candidate.id, member.id)
  );
$function$;
comment on function private.chapter_steward_reader_exists(uuid) is
  'True when some other person could read the member''s "Chapter steward" conversation under the unit-aware read rule (private.steward_reader_covers_member), is not under MFA recovery and can sign in. send_member_message and the other steward writers refuse an unreadable message (#11078).';

-- The account-lifecycle trigger review follows every changed or new function
-- a lifecycle trigger reaches.
insert into private.account_lifecycle_trigger_review(kind, schema_name, table_name, object_name, definition_hash)
select surface.kind, surface.schema_name, surface.table_name, surface.object_name, surface.definition_hash
from private.account_lifecycle_trigger_surface() surface
where surface.kind = 'function'
  and pg_catalog.split_part(surface.object_name, '(', 1) in (
    'chapter_steward_reader_exists', 'steward_reader_covers_member', 'steward_reader_second_factor')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

commit;
