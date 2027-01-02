-- #15034, line 1 (BUG-UNIONGROUND-UNDOING-A-HELD-INVITATION-REVOKE-FAILS-ON-REGIONAL-REP-STARTING-ACCESS-20261220):
-- 20261218239000 (#14978) invited open Regional rep invitees as plain members
-- and added regional_rep_invitation_not_permitted, which refuses a Regional
-- rep starting access on any open invitation. It left revoked rows alone. A
-- revoke made during a learning period is held (learning_revoke_held_at), and
-- private.learning_undo_invitation_revoke puts such an invitation back to its
-- earlier open status; for an old invitation that still carried Regional rep
-- starting access, that update hit the check and the undo failed with a raw
-- 23514. This clears that starting access on held revokes the same way, with
-- one audit row each, so the undo restores a plain-member invitation. No open
-- invitation can carry the role since 239000, so no new held revoke can either.
-- No function, trigger, grant or other row changes. Rollback: none needed (the
-- role was already unusable; an Admin gives Regional rep through the region
-- step).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

-- BEGIN MIGRATION-ONLY HELD-REVOKE REGIONAL REP RESET (retained verbatim for its proof).
-- member_invitations carries statement-level triggers (message_lifecycle_statement
-- and a00_case_graph_lock) that take the global message-lifecycle and
-- case-graph locks for every UPDATE statement, even one that matches no row.
-- The UPDATE therefore runs only when a held revoke still carries the role, so
-- an empty run takes neither lock (DBOP saw 239000's empty reset skip two
-- Production job ticks).
do $reset$
declare
  cleared_count integer;
begin
  if exists (
    select 1 from public.member_invitations invitation
    where invitation.initial_role='regional_rep'
      and invitation.status='revoked'
      and invitation.learning_revoke_held_at is not null
  ) then
    with cleared as (
      update public.member_invitations invitation set initial_role=null
      where invitation.initial_role='regional_rep'
        and invitation.status='revoked'
        and invitation.learning_revoke_held_at is not null
      returning invitation.id,invitation.chapter_id,invitation.delivery_version
    )
    select pg_catalog.count(*) into cleared_count
    from (
      select private.audit_member_invitation(cleared.id,cleared.chapter_id,null,'invite_role_cleared',pg_catalog.jsonb_build_object(
        'chapterId',cleared.chapter_id,'previousRole','regional_rep','reason','regional_rep_is_given_a_region',
        'deliveryVersion',cleared.delivery_version,'source','migration-15034'))
      from cleared
    ) audited;
  end if;
end;
$reset$;
-- END MIGRATION-ONLY HELD-REVOKE REGIONAL REP RESET.

commit;
