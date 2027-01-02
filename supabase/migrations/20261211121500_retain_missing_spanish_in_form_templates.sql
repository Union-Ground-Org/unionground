-- #9520: keep absent Spanish absent in form-template saves. the maintainers stamp.
-- English remains required. Spanish remains string-typed and bounded; empty
-- Spanish is read using the current English by existing supported readers.
-- No old translation is guessed or rewritten. Authorization/versioning stay.
begin;
set local lock_timeout='5s';
set local statement_timeout='120s';

do $guard$
declare entry record;
begin
  for entry in select * from (values
    ('private.validate_form_template_schema(jsonb)','75678f8033aca1bbd3f370e24d3487d5'),
    ('public.upsert_form_template(text, text, text, text, text, text, integer, smallint, boolean, jsonb)','739323d842a9989cb1e2e0c557d54675'),
    ('private.form_template_label_localized(text, text)','01896274e9300ca68199a64669960560'),
    ('private.form_template_label_localized(text, integer, text)','8bdeddf41797ac5a99a4a3c9a590e723')
  ) reviewed(signature,source_md5) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid=pg_catalog.to_regprocedure(entry.signature)) is distinct from entry.source_md5 then
      raise exception 'unreviewed optional Spanish form predecessor: %',entry.signature using errcode='55000';
    end if;
  end loop;
end;
$guard$;

create or replace function private.validate_form_template_schema(p_schema jsonb)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  steps jsonb;
  step jsonb;
  field jsonb;
  options jsonb;
  opt jsonb;
  seen_keys text[] := array[]::text[];
  field_key text;
  field_type text;
  max_len numeric;
  step_count integer;
  field_count integer;
  opt_count integer;
begin
  if p_schema is null or pg_catalog.jsonb_typeof(p_schema) <> 'object' then
    raise exception 'field_schema must be an object' using errcode = '22023';
  end if;
  steps := p_schema -> 'steps';
  if steps is null or pg_catalog.jsonb_typeof(steps) <> 'array' then
    raise exception 'field_schema.steps must be an array' using errcode = '22023';
  end if;
  step_count := pg_catalog.jsonb_array_length(steps);
  if step_count < 1 or step_count > 12 then
    raise exception 'templates need 1-12 steps' using errcode = '22023';
  end if;

  for step in select * from pg_catalog.jsonb_array_elements(steps) loop
    -- jsonb_typeof guard: #>> stringifies objects/arrays to non-empty text, so a
    -- btrim check alone would let a non-string title through to React (which
    -- throws on object children). Same guard on every label below.
    if pg_catalog.jsonb_typeof(step #> '{title,en}') is distinct from 'string'
       or pg_catalog.jsonb_typeof(step #> '{title,es}') is distinct from 'string'
       or pg_catalog.btrim(step #>> '{title,en}') = '' then
      raise exception 'every step needs string title.en and title.es' using errcode = '22023';
    end if;
    if step -> 'fields' is null or pg_catalog.jsonb_typeof(step -> 'fields') <> 'array' then
      raise exception 'every step needs a fields array' using errcode = '22023';
    end if;
    field_count := pg_catalog.jsonb_array_length(step -> 'fields');
    if field_count < 1 or field_count > 30 then
      raise exception 'steps need 1-30 fields' using errcode = '22023';
    end if;

    for field in select * from pg_catalog.jsonb_array_elements(step -> 'fields') loop
      field_key := field ->> 'key';
      if field_key is null or field_key !~ '^[a-z][a-z0-9_]{1,60}$' then
        raise exception 'invalid field key %', coalesce(field_key, '(missing)') using errcode = '22023';
      end if;
      if field_key = any(seen_keys) then
        raise exception 'duplicate field key % (answers are flat — keys must be unique across the template)', field_key using errcode = '22023';
      end if;
      seen_keys := seen_keys || field_key;

      field_type := field ->> 'type';
      if field_type is null or field_type not in ('text', 'textarea', 'date', 'select', 'radio', 'checkbox', 'multiselect', 'number') then
        raise exception 'field % has unsupported type %', field_key, coalesce(field_type, '(missing)') using errcode = '22023';
      end if;
      if pg_catalog.jsonb_typeof(field #> '{label,en}') is distinct from 'string'
         or pg_catalog.jsonb_typeof(field #> '{label,es}') is distinct from 'string'
         or pg_catalog.btrim(field #>> '{label,en}') = '' then
        raise exception 'field % needs string label.en and label.es', field_key using errcode = '22023';
      end if;
      if field -> 'required' is null or pg_catalog.jsonb_typeof(field -> 'required') <> 'boolean' then
        raise exception 'field % needs a boolean required flag', field_key using errcode = '22023';
      end if;
      if field ? 'maxLength' then
        if pg_catalog.jsonb_typeof(field -> 'maxLength') <> 'number' then
          raise exception 'field % maxLength must be a number', field_key using errcode = '22023';
        end if;
        max_len := (field ->> 'maxLength')::numeric;
        if max_len <> pg_catalog.trunc(max_len) or max_len < 1 or max_len > 4000 then
          raise exception 'field % maxLength must be an integer 1-4000', field_key using errcode = '22023';
        end if;
      end if;

      if field_type in ('select', 'radio', 'multiselect') then
        options := field -> 'options';
        if options is null or pg_catalog.jsonb_typeof(options) <> 'array' then
          raise exception 'field % needs an options array', field_key using errcode = '22023';
        end if;
        opt_count := pg_catalog.jsonb_array_length(options);
        if opt_count < 1 or opt_count > 40 then
          raise exception 'field % needs 1-40 options', field_key using errcode = '22023';
        end if;
        for opt in select * from pg_catalog.jsonb_array_elements(options) loop
          if coalesce(opt ->> 'value', '') !~ '^[a-z0-9_\-]{1,60}$' then
            raise exception 'field % has an invalid option value', field_key using errcode = '22023';
          end if;
          if pg_catalog.jsonb_typeof(opt #> '{label,en}') is distinct from 'string'
             or pg_catalog.jsonb_typeof(opt #> '{label,es}') is distinct from 'string'
             or pg_catalog.btrim(opt #>> '{label,en}') = '' then
            raise exception 'field % options need string label.en and label.es', field_key using errcode = '22023';
          end if;
        end loop;
      elsif field ? 'options' then
        -- templateFromDbRow maps options unconditionally when present; a
        -- non-array here would TypeError inside loadMemberApp for every member.
        raise exception 'field % is not a choice type and must not carry options', field_key using errcode = '22023';
      end if;
    end loop;
  end loop;
end;
$$;

CREATE OR REPLACE FUNCTION public.upsert_form_template(p_key text, p_label_en text, p_label_es text, p_blurb_en text, p_blurb_es text, p_icon text, p_points integer, p_sort smallint, p_active boolean, p_field_schema jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.lock_case_graph(array[auth.uid()], array[]::uuid[]);

declare
  caller uuid := (select auth.uid());
  template_org uuid := (select private.current_member_organization());
  next_version integer;
  new_row record;
begin
  if caller is null or template_org is null or not public.member_has_role(array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  if p_key is null or p_key !~ '^[a-z][a-z0-9_]{2,49}$' then
    raise exception 'invalid key format' using errcode = '22023';
  end if;
  if pg_catalog.btrim(coalesce(p_label_en, '')) = '' then
    raise exception 'label_en is required' using errcode = '22023';
  end if;
  if p_points is null or p_points < 0 or p_points > 100 then
    raise exception 'points must be 0-100' using errcode = '22023';
  end if;
  if p_icon is not null and pg_catalog.char_length(p_icon) > 8 then
    raise exception 'icon too long' using errcode = '22023';
  end if;
  perform private.validate_form_template_schema(p_field_schema);

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('form-template-' || p_key, 509));
  select coalesce(max(version), 0) + 1 into next_version from public.form_templates where key = p_key;

  update public.form_templates
    set active = false, updated_at = now(), updated_by = caller
    where key = p_key and organization_id = template_org and active = true;

  insert into public.form_templates
    (key, version, label_en, label_es, blurb_en, blurb_es, icon, points, active, sort, field_schema, updated_by, organization_id)
  values
    (p_key, next_version, pg_catalog.btrim(p_label_en), pg_catalog.btrim(coalesce(p_label_es, '')),
     nullif(pg_catalog.btrim(coalesce(p_blurb_en, '')), ''), nullif(pg_catalog.btrim(coalesce(p_blurb_es, '')), ''),
     nullif(pg_catalog.btrim(coalesce(p_icon, '')), ''), p_points, coalesce(p_active, true),
     coalesce(p_sort, 0::smallint), p_field_schema, caller, template_org)
  returning key, version, active into new_row;

  return pg_catalog.jsonb_build_object('key', new_row.key, 'version', new_row.version, 'active', new_row.active);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION private.form_template_label_localized(p_template_key text, p_lang text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(
    (select private.record_translation_text('public.form_templates', pg_catalog.jsonb_build_array(key,version)::text, 'label', p_lang, label_en)
     from public.form_templates where key = p_template_key and (is_platform_seed or organization_id=(select private.current_member_organization())) order by (organization_id is not null) desc, version desc limit 1),
    p_template_key);
$function$;

create or replace function private.form_template_label_localized(p_template_key text, p_version integer, p_lang text)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select private.record_translation_text('public.form_templates', pg_catalog.jsonb_build_array(key,version)::text, 'label', p_lang, label_en)
     from public.form_templates where key = p_template_key and version = p_version),
    private.form_template_label_localized(p_template_key, p_lang));
$$;

-- Hosted defaults grant service_role EXECUTE; these helpers stay private.
-- upsert_form_template retains its contracted authenticated/service_role ACL.
revoke execute on function private.validate_form_template_schema(jsonb) from service_role;
revoke execute on function private.form_template_label_localized(text, text) from service_role;
revoke execute on function private.form_template_label_localized(text, integer, text) from service_role;

-- Last: take the source-table lock only after routine preparation. No source
-- UPDATE/backfill: real Spanish, including text equal to English, stays stored.
alter table public.form_templates drop constraint form_templates_label_es_check;
alter table public.form_templates add constraint form_templates_label_es_check
  check (pg_catalog.char_length(label_es) between 0 and 120) not valid;
alter table public.form_templates validate constraint form_templates_label_es_check;
commit;
