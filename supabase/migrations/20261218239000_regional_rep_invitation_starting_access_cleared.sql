-- #14930, line 2 (BUG-UNIONGROUND-OLD-REGIONAL-REP-INVITATIONS-STILL-GRANT-ON-ACCEPT-20261219):
-- a Regional rep is given a region, never a chapter.
-- Since #14654 a chapter-level Regional rep role reaches nothing, and #14659
-- (20261218229000) refuses it as a new invitation's starting access. An
-- invitation sent before then still carries it, and
-- public.finalize_member_invitation grants whatever starting access the row
-- holds. This migration invites those people as plain members, with one audit
-- row each (the same shape as the unit-less Steward reset of #7663), and from
-- then on refuses a Regional rep starting access on any open invitation, from
-- any writer (desk, resend, directory sync or a future path). An Admin gives
-- the role afterwards through the region step. No grant is written or removed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set local search_path = '';

-- BEGIN MIGRATION-ONLY REGIONAL REP INVITATION RESET (retained verbatim for its proof).
with cleared as (
  update public.member_invitations invitation set initial_role=null
  where invitation.initial_role='regional_rep'
    and invitation.status in ('pending','accepting','delivery_failed','expired')
  returning invitation.id,invitation.chapter_id,invitation.delivery_version
)
select private.audit_member_invitation(cleared.id,cleared.chapter_id,null,'invite_role_cleared',pg_catalog.jsonb_build_object(
  'chapterId',cleared.chapter_id,'previousRole','regional_rep','reason','regional_rep_is_given_a_region',
  'deliveryVersion',cleared.delivery_version,'source','migration-14930'))
from cleared;
-- END MIGRATION-ONLY REGIONAL REP INVITATION RESET.
-- The reset fires the deferred Steward unit check; settle it before the DDL
-- below on the same table (ALTER TABLE refuses pending trigger events, 55006).
set constraints all immediate;
set constraints all deferred;

CREATE FUNCTION private.enforce_no_regional_rep_invitation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.initial_role='regional_rep' and new.status in ('pending','accepting','delivery_failed','expired') then
    raise exception 'regional rep invitation not permitted' using errcode='23514';
  end if;
  return null;
end;
$function$;
revoke all on function private.enforce_no_regional_rep_invitation() from public,anon,authenticated,service_role;
create constraint trigger regional_rep_invitation_not_permitted after insert or update of initial_role,status
on public.member_invitations for each row execute function private.enforce_no_regional_rep_invitation();

-- Review the new trigger and its function; an unreviewed dependency blocks
-- account deletion (member_invitations references auth.users).
insert into private.account_lifecycle_trigger_review (kind, schema_name, table_name, object_name, definition_hash)
select kind, schema_name, table_name, object_name, definition_hash
from private.account_lifecycle_trigger_surface()
where (kind = 'trigger' and object_name = 'regional_rep_invitation_not_permitted'
       and schema_name = 'public' and table_name = 'member_invitations')
   or (kind = 'function' and schema_name = 'private'
       and object_name = 'enforce_no_regional_rep_invitation()')
on conflict (kind, schema_name, table_name, object_name)
do update set definition_hash = excluded.definition_hash;

do $assert_regional_rep_invitation_lifecycle$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the regional rep invitation check: %',
      (select pg_catalog.string_agg(i.schema_name || '.' || i.table_name || '.' || i.trigger_name, ', ')
         from private.account_lifecycle_referential_action_trigger_issues() i)
      using errcode = '55000';
  end if;
end;
$assert_regional_rep_invitation_lifecycle$;

commit;
