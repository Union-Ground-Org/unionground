-- Form template numbers per organization.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare entry record;
begin
  for entry in select * from (values
    ('public.upsert_form_template(text,text,text,text,text,text,integer,smallint,boolean,jsonb)','ecb8aa88859511e7bcf844eabd9fa054'),
    ('public.deactivate_form_template(text)','1c98e8398e915e0c4abc10773b62a5f3'),
    ('public.reactivate_form_template(text)','510651fb7ff9fb4863fee754bc80fde3')
  ) reviewed(signature, source_md5) loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc p
        where p.oid = pg_catalog.to_regprocedure(entry.signature)) is distinct from entry.source_md5 then
      raise exception 'unreviewed form template number predecessor: %', entry.signature using errcode = '55000';
    end if;
  end loop;
end;
$guard$;

create function private.next_form_template_version(p_organization uuid, p_key text)
returns integer
language plpgsql
stable
set search_path = ''
as $function$
declare
  own integer;
  step integer;
  code integer;
  attempt integer := 0;
begin
  select max(t.version) into own from public.form_templates t
    where t.key = p_key and t.organization_id = p_organization;
  step := case when own is null then 1 when own < 1000000 then own + 1 else own / 1000000 + 1 end;
  if step > 2146 then
    raise exception 'too many versions of this form' using errcode = '54000';
  end if;
  code := case when own >= 1000000 then own % 1000000 end;
  loop
    code := coalesce(code, ((pg_catalog.hashtextextended(p_organization::text || ':' || p_key, attempt)
      & 9223372036854775807) % 999999)::integer + 1);
    exit when not exists (select 1 from public.form_templates t
      where t.key = p_key and t.version = step * 1000000 + code);
    attempt := attempt + 1;
    code := null;
  end loop;
  return step * 1000000 + code;
end;
$function$;
revoke all on function private.next_form_template_version(uuid, text) from public, anon, authenticated, service_role;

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

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('form-template-' || template_org::text || '-' || p_key, 509));
  next_version := private.next_form_template_version(template_org, p_key);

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

CREATE OR REPLACE FUNCTION public.deactivate_form_template(p_key text)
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
  updated integer;
begin
  if caller is null or template_org is null or not public.member_has_role(array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  -- Same per-key lock as upsert: without it, a deactivate racing an upsert can
  -- re-target the OLD max version after EvalPlanQual and silently miss the
  -- just-minted active row.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('form-template-' || template_org::text || '-' || p_key, 509));
  update public.form_templates
    set active = false, updated_at = now(), updated_by = caller
    where key = p_key and organization_id = template_org and version = (select max(version) from public.form_templates where key = p_key and organization_id = template_org);
  get diagnostics updated = row_count;
  if updated = 0 then
    -- Changing a shared default creates an organization-local immutable version.
    -- The shared row and every other organization's version remain untouched.
    insert into public.form_templates
      (key,version,label_en,label_es,blurb_en,blurb_es,icon,points,active,sort,field_schema,updated_by,organization_id)
      select t.key,private.next_form_template_version(template_org, p_key),
        t.label_en,t.label_es,t.blurb_en,t.blurb_es,t.icon,t.points,'f'::boolean,t.sort,t.field_schema,caller,template_org
      from public.form_templates t where t.key=p_key and t.is_platform_seed
      order by t.version desc limit 1;
    get diagnostics updated = row_count;
    if updated = 0 then
      raise exception 'template not found' using errcode = '22023';
    end if;
  end if;
  return pg_catalog.jsonb_build_object('key', p_key, 'active', false);
end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reactivate_form_template(p_key text)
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
  updated integer;
begin
  if caller is null or template_org is null or not public.member_has_role(array['admin']) then
    raise exception 'admin role required' using errcode = '42501';
  end if;
  -- Same per-key lock as upsert: without it, a reactivate racing an upsert can
  -- set active on the PREVIOUS version after the upsert mints a new active one,
  -- leaving two active rows for the key.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('form-template-' || template_org::text || '-' || p_key, 509));
  update public.form_templates
    set active = true, updated_at = now(), updated_by = caller
    where key = p_key and organization_id = template_org and version = (select max(version) from public.form_templates where key = p_key and organization_id = template_org);
  get diagnostics updated = row_count;
  if updated = 0 then
    -- Changing a shared default creates an organization-local immutable version.
    -- The shared row and every other organization's version remain untouched.
    insert into public.form_templates
      (key,version,label_en,label_es,blurb_en,blurb_es,icon,points,active,sort,field_schema,updated_by,organization_id)
      select t.key,private.next_form_template_version(template_org, p_key),
        t.label_en,t.label_es,t.blurb_en,t.blurb_es,t.icon,t.points,'t'::boolean,t.sort,t.field_schema,caller,template_org
      from public.form_templates t where t.key=p_key and t.is_platform_seed
      order by t.version desc limit 1;
    get diagnostics updated = row_count;
    if updated = 0 then
      raise exception 'template not found' using errcode = '22023';
    end if;
  end if;
  return pg_catalog.jsonb_build_object('key', p_key, 'active', true);
end;
end;
$function$;

-- The scope of the template a form was filed under, for readers that ask for
-- member_forms.template_scope: the website, and the phone apps from Android
-- 0.1.6 on. PostgREST offers a function of the row as a column, so nothing is
-- stored and no table changes. It runs with the reader's own access, and
-- whoever may read a form may read its template (form_templates_select_scoped).
create function public.template_scope(p_form public.member_forms)
returns text
language sql
stable
security invoker
set search_path = ''
as $function$
  select coalesce(t.organization_id::text, 'platform')
  from public.form_templates t
  where t.key = p_form.template_key and t.version = p_form.template_version;
$function$;
revoke all on function public.template_scope(public.member_forms) from public, anon, service_role;
grant execute on function public.template_scope(public.member_forms) to authenticated;
comment on function public.template_scope(public.member_forms) is
  '#9300: read as member_forms.template_scope. The authoring organization''s id of the form''s template, or platform.';

notify pgrst, 'reload schema';
commit;
