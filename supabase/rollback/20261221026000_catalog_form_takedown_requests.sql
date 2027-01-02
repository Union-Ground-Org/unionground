-- #15509 rollback: remove the takedown requests and restore the 20261221019000
-- bodies of the two form reads. Refuses while any request is stored: decide or
-- export them first.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare
  successor record;
begin
  for successor in
    select * from (values
      ('public.list_catalog_fillable_forms(text)', 'e73e56dcfcf4d81647db1b18b6095bfd'),
      ('public.get_operator_catalog_fillable_forms(text)', '17f36e46b63eaa8017369cec0618bfb7')) as v(signature, digest)
  loop
    if (select pg_catalog.md5(p.prosrc) from pg_catalog.pg_proc as p
         where p.oid = pg_catalog.to_regprocedure(successor.signature)) is distinct from successor.digest then
      raise exception 'unreviewed successor: %', successor.signature using errcode = '55000';
    end if;
  end loop;
  if exists (select 1 from private.fillable_form_takedown_requests) then
    raise exception 'takedown requests are still stored' using errcode = '55000';
  end if;
end;
$guard$;

do $retention$
declare
  job_id bigint;
  old_command text;
begin
  if pg_catalog.to_regnamespace('cron') is not null then
    select jobid, command into job_id, old_command from cron.job
     where jobname = 'union-ground-organization-retention';
    if job_id is not null then
      perform cron.alter_job(job_id, command :=
        pg_catalog.replace(old_command, ' select private.purge_expired_form_takedown_contacts();', ''));
    end if;
  end if;
end;
$retention$;

create or replace function public.list_catalog_fillable_forms(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  caller_is_member constant boolean := (select auth.uid()) is not null;
  answer jsonb;
begin
  if p_key is null or p_key !~ '^(olms-[0-9]{1,9}|ug-[a-z0-9]{10})$' then
    raise exception 'invalid catalog key' using errcode = '22023';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', s.id,
      'documentKey', s.document_key,
      'title', private.catalog_scrub_text(s.title),
      'language', s.language,
      'issuerKind', s.issuer_kind,
      'issuerName', private.catalog_scrub_text(s.issuer_name),
      'dated', s.dated,
      'access', s.access) order by s.title, s.id), '[]'::jsonb)
    into answer
    from (
      select f.*, private.catalog_fillable_form_access(f.id) as access
        from private.catalog_fillable_forms as f
       where f.catalog_key = p_key and f.withdrawn_at is null
       order by f.title, f.id
       limit 200
    ) as s
   where s.access is not null;
  return case when caller_is_member then answer
              else private.catalog_public_json(answer, private.catalog_withheld_destinations(p_key)) end;
end;
$function$;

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
          f.public_hold is null as public_cleared
        from private.catalog_fillable_forms as f
        join private.catalog_fillable_form_packages as p on p.id = f.package_id and p.status = 'active'
        join private.catalog_organizations as o on o.catalog_key = f.catalog_key
       where f.withdrawn_at is null and f.member_hold is null
    ), matched as (
      select * from offered as f
       where query_text is null
          or pg_catalog.strpos(pg_catalog.lower(f.title || ' ' || f.organization_name || ' ' || f.catalog_key || ' ' || f.id::text), query_text) > 0
    )
    select pg_catalog.jsonb_build_object(
      'publicPeriod', private.catalog_forms_public_period(),
      'offered', (select pg_catalog.count(*) from offered),
      'publicCleared', (select pg_catalog.count(*) from offered where public_cleared),
      'takenDown', (select pg_catalog.count(distinct t.form_id) from private.fillable_form_takedowns as t),
      'matched', (select pg_catalog.count(*) from matched),
      'forms', coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'id', m.id, 'title', m.title, 'issuerKind', m.issuer_kind, 'organizationKey', m.catalog_key,
            'organizationName', m.organization_name, 'publicCleared', m.public_cleared)
            order by m.organization_name, m.title, m.id)
          from (select * from matched order by organization_name, title, id limit 50) as m), '[]'::jsonb)));
end;
$function$;

drop function public.review_catalog_form_takedown_request(uuid, text, text);
drop function public.get_operator_catalog_form_takedown_requests(boolean);
drop function public.submit_catalog_form_takedown_request(uuid, text, text, text, text, text);
drop function private.purge_expired_form_takedown_contacts();
drop table private.fillable_form_takedown_requests;

notify pgrst, 'reload schema';

commit;
