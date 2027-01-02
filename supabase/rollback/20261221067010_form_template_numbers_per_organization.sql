-- Rollback of supabase/migrations/20261221067010_form_template_numbers_per_organization.sql
-- (#9300). Numbers already given
-- out stay, since forms name them; the next number is again the highest plus one.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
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
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('form-template-' || p_key, 509));
  update public.form_templates
    set active = false, updated_at = now(), updated_by = caller
    where key = p_key and organization_id = template_org and version = (select max(version) from public.form_templates where key = p_key and organization_id = template_org);
  get diagnostics updated = row_count;
  if updated = 0 then
    -- Changing a shared default creates an organization-local immutable version.
    -- The shared row and every other organization's version remain untouched.
    insert into public.form_templates
      (key,version,label_en,label_es,blurb_en,blurb_es,icon,points,active,sort,field_schema,updated_by,organization_id)
      select t.key,(select max(version)+1 from public.form_templates where key=p_key),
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
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('form-template-' || p_key, 509));
  update public.form_templates
    set active = true, updated_at = now(), updated_by = caller
    where key = p_key and organization_id = template_org and version = (select max(version) from public.form_templates where key = p_key and organization_id = template_org);
  get diagnostics updated = row_count;
  if updated = 0 then
    -- Changing a shared default creates an organization-local immutable version.
    -- The shared row and every other organization's version remain untouched.
    insert into public.form_templates
      (key,version,label_en,label_es,blurb_en,blurb_es,icon,points,active,sort,field_schema,updated_by,organization_id)
      select t.key,(select max(version)+1 from public.form_templates where key=p_key),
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

drop function private.next_form_template_version(uuid, text);
drop function public.template_scope(public.member_forms);
notify pgrst, 'reload schema';
commit;
