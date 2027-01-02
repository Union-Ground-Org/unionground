-- Rollback for supabase/migrations/20261221004000_notice_guide_publish_scope.sql (ledger 1905, #14626).
-- Restores the two notice guide routines and drops the permit table.
-- Guides still publish, and published guides stay. The gap this migration closed
-- comes back: a notice posted without a guide can be given one inside the
-- transaction that publishes it.
-- The permit table is empty outside a publish. If it is not, something wrote to
-- it by hand: it refuses, so find out what before retrying.
begin;
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
select private.lock_case_graph(array[]::uuid[], array[]::uuid[]);
lock table private.notice_guide_permit in access exclusive mode;

do $guard$
declare
  reviewed record;
begin
  for reviewed in select * from (values
    ('private.freeze_published_notice_decision_guide()', 'cfa9bb7b928e2be51ac4fcc312a12d71'),
    ('public.publish_notice_with_decision_guide(text,text,text,text,text,uuid,uuid,uuid,jsonb,uuid)', '5dbe7c0163692d1f0125637a352114aa')
  ) as installed(signature, definition_hash) loop
    if (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure(reviewed.signature))
       is distinct from reviewed.definition_hash then
      raise exception 'not the definition this migration installed: %', reviewed.signature using errcode = '55000',
        hint = 'Roll back the later migration that changed it first, newest first.';
    end if;
  end loop;
  if exists (select 1 from private.notice_guide_permit) then
    raise exception 'unexpected notice guide permits' using errcode = '55000';
  end if;
end;
$guard$;

CREATE OR REPLACE FUNCTION private.freeze_published_notice_decision_guide()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- Only the publishing transaction may fill the new notice's snapshot.
  if new.decision_guide is not distinct from old.decision_guide
    or (old.decision_guide is null and old.published_at = pg_catalog.now()) then
    return new;
  end if;
  raise exception 'A published decision guide cannot be changed.' using errcode = '55000';
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_notice_with_decision_guide(p_title text, p_body text, p_locale text, p_audience_scope text, p_chapter text, p_unit uuid, p_committee uuid, p_group uuid, p_decision_guide jsonb, p_idempotency_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Serialize retries and take the same first lock as each parent writer.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  actor uuid := (select auth.uid());
  -- #15018: a group notice from a Regional rep with no profile chapter is
  -- posted in its one active organization; publish_group_notice decides
  -- whether it may. Every other audience keeps the member organization.
  org uuid := coalesce(private.current_member_organization(),
    case when private.current_member_chapter() is null and p_audience_scope = 'group'
      then private.current_mobile_staff_organization() end);
  -- One operation name with the plain writers (publish_notice): a key that
  -- already published through either writer meets that receipt here or there.
  -- This fingerprint is a JSON string and theirs an object, so a cross-writer
  -- key is refused with the existing 22023 instead of posting a second notice.
  operation text := 'publish_notice';
  fingerprint jsonb;
  result jsonb;
begin
  if actor is null or org is null or not private.mfa_satisfied() or private.member_pin_session_restricted() then
    raise exception 'notice access required' using errcode = '42501';
  end if;
  if p_idempotency_key is null or not coalesce(private.valid_decision_guide(p_decision_guide), false) then
    raise exception 'A valid decision guide and operation key are required.' using errcode = '22023';
  end if;

  -- Keep only the request hash in the retry receipt. Guide text lives on the
  -- notice and follows its retention; the receipt cannot recover that text.
  fingerprint := pg_catalog.to_jsonb(pg_catalog.encode(extensions.digest(
    pg_catalog.convert_to(pg_catalog.jsonb_build_array(actor, p_title, p_body, p_locale, p_audience_scope,
      p_chapter, p_unit, p_committee, p_group, p_decision_guide)::text, 'UTF8'), 'sha256'), 'hex'));
  -- A guided call that was already running the earlier body while this
  -- migration applied stored its receipt under the old name after the rename
  -- above. Answer that receipt too (or refuse a different request with 22023).
  result := private.member_operations_replay(org, 'publish_notice_with_guide', p_idempotency_key, fingerprint);
  if result is not null then
    return result;
  end if;
  result := private.member_operations_replay(org, operation, p_idempotency_key, fingerprint);
  if result is not null then
    return result;
  end if;

  case
    when p_audience_scope = 'group' and p_group is not null and p_unit is null and p_committee is null then
      result := public.publish_group_notice(p_group, p_title, p_body, p_locale, null);
    when p_audience_scope = 'organization' and p_group is null and p_unit is null and p_committee is null then
      result := public.publish_member_broadcast(p_title, p_body, p_locale, 'organization', null);
    when p_audience_scope = 'chapter' and p_chapter is not null and p_group is null and not (p_unit is not null and p_committee is not null) then
      result := public.publish_chapter_office_notice(p_chapter, p_title, p_body, p_locale, p_unit, p_committee, null);
    else raise exception 'A valid notice audience is required.' using errcode = '22023';
  end case;

  update public.member_broadcasts n
    set decision_guide = p_decision_guide
    where n.id = result ->> 'broadcastId' and n.created_by = actor and n.organization_id = org and n.decision_guide is null;
  if not found then
    raise exception 'The decision guide was not attached.' using errcode = '55000';
  end if;
  perform private.member_operations_store_receipt(org, operation, p_idempotency_key, fingerprint, result);
  return result;
end;
end;
$function$;

-- Nothing outside this migration may still name what is dropped next.
do $dependents$
declare
  dependents text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into dependents
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc ~ '\m(notice_guide_permit)\M';
  if dependents is not null then
    raise exception 'still used by a later migration: %', dependents using errcode = '55000';
  end if;
end;
$dependents$;

drop table private.notice_guide_permit restrict;

do $review$
declare
  affected integer;
begin
  update private.account_lifecycle_trigger_review r set definition_hash = s.definition_hash
  from private.account_lifecycle_trigger_surface() s
  where (r.kind, r.schema_name, r.table_name, r.object_name) = (s.kind, s.schema_name, s.table_name, s.object_name)
    and (s.kind, s.schema_name, s.table_name, s.object_name) in (
      ('function', 'private', '', 'freeze_published_notice_decision_guide()')
    );
  get diagnostics affected = row_count;
  if affected <> 1 then
    raise exception 'unexpected trigger review rows' using errcode = '55000';
  end if;
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger review is incomplete after the rollback' using errcode = '55000';
  end if;
end;
$review$;

notify pgrst, 'reload schema';
commit;
