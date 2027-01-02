-- Ledger 1905, #14626: a plain notice is frozen even in its publishing
-- transaction. Only the guided writer opens a permit for the ID it just
-- received, after audience authorization and before recording the receipt.
begin;
do $guard$
begin
  if (select md5(prosrc) from pg_catalog.pg_proc
      where oid = 'public.publish_notice_with_decision_guide(text,text,text,text,text,uuid,uuid,uuid,jsonb,uuid)'::regprocedure)
      is distinct from '85fc5dbbc801f7293cc764782227812e'
    or (select md5(prosrc) from pg_catalog.pg_proc
      where oid = 'private.freeze_published_notice_decision_guide()'::regprocedure)
      is distinct from 'fce4ec61a8aab0b5b430a2f981769f49' then
    raise exception 'Unreviewed notice guide predecessor' using errcode = '55000';
  end if;
end;
$guard$;

-- No permanent rows, guide content, or client grants. The permit is
-- invisible to other transactions and rolls back with a failed publish.
create table private.notice_guide_permit (broadcast_id text primary key);
alter table private.notice_guide_permit enable row level security;
revoke all on private.notice_guide_permit from public, anon, authenticated, service_role;

create or replace function private.freeze_published_notice_decision_guide()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.decision_guide is not distinct from old.decision_guide then
    return new;
  end if;
  if old.decision_guide is null and new.id = old.id and exists (
    select 1 from private.notice_guide_permit where broadcast_id = old.id
  ) then
    return new;
  end if;
  raise exception 'A published decision guide cannot be changed.' using errcode = '55000';
end;
$$;

CREATE OR REPLACE FUNCTION public.publish_notice_with_decision_guide(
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

  insert into private.notice_guide_permit (broadcast_id) values (result ->> 'broadcastId');
  update public.member_broadcasts n
    set decision_guide = p_decision_guide
    where n.id = result ->> 'broadcastId' and n.created_by = actor and n.organization_id = org and n.decision_guide is null;
  if not found then
    raise exception 'The decision guide was not attached.' using errcode = '55000';
  end if;
  delete from private.notice_guide_permit where broadcast_id = result ->> 'broadcastId';
  perform private.member_operations_store_receipt(org, operation, p_idempotency_key, fingerprint, result);
  return result;
end;
end;
$$;

-- Account deletion and its referential updates do not set decision_guide.
update private.account_lifecycle_trigger_review r
set definition_hash = s.definition_hash
from private.account_lifecycle_trigger_surface() s
where s.kind = 'function' and s.schema_name = 'private' and s.table_name = ''
  and s.object_name = 'freeze_published_notice_decision_guide()'
  and (r.kind,r.schema_name,r.table_name,r.object_name) = (s.kind,s.schema_name,s.table_name,s.object_name);

do $inventory$
begin
  if exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
    raise exception 'account lifecycle trigger inventory differs from review';
  end if;
end;
$inventory$;
commit;
