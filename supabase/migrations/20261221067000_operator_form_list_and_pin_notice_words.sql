-- BUG-UNIONGROUND-OPERATOR-FORM-LIST-NEVER-ACTIVATED-PACKAGE-20261223 (#15655).
--
-- The operator's list of union forms leaves out a package that was stopped
-- before it was ever active. A package that was active and later stopped is
-- still listed, marked as not offered right now.
--
-- BUG-UNIONGROUND-PIN-NOTICES-SPANISH-WRONG-SETTINGS-NAME-20261223 (#15684).
--
-- Three Spanish notices about a sign-in PIN send people to Configuración. The
-- page is called Ajustes on the website and in the phone apps. New notices say
-- so. Notices already delivered keep their words; the website and the apps
-- recognise both.
--
-- No table, form, hold, release time or grant changes.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
begin
  if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
       where p.oid = pg_catalog.to_regprocedure('public.get_operator_catalog_fillable_forms(text)'))
     is distinct from 'f44b5ea59ed59fbd05c1cfe85829b812' then
    raise exception 'unreviewed predecessor: public.get_operator_catalog_fillable_forms(text)' using errcode = '55000';
  end if;
end;
$guard$;

create or replace function public.get_operator_catalog_fillable_forms(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  query_text text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_query, ''))), '');
begin
  -- A browser session only: the owner route has the command line.
  if (select auth.uid()) is null then
    raise exception 'platform operator required' using errcode = '42501';
  end if;
  perform private.platform_setting_release_caller(null);
  if pg_catalog.char_length(query_text) > 80 or query_text ~ '[[:cntrl:]]' then
    raise exception 'invalid form search' using errcode = '22023';
  end if;
  return (
    with offered as materialized (
      select f.id, f.title, f.issuer_kind, f.catalog_key, o.name as organization_name,
          f.public_hold is null as public_cleared, private.catalog_fillable_form_access(f.id) is not null as offered_now
        from private.catalog_fillable_forms as f
        join private.catalog_fillable_form_packages as p on p.id = f.package_id and p.status in ('active', 'revoked')
          -- A package can be stopped before it was ever active. Nobody was
          -- offered its forms, so they are not listed.
          and p.activated_at is not null
        join private.catalog_organizations as o on o.catalog_key = f.catalog_key
       where f.withdrawn_at is null and f.member_hold is null
    ), matched as (
      select * from offered as f
       where query_text is null
          or pg_catalog.strpos(pg_catalog.lower(f.title || ' ' || f.organization_name || ' ' || f.catalog_key || ' ' || f.id::text), query_text) > 0
    )
    select pg_catalog.jsonb_build_object(
      'publicPeriod', private.catalog_forms_public_period(),
      -- Offered means a member can open it: the one access rule decides. A
      -- form that is only not live now is listed, marked and not counted.
      'offered', (select pg_catalog.count(*) from offered where offered_now),
      'publicCleared', (select pg_catalog.count(*) from offered where offered_now and public_cleared),
      'takenDown', (select pg_catalog.count(distinct t.form_id) from private.fillable_form_takedowns as t),
      'matched', (select pg_catalog.count(*) from matched),
      'forms', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', m.id, 'title', m.title, 'issuerKind', m.issuer_kind, 'organizationKey', m.catalog_key,
            'organizationName', m.organization_name, 'publicCleared', m.public_cleared, 'offeredNow', m.offered_now)
            order by m.organization_name, m.title, m.id)
          from (select * from matched order by organization_name, title, id limit 50) as m), '[]'::jsonb)));
end;
$function$;

do $words$
declare
  changed integer;
begin
  update private.notification_copy as c
     set body = v.new_body
    from (values
      ('security.member_pin_set', 'Si no fuiste tú, elimina el PIN en Configuración y cambia tu contraseña.', 'Si no fuiste tú, elimina el PIN en Ajustes y cambia tu contraseña.'),
      ('security.member_pin_changed', 'Si no fuiste tú, elimina el PIN en Configuración y cambia tu contraseña.', 'Si no fuiste tú, elimina el PIN en Ajustes y cambia tu contraseña.'),
      ('security.member_pin_removed', 'Ya no puedes iniciar sesión con un PIN. Puedes crear uno nuevo en Configuración.', 'Ya no puedes iniciar sesión con un PIN. Puedes crear uno nuevo en Ajustes.')) as v(key, old_body, new_body)
   where c.key = v.key and c.lang = 'es' and c.body = v.old_body;
  get diagnostics changed = row_count;
  if changed <> 3 then
    raise exception 'unreviewed Spanish PIN notice words' using errcode = '55000';
  end if;
end;
$words$;

notify pgrst, 'reload schema';

commit;
