-- Rollback for supabase/migrations/20261221067249_workplace_issues_without_a_worksite_can_be_listed.sql (#15912).
-- Gives back the function without p_worksite_none. A page that already asks for
-- "No worksite" then gets no answer to that one choice; take that choice off
-- the website and the phones first. Every other call works as before.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog;

-- Only this file's own text. A later version belongs to a later file, whose own
-- undo comes first.
do $predecessor$
begin
  if (select pg_catalog.md5(pg_catalog.pg_get_functiondef(pg_catalog.to_regprocedure('public.list_chapter_workplace_issues(text,text[],uuid,boolean,jsonb,integer,boolean)')))
      = '449c07e2924611ffe0b87d2ea0254006') is not true
    or (select pg_catalog.count(*) from pg_catalog.pg_proc p
        where p.pronamespace = 'public'::pg_catalog.regnamespace and p.proname = 'list_chapter_workplace_issues') <> 1 then
    raise exception 'unreviewed function: public.list_chapter_workplace_issues' using errcode = '55000';
  end if;
end;
$predecessor$;

drop function public.list_chapter_workplace_issues(text, text[], uuid, boolean, jsonb, integer, boolean);

CREATE FUNCTION public.list_chapter_workplace_issues(p_chapter_id text, p_status text[] DEFAULT NULL::text[], p_worksite_unit_id uuid DEFAULT NULL::uuid, p_worksite_other boolean DEFAULT false, p_before jsonb DEFAULT NULL::jsonb, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org uuid := (select c.organization_id from public.chapters c where c.id = p_chapter_id);
  page_size integer := coalesce(p_limit, 50);
  before_day date;
  before_id uuid;
  rows_found private.chapter_workplace_issues[];
  more boolean;
begin
  perform private.workplace_issue_gate(org, p_chapter_id);
  if page_size not between 1 and 100
     or (p_status is not null and exists (select 1 from pg_catalog.unnest(p_status) s
       where s is null or s not in ('open', 'in_progress', 'closed'))) then
    raise exception 'invalid workplace issue filter' using errcode = '22023';
  end if;
  if p_before is not null then
    begin
      before_day := (p_before ->> 'raisedOn')::date;
      before_id := (p_before ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid workplace issue page' using errcode = '22023';
    end;
    if before_day is null or before_id is null then
      raise exception 'invalid workplace issue page' using errcode = '22023';
    end if;
  end if;
  rows_found := array(
    select i from private.chapter_workplace_issues i
    where i.organization_id = org and i.chapter_id = p_chapter_id
      and (p_status is null or i.status = any(p_status))
      and (p_worksite_unit_id is null or i.worksite_unit_id = p_worksite_unit_id)
      and (not coalesce(p_worksite_other, false) or i.worksite_other is not null)
      and (before_day is null or (i.raised_on, i.id) < (before_day, before_id))
    order by i.raised_on desc, i.id desc
    limit page_size + 1);
  more := pg_catalog.cardinality(rows_found) > page_size;
  return pg_catalog.jsonb_build_object(
    'chapterId', p_chapter_id,
    'canWrite', true,
    -- True counts per status under the worksite filter, for the status chips.
    'counts', (select pg_catalog.jsonb_build_object(
        'open', pg_catalog.count(*) filter (where i.status = 'open'),
        'in_progress', pg_catalog.count(*) filter (where i.status = 'in_progress'),
        'closed', pg_catalog.count(*) filter (where i.status = 'closed'))
      from private.chapter_workplace_issues i
      where i.organization_id = org and i.chapter_id = p_chapter_id
        and (p_worksite_unit_id is null or i.worksite_unit_id = p_worksite_unit_id)
        and (not coalesce(p_worksite_other, false) or i.worksite_other is not null)),
    'worksites', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', u.id, 'name', u.name, 'kind', u.kind)
        order by pg_catalog.lower(u.name), u.id)
      from private.chapter_units u where u.chapter_id = p_chapter_id and u.organization_id = org), '[]'::jsonb),
    'issues', coalesce((select pg_catalog.jsonb_agg(private.workplace_issue_json(r, false) order by r.raised_on desc, r.id desc)
      from pg_catalog.unnest(rows_found[1:page_size]) r), '[]'::jsonb),
    'nextBefore', case when more then pg_catalog.jsonb_build_object(
      'raisedOn', (rows_found[page_size]).raised_on, 'id', (rows_found[page_size]).id) end);
end;
$function$;

revoke all on function public.list_chapter_workplace_issues(text, text[], uuid, boolean, jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function public.list_chapter_workplace_issues(text, text[], uuid, boolean, jsonb, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
