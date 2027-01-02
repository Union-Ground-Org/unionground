-- Rollback for supabase/migrations/20261221067206_case_handoff_eligible_uses_case_chapter.sql (#15752).
-- Restores private.case_handoff_eligible(uuid, uuid) to its exact
-- 20261221067161_steward_case_handoff.sql body. Run before rolling back
-- 20261221067161_steward_case_handoff.sql.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $preflight$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('private.case_handoff_eligible(uuid,uuid)'))
    is distinct from '4582ce0dcaa341e69c4ee7fec08383fa' then
    raise exception 'unreviewed successor: private.case_handoff_eligible' using errcode = '55000';
  end if;
end;
$preflight$;

create or replace function private.case_handoff_eligible(p_case_id uuid, p_actor uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (
    select 1 from public.member_cases c
    join public.member_profiles member on member.id = c.user_id and member.chapter_id = c.chapter_id
    join public.member_roles r on r.user_id = p_actor and r.role = 'steward'
      and (r.chapter_id is null or r.chapter_id = c.chapter_id)
    where c.id = p_case_id and c.user_id <> p_actor
      and private.case_handoff_block(c) is null
      and private.steward_away_eligible(c.chapter_id, p_actor)
      and private.actor_role_covers_member(p_actor, c.chapter_id, 'steward', c.user_id, true)
  )
$function$;

commit;
