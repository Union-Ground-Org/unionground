-- BUG-UNIONGROUND-NOTICE-GUIDE-RETRY-KEY-CROSSES-WRITERS-20261218 (#14702)
-- publish_notice_with_decision_guide (20261218170200) kept its retry receipt
-- under its own operation name, while the plain writers (publish_group_notice,
-- publish_member_broadcast, publish_chapter_office_notice) keep theirs under
-- publish_notice. One draft key sent first through one writer and then the
-- other was not seen as a repeat, and the notice was posted twice. The guided
-- writer now uses the plain writers' operation name. The plain writers are
-- unchanged: they already refuse a receipt for a different request (22023).
begin;
do $guard$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure('public.publish_notice_with_decision_guide(text,text,text,text,text,uuid,uuid,uuid,jsonb,uuid)'))
    is distinct from '1cad0556ffd8396b7bba9a3b02c677c5' then
    raise exception 'unreviewed predecessor: public.publish_notice_with_decision_guide' using errcode = '55000';
  end if;
end;
$guard$;

-- Receipts the guided writer already wrote move to the shared name, so a plain
-- retry of one of those keys is refused too. Where the same person already has
-- a plain receipt for the key, both rows stay as they are: the shared name
-- answers with the plain one, and a guided retry is refused with 22023.
update private.mi1_w2_operation_receipt_rows guided
set operation = 'publish_notice'
where guided.operation = 'publish_notice_with_guide'
  and not exists (
    select 1 from private.mi1_w2_operation_receipt_rows plain
    where plain.organization_id = guided.organization_id
      and plain.actor_user_id = guided.actor_user_id
      and plain.operation = 'publish_notice'
      and plain.idempotency_key = guided.idempotency_key
  );

create or replace function public.publish_notice_with_decision_guide(
  p_title text, p_body text, p_locale text, p_audience_scope text,
  p_chapter text, p_unit uuid, p_committee uuid, p_group uuid,
  p_decision_guide jsonb, p_idempotency_key uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize retries and take the same first lock as each parent writer.
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  actor uuid := (select auth.uid());
  org uuid := private.current_member_organization();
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
$$;

-- CREATE OR REPLACE keeps the owner and grants; restate the reviewed ACL.
revoke all on function public.publish_notice_with_decision_guide(text,text,text,text,text,uuid,uuid,uuid,jsonb,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.publish_notice_with_decision_guide(text,text,text,text,text,uuid,uuid,uuid,jsonb,uuid)
  to authenticated;

do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;

notify pgrst, 'reload schema';
commit;
