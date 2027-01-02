-- BUG-UNIONGROUND-CASE-HANDOFF-OFFER-VANISHES-WHEN-THE-MEMBER-SWITCHES-CHAPTER-20261225 (#15752).
--
-- private.case_handoff_eligible(uuid, uuid) joined public.member_profiles on
-- member.chapter_id = c.chapter_id (the chapter the member has open right now)
-- instead of checking that the member is an active member of the case's own
-- chapter (public.member_chapter_memberships). When a member of two chapters
-- switched to their other chapter, pending handoff offers vanished from
-- list_case_handoff_offers(), accepting failed with case_handoff_changed, and
-- get_case_handoff() hid eligible Stewards of the case's chapter.
--
-- Built on 20261221067161_steward_case_handoff.sql (#16278, #14158).
-- Replaces only private.case_handoff_eligible(uuid, uuid); name, arguments,
-- owner, grants, tables, triggers and every other function stay unchanged.
-- Undo this file before 20261221067161_steward_case_handoff.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $check$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.case_handoff_eligible(uuid,uuid)'))
    is distinct from '5f7469ee5398eef2f4246531c2c031ff' then
    raise exception 'unreviewed predecessor: private.case_handoff_eligible' using errcode = '55000';
  end if;
end;
$check$;

-- The receiver could be named for this case in its own chapter, is a live
-- Steward of that chapter, and is not the member. Checking the member's active
-- membership in c.chapter_id keeps handoff offers valid when a member of two
-- chapters has the other chapter open on their profile.
create or replace function private.case_handoff_eligible(p_case_id uuid, p_actor uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from public.member_cases c
    join public.member_profiles member on member.id = c.user_id
    join public.member_chapter_memberships membership on membership.user_id = c.user_id
      and membership.chapter_id = c.chapter_id and membership.status = 'active'
    join public.member_roles r on r.user_id = p_actor and r.role = 'steward'
      and (r.chapter_id is null or r.chapter_id = c.chapter_id)
    where c.id = p_case_id and c.chapter_id is not null and c.user_id <> p_actor
      and private.case_handoff_block(c) is null
      and private.steward_away_eligible(c.chapter_id, p_actor)
      and private.actor_role_covers_member(p_actor, c.chapter_id, 'steward', c.user_id, true)
  )
$function$;

commit;
