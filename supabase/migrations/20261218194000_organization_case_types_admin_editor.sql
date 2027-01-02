-- REQ-UNIONGROUND-CASE-TYPES-ADMIN-EDITOR-20261218 (#14667), split from #9496:
-- an organization administrator adds, renames, retires and restores the
-- organization's own case types (public.organization_case_types, #11967,
-- 20261203151859) from the website, instead of needing SQL.
--
-- One server function, public.save_organization_case_type, is the only write
-- path. It is scoped to the caller's current member organization, needs an
-- organization administrator with a satisfied MFA session (the same guards as
-- public.set_organization_setting and public.set_organization_kit_slot_default),
-- and writes one public.organization_configuration_audit row for every change.
--
-- Keys never change: the function has no way to change a type_key, and
-- authenticated still holds only SELECT on the table, so a key used by cases,
-- procedures or saved filters stays as it is. Retiring a type only clears its
-- active flag: existing cases keep the key and its labels, and case intake
-- (create_member_case, open_member_case) already accepts only active keys.
--
-- Account shut off and Legal threat stay hidden while
-- features.cases.shut_off_and_legal_threat is held or off, as on the table's
-- read policy (20261214221500): the function treats them as absent then and
-- leaves them out of the list it returns.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- The organization's case types the caller may see, in the shape the website
-- reads (src/lib/caseTypes.js normalizes and orders them).
create function private.organization_case_type_list(p_organization_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'type_key', t.type_key, 'label_en', t.label_en, 'label_es', t.label_es, 'active', t.active)
    order by t.label_en, t.type_key), '[]'::jsonb)
  from public.organization_case_types t
  where t.organization_id = p_organization_id
    and (t.type_key not in ('Account shut off', 'Legal threat')
      or coalesce(private.organization_feature_enabled(p_organization_id, 'features.cases.shut_off_and_legal_threat'), false));
$function$;
revoke all on function private.organization_case_type_list(uuid) from public, anon, authenticated, service_role;

-- p_action: 'add' (new key with both labels), 'relabel' (both labels of an
-- existing key), 'retire' (active off) or 'restore' (active on). Labels are
-- ignored for retire and restore. An exact retry (same labels, same state)
-- changes nothing and writes no audit row.
create function public.save_organization_case_type(
  p_action text,
  p_type_key text,
  p_label_en text default null,
  p_label_es text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);
declare
  caller uuid := (select auth.uid());
  org uuid;
  clean_key text := pg_catalog.btrim(coalesce(p_type_key, ''));
  clean_en text := pg_catalog.btrim(coalesce(p_label_en, ''));
  clean_es text := pg_catalog.btrim(coalesce(p_label_es, ''));
  visible boolean;
  existing public.organization_case_types%rowtype;
  saved public.organization_case_types%rowtype;
  changed boolean := true;
begin
  perform private.member_pin_require_full_session();
  if caller is null or not private.mfa_satisfied() then
    raise exception 'authentication required' using errcode = '42501';
  end if;
  org := private.current_member_organization();
  if org is null or not private.has_organization_role(org, array['admin']) then
    raise exception 'organization administrator required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('add', 'relabel', 'retire', 'restore') then
    raise exception 'unknown case type action' using errcode = '22023';
  end if;
  if pg_catalog.char_length(clean_key) < 1 or pg_catalog.char_length(clean_key) > 100
     or clean_key ~ '[[:cntrl:]]' then
    raise exception 'case type key is required (100 characters max)' using errcode = '22023';
  end if;
  if p_action in ('add', 'relabel') and (
       pg_catalog.char_length(clean_en) < 1 or pg_catalog.char_length(clean_en) > 100
       or pg_catalog.char_length(clean_es) < 1 or pg_catalog.char_length(clean_es) > 100) then
    raise exception 'English and Spanish labels are required (100 characters max)' using errcode = '22023';
  end if;

  visible := clean_key not in ('Account shut off', 'Legal threat')
    or coalesce(private.organization_feature_enabled(org, 'features.cases.shut_off_and_legal_threat'), false);

  if p_action = 'add' then
    -- A key is unique in the organization, retired types and letter case
    -- included, so a new type can never take over an old key's cases.
    if exists (
      select 1 from public.organization_case_types t
      where t.organization_id = org and pg_catalog.lower(t.type_key) = pg_catalog.lower(clean_key)
    ) then
      raise exception 'a case type with this key already exists' using errcode = '23505';
    end if;
    insert into public.organization_case_types (organization_id, type_key, label_en, label_es, active)
    values (org, clean_key, clean_en, clean_es, true)
    returning * into saved;
    insert into public.organization_configuration_audit
      (organization_id, actor_user_id, action, item_key, previous_value, new_value, created_at)
    values (org, caller, 'setting_updated', 'case_types.add', null,
      pg_catalog.jsonb_build_object('key', saved.type_key, 'labelEn', saved.label_en, 'labelEs', saved.label_es, 'active', true),
      pg_catalog.clock_timestamp());
  else
    select * into existing from public.organization_case_types t
    where t.organization_id = org and t.type_key = clean_key
    for update;
    if not found or not visible then
      raise exception 'case type not found' using errcode = 'P0002';
    end if;
    if p_action = 'relabel' then
      changed := existing.label_en is distinct from clean_en or existing.label_es is distinct from clean_es;
      if changed then
        update public.organization_case_types t set label_en = clean_en, label_es = clean_es
        where t.organization_id = org and t.type_key = clean_key
        returning * into saved;
      end if;
    else
      changed := existing.active is distinct from (p_action = 'restore');
      if changed and p_action = 'retire' and not exists (
        select 1 from public.organization_case_types t
        where t.organization_id = org and t.active and t.type_key <> clean_key
          and (t.type_key not in ('Account shut off', 'Legal threat')
            or coalesce(private.organization_feature_enabled(org, 'features.cases.shut_off_and_legal_threat'), false))
      ) then
        -- Members could no longer open a case at all.
        raise exception 'at least one case type must stay active' using errcode = '23514';
      end if;
      if changed then
        update public.organization_case_types t set active = (p_action = 'restore')
        where t.organization_id = org and t.type_key = clean_key
        returning * into saved;
      end if;
    end if;
    if not changed then
      saved := existing;
    else
      insert into public.organization_configuration_audit
        (organization_id, actor_user_id, action, item_key, previous_value, new_value, created_at)
      values (org, caller,
        case when p_action = 'relabel' then 'label_updated' else 'setting_updated' end,
        'case_types.' || p_action,
        pg_catalog.jsonb_build_object('key', existing.type_key, 'labelEn', existing.label_en, 'labelEs', existing.label_es, 'active', existing.active),
        pg_catalog.jsonb_build_object('key', saved.type_key, 'labelEn', saved.label_en, 'labelEs', saved.label_es, 'active', saved.active),
        pg_catalog.clock_timestamp());
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'caseType', pg_catalog.jsonb_build_object('type_key', saved.type_key, 'label_en', saved.label_en, 'label_es', saved.label_es, 'active', saved.active),
    'changed', changed,
    'caseTypes', private.organization_case_type_list(org));
end;
end;
$function$;

revoke all on function public.save_organization_case_type(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.save_organization_case_type(text, text, text, text) to authenticated;

comment on function public.save_organization_case_type(text, text, text, text) is
  'Organization administrators (MFA) add, relabel, retire or restore their organization''s case types. Keys never change; each change writes organization_configuration_audit.';

notify pgrst, 'reload schema';

commit;
